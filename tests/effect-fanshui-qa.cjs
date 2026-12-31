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
async function until(deadline){
 assert(Number(deadline)>0,'missing standard countdown deadline');
 // Keep all independent sessions online during real countdowns.
 while(Date.now()<Number(deadline)+350){
  const remain=Number(deadline)+350-Date.now();
  await sleep(Math.min(remain,15000));
  if(Date.now()<Number(deadline)-1000){const heartbeats=await Promise.allSettled([hstate(),...actors.map(pstate)]);metrics.heartbeatFailures+=heartbeats.filter(x=>x.status==='rejected').length;}
 }
}



async function switchCard(a,expected,uses){
 const x=await player(a,'use_effect_card',{cardId,usageId:crypto.randomUUID()});
 assert(x.ok&&x.executed&&x.faction===expected&&Number(x.used)===uses,'wrong card result seat '+a.seat);
 const d=await pstate(a);assert(d.faction===expected&&Number(d.me.effectCardsUsed)===uses,'faction/consumption not persisted seat '+a.seat);
 report('FACTION_SWITCH',{seat:a.seat,to:expected,role:d.role,identity:d.identityRole,used:d.me.effectCardsUsed,remaining:(d.me.effectCards||[]).length,phase:d.publicState.phase});
 return d;
}
async function reject(a,action,extra,code){let denied=false;try{await player(a,action,extra)}catch(e){if(e.message.includes(code))denied=true;else throw e}assert(denied,'unexpected permission allowed '+action);report('PERMISSION_DENIED',{seat:a.seat,action,reason:code})}
async function main(){
 let room;for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing room session');code=room.roomCode;hostToken=room.hostSessionToken;report('ROOM_CREATED',{roomCode:code,maxPlayers:N});
 for(let i=1;i<=N;i++){const name='反水实测'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 const res=await fetch(url+'/functions/v1/acho-effect-card-library',{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify({roomCode:code,hostToken,action:'list'})});const d=await res.json();assert(res.ok&&!d.error,'library unavailable');const card=d.cards.find(x=>x.card_code==='FANSHUI'&&x.enabled===true);assert(card&&card.usage_limit===1&&card.allow_duplicate===true,'fanshui rule unavailable');cardId=card.id;
 stage='assign only fanshui';
 await host('set_manual_roles',{assignments:{1:'wolf',2:'wolf',3:'witch',4:'seer',5:'hunter',6:'villager',7:'villager',8:'villager'}});
 await host('set_effect_card_assignments',{assignments:{1:[cardId],2:[cardId],6:[cardId],7:[cardId,cardId]}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate();const opening=engine(s).openingOperationsDeadline;assert(phase(s)==='opening','opening absent');
 const initial=await Promise.all(actors.map(pstate));for(let i=0;i<actors.length;i++){const a=actors[i],p=initial[i];a.role=p.role;assert(!(p.me.awakeningSkills||[]).length&&((p.me.effectCards||[]).length===(a.seat===7?2:[1,2,6].includes(a.seat)?1:0)),'wrong assignment')}
 report('CARD_ASSIGNED',{players:8,copies:5,holders:[1,2,6,7],awakening:0,otherEffects:0});
 stage='repeat conversion during opening';
 const one=await switchCard(pick(7),'wolf',1);assert(one.publicState.phase==='opening','opening use not immediate within countdown');
 const two=await switchCard(pick(7),'good',2);assert(two.me.effectCards.length===0,'not exhausted after two uses');
 await reject(pick(7),'use_effect_card',{cardId,usageId:crypto.randomUUID()},'effect_card_not_owned');
 report('REPEATED_SWITCH_PASS',{seat:7,from:'good',via:'wolf',to:'good',twoConsumptions:true});
 await until(opening);s=await hstate();if(phase(s)==='opening')await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening not settled');
 stage='good to dark via real active card on night';
 const rebel=await switchCard(pick(6),'wolf',1);assert(rebel.identityRole==='villager','original identity was not retained');
 assert(rebel.canWolfChat===true,'dark rebel cannot access chat');
 const sent=await player(pick(6),'wolf_chat_send',{message:'反水者权限测试'});assert(sent.ok,'rebel failed to send');
 const w=await pstate(pick(1)),msg=(w.wolfChat||[]).find(m=>m.message==='反水者权限测试');
 assert(w.canWolfChat===true&&msg&&Number(msg.seat)===0&&msg.sender_name==='反水者','anonymous chat display invalid');
 const rawLinkable=!!msg.player_id&&(w.publicState.players||[]).some(p=>p.id===msg.player_id&&p.seat===6);
 report('ANONYMOUS_CHAT',{label:msg.sender_name,maskedSeat:Number(msg.seat)===0,originalRoleExposed:!!msg.originalRole||!!msg.role,rawPlayerIdLinksToSeat:rawLinkable});
 if(rawLinkable)report('PRIVACY_MISMATCH',{description:'display hides rebel seat but returned player_id links to public roster'});
 await reject(pick(6),'wolf_vote',{targetSeat:8},'faction_member_cannot_attack');
 stage='convert original wolves to good';
 const a=await switchCard(pick(1),'good',1),b=await switchCard(pick(2),'good',1);
 assert(a.canWolfChat!==true&&!(a.wolfChat||[]).length&&b.canWolfChat!==true&&!(b.wolfChat||[]).length,'former wolf can still read chat');
 await reject(pick(1),'wolf_chat_send',{message:'不应发送'},'role_not_allowed');
 s=await hstate();const live=engine(s).players.filter(p=>p.alive!==false&&p.faction==='wolf');assert(live.length===1&&live[0].seat===6&&s.publicState.status==='in_game','sole rebel incorrectly evaluated');
 report('SOLE_DARK_REBEL',{seat:6,count:live.length,gameStillRunning:true});
 stage='sole rebel actual knife during valid wolf turn';
 if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 s=await hstate();let e=engine(s);if(e.pendingRole==='wolf'){await until(e.roleIntroDeadline);await host('role_intro_timeout')}
 const hit=await player(pick(6),'wolf_vote',{targetSeat:8});assert(hit.ok&&hit.submitted,'sole rebel could not attack');
 report('SOLE_REBEL_ATTACK_PASS',{seat:6,target:8});
 s=await hstate();e=engine(s);if(!e.nightComplete&&e.activeRole==='wolf')await host('next_night_role',{expectedStep:Number(e.nightStep)});
 for(let k=0;k<4;k++){s=await hstate();e=engine(s);if(e.nightComplete)break;let role=e.activeRole;if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
  if(role==='witch')assert((await player(pick(3),'witch_pass')).passed,'witch pass failed');
  else if(role==='seer')assert((await player(pick(4),'seer_check',{targetSeat:6})).submitted,'seer check failed');
  else throw Error('unexpected role '+role);
  s=await hstate();e=engine(s);if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)});
 }
 s=await hstate();assert(engine(s).nightComplete,'night not complete');await api('resolve',{roomCode:code,hostToken});s=await hstate();
 const target=await pstate(pick(8));assert(target.me.alive===false&&phase(s)==='day','sole rebel attack did not settle');
 const hostRecords=(s.hostState?.usageRecords||[]).filter(x=>x.payload?.cardName==='反水'||x.payload?.cardCode==='FANSHUI');report('HOST_USAGE',{count:hostRecords.length});
 report('GAME_PASS',{roomCode:code,conversions:5,repeatReversal:true,concealedAlias:true,rawIdentityPrivacyIssue:rawLinkable,formerDarkDenied:true,blockedWhenOthersAlive:true,soleDarkAttackSettled:true});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
