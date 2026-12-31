// Authorized AW-001 mirror hunter and invalid target scenarios in separate rooms: one awakening assigned to one player only.
// No DB writes outside the game's existing public functions; no tokens written to logs.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),vm=require('node:vm');
// Exact deployed voting helper from player.html, commit 42553c0b6cafc5323b048c21fa75386016c4cdd5.
const deployedVoteCode="/* PLAYER_DAY_VOTE_RETRY_BEGIN: retry only optimistic-version conflicts, preserve the vote choice. */\nlet playerDayVoteView=null;\nlet playerDayVotePending=null;\nfunction samePlayerDayBallot(a,b){\n return !!a&&!!b&&a.roomCode===b.roomCode&&a.token===b.token&&a.kind===b.kind&&a.round===b.round;\n}\nfunction setPlayerDayVoteBusy(busy,message){\n document.querySelectorAll('#player [data-day-vote],#player #dayAbstain').forEach(btn=>{btn.disabled=busy});\n if(message&&$('dayVoteSelection'))$('dayVoteSelection').textContent=message;\n}\nfunction syncPlayerDayVoteView(publicState,alive){\n const phase=String(publicState?.phase||'');\n playerDayVoteView=s.mode==='player'&&alive&&['voting','runoff'].includes(phase)?{\n  roomCode:s.code,token:s.player,round:Number(publicState?.round||0),\n  kind:phase==='runoff'?'runoff_vote':'vote',deadline:Number(publicState?.dayFlow?.deadline||0)\n }:null;\n if(samePlayerDayBallot(playerDayVotePending,playerDayVoteView))setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n}\nasync function submitPlayerDayVote(selection){\n const view=playerDayVoteView;\n if(!view||samePlayerDayBallot(playerDayVotePending,view))return;\n const request={...view,selection:selection.abstain?{abstain:true}:{targetSeat:Number(selection.targetSeat)}};\n playerDayVotePending=request;\n setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n let feedback='';\n try{\n  // Retry through the ballot window; the deadline remains the hard stop.\n  const maxAttempts=24;\n  for(let attempt=0;attempt<maxAttempts;attempt++){\n   if(playerDayVotePending!==request||!samePlayerDayBallot(request,playerDayVoteView)||s.mode!=='player'||s.code!==request.roomCode||s.player!==request.token)return;\n   const deadline=Number(playerDayVoteView.deadline||request.deadline||0);\n   if(deadline&&serverNow()>=deadline)throw Error('voting_closed');\n   try{\n    await api('day',{roomCode:request.roomCode,role:'player',token:request.token,action:'submit_vote',kind:request.kind,round:request.round,...request.selection});\n    feedback=request.selection.abstain?'已提交弃票，倒数结束前可更换':'已投给 '+request.selection.targetSeat+' 号，倒数结束前可更换';\n    return;\n   }catch(err){\n    if(err.message!=='state_conflict_retry'||attempt===maxAttempts-1)throw err;\n    const remaining=deadline?deadline-serverNow():Infinity;\n    if(remaining<=150)throw Error('voting_closed');\n    // Keep jitter to avoid synchronized requests, without burning the short vote window.\n    const backoff=60+Math.min(140,20*attempt)+Math.random()*180;\n    await new Promise(resolve=>setTimeout(resolve,Math.min(backoff,remaining-120)));\n   }\n  }\n }catch(err){\n  feedback=err.message==='voting_closed'?'投票倒数已结束，请查看最终记录':err.message==='state_conflict_retry'?'房间繁忙，投票尚未确认，请在倒数结束前重试':'投票失败：'+err.message;\n }finally{\n  if(playerDayVotePending===request){\n   playerDayVotePending=null;\n   if(samePlayerDayBallot(request,playerDayVoteView)){\n    setPlayerDayVoteBusy(false,feedback);\n    if(feedback)say(feedback);\n    await refresh().catch(()=>{});\n   }\n  }\n }\n}\n/* PLAYER_DAY_VOTE_RETRY_END */";
const src=fs.readFileSync('crossborder-v1/host.html','utf8');
const cfg=src.match(/const\s+URL\s*=\s*['"]([^'"]+)['"]\s*,\s*KEY\s*=\s*['"]([^'"]+)['"]/);
assert(cfg,'could not locate existing front-end config');
const [_,url,key]=cfg;
const sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
const N=10;
const metrics={voteConflicts:0,heartbeatFailures:0};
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







const SKILL='AW-001',OWNER=6,variant=process.argv[2]||'hunter',TARGET=variant==='hunter'?5:variant==='wolf'?1:7;
const activate=(seat,target)=>player(pick(seat),'set_awakening_activation',{skillCode:SKILL,enabled:true,targetSeat:target});
async function reject(fn,expected){try{await fn();throw Error('unexpected success')}catch(e){assert(expected.test(e.message),'unexpected denial: '+e.message);return true}}
async function main(){
 assert(['hunter','wolf','villager'].includes(variant));
 let room;for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing room session');code=room.roomCode;hostToken=room.hostSessionToken;screenToken=room.screenTopic||room.credentials?.screenTopic;assert(screenToken,'screen credential missing');report('ROOM_CREATED',{roomCode:code,maxPlayers:N,variant:'mirror_'+variant});
 for(let i=1;i<=N;i++){const name='万镜'+variant+'实测'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 stage='assign one awakening to one holder no effects';
 await host('set_manual_roles',{assignments:{1:'wolf',2:'wolf',3:'witch',4:'seer',5:'hunter',6:'villager',7:'villager',8:'villager',9:'villager',10:'villager'}});
 await host('set_effect_card_assignments',{assignments:{}});await host('set_awakening_skill_assignments',{assignments:{6:[SKILL]}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:variant==='hunter',wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate(),e=engine(s);const opening=e.openingOperationsDeadline;assert(phase(s)==='opening'&&e.players.filter(x=>(x.awakeningSkills||[]).length).length===1&&e.players.every(x=>!(x.effectCards||[]).length),'awakening allocation wrong');
 stage='activation and opening privacy';await reject(()=>activate(OWNER,OWNER),/invalid_awakening_target/);
 const sel=await activate(OWNER,TARGET);assert(sel.ok&&sel.enabled&&sel.decision==='pending','activation failed');const before=await pstate(pick(OWNER));assert(!before.copiedRole&&before.me.awakeningSkillChoices[SKILL]?.decision==='pending','copy prematurely revealed');
 await until(opening);s=await hstate();if(phase(s)==='opening')await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening not settled');
 const [mirrored,original,other]=await Promise.all([pstate(pick(OWNER)),pstate(pick(TARGET)),pstate(pick(10))]);const choice=mirrored.me.awakeningSkillChoices[SKILL];
 assert(mirrored.role==='villager'&&choice?.decision==='revealed','owner role or opening result wrong');
 assert(original.copiedRole==null&&other.copiedRole==null,'copied role leaked to other player');
 for(const q of [original,other])assert(!JSON.stringify(q.publicState).includes('AW-001')&&!JSON.stringify(q.playerUsageRecords||[]).includes('mirror_role_revealed'),'private awakening leaked');
 await reject(()=>activate(OWNER,4),/opening_operations_closed/);
 if(variant==='hunter'){
 assert(mirrored.copiedRole==='hunter'&&mirrored.canHunterShot===false,'mirror hunter role not obtained or early action allowed');await reject(()=>pday(pick(OWNER),'hunter_shot',{targetSeat:7}),/not_your_hunter_turn/);
 }else{
 assert(!mirrored.copiedRole&&choice.copyFailed===true&&choice.targetRole===variant,'invalid target not consumed');report('MIRROR_INVALID_TARGET',{variant,failed:true,reselectDenied:true,roleRetained:true});
 }
 report('MIRROR_REVEALED',{owner:OWNER,target:TARGET,copiedRole:mirrored.copiedRole||null,choiceFailed:choice.copyFailed});
 stage='normal first night';
 if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});const done=new Set();
 for(let i=0;i<9;i++){s=await hstate();e=engine(s);if(e.nightComplete)break;let role=e.activeRole;if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
 assert(['wolf','witch','seer'].includes(role)&&!done.has(role),'unexpected night role '+role);
 if(role==='wolf'){for(const a of [pick(1),pick(2)])assert((await player(a,'wolf_vote',{targetSeat:variant==='hunter'?6:10})).submitted,'wolf attack failed');}
 else if(role==='witch'){if(variant==='hunter'){assert((await player(pick(3),'witch_poison',{targetSeat:5})).submitted,'native poison denied')}else assert((await player(pick(3),'witch_pass')).passed,'witch pass denied');}
 else {assert((await player(pick(4),'seer_check',{targetSeat:1})).submitted,'native seer denied');}
 done.add(role);s=await hstate();e=engine(s);if(!e.nightComplete&&e.activeRole===role){if(role==='seer'&&e.roleTurnDeadline){await until(e.roleTurnDeadline);s=await hstate();e=engine(s)}if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)})}
 }
 assert(done.size===3&&engine(s).nightComplete,'night incomplete');
 stage='passive hunter settlement';await api('resolve',{roomCode:code,hostToken});s=await hstate();
 if(variant!=='hunter'){assert(phase(s)==='day'&&engine(s).players.find(p=>p.seat===10)?.alive===false,'invalid target disrupted normal night');report('GAME_PASS',{roomCode:code,awakening:SKILL,variant,holders:1,invalidTargetConsumed:true,reselectDenied:true,noCopy:true,normalNight:true});return}
 assert(phase(s)==='hunter','expected hunter phase');const queue=engine(s).pendingHunters||[];
 assert(queue.length===2&&queue.includes(5)&&queue.includes(6),'both hunter rights not retained');report('HUNTER_QUEUE',{queue,passive:true});
 for(let i=0;i<2;i++){
 const e=engine(s),seat=Number(e.pendingHunters[0]);assert([5,6].includes(seat),'unexpected hunter turn');
 assert((await pstate(pick(seat))).canHunterShot,'hunter shot UI permission missing');
 await until(e.hunterIntroDeadline);const target=seat===5?7:8;const hit=await pday(pick(seat),'hunter_shot',{targetSeat:target});assert(hit.ok,'hunter shot failed');report('HUNTER_SHOT',{seat,target});s=await hstate();
 }
 const owner=await pstate(pick(OWNER));
 await reject(()=>pday(pick(OWNER),'hunter_shot',{targetSeat:9}),/not_your_hunter_turn/);
 assert(phase(s)==='day'&&[5,6,7,8].every(seat=>engine(s).players.find(p=>p.seat===seat)?.alive===false),'shot outcome not persisted');
 const hist=engine(s).hunterHistory||[];assert(hist.filter(x=>x.action==='shot'&&[5,6].includes(Number(x.hunterSeat))).length===2,'hunter history missing');
 report('MIRROR_HUNTER_USED',{seat:6,secondShotDenied:true,markedUsed:owner.privateState?.copiedSkillUsed===true,copiedRole:owner.copiedRole||null});
 assert(owner.copiedRole==='hunter'&&owner.privateState?.copiedSkillUsed===true,'copied hunter reacted but used mark missing');
 report('GAME_PASS',{roomCode:code,awakening:SKILL,variant,holders:1,passiveTriggered:true,originalShot:true,copiedShot:true,secondShotDenied:true,usedMark:true});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
