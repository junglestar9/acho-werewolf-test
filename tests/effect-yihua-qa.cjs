// Authorized integration test. One isolated 8-player preview YIHUAJEMU QA room.
// No DB writes outside the game's existing public functions; no tokens written to logs.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),vm=require('node:vm');
// Exact deployed voting helper from player.html, commit 42553c0b6cafc5323b048c21fa75386016c4cdd5.
const deployedVoteCode="/* PLAYER_DAY_VOTE_RETRY_BEGIN: retry only optimistic-version conflicts, preserve the vote choice. */\nlet playerDayVoteView=null;\nlet playerDayVotePending=null;\nfunction samePlayerDayBallot(a,b){\n return !!a&&!!b&&a.roomCode===b.roomCode&&a.token===b.token&&a.kind===b.kind&&a.round===b.round;\n}\nfunction setPlayerDayVoteBusy(busy,message){\n document.querySelectorAll('#player [data-day-vote],#player #dayAbstain').forEach(btn=>{btn.disabled=busy});\n if(message&&$('dayVoteSelection'))$('dayVoteSelection').textContent=message;\n}\nfunction syncPlayerDayVoteView(publicState,alive){\n const phase=String(publicState?.phase||'');\n playerDayVoteView=s.mode==='player'&&alive&&['voting','runoff'].includes(phase)?{\n  roomCode:s.code,token:s.player,round:Number(publicState?.round||0),\n  kind:phase==='runoff'?'runoff_vote':'vote',deadline:Number(publicState?.dayFlow?.deadline||0)\n }:null;\n if(samePlayerDayBallot(playerDayVotePending,playerDayVoteView))setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n}\nasync function submitPlayerDayVote(selection){\n const view=playerDayVoteView;\n if(!view||samePlayerDayBallot(playerDayVotePending,view))return;\n const request={...view,selection:selection.abstain?{abstain:true}:{targetSeat:Number(selection.targetSeat)}};\n playerDayVotePending=request;\n setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n let feedback='';\n try{\n  // Retry through the ballot window; the deadline remains the hard stop.\n  const maxAttempts=24;\n  for(let attempt=0;attempt<maxAttempts;attempt++){\n   if(playerDayVotePending!==request||!samePlayerDayBallot(request,playerDayVoteView)||s.mode!=='player'||s.code!==request.roomCode||s.player!==request.token)return;\n   const deadline=Number(playerDayVoteView.deadline||request.deadline||0);\n   if(deadline&&serverNow()>=deadline)throw Error('voting_closed');\n   try{\n    await api('day',{roomCode:request.roomCode,role:'player',token:request.token,action:'submit_vote',kind:request.kind,round:request.round,...request.selection});\n    feedback=request.selection.abstain?'已提交弃票，倒数结束前可更换':'已投给 '+request.selection.targetSeat+' 号，倒数结束前可更换';\n    return;\n   }catch(err){\n    if(err.message!=='state_conflict_retry'||attempt===maxAttempts-1)throw err;\n    const remaining=deadline?deadline-serverNow():Infinity;\n    if(remaining<=150)throw Error('voting_closed');\n    // Keep jitter to avoid synchronized requests, without burning the short vote window.\n    const backoff=60+Math.min(140,20*attempt)+Math.random()*180;\n    await new Promise(resolve=>setTimeout(resolve,Math.min(backoff,remaining-120)));\n   }\n  }\n }catch(err){\n  feedback=err.message==='voting_closed'?'投票倒数已结束，请查看最终记录':err.message==='state_conflict_retry'?'房间繁忙，投票尚未确认，请在倒数结束前重试':'投票失败：'+err.message;\n }finally{\n  if(playerDayVotePending===request){\n   playerDayVotePending=null;\n   if(samePlayerDayBallot(request,playerDayVoteView)){\n    setPlayerDayVoteBusy(false,feedback);\n    if(feedback)say(feedback);\n    await refresh().catch(()=>{});\n   }\n  }\n }\n}\n/* PLAYER_DAY_VOTE_RETRY_END */";
const src=fs.readFileSync('crossborder-v1/host.html','utf8');
const cfg=src.match(/const\s+URL\s*=\s*['"]([^'"]+)['"]\s*,\s*KEY\s*=\s*['"]([^'"]+)['"]/);
assert(cfg,'could not locate existing front-end config');
const [_,url,key]=cfg;
const sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
const N=13;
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





const choose=(seat,target)=>player(pick(seat),'set_effect_card_decision',{cardId,use:true,targetSeat:target});
async function reject(fn,expected){try{await fn();throw Error('unexpected success')}catch(e){assert(expected.test(e.message),'unexpected denial: '+e.message);return true}}
async function main(){
 let room;for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing room session');code=room.roomCode;hostToken=room.hostSessionToken;screenToken=room.screenTopic||room.credentials?.screenTopic;assert(screenToken,'screen credential missing');report('ROOM_CREATED',{roomCode:code,maxPlayers:N});
 for(let i=1;i<=N;i++){const name='移花接木实测'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 const res=await fetch(url+'/functions/v1/acho-effect-card-library',{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify({roomCode:code,hostToken,action:'list'})});const d=await res.json();assert(res.ok&&!d.error,'library unavailable');const card=d.cards.find(x=>x.card_code==='YIHUAJEMU'&&x.enabled===true);assert(card,'card unavailable');cardId=card.id;
 stage='assign one card no other effects';
 await host('set_manual_roles',{assignments:{1:'wolf',2:'wolf',3:'witch',4:'seer',5:'hunter',6:'villager',7:'villager',8:'villager',9:'villager',10:'villager',11:'villager',12:'villager',13:'villager'}});
 await host('set_effect_card_assignments',{assignments:{6:[cardId],7:[cardId],8:[cardId],9:[cardId],10:[cardId],13:[cardId]}});await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:true,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate();const opening=engine(s).openingOperationsDeadline;assert(phase(s)==='opening'&&engine(s).players.every(x=>!(x.awakeningSkills||[]).length),'wrong opening/awakening');

 stage='opening choose target and verify consume only at settlement';
 await reject(()=>choose(6,6),/HTTP 400|移花接木请先选择/);
 const choices={6:4,7:3,8:5,9:1,10:12,13:4};
 for(const [seat,target] of Object.entries(choices)){const q=await choose(Number(seat),target);assert(q.ok&&q.decision==='use','choice not saved')}
 const early=await pstate(pick(6));assert(early.me.effectCardsUsed===0&&early.me.effectCards.length===1&&!early.me.stolenRoleSkill,'copy happened before opening ended');
 await until(opening);s=await hstate();if(phase(s)==='opening')await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening not settled');
 const expected={6:'seer',7:'witch',8:'hunter',9:null,10:null,13:'seer'};
 for(const [seat,role] of Object.entries(expected)){const q=await pstate(pick(Number(seat)));assert(q.role==='villager'&&(q.me.stolenRoleSkill||null)===role&&q.me.effectCardsUsed===1&&q.me.effectCards.length===0,'copy/consume mismatch seat '+seat);report('OPENING_RESULT',{seat:Number(seat),role:q.role,skill:role,used:q.me.effectCardsUsed});}
 const records=(s.hostState?.usageRecords||[]).filter(x=>x.event_type==='effect_card_used'&&x.payload?.cardCode==='YIHUAJEMU');
 assert(records.length===6&&records.filter(x=>x.payload.outcome==='failed').length===2,'host records mismatch');
 stage='first night actual stolen skills';if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 const done=new Set();
 let nativeWitchCanSave=null,nativeWitchCanPoison=null;
 for(let i=0;i<9;i++){s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
 assert(['wolf','witch','seer'].includes(role)&&!done.has(role),'unexpected night role '+role);
 if(role==='wolf'){for(const a of [pick(1),pick(2)])assert((await player(a,'wolf_vote',{targetSeat:5})).submitted,'wolf attack failed');}
 else if(role==='witch'){
 const select=await player(pick(7),'witch_select_stolen_potion',{potionType:'poison'});assert(select.selected&&select.potionType==='poison','potion selection failed');
 const [hit,native]=await Promise.all([player(pick(7),'witch_poison',{targetSeat:8}),pstate(pick(3))]);assert(hit.submitted,'stolen poison failed');
 nativeWitchCanSave=native.canWitchSave;nativeWitchCanPoison=native.canWitchPoison;
 report('WITCH_SKILL',{selected:'poison',target:8,nativeCanSave:nativeWitchCanSave,nativeCanPoison:nativeWitchCanPoison,nativeAlive:native.me.alive});
 }
 else {
 const [hit,native]=await Promise.all([player(pick(6),'seer_check',{targetSeat:1}),pstate(pick(4))]);assert(hit.submitted,'stolen seer check failed');assert(native.canSeerCheck===false,'original seer still offered first-night check');
 report('SEER_SKILL',{checkSubmitted:true,originalBlocked:true});
 }
 done.add(role);s=await hstate();e=engine(s);if(!e.nightComplete&&e.activeRole===role){if(role==='seer'&&e.roleTurnDeadline){await until(e.roleTurnDeadline);s=await hstate();e=engine(s)}
 if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)})}
 }
 assert(done.size===3&&engine(s).nightComplete,'night incomplete');
 stage='verify used skills after night and both hunter rights';
 await api('resolve',{roomCode:code,hostToken});s=await hstate();assert(phase(s)==='hunter','expected hunter phase');
 const pending=engine(s).pendingHunters||[];assert(pending.length===2&&pending.includes(5)&&pending.includes(8),'both hunter rights not retained');
 report('HUNTER_QUEUE',{pending,poisonShotRule:true});
 for(let i=0;i<2;i++){
 const e=engine(s),seat=Number(e.pendingHunters[0]);assert([5,8].includes(seat)&&Number(e.hunterTurnDeadline)-Number(e.hunterIntroDeadline)===10000,'unexpected hunter turn');
 await until(e.hunterIntroDeadline);const target=seat===5?11:12;
 const hit=await pday(pick(seat),'hunter_shot',{targetSeat:target});assert(hit.ok,'hunter shot failed');report('HUNTER_SHOT',{seat,target});
 s=await hstate();
 }
 assert(phase(s)==='day','hunter queue did not finish');
 const [seer,witch,unused,original]=await Promise.all([pstate(pick(6)),pstate(pick(7)),pstate(pick(13)),pstate(pick(4))]);
 assert(seer.privateState?.stolenRoleSkillUsed===true&&seer.privateState?.privateResult?.role==='wolf','stolen check result/consumption not persisted');
 assert(witch.privateState?.stolenPotion?.type==='poison'&&witch.privateState?.stolenPotion?.used===true,'stolen poison not consumed');
 assert(unused.me.stolenRoleSkill==='seer'&&unused.stolenRoleSkillUsed!==true&&unused.role==='villager','unused copied seer not retained');
 assert(original.role==='seer'&&original.me.alive===true,'original seer identity altered');
 const dead=engine(s).players.filter(p=>p.alive===false).map(p=>Number(p.seat));assert([5,8,11,12].every(x=>dead.includes(x)),'shot or poison death not persisted');
 const hist=engine(s).hunterHistory||[];assert(hist.filter(x=>x.action==='shot'&&[5,8].includes(Number(x.hunterSeat))).length===2,'hunter history missing');
 report('GAME_PASS',{roomCode:code,successCopies:4,failedConsumed:2,ownerIdentityRetained:true,stolenCheck:true,stolenPoison:true,unusedSeerRetained:true,hunterShots:2,hostRecords:6,nativeWitchCanSave,nativeWitchCanPoison});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
