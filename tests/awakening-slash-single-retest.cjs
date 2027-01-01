// Authorized AW-003 isolated integration tests, one awakening holder per room; only the target effect card.
// No DB writes outside the game's existing public functions; no tokens written to logs.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),vm=require('node:vm');
// Exact deployed voting helper from player.html, commit 42553c0b6cafc5323b048c21fa75386016c4cdd5.
const deployedVoteCode="/* PLAYER_DAY_VOTE_RETRY_BEGIN: retry only optimistic-version conflicts, preserve the vote choice. */\nlet playerDayVoteView=null;\nlet playerDayVotePending=null;\nfunction samePlayerDayBallot(a,b){\n return !!a&&!!b&&a.roomCode===b.roomCode&&a.token===b.token&&a.kind===b.kind&&a.round===b.round;\n}\nfunction setPlayerDayVoteBusy(busy,message){\n document.querySelectorAll('#player [data-day-vote],#player #dayAbstain').forEach(btn=>{btn.disabled=busy});\n if(message&&$('dayVoteSelection'))$('dayVoteSelection').textContent=message;\n}\nfunction syncPlayerDayVoteView(publicState,alive){\n const phase=String(publicState?.phase||'');\n playerDayVoteView=s.mode==='player'&&alive&&['voting','runoff'].includes(phase)?{\n  roomCode:s.code,token:s.player,round:Number(publicState?.round||0),\n  kind:phase==='runoff'?'runoff_vote':'vote',deadline:Number(publicState?.dayFlow?.deadline||0)\n }:null;\n if(samePlayerDayBallot(playerDayVotePending,playerDayVoteView))setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n}\nasync function submitPlayerDayVote(selection){\n const view=playerDayVoteView;\n if(!view||samePlayerDayBallot(playerDayVotePending,view))return;\n const request={...view,selection:selection.abstain?{abstain:true}:{targetSeat:Number(selection.targetSeat)}};\n playerDayVotePending=request;\n setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n let feedback='';\n try{\n  // Retry through the ballot window; the deadline remains the hard stop.\n  const maxAttempts=24;\n  for(let attempt=0;attempt<maxAttempts;attempt++){\n   if(playerDayVotePending!==request||!samePlayerDayBallot(request,playerDayVoteView)||s.mode!=='player'||s.code!==request.roomCode||s.player!==request.token)return;\n   const deadline=Number(playerDayVoteView.deadline||request.deadline||0);\n   if(deadline&&serverNow()>=deadline)throw Error('voting_closed');\n   try{\n    await api('day',{roomCode:request.roomCode,role:'player',token:request.token,action:'submit_vote',kind:request.kind,round:request.round,...request.selection});\n    feedback=request.selection.abstain?'已提交弃票，倒数结束前可更换':'已投给 '+request.selection.targetSeat+' 号，倒数结束前可更换';\n    return;\n   }catch(err){\n    if(err.message!=='state_conflict_retry'||attempt===maxAttempts-1)throw err;\n    const remaining=deadline?deadline-serverNow():Infinity;\n    if(remaining<=150)throw Error('voting_closed');\n    // Keep jitter to avoid synchronized requests, without burning the short vote window.\n    const backoff=60+Math.min(140,20*attempt)+Math.random()*180;\n    await new Promise(resolve=>setTimeout(resolve,Math.min(backoff,remaining-120)));\n   }\n  }\n }catch(err){\n  feedback=err.message==='voting_closed'?'投票倒数已结束，请查看最终记录':err.message==='state_conflict_retry'?'房间繁忙，投票尚未确认，请在倒数结束前重试':'投票失败：'+err.message;\n }finally{\n  if(playerDayVotePending===request){\n   playerDayVotePending=null;\n   if(samePlayerDayBallot(request,playerDayVoteView)){\n    setPlayerDayVoteBusy(false,feedback);\n    if(feedback)say(feedback);\n    await refresh().catch(()=>{});\n   }\n  }\n }\n}\n/* PLAYER_DAY_VOTE_RETRY_END */";
const src=fs.readFileSync('crossborder-v1/host.html','utf8');
const cfg=src.match(/const\s+URL\s*=\s*['"]([^'"]+)['"]\s*,\s*KEY\s*=\s*['"]([^'"]+)['"]/);
assert(cfg,'could not locate existing front-end config');
const [_,url,key]=cfg;
const sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
let N=8;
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




const SKILL='AW-003';
const use=(a,id,target)=>player(a,'use_effect_card',{cardId:id,targetSeat:target,usageId:crypto.randomUUID()});
async function denied(fn,re){try{await fn();throw Error('unexpected success')}catch(e){assert(re.test(e.message),'unexpected denial: '+e.message)}}
async function clean(){if(code&&hostToken){try{const s=await hstate();if(['in_game','waiting'].includes(s.publicState?.status))await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}code='';hostToken='';actors=[]}
async function variant(expiry){
 N=expiry?5:8;let room;stage='create isolated room';
 for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing room session');code=room.roomCode;hostToken=room.hostSessionToken;
 report('ROOM_CREATED',{roomCode:code,maxPlayers:N,variant:expiry?'unused_transient_expiry':'independent_uses'});
 for(let i=1;i<=N;i++){const name='斩击实测'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 const res=await fetch(url+'/functions/v1/acho-effect-card-library',{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify({roomCode:code,hostToken,action:'list'})});const d=await res.json();assert(res.ok&&!d.error,'library unavailable');const card=d.cards.find(x=>x.card_code==='SHENFA'&&x.enabled===true);assert(card,'card unavailable');cardId=card.id;
 stage='assign one awakening and its target effect';const roles={};for(let i=1;i<=N;i++)roles[i]=i===1||(!expiry&&i===2)?'wolf':i===4?'seer':'villager';
 await host('set_manual_roles',{assignments:roles});
 await host('set_effect_card_assignments',{assignments:{3:[cardId]}});
 await host('set_awakening_skill_assignments',{assignments:{3:[SKILL]}});
 // Readiness check for the catalog contradiction: current implementation requires preselection.
 try{await host('start_game');throw Error('test requires valid selected-card configuration; unexpectedly started without selection')}catch(e){if(!/斩击|split.*(?:required|missing)|awakening_split/i.test(e.message))throw e;report('NO_PRESELECTION_DENIED',{message:String(e.message).slice(0,120)});}
 await host('set_awakening_split_card_assignments',{assignments:{3:cardId}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});
 await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate();assert(phase(s)==='opening'&&engine(s).players.filter(x=>(x.awakeningSkills||[]).length).length===1,'wrong opening assignments');
 const opening=engine(s).openingOperationsDeadline;
 stage='normal opening activation';
 const a=pick(3);const activation=await player(a,'submit_opening_operation',{operationId:SKILL,choice:cardId});
 assert(activation.ok&&activation.enabled&&activation.splitApplied&&activation.copyId&&activation.copyId!==cardId,'no split');
 const copyId=activation.copyId;let own=await pstate(a),original=own.me.effectCards.find(x=>x.id===cardId),copy=own.me.effectCards.find(x=>x.id===copyId);
 assert(own.me.effectCards.length===2&&original?.name===card.name&&copy?.sourceCardId===cardId&&copy?.splitVariant==='transient'&&copy?.transientUntilGameEnd===true,'split card identities incorrect');
 assert(own.me.effectCardsUsed===0,'activation wrongly consumes effect charge');
 report('SPLIT_CREATED',{originalName:original.name,copyName:copy.name,catalogNameMatches:copy.name===card.name+'（转瞬）',originalIndependent:true,transientIndependent:true});
 const other=await pstate(pick(4));assert(!other.me.effectCards.length&&!other.me.awakeningSkills.length&&!JSON.stringify(other.publicState).includes(copyId),'privacy breach');
 s=await hstate();assert(engine(s).players.find(p=>Number(p.seat)===3)?.awakeningSkillChoices?.[SKILL]?.splitApplied,'host split record missing');
 await denied(()=>player(a,'skip_opening_operation',{operationId:SKILL}),/不能撤销|already|activated|invalid_opening_operation/);
 await until(opening);s=await hstate();if(phase(s)==='opening')await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening not settled');
 stage='independent original card action and normal victory';
 const hit=await use(a,cardId,1);assert(hit.ok&&hit.executed&&Number(hit.used)===1&&hit.targetSeat===1,'original not executed');
 own=await pstate(a);s=await hstate();assert(own.me.effectCardsUsed===1&&own.me.usedEffectCards.some(c=>c.id===cardId),'original usage not recorded');
 assert((await pstate(pick(1))).me.alive===false,'original elimination did not persist');
 if(expiry){
  assert(phase(s)==='ended'&&s.publicState?.winner==='光明阵营','last wolf elimination did not end with light victory');
  assert(!own.me.effectCards.some(c=>c.id===copyId)&&!own.me.usedEffectCards.some(c=>c.id===copyId),'unused transient not removed by actual victory');
  report('GAME_PASS',{roomCode:code,variant:'unused_transient_expiry',holders:1,originalUsed:1,unusedCopyRemovedBeforeReset:true,winner:s.publicState.winner});
 }else{
  assert(phase(s)==='night'&&own.me.effectCards.length===1&&own.me.effectCards[0].id===copyId,'original consumption affected transient');
  await denied(()=>use(a,cardId,2),/effect_card_not_owned/);
  const hit2=await use(a,copyId,2);assert(hit2.ok&&hit2.executed&&Number(hit2.used)===2&&hit2.targetSeat===2,'transient not independently executed');
  own=await pstate(a);s=await hstate();assert(own.me.effectCardsUsed===2&&own.me.effectCards.length===0&&[cardId,copyId].every(id=>own.me.usedEffectCards.some(c=>c.id===id)),'two independent uses not retained');
  assert((await pstate(pick(2))).me.alive===false&&phase(s)==='ended'&&s.publicState?.winner==='光明阵营','transient elimination or victory missing');
  const records=(s.hostState?.usageRecords||[]).filter(x=>x.event_type==='effect_card_used'&&x.payload?.cardCode==='SHENFA'&&x.payload.outcome==='success');
  assert([cardId,copyId].every(id=>records.some(x=>x.payload.cardId===id)),'host separate use records missing');
  report('GAME_PASS',{roomCode:code,variant:'independent_uses',holders:1,independentCharges:2,originalReuseDenied:true,hostRecords:records.length,winner:s.publicState.winner});
 }
}
(async()=>{for(const expiry of [false]){try{await variant(expiry)}catch(e){report('VARIANT_FAILED',{stage,roomCode:code,error:String(e.message).split('\n')[0].slice(0,220)});throw e}finally{await clean()}}})().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1});
