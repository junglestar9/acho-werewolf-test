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
async function until(deadline){assert(Number(deadline)>0,'missing standard countdown deadline');await sleep(Number(deadline)+100-Date.now())}

async function convert(a,expected){const x=await player(a,'use_effect_card',{cardId,usageId:crypto.randomUUID()});assert(x.ok&&x.executed&&x.faction===expected&&Number(x.used)===1,'wrong faction conversion seat '+a.seat);return x}
async function reject(a,action,extra,reason){let denied=false;try{await player(a,action,extra)}catch(e){if(e.message.includes(reason))denied=true;else throw e}assert(denied,'unexpected permission allowed');report('PERMISSION_DENIED',{seat:a.seat,action,reason})}
async function main(){
 let room;for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing room session');code=room.roomCode;hostToken=room.hostSessionToken;report('ROOM_CREATED',{roomCode:code,maxPlayers:N});
 for(let i=1;i<=N;i++){const name='反水补测'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 const res=await fetch(url+'/functions/v1/acho-effect-card-library',{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify({roomCode:code,hostToken,action:'list'})});const d=await res.json();assert(res.ok&&!d.error,'library unavailable');const card=d.cards.find(x=>x.card_code==='FANSHUI'&&x.enabled===true);assert(card,'card unavailable');cardId=card.id;
 stage='assign only fanshui';
 await host('set_manual_roles',{assignments:{1:'wolf',2:'wolf',3:'witch',4:'seer',5:'hunter',6:'villager',7:'villager',8:'villager'}});
 await host('set_effect_card_assignments',{assignments:{1:[cardId],2:[cardId],6:[cardId]}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate();const opening=engine(s).openingOperationsDeadline;assert(phase(s)==='opening'&&engine(s).players.every(x=>!(x.awakeningSkills||[]).length),'wrong start state');
 await convert(pick(6),'wolf');await until(opening);s=await hstate();if(phase(s)==='opening')await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening not settled');
 stage='privacy after shared state fix';
 const rebel=await pstate(pick(6));assert(rebel.faction==='wolf'&&rebel.identityRole==='villager'&&rebel.canWolfChat===true,'rebel incorrect');
 const sent=await player(pick(6),'wolf_chat_send',{message:'匿名回归测试'});assert(sent.ok,'chat send failed');
 // Positive control non-rebel record must continue to include its normal seat/name.
 const normal=await player(pick(1),'wolf_chat_send',{message:'普通夜枭回归测试'});assert(normal.ok,'normal chat send failed');
 const [w,hs]=await Promise.all([pstate(pick(2)),hstate()]);
 const row=(w.wolfChat||[]).find(m=>m.message==='匿名回归测试'),normalRow=(w.wolfChat||[]).find(m=>m.message==='普通夜枭回归测试'),audit=(hs.wolfChat||[]).find(m=>m.message==='匿名回归测试');
 assert(row&&row.player_id==null&&row.seat===0&&row.sender_name==='反水者'&&!row.role&&!row.originalRole,'rebel ID or identity still exposed');
 assert(normalRow?.seat===1&&normalRow.sender_name===pick(1).name,'normal wolf chat changed');
 assert(audit?.player_id===rebel.me.id,'host audit lost real player ID');
 report('PRIVACY_FIXED',{maskedSeat:true,linkablePlayerId:false,noOriginalRole:true,regularWolfUnchanged:true,hostAuditRetained:true});
 stage='activate wolf turn and test actual permission';
 s=await hstate();if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 s=await hstate();const e=engine(s);if(e.pendingRole==='wolf'){await until(e.roleIntroDeadline);await host('role_intro_timeout')}else assert(e.activeRole==='wolf','wolf role did not activate');
 // Avoid extra reads between actions during the unchanged 20-second window.
 await reject(pick(6),'wolf_vote',{targetSeat:8},'faction_member_cannot_attack');
 await convert(pick(1),'good');await convert(pick(2),'good');
 const hit=await player(pick(6),'wolf_vote',{targetSeat:8});assert(hit.ok&&hit.submitted,'sole rebel did not attack');report('SOLE_REBEL_ATTACK_PASS',{seat:6,target:8});
 const [a,b,c]=await Promise.all([pstate(pick(1)),pstate(pick(2)),pstate(pick(6))]);assert(a.faction==='good'&&b.faction==='good'&&c.faction==='wolf'&&a.canWolfChat!==true&&b.canWolfChat!==true&&!(a.wolfChat||[]).length&&!(b.wolfChat||[]).length,'former wolves access not removed');
 await reject(pick(1),'wolf_chat_send',{message:'拒绝测试'},'role_not_allowed');
 stage='normal night resolution';
 s=await hstate();if(!engine(s).nightComplete&&engine(s).activeRole==='wolf')await host('next_night_role',{expectedStep:Number(engine(s).nightStep)});
 for(let k=0;k<4;k++){s=await hstate();let t=engine(s);if(t.nightComplete)break;let role=t.activeRole;if(t.pendingRole){role=t.pendingRole;await until(t.roleIntroDeadline);await host('role_intro_timeout')}
 if(role==='witch')assert((await player(pick(3),'witch_pass')).passed,'witch pass failed');
 else if(role==='seer')assert((await player(pick(4),'seer_check',{targetSeat:6})).submitted,'seer check failed');
 else throw Error('unexpected role '+role);
 s=await hstate();t=engine(s);if(!t.nightComplete&&t.activeRole===role)await host('next_night_role',{expectedStep:Number(t.nightStep)});
 }
 s=await hstate();assert(engine(s).nightComplete,'night not complete');await api('resolve',{roomCode:code,hostToken});s=await hstate();
 assert((await pstate(pick(8))).me.alive===false&&phase(s)==='day','sole rebel knife did not settle');
 report('GAME_PASS',{roomCode:code,privacyFixed:true,originalWolvesLoseChat:true,attackBlockedWhenOthersAlive:true,soleDarkAttackSettled:true,awakening:0,otherEffects:0});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
