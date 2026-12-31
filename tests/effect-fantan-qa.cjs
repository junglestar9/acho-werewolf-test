// Authorized integration test. One isolated 10-player preview effect card QA room.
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


async function status(a){const d=await pstate(a),owned=(d.me.effectCards||[]).filter(c=>c.cardCode==='FANTAN'),used=(d.me.usedEffectCards||[]).filter(c=>c.cardCode==='FANTAN');return {seat:a.seat,alive:d.me.alive,owned:owned.length,used:used.map(x=>({trigger:x.triggerType,count:x.usedCount})),count:d.me.effectCardsUsed,choice:d.privateState?.effectCardChoices?.[cardId]?.decision||null}}
async function verify(a,{alive,owned,count,trigger}){const x=await status(a);report('CARD_STATE',x);assert(x.alive===alive&&x.owned===owned&&Number(x.count)===count,'incorrect rebound state seat '+a.seat);if(trigger)assert(x.used.length===1&&x.used[0].trigger===trigger,'wrong rebound trigger');return x}
async function uiEnable(a){
 const {chromium}=require('playwright');browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--no-sandbox']});
 const origin='http://127.0.0.1:8765',ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,storageState:{cookies:[],origins:[{origin,localStorage:[{name:'acho_ww_player_session_v1',value:JSON.stringify({mode:'player',code,player:a.token,me:{seat:a.seat,name:a.name}})}]}]}});
 const p=await ctx.newPage();try{
 await p.goto(origin+'/crossborder-v1/player.html?entry=player',{waitUntil:'domcontentloaded',timeout:45000});
 await p.waitForFunction(seat=>document.querySelector('#playerInfo')?.textContent.includes(seat+' 号')&&document.querySelector('#playerEffectCards')?.textContent.includes('反弹')&&!!document.querySelector('#playerEffectCards [data-effect-use]'),a.seat,{timeout:30000});
 const confirm=p.locator('#identityRevealConfirm');if(await confirm.isVisible())await confirm.click({timeout:10000});
 const button=p.locator('#playerEffectCards [data-effect-use]');assert(await button.isVisible(),'opening card activation is hidden');
 await button.click({timeout:10000});
 for(let i=0;i<12;i++){if((await status(a)).choice==='use'){report('REAL_UI_ACTIVATED',{seat:a.seat});return}await sleep(500)}
 throw Error('opening activation not saved');
 }finally{await ctx.close()}
}
async function night(n,knife,poison){
 stage='night '+n;let s=await hstate();if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});const done=new Set();
 const livingWolves=actors.filter(a=>a.role==='wolf'&&engine(s).players.some(p=>p.seat===a.seat&&p.alive!==false));assert(livingWolves.length===(n===1?3:2),'wrong wolf count');
 for(let i=0;i<10;i++){s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
 assert(['wolf','witch','seer'].includes(role)&&!done.has(role),'unexpected role '+role);
 if(role==='wolf'){for(const a of livingWolves){const r=await player(a,'wolf_vote',{targetSeat:knife});assert(r.ok&&r.submitted,'wolf vote failed')}report('WOLF_ATTACK',{round:n,target:knife,senders:livingWolves.map(a=>a.seat)});}
 else if(role==='witch'){const r=poison?await player(pick(4),'witch_poison',{targetSeat:poison}):await player(pick(4),'witch_pass');assert(r.ok&&(poison?r.submitted:r.passed),'witch action failed');report(poison?'POISON':'WITCH_PASS',{round:n,target:poison||null});}
 else {const r=await player(pick(5),'seer_check',{targetSeat:livingWolves[0].seat});assert(r.ok&&r.submitted,'seer check failed')}
 done.add(role);s=await hstate();e=engine(s);const kind=({wolf:'wolf_vote',witch:poison?'witch_poison':'witch_pass',seer:'seer_check'}[role]);assert((e.actions||[]).filter(a=>a.type===kind).length===(role==='wolf'?livingWolves.length:1),'night action not recorded '+role);
 if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)});
 }
 assert(done.size===3,'night roles incomplete');s=await hstate();assert(engine(s).nightComplete,'night not complete');await api('resolve',{roomCode:code,hostToken});return hstate()
}
async function main(){
 let room;for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing room session');code=room.roomCode;hostToken=room.hostSessionToken;report('ROOM_CREATED',{roomCode:code,maxPlayers:N});
 for(let i=1;i<=N;i++){const name='反弹实测'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 const res=await fetch(url+'/functions/v1/acho-effect-card-library',{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify({roomCode:code,hostToken,action:'list'})});const d=await res.json();assert(res.ok&&!d.error,'library unavailable');const card=d.cards.find(x=>x.card_code==='FANTAN'&&x.enabled===true);assert(card&&card.usage_limit===1,'rebound missing or rule changed');cardId=card.id;
 stage='assign only rebound';
 await host('set_manual_roles',{assignments:{1:'wolf',2:'wolf',3:'wolf',4:'witch',5:'seer',6:'hunter',7:'villager',8:'villager',9:'villager',10:'villager'}});
 await host('set_effect_card_assignments',{assignments:{4:[cardId],7:[cardId],8:[cardId],9:[cardId],10:[cardId]}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate();assert(phase(s)==='opening','opening absent');const openingDeadline=engine(s).openingOperationsDeadline||s.publicState?.openingOperationsDeadline;
 const views=await Promise.all(actors.map(pstate));for(let i=0;i<actors.length;i++){const a=actors[i],p=views[i];a.role=p.role;assert(!(p.me.awakeningSkills||[]).length&&((p.me.effectCards||[]).length===([4,7,8,9,10].includes(a.seat)?1:0)),'wrong effect/awakening assignment')}
 report('CARD_ASSIGNED',{holders:[4,7,8,9,10],otherEffects:0,awakening:0});
 stage='activate opening rebound';
 // Save other decisions before opening player page; the real UI verifies the corrected opening inventory.
 for(const seat of [4,8,10]){const r=await player(pick(seat),'set_effect_card_decision',{cardId,use:true});assert(r.ok&&r.decision==='use','activation failed '+seat)}
 const r=await player(pick(9),'set_effect_card_decision',{cardId,use:false});assert(r.ok&&r.decision==='skip','skip failed');
 try{await uiEnable(pick(7))}catch(e){report('UI_ACTIVATION_FAILED',{error:String(e.message).split('\n')[0].slice(0,150)});const a=await status(pick(7));if(a.choice!=='use'){const v=await player(pick(7),'set_effect_card_decision',{cardId,use:true});assert(v.ok&&v.decision==='use','fallback activation failed')}}
 for(const seat of [4,7,8,10])assert((await status(pick(seat))).choice==='use','choice not persisted '+seat);
 assert((await status(pick(9))).choice==='skip','skip not persisted');report('CHOICES_CONFIRMED',{enabled:[4,7,8,10],skipped:[9]});
 await until(openingDeadline);s=await hstate();if(phase(s)==='opening'){await host('finish_opening_operations');s=await hstate()}assert(phase(s)==='night','opening not settled');
 s=await night(1,7,8);
 assert(phase(s)==='day','first night did not reach day');
 const deadWolves=engine(s).players.filter(p=>p.role==='wolf'&&p.alive===false);assert(deadWolves.length===1,'knife should rebound to exactly one voting wolf');
 await verify(pick(7),{alive:true,owned:0,count:1,trigger:'knife'});
 await verify(pick(8),{alive:false,owned:0,count:1,trigger:'poison'});
 await verify(pick(4),{alive:true,owned:0,count:1,trigger:'poison'});
 assert((await pstate(pick(deadWolves[0].seat))).me.alive===false,'reflected wolf not dead in player view');
 const aliveActors=actors.filter(a=>engine(s).players.some(p=>p.seat===a.seat&&p.alive!==false));assert(aliveActors.length===8,'wrong night roster count');
 report('NIGHT_REBOUND_PASS',{knifeTarget:7,reflectedWolf:deadWolves[0].seat,poisonChain:[8,4,8],alive:aliveActors.length});
 const round=1,hunter=pick(6),wolves=aliveActors.filter(a=>a.role==='wolf');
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
  const target=a.seat===hunter.seat?wolves[0].seat:hunter.seat;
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



 assert(recorded===8&&accepted===8&&failed.length===0,'vote count mismatch');assert((last.eliminated||[]).some(p=>p.seat===hunter.seat),'hunter not exiled');
 s=await hstate();assert(phase(s)==='hunter','hunter phase absent');
 const intro=Number(engine(s).hunterIntroDeadline),deadline=Number(engine(s).hunterTurnDeadline);assert(intro&&deadline-intro===10000,'hunter timers invalid');await until(intro);
 const shot=await pday(hunter,'hunter_shot',{targetSeat:10});assert(shot.ok,'hunter shot not accepted');s=await hstate();
 // Per catalog: an already eliminated attack source cannot be reflected, and usage is not charged.
 await verify(pick(10),{alive:false,owned:1,count:0});
 report('DEAD_SOURCE_NO_REBOUND',{hunter:6,target:10,cardNotConsumed:true});
 assert(phase(s)==='day','hunter flow failed to resume');await day('start_next_night');s=await hstate();assert(phase(s)==='night'&&Number(engine(s).round)===2,'second night not reached');
 s=await night(2,9,null);await verify(pick(9),{alive:false,owned:1,count:0});
 report('SKIPPED_CARD_NO_REBOUND',{target:9,cardNotConsumed:true});
 const st=await hstate(),usage=(st.hostState?.usageRecords||[]).filter(x=>x.payload?.cardCode==='FANTAN'&&x.payload?.effect==='rebound');
 report('HOST_USAGE',{count:usage.length,triggers:usage.map(x=>({seat:x.payload.playerSeat,trigger:x.payload.triggerType,source:x.payload.sourceSeat,outcome:x.payload.outcome}))});
 assert(usage.length===3&&usage.filter(x=>x.payload.triggerType==='knife').length===1&&usage.filter(x=>x.payload.triggerType==='poison').length===2,'usage records wrong');
 report('GAME_PASS',{roomCode:code,knifeRebounded:true,poisonChain:true,deadSourceNotRebounded:true,skippedNotRebounded:true,uses:usage.length,votes:recorded,conflicts:metrics.voteConflicts});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(browser)await browser.close().catch(()=>{});if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
