// Authorized integration test. One new isolated room, thirteen normal player sessions.
// No DB writes outside the game's existing public functions; no tokens written to logs.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const src=fs.readFileSync('crossborder-v1/host.html','utf8');
const cfg=src.match(/const\s+URL\s*=\s*['"]([^'"]+)['"]\s*,\s*KEY\s*=\s*['"]([^'"]+)['"]/);
assert(cfg,'could not locate existing front-end config');
const [_,url,key]=cfg;
const sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
const N=13,roles={wolf:2,seer:1,witch:1,hunter:0,villager:9};
const metrics={voteConflicts:0,heartbeatFailures:0};
let code='',hostToken='',actors=[],stage='create room';
const report=(s,o={})=>console.log('GAME_QA',s,JSON.stringify(o));
async function api(fn,body){
 const endpoint='acho-werewolf-'+fn+(['host','day','resolve'].includes(fn)?'-test':'');
 const max=body.action==='submit_vote'?8:4;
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
 stage='join thirteen real players';
 for(let i=1;i<=N;i++){
  const label='十三人实测'+i;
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
 const wolves=actors.filter(a=>a.role==='wolf'),witch=actors.find(a=>a.role==='witch'),seer=actors.find(a=>a.role==='seer'),villagers=actors.filter(a=>a.role==='villager');
 assert(wolves.length===2&&witch&&seer&&villagers.length===9,'incorrect role distribution');
 const poisonedWolf=wolves[0],remainingWolf=wolves[1],victim=villagers[0];
 stage='normal 60-second opening countdown';
 const openingDeadline=engine(s).openingOperationsDeadline||s.publicState?.openingOperationsDeadline;
 await until(openingDeadline);
 await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening did not enter night');
 report('OPENING_COMPLETE',{phase:phase(s),normalCountdown:true});
 stage='night actions';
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
   for(const a of wolves){const v=await player(a,'wolf_vote',{targetSeat:victim.seat});assert(v.ok&&v.submitted,'wolf selection not accepted');report('WOLF_ATTACK',{seat:a.seat,target:victim.seat,submitted:true});}
  }else if(r==='witch'){
   const v=await player(witch,'witch_poison',{targetSeat:poisonedWolf.seat});assert(v.ok&&v.submitted,'witch poison not accepted');
   report('WITCH_POISON',{seat:witch.seat,target:poisonedWolf.seat,submitted:true});
  }else{
   const v=await player(seer,'seer_check',{targetSeat:remainingWolf.seat});assert(v.ok&&v.submitted,'seer check not accepted');
   report('SEER_CHECK',{seat:seer.seat,target:remainingWolf.seat,submitted:true});
  }
  done.add(r);
  s=await hstate();e=engine(s);
  const actual=(e.actions||[]).filter(a=>a.type===({wolf:'wolf_vote',witch:'witch_poison',seer:'seer_check'}[r]));assert(actual.length===(r==='wolf'?2:1),'host did not record all '+r+' actions');
  // This is the same host action the auto-flow UI sends once a role has submitted.
  if(!e.nightComplete&&e.activeRole===r)await host('next_night_role',{expectedStep:Number(e.nightStep)});
 }
 assert(done.size===3,'not all three real night actions submitted');
 s=await hstate();assert(engine(s).nightComplete,'night actions not complete');
 await api('resolve',{roomCode:code,hostToken});s=await hstate();
 assert(phase(s)==='day','night resolution did not reach day');
 const aliveActors=actors.filter(a=>engine(s).players.find(p=>Number(p.seat)===a.seat)?.alive!==false);
 assert(aliveActors.length===11&&!aliveActors.some(a=>a.seat===victim.seat||a.seat===poisonedWolf.seat),'night elimination result mismatch');
 report('NIGHT_RESOLVED',{phase:phase(s),alive:aliveActors.length,eliminated:[victim.seat,poisonedWolf.seat],actions:4,nightHistory:(engine(s).nightHistory||[]).length});

 stage='day speaking flow';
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
  report('SPEECH_COMPLETE',{seat:a.seat,source,nextSeat:now?.currentSeat||null,nextStage:now?.stage||null});
 }
 s=await hstate();assert(['speech_complete','discussion','voting'].includes(engine(s).dayFlow?.stage)||phase(s)==='voting','speaking not complete');
 stage='public discussion';
 if(engine(s).dayFlow?.stage==='speech_complete'){await host('start_day_discussion');s=await hstate()}
 const flow=engine(s).dayFlow;
 if(flow?.stage==='discussion'){
  report('DISCUSSION_STARTED',{durationSeconds:Math.round((flow.deadline-Date.now())/1000)});
  await until(flow.deadline);
  s=await hstate();
  let auto=phase(s)==='voting';
  if(!auto&&engine(s).dayFlow?.stage==='discussion'){
   try{await host('day_flow_tick')}catch(e){if(!/day_flow_not_active|day_flow_stage_invalid|day_flow_not_expired/.test(e.message))throw e}
   s=await hstate();
  }
  report('DISCUSSION_COMPLETE',{auto,phase:phase(s)});
 }
 assert(phase(s)==='voting','voting did not open');
 const votingDeadline=engine(s).dayFlow?.deadline;
 report('VOTING_OPEN',{eligible:aliveActors.length,remainingMs:Math.max(0,Number(votingDeadline)-Date.now())});
 stage='submit eleven real votes';
 const voteStart=Date.now();
 const voteResults=await Promise.allSettled(aliveActors.map(async(a,index)=>{
  await sleep(index*115);
  const target=a.seat===remainingWolf.seat?villagers[1].seat:remainingWolf.seat;
  const v=await pday(a,'submit_vote',{kind:'vote',targetSeat:target});assert(v.ok&&v.submitted,'vote not accepted');
  report('PLAYER_VOTE',{seat:a.seat,target,submitted:true});
 }));
 const failed=voteResults.map((v,index)=>v.status==='rejected'?{seat:aliveActors[index].seat,error:String(v.reason?.message).slice(0,180)}:null).filter(Boolean);
 const accepted=voteResults.filter(v=>v.status==='fulfilled').length;
 report('VOTE_METRICS',{eligible:aliveActors.length,accepted,failed,conflictRetries:metrics.voteConflicts,elapsedMs:Date.now()-voteStart});
 s=await hstate();
 if(phase(s)==='voting'&&accepted<aliveActors.length){await until(votingDeadline);s=await hstate()}
 stage='resolve vote and winner';
 // If the live backend already resolved, inspect its history rather than sending a duplicate resolution.
 if(phase(s)==='voting'){
  try{await day('resolve_vote')}catch(e){if(!/not_voting_phase/.test(e.message))throw e}
 }
 s=await hstate();const final=engine(s),pub=s.publicState||{};
 const history=final.dayVoteHistory||[],last=history[history.length-1]||{};
 const recorded=(last.votes||[]).filter(v=>!v.abstain&&v.target).length;
 report('SETTLEMENT_RECORDED',{status:pub.status||final.status,phase:phase(s),winner:pub.winner||final.winner||null,votes:recorded,eligible:aliveActors.length,eliminated:(last.eliminated||[]).map(p=>p.seat)});
 assert(pub.status==='ended'||final.status==='ended','game did not end');
 assert(wolves.every(w=>final.players.find(a=>Number(a.seat)===w.seat)?.alive===false),'wolves not eliminated');
 assert(pub.winner||final.winner,'missing winner');
 report('GAME_COMPLETE',{roomCode:code,winner:pub.winner||final.winner,round:final.round,realPlayers:N,votes:recorded,acceptedVotes:accepted,eligibleVotes:aliveActors.length,missingVotes:failed,nightActions:4,speeches:spoken,nightHistory:(final.nightHistory||[]).length,dayVoteHistory:history.length,bots:0,awakening:0,effects:0,metrics});
 if(recorded<aliveActors.length)process.exitCode=1;
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).slice(0,350)});process.exitCode=1});
