// Authorized integration test. One isolated 10-player preview effect card QA room.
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


async function status(a){const d=await pstate(a),owned=(d.me.effectCards||[]).filter(c=>c.cardCode==='FANTAN'),used=(d.me.usedEffectCards||[]).filter(c=>c.cardCode==='FANTAN');return {seat:a.seat,alive:d.me.alive,owned:owned.length,used:used.map(x=>({trigger:x.triggerType,count:x.usedCount})),count:d.me.effectCardsUsed,choice:d.privateState?.effectCardChoices?.[cardId]?.decision||null}}
async function verify(a,{alive,owned,count,trigger}){const x=await status(a);report('CARD_STATE',x);assert(x.alive===alive&&x.owned===owned&&Number(x.count)===count,'incorrect rebound state seat '+a.seat);if(trigger)assert(x.used.length===1&&x.used[0].trigger===trigger,'wrong rebound trigger');return x}

async function main(){
 let room;for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing room session');code=room.roomCode;hostToken=room.hostSessionToken;report('ROOM_CREATED',{roomCode:code,maxPlayers:N});
 for(let i=1;i<=N;i++){const name='反弹补测'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 const res=await fetch(url+'/functions/v1/acho-effect-card-library',{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify({roomCode:code,hostToken,action:'list'})});const d=await res.json();assert(res.ok&&!d.error,'library unavailable');const card=d.cards.find(x=>x.card_code==='FANTAN'&&x.enabled===true);assert(card&&card.usage_limit===1,'rebound missing or rule changed');cardId=card.id;
 stage='assign only rebound and opening choices';
 await host('set_manual_roles',{assignments:{1:'wolf',2:'wolf',3:'witch',4:'seer',5:'hunter',6:'villager',7:'villager',8:'villager'}});
 await host('set_effect_card_assignments',{assignments:{6:[cardId],7:[cardId]}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate();const opening=engine(s).openingOperationsDeadline;assert(phase(s)==='opening'&&engine(s).players.every(p=>!(p.awakeningSkills||[]).length),'opening or awakening incorrect');
 assert((await player(pick(6),'set_effect_card_decision',{cardId,use:false})).decision==='skip');
 assert((await player(pick(7),'set_effect_card_decision',{cardId,use:true})).decision==='use');
 report('CHOICES_CONFIRMED',{skip:6,armed:7,awakening:0});
 await until(opening);s=await hstate();if(phase(s)==='opening')await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening not settled');
 stage='night with skipped poison and dead hunter source';
 if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 const done=new Set();
 for(let i=0;i<10;i++){s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
 assert(['wolf','witch','seer'].includes(role)&&!done.has(role),'unexpected role '+role);
 if(role==='wolf'){for(const a of [pick(1),pick(2)])assert((await player(a,'wolf_vote',{targetSeat:5})).submitted,'wolf vote failed')}
 else if(role==='witch')assert((await player(pick(3),'witch_poison',{targetSeat:6})).submitted,'poison failed');
 else assert((await player(pick(4),'seer_check',{targetSeat:1})).submitted,'seer check failed');
 done.add(role);s=await hstate();e=engine(s);if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)});
 }
 assert(done.size===3&&engine(s).nightComplete,'night incomplete');
 stage='resolve and immediately fire during genuine 10 second hunter window';
 await api('resolve',{roomCode:code,hostToken});s=await hstate();assert(phase(s)==='hunter','hunter phase absent');
 const intro=Number(engine(s).hunterIntroDeadline),deadline=Number(engine(s).hunterTurnDeadline);assert(intro>0&&deadline-intro===10000,'hunter timer wrong');
 const t=Date.now();report('HUNTER_WINDOW',{introRemainingMs:Math.max(0,intro-t),windowRemainingMs:deadline-t});
 if(intro>Date.now())await sleep(intro-Date.now()+60);
 // Never do a second state fetch before shooting; deadline must not be extended.
 const shot=await pday(pick(5),'hunter_shot',{targetSeat:7});assert(shot.ok,'hunter shot failed');
 stage='verify both no-reflection paths';
 s=await hstate();assert(phase(s)==='day','hunter did not resume day');
 await verify(pick(6),{alive:false,owned:1,count:0});await verify(pick(7),{alive:false,owned:1,count:0});
 const usage=(s.hostState?.usageRecords||[]).filter(x=>x.payload?.cardCode==='FANTAN'&&x.payload?.effect==='rebound');assert(usage.length===0,'non-trigger conditions billed as successful');
 report('GAME_PASS',{roomCode:code,skippedNotRebounded:true,deadSourceNotRebounded:true,uses:usage.length});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
