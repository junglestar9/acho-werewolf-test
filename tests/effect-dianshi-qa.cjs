// Authorized integration test. One isolated 8-player preview FANSHUI QA room.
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
async function until(deadline){assert(Number(deadline)>0,'missing standard countdown deadline');await sleep(Number(deadline)+100-Date.now())}


async function decide(a,target){const r=await player(a,'set_effect_card_decision',{cardId,use:true,targetSeat:target});assert(r.ok&&r.decision==='use','stone choice failed');}
async function main(){
 let room;for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing room session');code=room.roomCode;hostToken=room.hostSessionToken;report('ROOM_CREATED',{roomCode:code,maxPlayers:N});
 for(let i=1;i<=N;i++){const name='点石成渣实测'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 const res=await fetch(url+'/functions/v1/acho-effect-card-library',{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify({roomCode:code,hostToken,action:'list'})});const d=await res.json();assert(res.ok&&!d.error,'library unavailable');const card=d.cards.find(x=>x.card_code==='DIANSHICHENGSHA'&&x.enabled===true);assert(card,'card unavailable');cardId=card.id;
 stage='assign only downgrade cards';
 await host('set_manual_roles',{assignments:{1:'wolf',2:'wolf',3:'witch',4:'seer',5:'hunter',6:'villager',7:'villager',8:'villager'}});
 await host('set_effect_card_assignments',{assignments:{3:[cardId],6:[cardId],7:[cardId]}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate();const opening=engine(s).openingOperationsDeadline;assert(phase(s)==='opening'&&engine(s).players.every(x=>!(x.awakeningSkills||[]).length),'wrong opening/awakening');
 const holder=await pstate(pick(3));assert(holder.me.effectCards.length===1&&holder.role==='witch','wrong target assignment');
 stage='opening selection and timing';
 let denied=false;try{await decide(pick(6),6)}catch(e){if(e.message.includes('点石成渣只能选择其他存活玩家')||e.message.endsWith('HTTP 400'))denied=true;else throw e}assert(denied,'self target accepted');
 await decide(pick(6),1);await decide(pick(7),3);
 const [preWolf,preWitch,preOwner]=await Promise.all([pstate(pick(1)),pstate(pick(3)),pstate(pick(6))]);
 const appliedBeforeDeadline=preWolf.role==='villager'&&preWitch.role==='villager';
 report('TIMING_OBSERVED',{catalogSaysImmediate:String(card.usage_condition||'').includes('立即生效'),beforeDeadlineRole1:preWolf.role,beforeDeadlineRole3:preWitch.role,ownerUsed:preOwner.me.effectCardsUsed,appliedBeforeDeadline,choice:Number(preOwner.privateState?.effectCardChoices?.[cardId]?.targetSeat),selfDenied:true});
 await until(opening);s=await hstate();if(phase(s)==='opening')await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening not settled');
 stage='verify permanent downgrade and independent card retained';
 const [wolf,witch,owner6,owner7,survivingWolf]=await Promise.all([pstate(pick(1)),pstate(pick(3)),pstate(pick(6)),pstate(pick(7)),pstate(pick(2))]);
 report('DOWNGRADE_STATE',{originalWolf:{seat:1,role:wolf.role,faction:wolf.faction,chat:wolf.canWolfChat,canVote:wolf.canWolfVote},originalWitch:{seat:3,role:witch.role,faction:witch.faction,save:witch.canWitchSave,poison:witch.canWitchPoison,cards:witch.me.effectCards.length,used:witch.me.effectCardsUsed},holders:[{seat:6,used:owner6.me.effectCardsUsed},{seat:7,used:owner7.me.effectCardsUsed}],nightQueue:engine(s).nightQueue});
 assert(wolf.role==='villager'&&wolf.faction==='good'&&wolf.identityRole==='villager'&&wolf.canWolfChat!==true&&wolf.canWolfVote!==true,'wolf downgrade incorrect');
 assert(witch.role==='villager'&&witch.faction==='good'&&witch.identityRole==='villager'&&!witch.canWitchSave&&!witch.canWitchPoison&&witch.me.effectCards.length===1&&witch.me.effectCardsUsed===0,'witch downgrade or card retention incorrect');
 assert(survivingWolf.role==='wolf'&&survivingWolf.faction==='wolf','wrong other wolf affected');
 for(const owner of [owner6,owner7])assert(owner.me.effectCardsUsed===1&&!owner.me.effectCards.length&&owner.me.usedEffectCards.some(c=>c.cardCode==='DIANSHICHENGSHA'),'incorrect own card consumption');
 assert(engine(s).nightQueue.includes('wolf')&&engine(s).nightQueue.includes('seer')&&!engine(s).nightQueue.includes('witch'),'downgraded witch remains in night queue');
 stage='remaining original roles actual night actions';
 if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 const done=new Set();for(let i=0;i<6;i++){s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
 assert(['wolf','seer'].includes(role)&&!done.has(role),'unexpected role '+role);
 if(role==='wolf'){let deny=false;try{await player(pick(1),'wolf_vote',{targetSeat:8})}catch(err){deny=/role_not_allowed|faction_member_cannot_attack|not_your_action_turn/.test(err.message);if(!deny)throw err}assert(deny,'downgraded wolf still attacks');assert((await player(pick(2),'wolf_vote',{targetSeat:8})).submitted,'remaining wolf attack failed');}
 else {assert((await player(pick(4),'seer_check',{targetSeat:1})).submitted,'seer action failed')}
 done.add(role);s=await hstate();e=engine(s);if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)});
 }
 assert(done.size===2&&engine(s).nightComplete,'night roles incomplete');await api('resolve',{roomCode:code,hostToken});s=await hstate();assert(phase(s)==='day'&&(await pstate(pick(8))).me.alive===false,'normal night resolution failed');
 const usage=(s.hostState?.usageRecords||[]).filter(x=>x.event_type==='effect_card_used'&&x.payload?.cardCode==='DIANSHICHENGSHA'&&x.payload.outcome==='success');assert(usage.length===2,'usage record incorrect');
 report('GAME_PASS',{roomCode:code,convertedWolfAndWitch:true,retainedIndependentCard:true,costEachOnce:true,oldAttackDenied:true,nightQueueCorrect:true,uses:usage.length,appliedBeforeDeadline,catalogSaysImmediate:String(card.usage_condition||'').includes('立即生效')});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
