// AW-005 real independent sessions; one awakening holder, one random target, no other effects.
// No DB writes outside the game's existing public functions; no tokens written to logs.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),vm=require('node:vm');
// Exact deployed voting helper from player.html, commit 42553c0b6cafc5323b048c21fa75386016c4cdd5.
const deployedVoteCode="/* PLAYER_DAY_VOTE_RETRY_BEGIN: retry only optimistic-version conflicts, preserve the vote choice. */\nlet playerDayVoteView=null;\nlet playerDayVotePending=null;\nfunction samePlayerDayBallot(a,b){\n return !!a&&!!b&&a.roomCode===b.roomCode&&a.token===b.token&&a.kind===b.kind&&a.round===b.round;\n}\nfunction setPlayerDayVoteBusy(busy,message){\n document.querySelectorAll('#player [data-day-vote],#player #dayAbstain').forEach(btn=>{btn.disabled=busy});\n if(message&&$('dayVoteSelection'))$('dayVoteSelection').textContent=message;\n}\nfunction syncPlayerDayVoteView(publicState,alive){\n const phase=String(publicState?.phase||'');\n playerDayVoteView=s.mode==='player'&&alive&&['voting','runoff'].includes(phase)?{\n  roomCode:s.code,token:s.player,round:Number(publicState?.round||0),\n  kind:phase==='runoff'?'runoff_vote':'vote',deadline:Number(publicState?.dayFlow?.deadline||0)\n }:null;\n if(samePlayerDayBallot(playerDayVotePending,playerDayVoteView))setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n}\nasync function submitPlayerDayVote(selection){\n const view=playerDayVoteView;\n if(!view||samePlayerDayBallot(playerDayVotePending,view))return;\n const request={...view,selection:selection.abstain?{abstain:true}:{targetSeat:Number(selection.targetSeat)}};\n playerDayVotePending=request;\n setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n let feedback='';\n try{\n  // Retry through the ballot window; the deadline remains the hard stop.\n  const maxAttempts=24;\n  for(let attempt=0;attempt<maxAttempts;attempt++){\n   if(playerDayVotePending!==request||!samePlayerDayBallot(request,playerDayVoteView)||s.mode!=='player'||s.code!==request.roomCode||s.player!==request.token)return;\n   const deadline=Number(playerDayVoteView.deadline||request.deadline||0);\n   if(deadline&&serverNow()>=deadline)throw Error('voting_closed');\n   try{\n    await api('day',{roomCode:request.roomCode,role:'player',token:request.token,action:'submit_vote',kind:request.kind,round:request.round,...request.selection});\n    feedback=request.selection.abstain?'已提交弃票，倒数结束前可更换':'已投给 '+request.selection.targetSeat+' 号，倒数结束前可更换';\n    return;\n   }catch(err){\n    if(err.message!=='state_conflict_retry'||attempt===maxAttempts-1)throw err;\n    const remaining=deadline?deadline-serverNow():Infinity;\n    if(remaining<=150)throw Error('voting_closed');\n    // Keep jitter to avoid synchronized requests, without burning the short vote window.\n    const backoff=60+Math.min(140,20*attempt)+Math.random()*180;\n    await new Promise(resolve=>setTimeout(resolve,Math.min(backoff,remaining-120)));\n   }\n  }\n }catch(err){\n  feedback=err.message==='voting_closed'?'投票倒数已结束，请查看最终记录':err.message==='state_conflict_retry'?'房间繁忙，投票尚未确认，请在倒数结束前重试':'投票失败：'+err.message;\n }finally{\n  if(playerDayVotePending===request){\n   playerDayVotePending=null;\n   if(samePlayerDayBallot(request,playerDayVoteView)){\n    setPlayerDayVoteBusy(false,feedback);\n    if(feedback)say(feedback);\n    await refresh().catch(()=>{});\n   }\n  }\n }\n}\n/* PLAYER_DAY_VOTE_RETRY_END */";
const src=fs.readFileSync('crossborder-v1/host.html','utf8');
const cfg=src.match(/const\s+URL\s*=\s*['"]([^'"]+)['"]\s*,\s*KEY\s*=\s*['"]([^'"]+)['"]/);
assert(cfg,'could not locate existing front-end config');
const [_,url,key]=cfg;
const sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
const N=6;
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








const SKILL='AW-005',OWNER=6,roles={1:'wolf',2:'villager',3:'witch',4:'seer',5:'hunter',6:'villager'};
const covered=new Set();
async function denied(fn,re){try{await fn();throw Error('unexpected success')}catch(e){assert(re.test(e.message),'unexpected denial: '+e.message)}}
async function cleanup(){if(code&&hostToken){try{const s=await hstate();if(['in_game','waiting'].includes(s.publicState?.status))await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}code='';hostToken='';actors=[]}
async function variant(index){
 stage='create isolated room';let room;for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing room session');code=room.roomCode;hostToken=room.hostSessionToken;report('ROOM_CREATED',{roomCode:code,maxPlayers:N,variant:index});
 for(let i=1;i<=N;i++){const name='沉默实测'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 stage='assign one silence holder';
 await host('set_manual_roles',{assignments:roles});await host('set_effect_card_assignments',{assignments:{}});await host('set_awakening_skill_assignments',{assignments:{6:[SKILL]}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate();const opening=engine(s).openingOperationsDeadline;assert(phase(s)==='opening'&&engine(s).players.filter(x=>(x.awakeningSkills||[]).length).length===1&&engine(s).players.every(x=>!(x.effectCards||[]).length),'wrong assignments');
 stage='random activation';
 const act=()=>player(pick(OWNER),'submit_opening_operation',{operationId:SKILL,choice:'启用'});
 const a=await act();const target=Number(a.targetSeat),targetRole=roles[target];assert(a.ok&&a.enabled&&target>=1&&target<OWNER&&targetRole,'invalid random target');
 await denied(act,/awakening_silence_locked/);
 await denied(()=>player(pick(OWNER),'skip_opening_operation',{operationId:SKILL}),/awakening_silence_locked/);
 s=await hstate();const silence=(engine(s).awakeningSilences||[]).find(x=>Number(x.sourceSeat)===OWNER);
 assert(silence&&Number(silence.targetSeat)===target&&silence.enabled,'host silence record missing');
 const owner=await pstate(pick(OWNER)),victim=await pstate(pick(target));assert(Number(owner.me.awakeningSkillChoices?.[SKILL]?.targetSeat)===target,'owner target missing');
 // Check the exact private record rather than searching arbitrary player IDs in public roster.
 assert(!victim.me.awakeningSkills.length&&!victim.me.awakeningSkillChoices?.[SKILL]&&!JSON.stringify(victim.privateState||{}).includes('sourcePlayerId'),'target sees source or another awakening');
 const other=await pstate(pick(target===2?3:2));assert(!other.me.awakeningSilenced&&!other.me.awakeningSkillChoices?.[SKILL]&&!JSON.stringify(other.publicState).includes('awakeningSilences'),'silence leaked');
 report('SILENCE_RANDOM_TARGET',{roomCode:code,target,targetRole,sourcePrivate:true,locked:true});
 await until(opening);s=await hstate();if(phase(s)==='opening')await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening not settled');
 const live=await pstate(pick(target));assert(live.me.awakeningSilenced===true,'target silence indicator missing');
 stage='normal night with native skill blocked';
 if(targetRole==='witch'){assert(!live.canWitchSave&&!live.canWitchPoison,'silenced witch skills available');await denied(()=>player(pick(target),'witch_save',{targetSeat:2}),/awakening_silenced/);await denied(()=>player(pick(target),'witch_poison',{targetSeat:1}),/awakening_silenced/)}
 if(targetRole==='seer'){assert(!live.canSeerCheck,'silenced seer skill available');await denied(()=>player(pick(target),'seer_check',{targetSeat:1}),/awakening_silenced/)}
 if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 const done=new Set(),knife=targetRole==='hunter'?5:2;
 for(let i=0;i<8;i++){s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
 assert(['wolf','witch','seer'].includes(role)&&!done.has(role),'unexpected night role '+role);
 if(role==='wolf')assert((await player(pick(1),'wolf_vote',{targetSeat:knife})).submitted,'wolf attack failed');
 else if(role==='witch'){if(targetRole==='witch'){await denied(()=>player(pick(3),'witch_save',{targetSeat:knife}),/awakening_silenced/);await denied(()=>player(pick(3),'witch_poison',{targetSeat:1}),/awakening_silenced/);if(e.roleTurnDeadline)await until(e.roleTurnDeadline)}else{assert((await player(pick(3),'witch_pass')).passed,'witch pass denied')}}
 else if(targetRole==='seer'){await denied(()=>player(pick(4),'seer_check',{targetSeat:1}),/awakening_silenced/);if(e.roleTurnDeadline)await until(e.roleTurnDeadline)}
 else assert((await player(pick(4),'seer_check',{targetSeat:1})).submitted,'native seer check denied');
 done.add(role);s=await hstate();e=engine(s);if(!e.nightComplete&&e.activeRole===role){if(role==='seer'&&e.roleTurnDeadline){await until(e.roleTurnDeadline);s=await hstate();e=engine(s)}if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)})}
 }
 assert(engine(s).nightComplete&&done.has('wolf'),'night incomplete');
 await api('resolve',{roomCode:code,hostToken});s=await hstate();
 if(targetRole==='hunter'&&phase(s)==='hunter'){
  const p=await pstate(pick(5));assert(!p.me.alive&&!p.canHunterShot,'silenced hunter can shoot');
  if(engine(s).hunterIntroDeadline)await until(engine(s).hunterIntroDeadline);
  const attempted=await pday(pick(5),'hunter_shot',{targetSeat:1});s=await hstate();
  const history=(engine(s).hunterHistory||[]).find(x=>Number(x.hunterSeat)===5&&x.action==='silenced_skip');
  assert(history&&engine(s).players.find(x=>Number(x.seat)===1)?.alive!==false,'silenced hunter shot affected target');
 }else if(targetRole==='hunter'){assert(!(engine(s).pendingHunters||[]).includes(5),'silenced hunter still pending');}
 assert(phase(s)==='day'&&engine(s).players.find(x=>Number(x.seat)===knife)?.alive===false,'night did not settle normally');
 const post=await pstate(pick(target));assert(post.me.awakeningSilenced===true,'silence lost after first night');
 covered.add(targetRole);
 report('GAME_PASS',{roomCode:code,awakening:SKILL,holders:1,targetRole,randomOtherTarget:true,locked:true,private:true,nativeSkillBlocked:['witch','seer','hunter'].includes(targetRole),wolfUnaffected:targetRole==='wolf',firstNightSettled:true,covered:[...covered]});
}
(async()=>{for(let i=1;i<=5;i++){try{await variant(i)}catch(e){report('VARIANT_FAILED',{stage,roomCode:code,error:String(e.message).slice(0,200)});throw e}finally{await cleanup()}if(['witch','seer','hunter'].every(role=>covered.has(role)))break}report('SILENCE_COVERAGE',{covered:[...covered],allGods:['witch','seer','hunter'].every(role=>covered.has(role))})})().catch(e=>{process.exitCode=1});
