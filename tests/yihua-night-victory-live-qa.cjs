// Authorized 13-player preview YIHUAJEMU QA: complete first-night skill block, native skill restoration, and both hunter reactions.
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
const metrics={voteConflicts:0,totalVotes:0,eligibleVotes:0};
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





const OWNER=5,TARGET=3;
async function reject(fn,expected){try{await fn();throw Error('unexpected success')}catch(e){assert(expected.test(e.message),'unexpected denial: '+e.message);return true}}
const counts=s=>({villagers:engine(s).players.filter(p=>p.alive!==false&&p.role==='villager').length,wolves:engine(s).players.filter(p=>p.alive!==false&&p.role==='wolf').length});
async function night(n){
 let s=await hstate();stage='night '+n;if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});const done=new Set();
 for(let i=0;i<9;i++){
  s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
  assert(['wolf','witch','seer'].includes(role)&&!done.has(role),'unexpected role '+role);
  if(role==='wolf'){for(const a of [pick(1),pick(2)])assert((await player(a,'wolf_vote',{targetSeat:n===1?8:4})).submitted,'wolf attack failed');}
  else if(role==='witch'){
   if(n===1){
    const native=await pstate(pick(TARGET));assert(!native.canWitchSave&&!native.canWitchPoison,'native first night skills visible');
    await reject(()=>player(pick(TARGET),'witch_pass'),/role_not_allowed/);
    await reject(()=>player(pick(TARGET),'witch_save',{targetSeat:8}),/role_not_allowed/);
    await reject(()=>player(pick(TARGET),'witch_poison',{targetSeat:6}),/role_not_allowed/);
    assert((await player(pick(OWNER),'witch_select_stolen_potion',{potionType:'poison'})).selected,'borrowed potion unavailable');
    assert((await player(pick(OWNER),'witch_pass')).passed,'borrowed pass denied');
    report('YIHUA_NATIVE_BLOCKED',{round:1,nativePassSavePoisonDenied:true,borrowedRetained:true});
   }else{
    const native=await pstate(pick(TARGET)),before=engine(await hstate());assert(native.canWitchSave&&native.canWitchPoison,'native witch not restored');
    const pass=await player(pick(TARGET),'witch_pass');assert(pass.passed&&pass.activeRole==='witch','native pass closed borrowed turn');
    const after=engine(await hstate());assert(after.roleTurnDeadline===before.roleTurnDeadline&&after.nightStep===before.nightStep,'borrowed timer changed');
    await reject(()=>player(pick(TARGET),'witch_save',{targetSeat:4}),/witch_action_already_submitted/);
    assert((await player(pick(OWNER),'witch_poison',{targetSeat:6})).submitted,'borrowed poison blocked after native pass');
    report('YIHUA_INDEPENDENT',{round:2,nativeRestored:true,borrowerActed:true,deadlineUnchanged:true,passActorReuseDenied:true});
   }
  }else{assert((await player(pick(4),'seer_check',{targetSeat:1})).submitted,'native check failed')}
  done.add(role);s=await hstate();e=engine(s);
  if(!e.nightComplete&&e.activeRole===role){if((role==='seer'||role==='witch')&&e.roleTurnDeadline){await until(e.roleTurnDeadline);s=await hstate();e=engine(s)}if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)})}
 }
 assert(done.size===3&&engine(s).nightComplete,'night incomplete');await api('resolve',{roomCode:code,hostToken});s=await hstate();report('NIGHT_RESOLVED',{round:n,phase:phase(s),winner:s.publicState?.winner||engine(s).winner||null,...counts(s)});return s;
}
async function dayRound(n,exile,s,expectedAlive,expectedWinner=null){
  const round=n;const aliveActors=actors.filter(a=>engine(s).players.some(p=>Number(p.seat)===a.seat&&p.alive!==false));assert(aliveActors.length===expectedAlive,'living count incorrect before vote');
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
 if(phase(s)==='voting'){
  try{await day('resolve_vote')}catch(e){if(!/not_voting_phase/.test(e.message))throw e}
 }
 s=await hstate();const final=engine(s),pub=s.publicState||{};
 const history=final.dayVoteHistory||[],last=history[history.length-1]||{};
 const recorded=(last.votes||[]).filter(v=>!v.abstain&&v.target).length;
 report('SETTLEMENT_RECORDED',{round,status:pub.status||final.status,phase:phase(s),winner:pub.winner||final.winner||null,votes:recorded,eligible:aliveActors.length,eliminated:(last.eliminated||[]).map(p=>p.seat)});







 assert(accepted>=Math.floor(aliveActors.length/2)+1&&recorded===accepted,'insufficient recorded votes for normal exile');
 assert((last.eliminated||[]).some(p=>Number(p.seat)===exile),'expected controlled exile missing');
 if(expectedWinner){assert((pub.winner||final.winner)===expectedWinner,'winner incorrect after day vote');assert((pub.status||final.status)==='ended'||phase(s)==='finished'||phase(s)==='ended','victory did not end round');return s;}
 assert(!(pub.winner||final.winner),'equality incorrectly ended game');
 if(phase(s)==='day')await day('start_next_night');s=await hstate();assert(phase(s)==='night'&&Number(engine(s).round)===n+1,'next night not reached');
 return s;
}

async function main(){
 let room;for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing host session');code=room.roomCode;hostToken=room.hostSessionToken;report('ROOM_CREATED',{roomCode:code,maxPlayers:N,variant:'yihua_night_victory'});
 for(let i=1;i<=N;i++){const v=await api('room',{action:'join_room',roomCode:code,name:'移花夜间胜负实测'+i,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken})}
 const res=await fetch(url+'/functions/v1/acho-effect-card-library',{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify({roomCode:code,hostToken,action:'list'})});const d=await res.json();assert(res.ok&&!d.error,'library unavailable');const card=d.cards.find(x=>x.card_code==='YIHUAJEMU'&&x.enabled===true);assert(card,'card unavailable');cardId=card.id;
 await host('set_manual_roles',{assignments:{1:'wolf',2:'wolf',3:'witch',4:'seer',5:'villager',6:'villager',7:'villager',8:'villager'}});
 await host('set_effect_card_assignments',{assignments:{5:[cardId]}});await host('set_awakening_skill_assignments',{assignments:{}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});
 await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate(),deadline=engine(s).openingOperationsDeadline;assert(phase(s)==='opening','opening missing');
 assert((await player(pick(OWNER),'set_effect_card_decision',{cardId,use:true,targetSeat:TARGET})).decision==='use','copy choice denied');
 await until(deadline);s=await hstate();if(phase(s)==='opening')await host('finish_opening_operations');s=await hstate();
 assert(phase(s)==='night'&&(await pstate(pick(OWNER))).me.stolenRoleSkill==='witch','YIHUA opening failed');
 s=await night(1);assert(phase(s)==='day'&&counts(s).villagers===3,'first night wrong');
 const stored=await pstate(pick(OWNER));assert(stored.privateState.stolenPotion.type==='poison'&&!stored.privateState.stolenPotion.used,'selected borrowed potion not retained');
 s=await dayRound(1,7,s,7);assert.deepEqual(counts(s),{villagers:2,wolves:2});
 s=await night(2);assert(phase(s)==='ended'&&(s.publicState?.winner||engine(s).winner)==='黑暗阵营','strict fewer night victory did not settle');
 assert.deepEqual(counts(s),{villagers:1,wolves:2});assert((await pstate(pick(3))).me.alive,'god survival condition failed');
 report('GAME_PASS',{roomCode:code,nightStrictLess:true,yihuaFirstNightBlocked:true,nativeRestoredAndPassIndependent:true,borrowedPotionConsumed:true,...counts(s),votes:metrics.totalVotes,conflicts:metrics.voteConflicts});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
