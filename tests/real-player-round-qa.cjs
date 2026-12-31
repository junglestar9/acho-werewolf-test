// Authorized integration test. One new isolated room, five normal player sessions.
// No DB writes outside the game's existing public functions; no tokens written to logs.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const src=fs.readFileSync('crossborder-v1/host.html','utf8');
const cfg=src.match(/const\s+URL\s*=\s*['"]([^'"]+)['"]\s*,\s*KEY\s*=\s*['"]([^'"]+)['"]/);
assert(cfg,'could not locate existing front-end config');
const [_,url,key]=cfg;
const sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
const roles={wolf:1,seer:1,witch:1,hunter:0,villager:2};
let code='',hostToken='',actors=[],stage='create room';
const report=(s,o={})=>console.log('GAME_QA',s,JSON.stringify(o));
async function api(fn,body){
 const endpoint='acho-werewolf-'+fn+(['host','day','resolve'].includes(fn)?'-test':'');
 for(let n=0;n<4;n++){
  const r=await fetch(url+'/functions/v1/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify(body),signal:AbortSignal.timeout(18000)});
  let d;try{d=await r.json()}catch{throw Error(endpoint+' non-JSON HTTP '+r.status)}
  if(r.ok&&!d.error)return d;
  if(d.error==='state_conflict_retry'&&n<3){await sleep(150+150*n);continue}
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
  await sleep(Math.min(remain,10000));
  if(Date.now()<Number(deadline)-1000)await Promise.all([hstate(),...actors.map(pstate)]);
 }
}
async function main(){
 let room;
 for(let i=0;i<3;i++){
  code=String(crypto.randomInt(100000,1000000));
  try{room=await api('room',{action:'create_room',maxPlayers:5,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}
 }
 assert(room?.roomCode&&room?.hostSessionToken,'missing room/session');
 code=room.roomCode;hostToken=room.hostSessionToken;report('ROOM_CREATED',{roomCode:code,maxPlayers:5});
 stage='join five real players';
 for(let i=1;i<=5;i++){
  const label='自动实测'+i;
  const v=await api('room',{action:'join_room',roomCode:code,name:label,joinRequestId:crypto.randomBytes(16).toString('hex')});
  assert(v.playerToken&&v.me?.seat,'join failed');
  actors.push({seat:Number(v.me.seat),token:v.playerToken,name:label});
 }
 assert(new Set(actors.map(a=>a.token)).size===5,'sessions not independent');
 let s=await hstate();
 const initial=s.hostState?.players||[];
 assert(initial.length===5&&initial.every(a=>actors.some(b=>b.seat===Number(a.seat)&&b.name===a.name)&&!a.isBot),'unexpected participant');
 report('REAL_PLAYERS',{seats:actors.map(a=>a.seat),count:5,bots:0});
 stage='configure and start';
 await host('set_roles',{roles});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});
 await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});
 await host('start_game');
 s=await hstate();assert(phase(s)==='opening','opening phase missing');
 const assigned=engine(s).players||s.hostState?.players||[];
 assert(assigned.length===5,'role count');
 for(const a of actors){
  const ps=await pstate(a);
  const v=assigned.find(x=>Number(x.seat)===a.seat);assert(v?.role,'assigned role missing');
  a.role=v.role;assert(ps.role===v.role&&Number(ps.me?.seat)===a.seat,'private player view does not show assigned role or seat');
  assert(!(v.awakeningSkills||[]).length&&!(v.effectCards||[]).length,'unexpected skills or effect cards');
 }
 report('ROLES_CONFIRMED',{players:actors.map(({seat,role})=>({seat,role})),awakening:0,effects:0});
 const wolf=actors.find(a=>a.role==='wolf'),witch=actors.find(a=>a.role==='witch'),seer=actors.find(a=>a.role==='seer'),villagers=actors.filter(a=>a.role==='villager');
 assert(wolf&&witch&&seer&&villagers.length===2,'incorrect role distribution');
 stage='normal 60-second opening countdown';
 const openingDeadline=engine(s).openingOperationsDeadline||s.publicState?.openingOperationsDeadline;
 await until(openingDeadline);
 await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening did not enter night');
 report('OPENING_COMPLETE',{phase:phase(s),normalCountdown:true});
 stage='night actions';
 const done=new Set();
 for(let i=0;i<10;i++){
  s=await hstate();let e=engine(s);
  if(e.nightComplete)break;
  assert(phase(s)==='night','night phase changed before all actions');
  if(e.pendingRole){
   await until(e.roleIntroDeadline);
   await host('role_intro_timeout');
   s=await hstate();e=engine(s);
  }
  const r=e.activeRole;
  assert(['wolf','witch','seer'].includes(r),'unexpected night role '+r);
  assert(!done.has(r),'role repeated');
  if(r==='wolf'){
   const v=await player(wolf,'wolf_vote',{targetSeat:villagers[0].seat});assert(v.ok&&v.submitted,'wolf selection not accepted');
   report('WOLF_ATTACK',{seat:wolf.seat,target:villagers[0].seat,submitted:true});
  }else if(r==='witch'){
   const v=await player(witch,'witch_save',{targetSeat:villagers[0].seat});assert(v.ok&&v.submitted,'witch save not accepted');
   report('WITCH_SAVE',{seat:witch.seat,target:villagers[0].seat,submitted:true});
  }else{
   const v=await player(seer,'seer_check',{targetSeat:wolf.seat});assert(v.ok&&v.submitted,'seer check not accepted');
   report('SEER_CHECK',{seat:seer.seat,target:wolf.seat,submitted:true});
  }
  done.add(r);
  s=await hstate();e=engine(s);
  assert((e.actions||[]).some(a=>a.type===({wolf:'wolf_vote',witch:'witch_save',seer:'seer_check'}[r])),'host did not record '+r+' action');
  // This is the same host action the auto-flow UI sends once a role has submitted.
  if(!e.nightComplete&&e.activeRole===r)await host('next_night_role',{expectedStep:Number(e.nightStep)});
 }
 assert(done.size===3,'not all three real night actions submitted');
 s=await hstate();assert(engine(s).nightComplete,'night actions not complete');
 await api('resolve',{roomCode:code,hostToken});s=await hstate();
 assert(phase(s)==='day','night resolution did not reach day');assert(engine(s).players.filter(p=>p.alive!==false).length===5,'healed villager not alive');
 report('NIGHT_RESOLVED',{phase:phase(s),alive:5,actions:done.size,nightHistory:(engine(s).nightHistory||[]).length});
 stage='day speaking flow';
 await host('start_day_flow');
 const spoken=[];
 // Follow the normal 20-second speaking timers. Host rotates after each speaker finishes.
 for(let i=0;i<5;i++){
  s=await hstate();const f=engine(s).dayFlow;
  assert(f?.stage==='speech'&&f.currentSeat,'speaker missing');
  const a=pick(f.currentSeat);spoken.push(a.seat);await until(f.deadline);
  await host('next_day_speaker');
  report('SPEECH_COMPLETE',{seat:a.seat});
 }
 s=await hstate();assert(engine(s).dayFlow?.stage==='speech_complete','speaking not complete');
 stage='public discussion';
 await host('start_day_discussion');s=await hstate();const flow=engine(s).dayFlow;assert(flow?.stage==='discussion','discussion missing');
 report('DISCUSSION_STARTED',{durationSeconds:Math.round((flow.deadline-Date.now())/1000)});
 await until(flow.deadline);
 await host('start_day_voting');s=await hstate();assert(phase(s)==='voting','voting did not open');
 report('VOTING_OPEN',{eligible:5});
 stage='submit five real votes';
 for(const a of actors){
  const target=a.seat===wolf.seat?villagers[0].seat:wolf.seat;
  const v=await pday(a,'submit_vote',{kind:'vote',targetSeat:target});assert(v.ok&&v.submitted,'vote not accepted');
  report('PLAYER_VOTE',{seat:a.seat,target,submitted:true});
 }
 s=await hstate();const votes=(engine(s).actions||[]).filter(x=>x.kind==='vote');assert(new Set(votes.map(x=>x.playerId)).size===5,'not all real votes recorded');
 stage='resolve vote and winner';
 await day('resolve_vote');s=await hstate();const final=engine(s),pub=s.publicState||{};
 assert(pub.status==='ended'||final.status==='ended','game did not end');
 assert(final.players.find(a=>a.seat===wolf.seat)?.alive===false,'wolf not eliminated');
 assert(pub.winner||final.winner,'missing winner');
 const history=final.dayVoteHistory||[];
 report('GAME_COMPLETE',{roomCode:code,winner:pub.winner||final.winner,round:final.round,realPlayers:5,votes:5,nightActions:3,speeches:spoken,nightHistory:(final.nightHistory||[]).length,dayVoteHistory:history.length,bots:0,awakening:0,effects:0});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).slice(0,350)});process.exitCode=1});
