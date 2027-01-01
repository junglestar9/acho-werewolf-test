// AW-006 independent tests of night elimination and daytime vote, one awakening holder and no effects.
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
const metrics={voteConflicts:0,heartbeatFailures:0,totalVotes:0,eligibleVotes:0};
let code='',hostToken='',screenToken='',browser,actors=[],stage='create room',cardId='';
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









const SKILL='AW-006',OWNER=4;let firstCheck=false;
async function reject(fn,expected){try{await fn();throw Error('unexpected success')}catch(e){assert(expected.test(e.message),'unexpected denial: '+e.message);return true}}
async function clean(){if(code&&hostToken){try{const s=await hstate();if(['in_game','waiting'].includes(s.publicState?.status))await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}code='';hostToken='';actors=[]}
async function confirm(s,pending,source){
 assert(Number(pending.seat)===OWNER&&pending.source===source,'wrong host flame prompt');
 const own=await pstate(pick(OWNER)),other=await pstate(pick(8));
 assert(own.me.alive&&other.me.alive&&!JSON.stringify(own.publicState).includes(pending.requestId)&&!JSON.stringify(other.publicState).includes(pending.requestId),'premature death or public prompt');
 await reject(()=>host('confirm_awakening_flame',{requestId:crypto.randomUUID()}),/awakening_flame_request_mismatch/);
 const v=await host('confirm_awakening_flame',{requestId:pending.requestId});
 s=await hstate();
 // Host normally resumes settlement automatically; use normal fallback only if still pending.
 if(source==='night'&&phase(s)==='night')await api('resolve',{roomCode:code,hostToken});
 else if(source==='day'&&engine(s).pendingDayDeath)await day('resume_awakening_flame',{requestId:pending.requestId});
 s=await hstate();const actor=engine(s).players.find(p=>Number(p.seat)===OWNER),history=(engine(s).awakeningFlameHistory||[]).find(x=>x.requestId===pending.requestId);
 assert(actor?.alive!==false&&engine(s).awakeningFlameUsed?.[actor.id]===true&&history?.confirmed===true&&!engine(s).pendingAwakeningFlame,'flame confirmation not recorded or player eliminated');
 const after=await pstate(pick(OWNER)),observer=await pstate(pick(8));
 assert(after.me.alive===true&&after.role==='seer'&&!JSON.stringify(after.publicState).includes('烈焰重生')&&!JSON.stringify(observer.publicState).includes('烈焰重生'),'flame death, role loss, or public disclosure');
 const leaks=(after.playerUsageRecords||[]).filter(x=>/awakening_flame_(rebirth_pending|rebirth_confirmed)/.test(String(x.event_type||'')));
 assert(!leaks.length,'holder received trigger record');
 report('FLAME_CONFIRMED',{roomCode:code,source,hostRecord:true,ownerAlive:true,nativeRolePreserved:true,private:true});
 return s;
}
async function night(n,knife){
 let s=await hstate();stage='night '+n;
 if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});const done=new Set();
 for(let i=0;i<8;i++){s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
 assert(['wolf','witch','seer'].includes(role)&&!done.has(role),'unexpected night role '+role);
 if(role==='wolf'){assert((await player(pick(1),'wolf_vote',{targetSeat:knife})).submitted,'wolf attack failed');}
 else if(role==='witch'){assert((await player(pick(3),'witch_pass')).passed,'native witch pass denied');}
 else {
   try{assert((await player(pick(4),'seer_check',{targetSeat:1})).submitted,'native check denied');if(n===1)firstCheck=true;report('NATIVE_SEER_CHECK',{round:n,submitted:true});}
   catch(err){if(n!==1||! /role_turn_expired/.test(err.message))throw err;report('FIRST_SEER_WINDOW_EXPIRED',{round:n,accepted:false});}
 }
 done.add(role);s=await hstate();e=engine(s);if(!e.nightComplete&&e.activeRole===role){if(role==='seer'&&e.roleTurnDeadline){await until(e.roleTurnDeadline);s=await hstate();e=engine(s)}if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)})}
 }
 assert(done.size===3&&engine(s).nightComplete,'night incomplete');
 return api('resolve',{roomCode:code,hostToken});
}
async function dayRound(n,exile,s,protect){
  const round=n;const aliveActors=actors.filter(a=>engine(s).players.some(p=>Number(p.seat)===a.seat&&p.alive!==false));assert(aliveActors.length>=N-1,'living count incorrect before vote');
 stage='day speaking flow round '+round;
 await host('start_day_flow');
 const spoken=[],spokenSet=new Set();
 // Backend may advance a 20s speaker automatically before the player's timeout request.
 // Observe authoritative state first; only issue the normal player fallback if still unchanged.
 for(let loop=0;loop<aliveActors.length+6;loop++){
  s=await hstate();const f=engine(s).dayFlow;
  if(f?.stage!=='speech')break;
  assert(f.currentSeat,'speaker missing');
  const a=pick(f.currentSeat);if(!spokenSet.has(a.seat)){spoken.push(a.seat);spokenSet.add(a.seat)}
  await until(f.deadline);
  let latest=await hstate(),now=engine(latest).dayFlow;
  let source='server';
  if(now?.stage==='speech'&&Number(now.currentSeat)===a.seat){
   try{await pday(a,'speech_timeout');source='player_timeout_fallback'}catch(err){if(!/not_your_speech_turn|speech_not_active|speech_not_expired/.test(err.message))throw err;source='server_race';}
   latest=await hstate();now=engine(latest).dayFlow;
  }
  if(now?.stage==='speech'&&Number(now.currentSeat)===a.seat){await sleep(500);continue}
  report('SPEECH_COMPLETE',{round,seat:a.seat,source,nextSeat:now?.currentSeat||null,nextStage:now?.stage||null});
 }
 s=await hstate();assert(['speech_complete','discussion','voting'].includes(engine(s).dayFlow?.stage)||phase(s)==='voting','speaking not complete');
 stage='public discussion round '+round;
 if(engine(s).dayFlow?.stage==='speech_complete'){await host('start_day_discussion');s=await hstate()}
 const flow=engine(s).dayFlow;
 if(flow?.stage==='discussion'){
  report('DISCUSSION_STARTED',{round,durationSeconds:Math.round((flow.deadline-Date.now())/1000)});
  await until(flow.deadline);
  s=await hstate();
  let auto=phase(s)==='voting';
  if(!auto&&engine(s).dayFlow?.stage==='discussion'){
   try{await host('day_flow_tick')}catch(e){if(!/day_flow_not_active|day_flow_stage_invalid|day_flow_not_expired/.test(e.message))throw e}
   s=await hstate();
  }
  report('DISCUSSION_COMPLETE',{round,auto,phase:phase(s)});
 }
 assert(phase(s)==='voting','voting did not open');
 const votingDeadline=engine(s).dayFlow?.deadline;
 report('VOTING_OPEN',{round,eligible:aliveActors.length,remainingMs:Math.max(0,Number(votingDeadline)-Date.now())});
 stage='submit simultaneous real votes round '+round;
 const voteStart=Date.now(),priorConflicts=metrics.voteConflicts;
 // The real player token and atomic vote endpoint are unchanged. Avoid an unnecessary
 // concurrent state read just before voting; the host has confirmed this ballot's public phase.
 const voteResults=await Promise.allSettled(aliveActors.map(async(a,index)=>{
  await sleep(index*15);const target=a.seat===exile?2:exile;
  const v=await pday(a,'submit_vote',{kind:'vote',round,targetSeat:target});assert(v.ok&&v.submitted,'vote not confirmed');
  report('PLAYER_VOTE',{round,seat:a.seat,target,submitted:true,actualPlayerAPI:true});return v;
 }));
 const failed=voteResults.map((v,index)=>v.status==='rejected'?{seat:aliveActors[index].seat,error:String(v.reason?.message).slice(0,180)}:null).filter(Boolean);
 const accepted=voteResults.filter(v=>v.status==='fulfilled').length;
 const ballot={round,eligible:aliveActors.length,accepted,failed,conflictRetries:metrics.voteConflicts-priorConflicts,elapsedMs:Date.now()-voteStart,actualPlayerAPI:true};
 metrics.totalVotes+=accepted;metrics.eligibleVotes+=aliveActors.length;report('VOTE_METRICS',ballot);
 s=await hstate();
 if(phase(s)==='voting'&&accepted<aliveActors.length){await until(votingDeadline);s=await hstate()}
 stage='resolve vote round '+round;
 // If the live backend already resolved, inspect its history rather than sending a duplicate resolution.
 if(phase(s)==='voting'&&!engine(s).pendingAwakeningFlame){
  try{await day('resolve_vote')}catch(e){if(!/not_voting_phase|awakening_flame_pending/.test(e.message))throw e}
 }
 s=await hstate();const final=engine(s),pub=s.publicState||{};
 const history=final.dayVoteHistory||[],last=history[history.length-1]||{};
 const recorded=(last.votes||[]).filter(v=>!v.abstain&&v.target).length;
 report('SETTLEMENT_RECORDED',{round,status:pub.status||final.status,phase:phase(s),winner:pub.winner||final.winner||null,votes:recorded,eligible:aliveActors.length,eliminated:(last.eliminated||[]).map(p=>p.seat)});







 assert(accepted>=Math.floor(aliveActors.length/2)+1&&recorded===accepted,'insufficient recorded votes for normal exile');
 if(protect){
  const pending=engine(s).pendingAwakeningFlame;assert(pending?.requestId&&Number(pending.seat)===OWNER,'day vote did not trigger flame');
  s=await confirm(s,pending,'day');
  assert((await pstate(pick(OWNER))).me.alive===true,'day vote death not prevented');
  report('DAY_FLAME_RESOLVED',{round:n,alive:true,normalVotes:accepted});
 }else assert((last.eliminated||[]).some(p=>Number(p.seat)===exile),'expected normal exile missing');
 if(phase(s)==='day')await day('start_next_night');s=await hstate();assert(phase(s)==='night'&&Number(engine(s).round)===n+1,'next night not reached');return s;
}


async function variant(source){
 let room;for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing room session');code=room.roomCode;hostToken=room.hostSessionToken;report('ROOM_CREATED',{roomCode:code,maxPlayers:N,variant:source});
 for(let i=1;i<=N;i++){const name='烈焰实测'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 stage='assign one awakening no effects';const roles={1:'wolf',2:'villager',3:'witch',4:'seer',5:'hunter',6:'villager',7:'villager',8:'villager'};
 await host('set_manual_roles',{assignments:roles});await host('set_effect_card_assignments',{assignments:{}});await host('set_awakening_skill_assignments',{assignments:{4:[SKILL]}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate();const opening=engine(s).openingOperationsDeadline;assert(phase(s)==='opening'&&engine(s).players.filter(x=>(x.awakeningSkills||[]).length).length===1&&engine(s).players.every(x=>!(x.effectCards||[]).length),'wrong assignments');
 const act=await player(pick(OWNER),'submit_opening_operation',{operationId:SKILL,choice:'启用'});assert(act.ok&&act.enabled,'activation failed');
 await until(opening);s=await hstate();if(phase(s)==='opening')await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening not settled');
 const first=await night(1,source==='night'?OWNER:7);s=await hstate();
 if(source==='night'){const pending=engine(s).pendingAwakeningFlame;assert(pending?.requestId,'night host flame prompt missing');s=await confirm(s,pending,'night');}
 else assert(phase(s)==='day'&&!engine(s).pendingAwakeningFlame,'unrelated death triggered flame');
 s=await dayRound(1,source==='night'?8:OWNER,s,source==='day');
 const again=await night(2,OWNER);s=await hstate();
 assert(!again.pendingAwakeningFlame&&!engine(s).pendingAwakeningFlame&&phase(s)==='day'&&(await pstate(pick(OWNER))).me.alive===false,'second elimination did not settle normally');
 report('GAME_PASS',{roomCode:code,awakening:SKILL,holders:1,source,hostConfirmation:true,firstDeathPrevented:true,nativeSeerAfterFlame:true,nativeSeerBeforeFlame:firstCheck,secondDeathNormal:true,mixedEffectNotTested:true,totalVotes:metrics.totalVotes,eligibleVotes:metrics.eligibleVotes});
}
(async()=>{for(const source of ['night','day']){metrics.totalVotes=0;metrics.eligibleVotes=0;firstCheck=false;try{await variant(source)}catch(e){report('VARIANT_FAILED',{stage,roomCode:code,error:String(e.message).slice(0,200)});throw e}finally{await clean()}}})().catch(e=>{process.exitCode=1});
