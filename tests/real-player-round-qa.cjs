// Authorized integration test. One new isolated room, fifteen normal player sessions.
// No DB writes outside the game's existing public functions; no tokens written to logs.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),vm=require('node:vm');
// Exact deployed voting helper from player.html, commit 42553c0b6cafc5323b048c21fa75386016c4cdd5.
const deployedVoteCode="/* PLAYER_DAY_VOTE_RETRY_BEGIN: retry only optimistic-version conflicts, preserve the vote choice. */\nlet playerDayVoteView=null;\nlet playerDayVotePending=null;\nfunction samePlayerDayBallot(a,b){\n return !!a&&!!b&&a.roomCode===b.roomCode&&a.token===b.token&&a.kind===b.kind&&a.round===b.round;\n}\nfunction setPlayerDayVoteBusy(busy,message){\n document.querySelectorAll('#player [data-day-vote],#player #dayAbstain').forEach(btn=>{btn.disabled=busy});\n if(message&&$('dayVoteSelection'))$('dayVoteSelection').textContent=message;\n}\nfunction syncPlayerDayVoteView(publicState,alive){\n const phase=String(publicState?.phase||'');\n playerDayVoteView=s.mode==='player'&&alive&&['voting','runoff'].includes(phase)?{\n  roomCode:s.code,token:s.player,round:Number(publicState?.round||0),\n  kind:phase==='runoff'?'runoff_vote':'vote',deadline:Number(publicState?.dayFlow?.deadline||0)\n }:null;\n if(samePlayerDayBallot(playerDayVotePending,playerDayVoteView))setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n}\nasync function submitPlayerDayVote(selection){\n const view=playerDayVoteView;\n if(!view||samePlayerDayBallot(playerDayVotePending,view))return;\n const request={...view,selection:selection.abstain?{abstain:true}:{targetSeat:Number(selection.targetSeat)}};\n playerDayVotePending=request;\n setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n let feedback='';\n try{\n  // Retry through the ballot window; the deadline remains the hard stop.\n  const maxAttempts=24;\n  for(let attempt=0;attempt<maxAttempts;attempt++){\n   if(playerDayVotePending!==request||!samePlayerDayBallot(request,playerDayVoteView)||s.mode!=='player'||s.code!==request.roomCode||s.player!==request.token)return;\n   const deadline=Number(playerDayVoteView.deadline||request.deadline||0);\n   if(deadline&&serverNow()>=deadline)throw Error('voting_closed');\n   try{\n    await api('day',{roomCode:request.roomCode,role:'player',token:request.token,action:'submit_vote',kind:request.kind,round:request.round,...request.selection});\n    feedback=request.selection.abstain?'已提交弃票，倒数结束前可更换':'已投给 '+request.selection.targetSeat+' 号，倒数结束前可更换';\n    return;\n   }catch(err){\n    if(err.message!=='state_conflict_retry'||attempt===maxAttempts-1)throw err;\n    const remaining=deadline?deadline-serverNow():Infinity;\n    if(remaining<=150)throw Error('voting_closed');\n    // Keep jitter to avoid synchronized requests, without burning the short vote window.\n    const backoff=60+Math.min(140,20*attempt)+Math.random()*180;\n    await new Promise(resolve=>setTimeout(resolve,Math.min(backoff,remaining-120)));\n   }\n  }\n }catch(err){\n  feedback=err.message==='voting_closed'?'投票倒数已结束，请查看最终记录':err.message==='state_conflict_retry'?'房间繁忙，投票尚未确认，请在倒数结束前重试':'投票失败：'+err.message;\n }finally{\n  if(playerDayVotePending===request){\n   playerDayVotePending=null;\n   if(samePlayerDayBallot(request,playerDayVoteView)){\n    setPlayerDayVoteBusy(false,feedback);\n    if(feedback)say(feedback);\n    await refresh().catch(()=>{});\n   }\n  }\n }\n}\n/* PLAYER_DAY_VOTE_RETRY_END */";
const src=fs.readFileSync('crossborder-v1/host.html','utf8');
const cfg=src.match(/const\s+URL\s*=\s*['"]([^'"]+)['"]\s*,\s*KEY\s*=\s*['"]([^'"]+)['"]/);
assert(cfg,'could not locate existing front-end config');
const [_,url,key]=cfg;
const sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
const N=15,roles={wolf:3,seer:1,witch:1,hunter:1,villager:9};
const metrics={voteConflicts:0,heartbeatFailures:0};
let code='',hostToken='',actors=[],stage='create room';
const report=(s,o={})=>console.log('GAME_QA',s,JSON.stringify(o));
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
async function main(){
 let room;
 for(let i=0;i<3;i++){
  code=String(crypto.randomInt(100000,1000000));
  try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}
 }
 assert(room?.roomCode&&room?.hostSessionToken,'missing room/session');
 code=room.roomCode;hostToken=room.hostSessionToken;report('ROOM_CREATED',{roomCode:code,maxPlayers:N});
 stage='join fifteen real players';
 for(let i=1;i<=N;i++){
  const label='十五人游侠实测'+i;
  const v=await api('room',{action:'join_room',roomCode:code,name:label,joinRequestId:crypto.randomBytes(16).toString('hex')});
  assert(v.playerToken&&v.me?.seat,'join failed');
  actors.push({seat:Number(v.me.seat),token:v.playerToken,name:label});
 }
 assert(new Set(actors.map(a=>a.token)).size===N,'sessions not independent');
 let s=await hstate();
 const initial=s.hostState?.players||[];
 assert(initial.length===N&&initial.every(a=>actors.some(b=>b.seat===Number(a.seat)&&b.name===a.name)&&!a.isBot),'unexpected participant');
 report('REAL_PLAYERS',{seats:actors.map(a=>a.seat),count:N,bots:0});
 stage='configure and start';
 await host('set_roles',{roles});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});
 await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});
 await host('start_game');
 s=await hstate();assert(phase(s)==='opening','opening phase missing');
 const assigned=engine(s).players||s.hostState?.players||[];
 assert(assigned.length===N,'role count');
 const privateStates=await Promise.all(actors.map(pstate));
 for(let index=0;index<actors.length;index++){const a=actors[index],ps=privateStates[index];
  const v=assigned.find(x=>Number(x.seat)===a.seat);assert(v?.role,'assigned role missing');
  a.role=v.role;assert(ps.role===v.role&&Number(ps.me?.seat)===a.seat,'private player view does not show assigned role or seat');
  assert(!(v.awakeningSkills||[]).length&&!(v.effectCards||[]).length,'unexpected skills or effect cards');
 }
 report('ROLES_CONFIRMED',{players:actors.map(({seat,role})=>({seat,role})),awakening:0,effects:0});
 const wolves=actors.filter(a=>a.role==='wolf'),witch=actors.find(a=>a.role==='witch'),seer=actors.find(a=>a.role==='seer'),hunter=actors.find(a=>a.role==='hunter'),villagers=actors.filter(a=>a.role==='villager');
 assert(wolves.length===3&&witch&&seer&&hunter&&villagers.length===9,'incorrect role distribution');
 const poisonedWolf=wolves[0];
 const ballotMetrics=[];let totalNightActions=0; const allSpeeches=[];
 stage='normal 60-second opening countdown';
 const openingDeadline=engine(s).openingOperationsDeadline||s.publicState?.openingOperationsDeadline;
 await until(openingDeadline);
 await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening did not enter night');
 report('OPENING_COMPLETE',{phase:phase(s),normalCountdown:true});
 stage='first-night wolf-only chat';
 const chatMessages=wolves.map(a=>({seat:a.seat,message:'夜枭夜间发言实测 '+a.seat}));
 const chatResults=await Promise.all(wolves.map((a,i)=>player(a,'wolf_chat_send',{message:chatMessages[i].message})));
 assert(chatResults.every(r=>r.ok&&r.message?.message),'wolf chat send failed');
 const wolfStates=await Promise.all(wolves.map(pstate));
 for(const v of wolfStates){
  assert(v.canWolfChat===true&&chatMessages.every(m=>(v.wolfChat||[]).some(x=>Number(x.seat)===m.seat&&x.message===m.message)),'wolf chat conversation incomplete');
 }
 const villageState=await pstate(villagers[0]);
 assert(villageState.canWolfChat!==true&&!(villageState.wolfChat||[]).length,'wolf chat visible to villager');
 let denied=false;try{await player(villagers[0],'wolf_chat_send',{message:'非夜枭权限验证'});}catch(e){if(e.message.includes('role_not_allowed'))denied=true;else throw e;}
 assert(denied,'non-wolf permitted to send private wolf chat');
 report('WOLF_CHAT_CONFIRMED',{phase:phase(s),senders:wolves.length,messages:chatResults.length,allWolvesReceived:true,nonWolfDenied:true});
 for(let round=1;round<=2;round++){
 stage='night actions round '+round;
 if(round===2){
  s=await hstate();
  if(phase(s)==='day')await day('start_next_night');
  s=await hstate();
  assert(phase(s)==='night'&&Number(engine(s).round)===2,'second night did not start');
  report('SECOND_NIGHT_STARTED',{round:2,alive:engine(s).players.filter(p=>p.alive!==false).length});
 }
 const livingWolves=wolves.filter(a=>engine(s).players.find(p=>Number(p.seat)===a.seat)?.alive!==false);
 const victim=round===1?villagers[0]:hunter,remainingWolf=wolves[round];
 assert(livingWolves.length===(round===1?3:1),'incorrect active wolf count');
 const nightActions=livingWolves.length+2;totalNightActions+=nightActions;
 // Opening settlement initializes step -1. The existing host UI automatically sends this normal kickoff.
 if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 const done=new Set();
 for(let i=0;i<10;i++){
  s=await hstate();let e=engine(s);
  if(e.nightComplete)break;
  assert(phase(s)==='night','night phase changed before all actions');
  let r=e.activeRole;
  if(e.pendingRole){
   r=e.pendingRole;
   await until(e.roleIntroDeadline);
   await host('role_intro_timeout');
  }
  assert(['wolf','witch','seer'].includes(r),'unexpected night role '+r);
  assert(!done.has(r),'role repeated');
  if(r==='wolf'){
   for(const a of livingWolves){const v=await player(a,'wolf_vote',{targetSeat:victim.seat});assert(v.ok&&v.submitted,'wolf selection not accepted');report('WOLF_ATTACK',{round,seat:a.seat,target:victim.seat,submitted:true});}
  }else if(r==='witch'){
   if(round===1){
    const v=await player(witch,'witch_poison',{targetSeat:poisonedWolf.seat});assert(v.ok&&v.submitted,'witch poison not accepted');
    report('WITCH_POISON',{round,seat:witch.seat,target:poisonedWolf.seat,submitted:true});
   }else{
    const v=await player(witch,'witch_pass');assert(v.ok&&v.passed,'witch pass not accepted');
    report('WITCH_PASS',{round,seat:witch.seat,submitted:true});
   }
  }else{
   const v=await player(seer,'seer_check',{targetSeat:remainingWolf.seat});assert(v.ok&&v.submitted,'seer check not accepted');
   report('SEER_CHECK',{round,seat:seer.seat,target:remainingWolf.seat,submitted:true});
  }
  done.add(r);
  s=await hstate();e=engine(s);
  const actual=(e.actions||[]).filter(a=>a.type===({wolf:'wolf_vote',witch:round===1?'witch_poison':'witch_pass',seer:'seer_check'}[r]));assert(actual.length===(r==='wolf'?livingWolves.length:1),'host did not record all '+r+' actions');
  // This is the same host action the auto-flow UI sends once a role has submitted.
  if(!e.nightComplete&&e.activeRole===r)await host('next_night_role',{expectedStep:Number(e.nightStep)});
 }
 assert(done.size===3,'not all three real night actions submitted');
 s=await hstate();assert(engine(s).nightComplete,'night actions not complete');
 await api('resolve',{roomCode:code,hostToken});s=await hstate();
 const aliveActors=actors.filter(a=>engine(s).players.find(p=>Number(p.seat)===a.seat)?.alive!==false);
 if(round===2){
  stage='verify persisted exile and hunter retaliation';
  assert(phase(s)==='hunter','hunter phase did not open');
  assert(aliveActors.length===11&&!aliveActors.some(a=>a.seat===hunter.seat||a.seat===wolves[1].seat),'night survival count or exiled wolf state mismatch');
  const exiledState=await pstate(wolves[1]),hunterState=await pstate(hunter);
  assert(exiledState.me?.alive===false&&hunterState.me?.alive===false,'player table death state mismatch');
  assert(Number(engine(s).pendingHunters?.[0])===hunter.seat,'wrong hunter turn');
  report('NIGHT_RESOLVED',{round,phase:phase(s),alive:aliveActors.length,eliminated:[hunter.seat],actions:nightActions,nightHistory:(engine(s).nightHistory||[]).length,previousExileStillDead:true});
  await until(engine(s).hunterIntroDeadline);
  const hp=await pstate(hunter);assert(hp.canHunterShot===true,'eligible hunter cannot shoot after intro');
  const result=await pday(hunter,'hunter_shot',{targetSeat:remainingWolf.seat});assert(result.ok,'hunter shot failed');
  s=await hstate();const final=engine(s),pub=s.publicState||{};
  const endWolf=await pstate(remainingWolf);assert(endWolf.me?.alive===false,'hunter victim not persisted');
  assert(final.players.filter(p=>p.alive!==false).length===10&&wolves.every(w=>final.players.find(p=>Number(p.seat)===w.seat)?.alive===false),'hunter shot or prior elimination incorrect');
  assert(pub.status==='ended'||final.status==='ended','hunter shot did not settle game');
  assert(pub.winner||final.winner,'winner missing');
  report('HUNTER_SHOT',{hunterSeat:hunter.seat,targetSeat:remainingWolf.seat,confirmed:true,previousExileStillDead:true,winner:pub.winner||final.winner});
  report('GAME_COMPLETE',{roomCode:code,winner:pub.winner||final.winner,round:final.round,realPlayers:N,ballots:ballotMetrics,totalVotes:ballotMetrics.reduce((n,v)=>n+v.recorded,0),totalEligible:ballotMetrics.reduce((n,v)=>n+v.eligible,0),nightActions:totalNightActions,speeches:allSpeeches,nightHistory:(final.nightHistory||[]).length,dayVoteHistory:(final.dayVoteHistory||[]).length,hunterHistory:(final.hunterHistory||[]).length,wolfChatConfirmed:true,previousExileStillDead:true,bots:0,awakening:0,effects:0,metrics});
  break;
 }
 assert(phase(s)==='day','night resolution did not reach day');
 assert(aliveActors.length===13&&!aliveActors.some(a=>a.seat===victim.seat||a.seat===poisonedWolf.seat),'night elimination result mismatch');
 report('NIGHT_RESOLVED',{round,phase:phase(s),alive:aliveActors.length,eliminated:[victim.seat,poisonedWolf.seat],actions:nightActions,nightHistory:(engine(s).nightHistory||[]).length});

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
 const voteResults=await Promise.allSettled(aliveActors.map(async(a,index)=>{
  // Each voter has an independent copy of the deployed browser handler.
  // DOM nodes are minimal test doubles; all day API requests are real, without harness retries.
  const ps=await pstate(a);
  const pub=ps.publicState;
  assert(pub?.phase==='voting','player cannot see voting phase');
  assert(Number(pub.dayFlow?.deadline)>0,'player cannot see voting deadline');
  const label={textContent:''},buttons=[{disabled:false},{disabled:false}];
  let submitted=false,attempts=0,conflicts=0,busyObserved=false;
  const context=vm.createContext({
   s:{mode:'player',code,player:a.token},serverNow:()=>Date.now(),
   document:{querySelectorAll:()=>buttons},$:()=>label,say:()=>{},
   refresh:async()=>{},setTimeout,
   api:async(fn,body)=>{
    attempts++;assert(fn==='day'&&body.token===a.token&&body.roomCode===code,'invalid vote session');
    assert(buttons.every(b=>b.disabled),'vote controls not locked');busyObserved=true;
    try{const v=await api(fn,body,true);assert(v.ok&&v.submitted,'vote not accepted');submitted=true;return v;}
    catch(e){if(e.message.endsWith('state_conflict_retry')){conflicts++;metrics.voteConflicts++;throw Error('state_conflict_retry')}throw e;}
   }
  });
  vm.runInContext(deployedVoteCode,context);
  vm.runInContext('syncPlayerDayVoteView',context)(pub,true);
  await sleep(index*15);
  const target=a.seat===remainingWolf.seat?villagers[2].seat:remainingWolf.seat;
  await vm.runInContext('submitPlayerDayVote',context)({targetSeat:target});
  assert(submitted,'deployed vote handler did not obtain confirmation: '+label.textContent);
  assert(busyObserved&&buttons.every(b=>!b.disabled),'vote controls did not unlock');
  assert(label.textContent.includes('已投给 '+target+' 号'),'confirmation not visible');
  report('PLAYER_VOTE',{round,seat:a.seat,target,submitted:true,attempts,conflicts,clientHandler:true});
 }));
 const failed=voteResults.map((v,index)=>v.status==='rejected'?{seat:aliveActors[index].seat,error:String(v.reason?.message).slice(0,180)}:null).filter(Boolean);
 const accepted=voteResults.filter(v=>v.status==='fulfilled').length;
 const ballot={round,eligible:aliveActors.length,accepted,failed,conflictRetries:metrics.voteConflicts-priorConflicts,elapsedMs:Date.now()-voteStart,clientHandler:true};
 report('VOTE_METRICS',ballot);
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
 ballotMetrics.push({...ballot,recorded});allSpeeches.push({round,seats:spoken});
 assert((last.eliminated||[]).some(p=>Number(p.seat)===remainingWolf.seat),'expected wolf not eliminated');
 if(recorded<aliveActors.length||accepted<aliveActors.length||metrics.voteConflicts!==0)process.exitCode=1;
 if(round===1){
  assert(pub.status!=='ended'&&final.status!=='ended','game unexpectedly ended with another wolf alive');
  assert(phase(s)==='day'||phase(s)==='night','first vote did not settle');
  const eliminatedPlayer=await pstate(remainingWolf);
  assert(eliminatedPlayer.me?.alive===false&&final.players.find(p=>Number(p.seat)===remainingWolf.seat)?.alive===false,'exile was not persisted to both player and game state');
  report('EXILE_PERSISTED',{round,seat:remainingWolf.seat,engineAlive:false,playerAlive:false});
  continue;
 }
 assert(pub.status==='ended'||final.status==='ended','game did not end');
 assert(wolves.every(w=>final.players.find(a=>Number(a.seat)===w.seat)?.alive===false),'wolves not eliminated');
 assert(pub.winner||final.winner,'missing winner');
 report('GAME_COMPLETE',{roomCode:code,winner:pub.winner||final.winner,round:final.round,realPlayers:N,ballots:ballotMetrics,totalVotes:ballotMetrics.reduce((n,v)=>n+v.recorded,0),totalEligible:ballotMetrics.reduce((n,v)=>n+v.eligible,0),nightActions:totalNightActions,speeches:allSpeeches,nightHistory:(final.nightHistory||[]).length,dayVoteHistory:history.length,bots:0,awakening:0,effects:0,metrics});
 }
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).slice(0,350)});process.exitCode=1});
