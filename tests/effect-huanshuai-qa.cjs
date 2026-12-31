// Authorized integration test. One isolated 8-player preview HUANSHUAI QA room.
// No DB writes outside the game's existing public functions; no tokens written to logs.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),vm=require('node:vm');
// Exact deployed voting helper from player.html, commit 42553c0b6cafc5323b048c21fa75386016c4cdd5.
const deployedVoteCode="/* PLAYER_DAY_VOTE_RETRY_BEGIN: retry only optimistic-version conflicts, preserve the vote choice. */\nlet playerDayVoteView=null;\nlet playerDayVotePending=null;\nfunction samePlayerDayBallot(a,b){\n return !!a&&!!b&&a.roomCode===b.roomCode&&a.token===b.token&&a.kind===b.kind&&a.round===b.round;\n}\nfunction setPlayerDayVoteBusy(busy,message){\n document.querySelectorAll('#player [data-day-vote],#player #dayAbstain').forEach(btn=>{btn.disabled=busy});\n if(message&&$('dayVoteSelection'))$('dayVoteSelection').textContent=message;\n}\nfunction syncPlayerDayVoteView(publicState,alive){\n const phase=String(publicState?.phase||'');\n playerDayVoteView=s.mode==='player'&&alive&&['voting','runoff'].includes(phase)?{\n  roomCode:s.code,token:s.player,round:Number(publicState?.round||0),\n  kind:phase==='runoff'?'runoff_vote':'vote',deadline:Number(publicState?.dayFlow?.deadline||0)\n }:null;\n if(samePlayerDayBallot(playerDayVotePending,playerDayVoteView))setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n}\nasync function submitPlayerDayVote(selection){\n const view=playerDayVoteView;\n if(!view||samePlayerDayBallot(playerDayVotePending,view))return;\n const request={...view,selection:selection.abstain?{abstain:true}:{targetSeat:Number(selection.targetSeat)}};\n playerDayVotePending=request;\n setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n let feedback='';\n try{\n  // Retry through the ballot window; the deadline remains the hard stop.\n  const maxAttempts=24;\n  for(let attempt=0;attempt<maxAttempts;attempt++){\n   if(playerDayVotePending!==request||!samePlayerDayBallot(request,playerDayVoteView)||s.mode!=='player'||s.code!==request.roomCode||s.player!==request.token)return;\n   const deadline=Number(playerDayVoteView.deadline||request.deadline||0);\n   if(deadline&&serverNow()>=deadline)throw Error('voting_closed');\n   try{\n    await api('day',{roomCode:request.roomCode,role:'player',token:request.token,action:'submit_vote',kind:request.kind,round:request.round,...request.selection});\n    feedback=request.selection.abstain?'已提交弃票，倒数结束前可更换':'已投给 '+request.selection.targetSeat+' 号，倒数结束前可更换';\n    return;\n   }catch(err){\n    if(err.message!=='state_conflict_retry'||attempt===maxAttempts-1)throw err;\n    const remaining=deadline?deadline-serverNow():Infinity;\n    if(remaining<=150)throw Error('voting_closed');\n    // Keep jitter to avoid synchronized requests, without burning the short vote window.\n    const backoff=60+Math.min(140,20*attempt)+Math.random()*180;\n    await new Promise(resolve=>setTimeout(resolve,Math.min(backoff,remaining-120)));\n   }\n  }\n }catch(err){\n  feedback=err.message==='voting_closed'?'投票倒数已结束，请查看最终记录':err.message==='state_conflict_retry'?'房间繁忙，投票尚未确认，请在倒数结束前重试':'投票失败：'+err.message;\n }finally{\n  if(playerDayVotePending===request){\n   playerDayVotePending=null;\n   if(samePlayerDayBallot(request,playerDayVoteView)){\n    setPlayerDayVoteBusy(false,feedback);\n    if(feedback)say(feedback);\n    await refresh().catch(()=>{});\n   }\n  }\n }\n}\n/* PLAYER_DAY_VOTE_RETRY_END */";
const src=fs.readFileSync('crossborder-v1/host.html','utf8');
const cfg=src.match(/const\s+URL\s*=\s*['"]([^'"]+)['"]\s*,\s*KEY\s*=\s*['"]([^'"]+)['"]/);
assert(cfg,'could not locate existing front-end config');
const [_,url,key]=cfg;
const sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
const N=8;
const metrics={voteConflicts:0,heartbeatFailures:0};
let code='',hostToken='',browser,actors=[],stage='create room',cardId='';
const report=(s,o={})=>console.log('EFFECT_QA',s,JSON.stringify(o));
async function api(fn,body,oneAttempt=false){
 const endpoint='acho-werewolf-'+fn+(['host','day','resolve'].includes(fn)?'-test':'');
 const max=oneAttempt?1:(body.action==='submit_vote'?8:4);
 for(let n=0;n<max;n++){
  const r=await fetch(url+'/functions/v1/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify(body),signal:AbortSignal.timeout(18000)});
  let d;try{d=await r.json()}catch{throw Error(endpoint+' non-JSON HTTP '+r.status)}
  if(r.ok&&!d.error)return d;
  if(d.error==='state_conflict_retry'&&n<max-1){if(body.action==='submit_vote')metrics.voteConflicts++;await sleep(100+Math.random()*250+110*n);continue}
  throw Error(endpoint+' '+(body.action||body.mode||'resolve')+' '+(d.error||'HTTP '+r.status));
 }
}
const host=(action,extra={})=>api('host',{roomCode:code,hostToken,action,...extra});
const hstate=()=>api('state',{mode:'host',roomCode:code,hostToken});
const player=(a,action,extra={})=>api('player',{roomCode:code,playerToken:a.token,action,...extra});
const pstate=a=>api('state',{mode:'player',roomCode:code,playerToken:a.token});
const day=(action,extra={})=>api('day',{roomCode:code,role:'host',token:hostToken,action,...extra});
const pday=(a,action,extra={})=>api('day',{roomCode:code,role:'player',token:a.token,action,...extra});
const engine=s=>s.engineState||{};
const phase=s=>s.publicState?.phase||engine(s).phase;
const active=s=>engine(s).activeRole;
const pick=seat=>{const a=actors.find(x=>x.seat===Number(seat));assert(a,'unknown test seat');return a};
async function until(deadline){
 assert(Number(deadline)>0,'missing standard countdown deadline');
 // Keep all independent sessions online during real countdowns.
 while(Date.now()<Number(deadline)+350){
  const remain=Number(deadline)+350-Date.now();
  await sleep(Math.min(remain,15000));
  if(Date.now()<Number(deadline)-1000){const heartbeats=await Promise.allSettled([hstate(),...actors.map(pstate)]);metrics.heartbeatFailures+=heartbeats.filter(x=>x.status==='rejected').length;}
 }
}




async function chooseViaUI(a,target){
 const {chromium}=require('playwright');browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--no-sandbox']});
 const origin='http://127.0.0.1:8765',ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,storageState:{cookies:[],origins:[{origin,localStorage:[{name:'acho_ww_player_session_v1',value:JSON.stringify({mode:'player',code,player:a.token,me:{seat:a.seat,name:a.name}})}]}]}});
 const p=await ctx.newPage();try{
 await p.goto(origin+'/crossborder-v1/player.html?entry=player',{waitUntil:'domcontentloaded',timeout:45000});
 await p.waitForFunction(seat=>document.querySelector('#playerInfo')?.textContent.includes(seat+' 号')&&document.querySelector('#playerEffectCards')?.textContent.includes('换帅')&&document.querySelector('[data-effect-target-seat][data-seat="1"]'),a.seat,{timeout:24000});
 const confirm=p.locator('#identityRevealConfirm');if(await confirm.isVisible())await confirm.click({timeout:8000});
 const button=p.locator('[data-effect-target-seat][data-seat="'+target+'"]').first();assert(await button.isVisible(),'target button hidden');
 await button.click({timeout:8000});
 for(let i=0;i<7;i++){const d=await pstate(a);if(Number(d.privateState?.effectCardChoices?.[cardId]?.targetSeat)===target){report('REAL_UI_TARGET_SELECTED',{seat:a.seat,target});return}await sleep(200)}
 throw Error('UI target selection not persisted');
 }finally{await ctx.close()}
}
async function main(){
 let room;for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing room session');code=room.roomCode;hostToken=room.hostSessionToken;report('ROOM_CREATED',{roomCode:code,maxPlayers:N});
 for(let i=1;i<=N;i++){const name='换帅实测'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 const res=await fetch(url+'/functions/v1/acho-effect-card-library',{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify({roomCode:code,hostToken,action:'list'})});const d=await res.json();assert(res.ok&&!d.error,'library unavailable');const card=d.cards.find(x=>x.card_code==='HUANSHUAI'&&x.enabled===true);assert(card&&card.usage_limit===1,'card rule unavailable');cardId=card.id;
 stage='assign swap owner witch and two wolves';
 await host('set_manual_roles',{assignments:{1:'wolf',2:'wolf',3:'witch',4:'seer',5:'hunter',6:'villager',7:'villager',8:'villager'}});
 await host('set_effect_card_assignments',{assignments:{3:[cardId]}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate(),opening=engine(s).openingOperationsDeadline;assert(phase(s)==='opening','opening absent');
 const initial=await Promise.all(actors.map(pstate));for(let i=0;i<actors.length;i++){const a=actors[i],p=initial[i];a.role=p.role;assert(!(p.me.awakeningSkills||[]).length&&((p.me.effectCards||[]).length===(a.seat===3?1:0)),'wrong assignment')}
 report('CARD_ASSIGNED',{seat:3,role:'witch',awakening:0,otherEffects:0});
 stage='reject self, select and change swap target';
 let denied=false;try{await player(pick(3),'set_effect_card_decision',{cardId,use:true,targetSeat:3})}catch(e){if(e.message.includes('换帅只能选择其他存活玩家'))denied=true;else throw e}assert(denied,'self target accepted');
 const first=await player(pick(3),'set_effect_card_decision',{cardId,use:true,targetSeat:2});assert(first.ok&&first.decision==='use','first target selection failed');
 try{await chooseViaUI(pick(3),1)}catch(e){report('UI_TARGET_UNVERIFIED',{error:String(e.message).split('\n')[0].slice(0,160)});const ps=await pstate(pick(3));if(Number(ps.privateState?.effectCardChoices?.[cardId]?.targetSeat)!==1){const v=await player(pick(3),'set_effect_card_decision',{cardId,use:true,targetSeat:1});assert(v.ok,'fallback target selection failed')}}
 const pre=await pstate(pick(3)),preTarget=await pstate(pick(1));
 assert(pre.role==='witch'&&preTarget.role==='wolf'&&Number(pre.privateState?.effectCardChoices?.[cardId]?.targetSeat)===1&&pre.me.effectCardsUsed===0,'swap prematurely applied or latest target lost');
 report('OPENING_SELECTION_PASS',{selfDenied:true,lastChoice:1,unchangedRoles:true,notConsumed:true});
 await until(opening);s=await hstate();if(phase(s)==='opening')await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening not settled');
 stage='verify exchanged private roles and factions';
 const [owner,target,untargeted]=await Promise.all([pstate(pick(3)),pstate(pick(1)),pstate(pick(2))]);
 report('SWAP_STATE',{owner:{seat:3,role:owner.role,faction:owner.faction,identity:owner.identityRole,used:owner.me.effectCardsUsed,remaining:owner.me.effectCards.length},target:{seat:1,role:target.role,faction:target.faction,identity:target.identityRole,used:target.me.effectCardsUsed,remaining:target.me.effectCards.length},unchanged:{seat:2,role:untargeted.role}});
 assert(owner.role==='wolf'&&owner.faction==='wolf'&&owner.identityRole==='wolf'&&target.role==='witch'&&target.faction==='good'&&target.identityRole==='witch'&&untargeted.role==='wolf','not a two-way role/faction swap');
 assert(owner.me.effectCardsUsed===1&&owner.me.effectCards.length===0&&owner.me.usedEffectCards.some(c=>c.cardCode==='HUANSHUAI')&&target.me.effectCardsUsed===0&&target.me.effectCards.length===0,'effect card transferred or not consumed');
 assert(owner.canWolfChat===true&&target.canWolfChat!==true,'new roles chat permission wrong');
 stage='new wolf attacks and new witch saves';
 if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 const done=new Set();
 for(let i=0;i<10;i++){s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
 assert(['wolf','witch','seer'].includes(role)&&!done.has(role),'unexpected role '+role);
 if(role==='wolf'){for(const a of [pick(2),pick(3)])assert((await player(a,'wolf_vote',{targetSeat:6})).submitted,'new wolf action denied');report('SWAPPED_WOLF_ATTACK',{seat:3,target:6});}
 else if(role==='witch'){assert((await player(pick(1),'witch_save',{targetSeat:6})).submitted,'swapped witch save denied');report('SWAPPED_WITCH_SAVE',{seat:1,target:6});}
 else assert((await player(pick(4),'seer_check',{targetSeat:3})).submitted,'seer check failed');
 done.add(role);s=await hstate();e=engine(s);if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)});
 }
 assert(done.size===3&&engine(s).nightComplete,'night not complete');await api('resolve',{roomCode:code,hostToken});s=await hstate();assert(phase(s)==='day'&&(await pstate(pick(6))).me.alive===true,'swapped witch save did not prevent death');
 const H=s.hostState?.usageRecords||[],uses=H.filter(x=>x.payload?.cardCode==='HUANSHUAI'&&x.payload.outcome==='success');
 report('HOST_USAGE',{count:uses.length,targets:uses.map(x=>x.payload.targetSeat)});assert(uses.length===1,'wrong usage record count');
 report('GAME_PASS',{roomCode:code,twoWaySwap:true,targetChanged:true,stayedOriginalUntilDeadline:true,usedOwnerOnly:true,newNightPowersConfirmed:true});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(browser)await browser.close().catch(()=>{});if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
