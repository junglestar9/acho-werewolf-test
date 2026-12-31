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
 await host('set_effect_card_assignments',{assignments:{6:[cardId],7:[cardId],8:[cardId],9:[cardId],10:[cardId],11:[cardId],13:[cardId]}});await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:true,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate();const opening=engine(s).openingOperationsDeadline;assert(phase(s)==='opening'&&engine(s).players.every(x=>!(x.awakeningSkills||[]).length),'wrong opening/awakening');

 stage='opening choose target and verify consume only at settlement';
 await reject(()=>choose(6,6),/HTTP 400|移花接木请先选择/);
 const choices={6:4,7:3,8:5,9:1,10:12,11:3,13:4};
 for(const [seat,target] of Object.entries(choices)){const q=await choose(Number(seat),target);assert(q.ok&&q.decision==='use','choice not saved')}
 const early=await pstate(pick(6));assert(early.me.effectCardsUsed===0&&early.me.effectCards.length===1&&!early.me.stolenRoleSkill,'copy happened before opening ended');
 await until(opening);s=await hstate();if(phase(s)==='opening')await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening not settled');
 const expected={6:'seer',7:'witch',8:'hunter',9:null,10:null,11:'witch',13:'seer'};
 for(const [seat,role] of Object.entries(expected)){const q=await pstate(pick(Number(seat)));assert(q.role==='villager'&&(q.me.stolenRoleSkill||null)===role&&q.me.effectCardsUsed===1&&q.me.effectCards.length===0,'copy/consume mismatch seat '+seat);report('OPENING_RESULT',{seat:Number(seat),role:q.role,skill:role,used:q.me.effectCardsUsed});}
 const records=(s.hostState?.usageRecords||[]).filter(x=>x.event_type==='effect_card_used'&&x.payload?.cardCode==='YIHUAJEMU');
 assert(records.length===7&&records.filter(x=>x.payload.outcome==='failed').length===2,'host records mismatch');
 stage='first night actual stolen skills';if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 const done=new Set();
 let nativeWitchCanSave=null,nativeWitchCanPoison=null;
 for(let i=0;i<9;i++){s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
 assert(['wolf','witch','seer'].includes(role)&&!done.has(role),'unexpected night role '+role);
 if(role==='wolf'){for(const a of [pick(1),pick(2)])assert((await player(a,'wolf_vote',{targetSeat:5})).submitted,'wolf attack failed');}
 else if(role==='witch'){
 const [select,retainedSelect]=await Promise.all([player(pick(7),'witch_select_stolen_potion',{potionType:'poison'}),player(pick(11),'witch_select_stolen_potion',{potionType:'save'})]);assert(select.selected&&select.potionType==='poison'&&retainedSelect.selected&&retainedSelect.potionType==='save','potion selection failed');
 const [native,saveDenied,poisonDenied,passDenied,wrongSaveDenied,wrongPoisonDenied]=await Promise.all([pstate(pick(3)),reject(()=>player(pick(3),'witch_save',{targetSeat:5}),/role_not_allowed/),reject(()=>player(pick(3),'witch_poison',{targetSeat:9}),/role_not_allowed/),reject(()=>player(pick(3),'witch_pass'),/role_not_allowed/),reject(()=>player(pick(7),'witch_save',{targetSeat:5}),/尚未选择该药剂/),reject(()=>player(pick(11),'witch_poison',{targetSeat:9}),/尚未选择该药剂/)]);
 nativeWitchCanSave=native.canWitchSave;nativeWitchCanPoison=native.canWitchPoison;
 assert(nativeWitchCanSave===false&&nativeWitchCanPoison===false&&saveDenied&&poisonDenied&&passDenied,'native first-night witch skills not blocked');
 const hit=await player(pick(7),'witch_poison',{targetSeat:8});assert(hit.submitted,'stolen poison failed');
 report('NATIVE_WITCH_FIRST_NIGHT_BLOCKED',{saveDenied,poisonDenied,passDenied,wrongSaveDenied,wrongPoisonDenied});
 report('WITCH_SKILL',{selected:'poison',target:8,nativeCanSave:nativeWitchCanSave,nativeCanPoison:nativeWitchCanPoison,nativeAlive:native.me.alive});
 }
 else {
 const [hit,native,denied]=await Promise.all([player(pick(6),'seer_check',{targetSeat:1}),pstate(pick(4)),reject(()=>player(pick(4),'seer_check',{targetSeat:2}),/role_not_allowed/)]);assert(hit.submitted,'stolen seer check failed');assert(native.canSeerCheck===false&&denied,'original seer still offered first-night check');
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
 await until(e.hunterIntroDeadline);const target=seat===5?9:12;
 const hit=await pday(pick(seat),'hunter_shot',{targetSeat:target});assert(hit.ok,'hunter shot failed');report('HUNTER_SHOT',{seat,target});
 s=await hstate();
 }
 assert(phase(s)==='day','hunter queue did not finish');
 const [seer,witch,unused,original,storedPotion]=await Promise.all([pstate(pick(6)),pstate(pick(7)),pstate(pick(13)),pstate(pick(4)),pstate(pick(11))]);
 assert(seer.privateState?.stolenRoleSkillUsed===true&&seer.privateState?.privateResult?.role==='wolf','stolen check result/consumption not persisted');
 assert(witch.privateState?.stolenPotion?.type==='poison'&&witch.privateState?.stolenPotion?.used===true,'stolen poison not consumed');
 assert(unused.me.stolenRoleSkill==='seer'&&unused.stolenRoleSkillUsed!==true&&unused.role==='villager','unused copied seer not retained');
 assert(original.role==='seer'&&original.me.alive===true,'original seer identity altered');
 assert(storedPotion.me.alive&&storedPotion.privateState?.stolenPotion?.type==='save'&&storedPotion.privateState?.stolenPotion?.used===false,'unused borrowed save not retained');report('UNUSED_POTION_RETAINED',{seat:11,type:'save'});
 const dead=engine(s).players.filter(p=>p.alive===false).map(p=>Number(p.seat));assert([5,8,9,12].every(x=>dead.includes(x)),'shot or poison death not persisted');
 const hist=engine(s).hunterHistory||[];assert(hist.filter(x=>x.action==='shot'&&[5,8].includes(Number(x.hunterSeat))).length===2,'hunter history missing');

 const round=1;const aliveActors=actors.filter(a=>engine(s).players.some(p=>Number(p.seat)===a.seat&&p.alive!==false));assert(aliveActors.length===9,'expected nine living players');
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
  const target=a.seat===10?2:10;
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





 assert(accepted===9&&recorded===9&&failed.length===0,'voting incomplete');
 assert((last.eliminated||[]).some(p=>Number(p.seat)===10),'expected exile of seat 10');
 if(phase(s)==='day')await day('start_next_night');s=await hstate();assert(phase(s)==='night'&&Number(engine(s).round)===2,'night2 not reached');
 stage='second night native skill restoration';
 if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 const done2=new Set();
 for(let i=0;i<9;i++){s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
 assert(['wolf','witch','seer'].includes(role)&&!done2.has(role),'unexpected night2 role '+role);
 if(role==='wolf'){for(const a of [pick(1),pick(2)])assert((await player(a,'wolf_vote',{targetSeat:6})).submitted,'wolf attack failed');}
 else if(role==='witch'){
 const [original,borrowed]=await Promise.all([pstate(pick(3)),pstate(pick(11))]);assert(original.me.alive&&original.canWitchSave===true&&original.canWitchPoison===true,'native second-night potions not restored');assert(borrowed.canWitchSave===true&&borrowed.privateState?.stolenPotion?.used===false,'borrowed potion unavailable second night');
 const poison=await player(pick(3),'witch_poison',{targetSeat:2});assert(poison.submitted,'original witch second-night poison denied');
 const saved=await player(pick(11),'witch_save',{targetSeat:6});assert(saved.submitted,'retained borrowed potion second-night save denied');
 report('NATIVE_WITCH_RESTORED',{saveButton:true,poisonButton:true,nativePoisonSubmitted:true,borrowedSaveSubmitted:true,target:6});
 }else{
 const [original,borrower]=await Promise.all([pstate(pick(4)),pstate(pick(13))]);
 assert(original.canSeerCheck===true&&borrower.canSeerCheck===true,'native seer or retained borrowed check not available');
 const a=await player(pick(4),'seer_check',{targetSeat:2});assert(a.submitted,'native second-night seer denied');
 const b=await player(pick(13),'seer_check',{targetSeat:1});assert(b.submitted,'unused borrowed seer failed next night');
 report('NATIVE_SEER_RESTORED',{nativeCheck:true,retainedBorrowedCheck:true});
 }
 done2.add(role);s=await hstate();e=engine(s);if(!e.nightComplete&&e.activeRole===role){if(role==='seer'&&e.roleTurnDeadline){await until(e.roleTurnDeadline);s=await hstate();e=engine(s)}
 if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)})}
 }
 assert(done2.size===3&&engine(s).nightComplete,'night2 incomplete');
 await api('resolve',{roomCode:code,hostToken});s=await hstate();
 const [native2,originalSeer2,borrower2,saved6,potion11,poisoned2]=await Promise.all([pstate(pick(3)),pstate(pick(4)),pstate(pick(13)),pstate(pick(6)),pstate(pick(11)),pstate(pick(2))]);
 assert(native2.privateState?.used?.poison===true&&native2.privateState?.used?.save!==true&&saved6.me.alive===true&&poisoned2.me.alive===false&&potion11.privateState?.stolenPotion?.used===true,'native poison/independent potion status or retained rescue incorrect');
 assert(originalSeer2.privateState?.privateResult?.seat===2&&borrower2.privateState?.stolenRoleSkillUsed===true,'second-night check results not recorded');
 report('GAME_PASS',{roomCode:code,successCopies:5,failedConsumed:2,ownerIdentityRetained:true,stolenCheck:true,stolenPoison:true,unusedPotionUsedNight2:true,unusedSeerUsedNight2:true,hunterShots:2,hostRecords:7,nativeWitchFirstNightBlocked:true,nativeWitchRecovered:true,nativeSeerRecovered:true,normalVotes:recorded,conflicts:metrics.voteConflicts});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
