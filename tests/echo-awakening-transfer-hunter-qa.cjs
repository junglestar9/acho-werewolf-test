// Actual Echo AW-002+AW-004+AW-006 scent hunter, guard and flame triple.
// No DB writes outside the game's existing public functions; no tokens written to logs.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),vm=require('node:vm');
// Exact deployed voting helper from player.html, commit 42553c0b6cafc5323b048c21fa75386016c4cdd5.
const deployedVoteCode="/* PLAYER_DAY_VOTE_RETRY_BEGIN: retry only optimistic-version conflicts, preserve the vote choice. */\nlet playerDayVoteView=null;\nlet playerDayVotePending=null;\nfunction samePlayerDayBallot(a,b){\n return !!a&&!!b&&a.roomCode===b.roomCode&&a.token===b.token&&a.kind===b.kind&&a.round===b.round;\n}\nfunction setPlayerDayVoteBusy(busy,message){\n document.querySelectorAll('#player [data-day-vote],#player #dayAbstain').forEach(btn=>{btn.disabled=busy});\n if(message&&$('dayVoteSelection'))$('dayVoteSelection').textContent=message;\n}\nfunction syncPlayerDayVoteView(publicState,alive){\n const phase=String(publicState?.phase||'');\n playerDayVoteView=s.mode==='player'&&alive&&['voting','runoff'].includes(phase)?{\n  roomCode:s.code,token:s.player,round:Number(publicState?.round||0),\n  kind:phase==='runoff'?'runoff_vote':'vote',deadline:Number(publicState?.dayFlow?.deadline||0)\n }:null;\n if(samePlayerDayBallot(playerDayVotePending,playerDayVoteView))setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n}\nasync function submitPlayerDayVote(selection){\n const view=playerDayVoteView;\n if(!view||samePlayerDayBallot(playerDayVotePending,view))return;\n const request={...view,selection:selection.abstain?{abstain:true}:{targetSeat:Number(selection.targetSeat)}};\n playerDayVotePending=request;\n setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n let feedback='';\n try{\n  // Retry through the ballot window; the deadline remains the hard stop.\n  const maxAttempts=24;\n  for(let attempt=0;attempt<maxAttempts;attempt++){\n   if(playerDayVotePending!==request||!samePlayerDayBallot(request,playerDayVoteView)||s.mode!=='player'||s.code!==request.roomCode||s.player!==request.token)return;\n   const deadline=Number(playerDayVoteView.deadline||request.deadline||0);\n   if(deadline&&serverNow()>=deadline)throw Error('voting_closed');\n   try{\n    await api('day',{roomCode:request.roomCode,role:'player',token:request.token,action:'submit_vote',kind:request.kind,round:request.round,...request.selection});\n    feedback=request.selection.abstain?'已提交弃票，倒数结束前可更换':'已投给 '+request.selection.targetSeat+' 号，倒数结束前可更换';\n    return;\n   }catch(err){\n    if(err.message!=='state_conflict_retry'||attempt===maxAttempts-1)throw err;\n    const remaining=deadline?deadline-serverNow():Infinity;\n    if(remaining<=150)throw Error('voting_closed');\n    // Keep jitter to avoid synchronized requests, without burning the short vote window.\n    const backoff=60+Math.min(140,20*attempt)+Math.random()*180;\n    await new Promise(resolve=>setTimeout(resolve,Math.min(backoff,remaining-120)));\n   }\n  }\n }catch(err){\n  feedback=err.message==='voting_closed'?'投票倒数已结束，请查看最终记录':err.message==='state_conflict_retry'?'房间繁忙，投票尚未确认，请在倒数结束前重试':'投票失败：'+err.message;\n }finally{\n  if(playerDayVotePending===request){\n   playerDayVotePending=null;\n   if(samePlayerDayBallot(request,playerDayVoteView)){\n    setPlayerDayVoteBusy(false,feedback);\n    if(feedback)say(feedback);\n    await refresh().catch(()=>{});\n   }\n  }\n }\n}\n/* PLAYER_DAY_VOTE_RETRY_END */";
const src=fs.readFileSync('crossborder-v1/host.html','utf8');
const cfg=src.match(/const\s+URL\s*=\s*['"]([^'"]+)['"]\s*,\s*KEY\s*=\s*['"]([^'"]+)['"]/);
assert(cfg,'could not locate existing frontend config');const [_,url,key]=cfg;
assert(url==='https://yukyfbxyhpkoaxrgvxfs.supabase.co'&&key,'Echo project only');
const sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
const N=15;
const metrics={voteConflicts:0,heartbeatFailures:0,totalVotes:0,eligibleVotes:0};
let code='',hostToken='',screenToken='',browser,actors=[],stage='create room',cardId='';
const report=(s,o={})=>console.log('AWAKENING_QA',s,JSON.stringify(o));
async function api(fn,body,oneAttempt=false){
 const endpoint='acho-werewolf-'+fn+(['host','day','resolve'].includes(fn)?'-test':'');
 const max=oneAttempt?1:(body.action==='submit_vote'?8:4);
 for(let n=0;n<max;n++){
  const r=await fetch(url+'/functions/v1/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify(body),signal:AbortSignal.timeout(18000)});
  let d;try{d=await r.json()}catch{if(body.action==='submit_vote'&&[502,503,504].includes(r.status)&&n<max-1){report('TRANSIENT_VOTE_HTTP_RETRY',{http:r.status,attempt:n+1});await sleep(300+Math.random()*350+140*n);continue}throw Error(endpoint+' non-JSON HTTP '+r.status)}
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













const skills=(process.env.QA_AWAKENINGS||'').split(',').filter(Boolean);
const mirrorTarget=null,mirrorSeat=null;assert(!process.env.QA_MIRROR_TARGET,'no mirror target in this suite');
assert(skills.length===3&&new Set(skills).size===3&&skills.every(x=>/^AW-00[1-6]$/.test(x)),'invalid awakening triple');
const has=c=>skills.includes(c);assert(!has('AW-001')&&has('AW-002')&&has('AW-004')&&has('AW-006'),'Expected scent hunter + guard + flame, no mirror');const scentRole='hunter',scentSeat=7;
const holders={'AW-001':8,'AW-002':scentSeat,'AW-003':9,'AW-004':10,'AW-005':12,'AW-006':13};
const roles={1:'wolf',2:'wolf',3:'wolf',4:'wolf',5:'witch',6:'seer',7:'hunter'};for(let i=8;i<=N;i++)roles[i]='villager';
const verified=new Set();let nativeChecked=false,silentTarget=null,guardDone=false,flameDone=false,hunterSilenceDone=false,copyUsed=false,slashId=null,copyId=null;
const aliveSeat=(s,seat)=>engine(s).players.find(p=>Number(p.seat)===seat)?.alive!==false;
const aliveCount=s=>engine(s).players.filter(p=>p.alive!==false).length;
const wolves=s=>engine(s).players.filter(p=>p.alive!==false&&p.faction==='wolf').map(p=>Number(p.seat)).sort((a,b)=>a-b);
async function reject(fn,re){let ok=false;try{await fn()}catch(e){if(re.test(e.message))ok=true;else throw e}assert(ok,'unexpected action success');}
async function night(n){
 stage='night '+n;let s=await hstate();const living=wolves(s);assert(living.length,'no wolves in night');
 let knife;if(has('AW-004')&&!guardDone)knife=11;
 else if(has('AW-006')&&!flameDone)knife=13;
 
 else if(mirrorTarget==='hunter'&&!copyUsed)knife=8;
 else knife=[15,14,11,13,8,9,10,12].find(x=>aliveSeat(s,x)&&x!==silentTarget&&!living.includes(x)&&!skills.some(c=>holders[c]===x&&!verified.has(c)));
 assert(knife&&aliveSeat(s,knife),'no valid knife target');
 const wasGuard=has('AW-004')&&!guardDone&&knife===11,wasFlame=has('AW-006')&&!flameDone&&knife===13;
 if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 const done=new Set();let mirrorSaved=false,nightScentShot=null;
 for(let i=0;i<9;i++){
  s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;
  if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
  assert(['wolf','witch','seer','hunter_scent'].includes(role)&&!done.has(role),'unexpected night role '+role);
  if(role==='wolf'){for(const seat of living)assert((await player(pick(seat),'wolf_vote',{targetSeat:knife})).submitted,'wolf action failed');}
  else if(role==='witch'){
   if(aliveSeat(s,5)){
    if(silentTarget===5){const p=await pstate(pick(5));assert(!p.canWitchSave&&!p.canWitchPoison,'silenced witch availability wrong');await reject(()=>player(pick(5),'witch_poison',{targetSeat:living[0]}),/awakening_silenced/);report('SILENCED_NATIVE_DENIED',{seat:5,role:'witch'});}
    else assert((await player(pick(5),'witch_pass')).passed,'witch pass failed');
   }
   if(mirrorTarget==='witch'&&!copyUsed&&aliveSeat(s,8)){
    const q=await player(pick(8),'witch_select_stolen_potion',{potionType:'save'});assert(q.selected&&q.potionType==='save','mirror potion choice denied');
    const z=await player(pick(8),'witch_save',{targetSeat:knife});assert(z.submitted,'mirror potion usage denied');
    const p=await pstate(pick(8));assert(p.privateState?.stolenPotion?.used===true,'mirror potion not consumed');copyUsed=true;mirrorSaved=true;verified.add('AW-001');report('MIRROR_WITCH_USED',{seat:8,target:knife});
   }
  }else if(role==='seer'){
   // Submit both independent actions before making additional state reads.
   let mirroredSubmitted=false,scentSubmitted=false,nativeSubmitted=false,nativeSilenceDenied=false;
   const needMirror=has('AW-001')&&mirrorTarget==='seer'&&!copyUsed&&aliveSeat(s,8),nativeAlive=aliveSeat(s,6);
   if(nativeAlive&&has('AW-002')&&scentRole==='seer'){
    const second=[14,15,11,13,10].find(z=>aliveSeat(s,z)&&z!==living[0]);assert(second,'missing second check target');
    try{const q=await player(pick(6),'seer_check',{targetSeats:[living[0],second]});assert(q.submitted,'double check denied');scentSubmitted=true;}
    catch(err){if(!verified.has('AW-002')||!err.message.includes('role_turn_expired'))throw err;report('OPTIONAL_SCENT_WINDOW_EXPIRED',{round:n,previousVerified:true});}
   }
   if(needMirror){assert((await player(pick(8),'seer_check',{targetSeat:living[0]})).submitted,'mirror seer action denied');mirroredSubmitted=true;}
   if(nativeAlive&&(!has('AW-002')||scentRole!=='seer')){
    if(silentTarget===6){await reject(()=>player(pick(6),'seer_check',{targetSeat:living[0]}),/awakening_silenced/);nativeSilenceDenied=true;}
    else {try{assert((await player(pick(6),'seer_check',{targetSeat:living[0]})).submitted,'seer check denied');nativeSubmitted=true;nativeChecked=true;}catch(err){if(!err.message.includes('role_turn_expired'))throw err;report('OPTIONAL_NATIVE_SEER_TIMEOUT',{round:n,previousVerified:nativeChecked,unrelatedNativeAction:true});}}
   }
   if(mirroredSubmitted){const p=await pstate(pick(8));assert(p.privateState?.copiedSkillUsed===true&&p.privateState?.privateResult?.role==='wolf','copied seer action not recorded');copyUsed=true;verified.add('AW-001');report('MIRROR_ACTED',{owner:8,target:living[0],oneUse:true,silenced:silentTarget===8});}
   if(scentSubmitted){const p=await pstate(pick(6)),results=(p.privateState?.awakeningScentChecks||[]).filter(x=>Number(x.round)===n);assert(results.length===2&&results.some(x=>Number(x.seat)===living[0]&&x.alignment==='wolf')&&results.some(x=>x.alignment==='good'),'double check result incorrect');verified.add('AW-002');report('SCENT_DOUBLE_CHECK',{seat:6,round:n,targets:results.map(x=>x.seat),silenced:silentTarget===6});}
   if(nativeSilenceDenied){const p=await pstate(pick(6));assert(!p.canSeerCheck,'silenced native seer available');report('SILENCED_NATIVE_DENIED',{seat:6,role:'seer'});}
  }else if(role==='hunter_scent'){const owner=await pstate(pick(scentSeat));if(!owner.me.alive){assert(verified.has('AW-002')&&!owner.canHunterScent,'dead scent hunter retained active permission');report('SCENT_HUNTER_DEAD_NO_ACTION',{round:n,alive:false,canHunterScent:false});}else {assert(owner.role==='hunter'&&owner.canHunterScent&&owner.me.alive&&!owner.canHunterShot,'scent hunter active permissions wrong');if(n===1||(has('AW-006')&&!flameDone)){await reject(()=>player(pick(scentSeat),'hunter_scent_shot',{targetSeat:scentSeat}),/invalid_hunter_scent_target/);assert((await player(pick(scentSeat),'hunter_scent_pass')).submitted,'scent pass denied');report('SCENT_HUNTER_ACTIVE',{round:n,action:'pass'});}else{const target=[14,11,13,10,15].find(x=>aliveSeat(s,x)&&x!==knife&&x!==scentSeat&&x!==silentTarget&&x!==9&&!skills.some(c=>holders[c]===x&&!verified.has(c)));assert(target,'scent hunter shot target missing');assert((await player(pick(scentSeat),'hunter_scent_shot',{targetSeat:target})).submitted,'scent shot denied');nightScentShot=target;report('SCENT_HUNTER_ACTIVE',{round:n,action:'shot',target});}}}
  done.add(role);s=await hstate();e=engine(s);
  if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)});
 }
 s=await hstate();assert(engine(s).nightComplete&&done.has('wolf'),'night incomplete');await api('resolve',{roomCode:code,hostToken});s=await hstate();
 if(wasGuard&& !mirrorSaved){
  const req=engine(s).pendingAwakeningGuard;assert(req?.requestId&&Number(req.guardianSeat)===10&&Number(req.targetSeat)===11&&aliveSeat(s,11),'guard host prompt incorrect');
  assert((await pstate(pick(10))).me.awakeningGuard?.status==='待主持裁定','guard owner prompt missing');
  await host('resolve_awakening_guard',{requestId:req.requestId,decision:'success'});s=await hstate();if(phase(s)==='night')await api('resolve',{roomCode:code,hostToken});s=await hstate();
  const g=(engine(s).awakeningGuards||[]).find(x=>Number(x.guardianSeat)===10);
  assert(g?.used===true&&g.lastDecision==='success'&&aliveSeat(s,10)&&aliveSeat(s,11),'guard success not applied');guardDone=true;verified.add('AW-004');report('GUARD_SUCCESS',{guardian:10,target:11,consumed:true});
 }
 if(wasFlame&& !mirrorSaved){
  const req=engine(s).pendingAwakeningFlame;assert(req?.requestId&&Number(req.seat)===13&&req.source==='night'&&aliveSeat(s,13),'flame host prompt incorrect');
  await host('confirm_awakening_flame',{requestId:req.requestId});s=await hstate();if(phase(s)==='night')await api('resolve',{roomCode:code,hostToken});s=await hstate();
  const actor=engine(s).players.find(x=>Number(x.seat)===13),history=(engine(s).awakeningFlameHistory||[]).find(x=>x.requestId===req.requestId);
  assert(actor?.alive!==false&&engine(s).awakeningFlameUsed?.[actor.id]===true&&history?.confirmed===true&&!engine(s).pendingAwakeningFlame,'flame confirmation state wrong');
  flameDone=true;verified.add('AW-006');report('FLAME_CONFIRMED',{seat:13,alive:true,confirmed:true});
 }
 if(mirrorTarget==='hunter'&&knife===8&&!copyUsed){
  assert(phase(s)==='hunter'&&(engine(s).pendingHunters||[]).includes(8),'copied hunter passive queue missing');
  const e=engine(s);assert((await pstate(pick(8))).canHunterShot,'copied hunter cannot shoot');await until(e.hunterIntroDeadline);
  const target=[14,15,11,13,9].find(x=>aliveSeat(s,x)&&!skills.some(c=>holders[c]===x&&!verified.has(c))&&x!==11&&x!==13);assert(target,'no copied hunter shot target');const hit=await pday(pick(8),'hunter_shot',{targetSeat:target});assert(hit.ok,'copied hunter shot denied');s=await hstate();const owner=await pstate(pick(8));assert(owner.privateState?.copiedSkillUsed===true&&!aliveSeat(s,target)&&(engine(s).hunterHistory||[]).some(x=>Number(x.hunterSeat)===8&&x.action==='shot'),'copied hunter shot not settled');copyUsed=true;verified.add('AW-001');report('MIRROR_HUNTER_USED',{seat:8,target,markedUsed:true});
 }
 if(has('AW-005')&&silentTarget===7&&knife===7&&!mirrorSaved){
  if(phase(s)==='hunter'){
   const q=await pstate(pick(7));assert(!q.me.alive&&!q.canHunterShot,'silenced hunter can shoot');
   if(engine(s).hunterIntroDeadline)await until(engine(s).hunterIntroDeadline);
   await pday(pick(7),'hunter_shot',{targetSeat:living[0]});s=await hstate();
   const hist=(engine(s).hunterHistory||[]).find(x=>Number(x.hunterSeat)===7&&x.action==='silenced_skip');assert(hist&&aliveSeat(s,living[0]),'silenced hunter shot changed target');
  }else assert(!(engine(s).pendingHunters||[]).includes(7),'silenced hunter pending');
  hunterSilenceDone=true;report('SILENCED_HUNTER_DENIED',{seat:7,aliveWolf:true});
 }
 if(nightScentShot===null&&!verified.has('AW-002'))assert(aliveSeat(s,scentSeat),'scent hunter died after pass');if(nightScentShot!==null){if(silentTarget===scentSeat){assert(!aliveSeat(s,scentSeat)&&!aliveSeat(s,nightScentShot),'silenced scent hunter active did not independently settle');const owner=await pstate(pick(scentSeat));assert(!owner.canHunterShot,'silenced native passive still enabled');const wolf=wolves(s)[0];assert(wolf,'silence passive test lacks wolf');if(phase(s)==='hunter'&&(engine(s).pendingHunters||[]).includes(scentSeat)){if(engine(s).hunterIntroDeadline)await until(engine(s).hunterIntroDeadline);await pday(pick(scentSeat),'hunter_shot',{targetSeat:wolf});s=await hstate();assert((engine(s).hunterHistory||[]).some(x=>Number(x.hunterSeat)===scentSeat&&x.action==='silenced_skip'),'native passive not skipped');}else assert(!(engine(s).pendingHunters||[]).includes(scentSeat),'silenced native passive pending');assert(aliveSeat(s,wolf),'native silenced passive removed wolf');hunterSilenceDone=true;verified.add('AW-002');report('SCENT_HUNTER_ACTIVE_NATIVE_SILENCED',{round:n,sacrificed:scentSeat,activeTarget:nightScentShot,wolfAlive:wolf});}else{assert(phase(s)==='hunter'&&!aliveSeat(s,scentSeat)&&!aliveSeat(s,nightScentShot)&&(engine(s).pendingHunters||[]).includes(scentSeat),'scent hunter simultaneous sacrifice or passive queue wrong');const owner=await pstate(pick(scentSeat));assert(owner.canHunterShot,'native passive shot not available');await until(engine(s).hunterIntroDeadline);const finalWolf=wolves(s)[0];assert(finalWolf,'passive target missing');assert((await pday(pick(scentSeat),'hunter_shot',{targetSeat:finalWolf})).ok,'native passive denied');s=await hstate();assert(!aliveSeat(s,finalWolf)&&(engine(s).hunterHistory||[]).some(x=>Number(x.hunterSeat)===scentSeat&&x.action==='shot'),'passive shot not settled');verified.add('AW-002');report('SCENT_HUNTER_PASSIVE',{round:n,sacrificed:scentSeat,activeTarget:nightScentShot,passiveTarget:finalWolf});}}assert(phase(s)==='day'||phase(s)==='ended','night settlement did not reach day or real victory');
 assert(wasGuard||wasFlame||mirrorSaved?aliveSeat(s,knife):!aliveSeat(s,knife),'night death expected state wrong');
 if(has('AW-005')&&silentTarget!=null){const victim=await pstate(pick(silentTarget));if(s.publicState?.status==='in_game'){assert(victim.me.awakeningSilenced===true,'silence indicator missing during game');if(silentTarget!==7||hunterSilenceDone)verified.add('AW-005');}else{assert(s.publicState?.status==='ended'&&victim.me.awakeningSilenced===false,'ended-game silence indicator must expire');assert(verified.has('AW-005')||(silentTarget===7&&hunterSilenceDone),'silence never verified while active');verified.add('AW-005');report('SILENCE_EXPIRED_AT_VICTORY',{target:silentTarget,previousVerified:true});}}
 report('NIGHT_RESOLVED',{round:n,knife,guard:wasGuard,flame:wasFlame,dead:engine(s).players.filter(p=>p.alive===false).map(p=>Number(p.seat))});return s;
}
async function dayRound(n,exile,s,expectedAlive,expectedWinner=null){
  const round=n;const aliveActors=actors.filter(a=>engine(s).players.some(p=>Number(p.seat)===a.seat&&p.alive!==false));assert(aliveActors.length===expectedAlive,'living count incorrect before vote');
 stage='day speaking flow round '+round;
 await host('start_day_flow');

 // Authorized host shortcuts preserve stages while removing idle waiting.
 s=await hstate();assert(engine(s).dayFlow?.stage==='speech','speech phase did not start');
 await host('start_day_discussion');s=await hstate();assert(engine(s).dayFlow?.stage==='discussion','discussion did not start');
 await host('start_day_voting');s=await hstate();report('ACCELERATED_DAY_FLOW',{round,hostControls:true});
 assert(phase(s)==='voting','voting did not open');
 const votingDeadline=engine(s).dayFlow?.deadline;
 report('VOTING_OPEN',{round,eligible:aliveActors.length,remainingMs:Math.max(0,Number(votingDeadline)-Date.now())});
 stage='submit simultaneous real votes round '+round;
 const voteStart=Date.now(),priorConflicts=metrics.voteConflicts;
 // The real player token and atomic vote endpoint are unchanged. Avoid an unnecessary
 // concurrent state read just before voting; the host has confirmed this ballot's public phase.
 const voteResults=await Promise.allSettled(aliveActors.map(async(a,index)=>{
  await sleep(index*15);const target=a.seat===exile?aliveActors.find(x=>x.seat!==exile).seat:exile;
  const v=await pday(a,'submit_vote',{kind:'vote',round,targetSeat:target});assert(v.ok&&v.submitted,'vote not confirmed');
  report('PLAYER_VOTE',{round,seat:a.seat,target,submitted:true,actualPlayerAPI:true});return v;
 }));
 const failed=voteResults.map((v,index)=>v.status==='rejected'?{seat:aliveActors[index].seat,error:String(v.reason?.message).slice(0,180)}:null).filter(Boolean);
 const accepted=voteResults.filter(v=>v.status==='fulfilled').length;
 const ballot={round,eligible:aliveActors.length,accepted,failed,conflictRetries:metrics.voteConflicts-priorConflicts,elapsedMs:Date.now()-voteStart,actualPlayerAPI:true};
 metrics.totalVotes+=accepted;metrics.eligibleVotes+=aliveActors.length;report('VOTE_METRICS',ballot);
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







 assert(accepted>=Math.floor(aliveActors.length/2)+1&&recorded===accepted,'insufficient recorded votes for normal exile');
 assert((last.eliminated||[]).some(p=>Number(p.seat)===exile),'expected controlled exile missing');
 if(expectedWinner){assert((pub.winner||final.winner)===expectedWinner,'winner incorrect after day vote');assert((pub.status||final.status)==='ended'||phase(s)==='finished'||phase(s)==='ended','victory did not end round');return s;}
 assert(!(pub.winner||final.winner),'unexpected early victory');
 if(phase(s)==='day')await day('start_next_night');s=await hstate();assert(phase(s)==='night'&&Number(engine(s).round)===n+1,'next night not reached');
 return s;
}






async function main(){
 let room;for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing room session');code=room.roomCode;hostToken=room.hostSessionToken;report('ROOM_CREATED',{roomCode:code,maxPlayers:N,skills,project:'Echo'});
 for(let i=1;i<=N;i++){const name='觉醒组合'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 const assignments={};for(const c of skills)assignments[holders[c]]=[c];
 await host('set_manual_roles',{assignments:roles});
 if(has('AW-003')){
  const res=await fetch(url+'/functions/v1/acho-effect-card-library',{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify({roomCode:code,hostToken,action:'list'})});const cat=await res.json();const card=cat.cards?.find(x=>x.card_code==='SHENFA'&&x.enabled===true);assert(card,'slash mother card missing');slashId=card.id;
  await host('set_effect_card_assignments',{assignments:{9:[slashId]}});
 }else await host('set_effect_card_assignments',{assignments:{}});
 await host('set_awakening_skill_assignments',{assignments});
 if(has('AW-003'))await host('set_awakening_split_card_assignments',{assignments:{9:slashId}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate();assert(phase(s)==='opening','opening missing');
 const active=engine(s).players.filter(x=>(x.awakeningSkills||[]).length);
 assert(active.length===3&&active.every(x=>x.awakeningSkills.length===1)&&engine(s).players.reduce((a,p)=>a+(p.effectCards||[]).length,0)===(has('AW-003')?1:0),'wrong awakening/effect allocation');
 stage='awakening activation';
 for(const c of skills){const choice=c==='AW-001'?String(mirrorSeat):c==='AW-004'?'11':c==='AW-003'?slashId:'启用';const a=await player(pick(holders[c]),'submit_opening_operation',{operationId:c,choice});assert(a.ok&&a.enabled,'awakening activation failed '+c);
  if(c==='AW-003'){assert(a.splitApplied&&a.copyId&&a.copyId!==slashId,'transient not created');copyId=a.copyId;const p=await pstate(pick(9));assert(p.me.effectCards.length===2&&p.me.effectCards.some(x=>x.id===copyId&&x.transientUntilGameEnd),'split card identities incorrect');}
  if(c==='AW-005'){silentTarget=Number(a.targetSeat);assert(silentTarget!==12&&silentTarget>=1&&silentTarget<=N,'random silence target invalid');await reject(()=>player(pick(12),'submit_opening_operation',{operationId:c,choice:'启用'}),/awakening_silence_locked/);}
 }
 await host('finish_opening_operations',{force:true});s=await hstate();assert(phase(s)==='night','opening not settled');
 if(has('AW-001')){const p=await pstate(pick(8)),choice=p.me.awakeningSkillChoices['AW-001'];assert(p.role==='villager'&&choice?.decision==='revealed','mirror selection not settled');if(['wolf','villager'].includes(mirrorTarget)){assert(!p.copiedRole&&choice.copyFailed===true&&choice.targetRole===mirrorTarget,'invalid target not consumed');await reject(()=>player(pick(8),'submit_opening_operation',{operationId:'AW-001',choice:'6'}),/opening|awakening|phase/i);verified.add('AW-001');copyUsed=true;report('MIRROR_INVALID_TARGET',{targetRole:mirrorTarget,copyFailed:true,noCopy:true});}else assert(p.copiedRole===mirrorTarget,'mirror copied role invalid');}
 if(has('AW-005')){const victim=await pstate(pick(silentTarget));assert(victim.me.awakeningSilenced===true&&!victim.me.awakeningSkillChoices?.['AW-005'],'silence visibility wrong');report('SILENCE_LOCKED',{owner:12,target:silentTarget,targetRole:roles[silentTarget]});}
 if(has('AW-003')){
  const targets=wolves(s).filter(x=>x!==silentTarget).slice(0,2);assert(targets.length===2,'not enough wolves for split test');
  for(const [i,id] of [slashId,copyId].entries()){const q=await player(pick(9),'use_effect_card',{cardId:id,targetSeat:targets[i],usageId:crypto.randomUUID()});assert(q.executed&&Number(q.used)===i+1,'split independent charge failed');}
  s=await hstate();const p=await pstate(pick(9));assert(targets.every(t=>!aliveSeat(s,t))&&p.me.effectCardsUsed===2&&p.me.effectCards.length===0&&[slashId,copyId].every(x=>p.me.usedEffectCards.some(y=>y.id===x)),'split consumption or actual eliminations invalid');
  verified.add('AW-003');report('SLASH_INDEPENDENT_CHARGES',{holder:9,targets,motherAndTransient:true});
 }
 for(let n=1;n<=6;n++){
  s=await night(n);if(phase(s)==='ended'){assert((s.publicState?.winner||engine(s).winner)==='光明阵营','unexpected winner');break;}const living=wolves(s);assert(living.length,'day without wolves');
  const remaining=!verified.has('AW-002')||(mirrorTarget==='hunter'&&!copyUsed)||(has('AW-004')&&!guardDone)||(has('AW-006')&&!flameDone)||(has('AW-005')&&silentTarget===7&&!hunterSilenceDone);
  let exile=living[0];if(living.length===1&&remaining)exile=[14,15,11,13].find(x=>aliveSeat(s,x)&&(!has('AW-006')||x!==13)&&(!has('AW-004')||x!==11));
  assert(exile,'no viable exile');
  const final=living.length===1&&living.includes(exile);s=await dayRound(n,exile,s,aliveCount(s),final?'光明阵营':null);if(final)break;
 }
 assert(phase(s)==='ended'&&(s.publicState?.winner||engine(s).winner)==='光明阵营','normal victory missing');
 assert(verified.size===3&&skills.every(x=>verified.has(x)),'not every awakening actually verified '+[...verified]);
 assert(metrics.totalVotes===metrics.eligibleVotes&&metrics.voteConflicts===0,'vote conflict or omission');
 report('GAME_PASS',{roomCode:code,awakeningSkills:skills,mirrorTarget,scentHolderRole:scentRole,holders:3,ordinaryEffects:has('AW-003')?'slash mother only':0,verified:[...verified],accelerated:true,project:'Echo',winner:'光明阵营',totalVotes:metrics.totalVotes,eligibleVotes:metrics.eligibleVotes,conflicts:metrics.voteConflicts});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});

