// Authorized integration test. One new isolated normal eight-player room, real independent sessions.
// No DB writes outside the game's existing public functions; no tokens written to logs.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),vm=require('node:vm');
// Exact deployed voting helper from player.html, commit 42553c0b6cafc5323b048c21fa75386016c4cdd5.
const deployedVoteCode="/* PLAYER_DAY_VOTE_RETRY_BEGIN: retry only optimistic-version conflicts, preserve the vote choice. */\nlet playerDayVoteView=null;\nlet playerDayVotePending=null;\nfunction samePlayerDayBallot(a,b){\n return !!a&&!!b&&a.roomCode===b.roomCode&&a.token===b.token&&a.kind===b.kind&&a.round===b.round;\n}\nfunction setPlayerDayVoteBusy(busy,message){\n document.querySelectorAll('#player [data-day-vote],#player #dayAbstain').forEach(btn=>{btn.disabled=busy});\n if(message&&$('dayVoteSelection'))$('dayVoteSelection').textContent=message;\n}\nfunction syncPlayerDayVoteView(publicState,alive){\n const phase=String(publicState?.phase||'');\n playerDayVoteView=s.mode==='player'&&alive&&['voting','runoff'].includes(phase)?{\n  roomCode:s.code,token:s.player,round:Number(publicState?.round||0),\n  kind:phase==='runoff'?'runoff_vote':'vote',deadline:Number(publicState?.dayFlow?.deadline||0)\n }:null;\n if(samePlayerDayBallot(playerDayVotePending,playerDayVoteView))setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n}\nasync function submitPlayerDayVote(selection){\n const view=playerDayVoteView;\n if(!view||samePlayerDayBallot(playerDayVotePending,view))return;\n const request={...view,selection:selection.abstain?{abstain:true}:{targetSeat:Number(selection.targetSeat)}};\n playerDayVotePending=request;\n setPlayerDayVoteBusy(true,'正在提交投票，请稍候…');\n let feedback='';\n try{\n  // Retry through the ballot window; the deadline remains the hard stop.\n  const maxAttempts=24;\n  for(let attempt=0;attempt<maxAttempts;attempt++){\n   if(playerDayVotePending!==request||!samePlayerDayBallot(request,playerDayVoteView)||s.mode!=='player'||s.code!==request.roomCode||s.player!==request.token)return;\n   const deadline=Number(playerDayVoteView.deadline||request.deadline||0);\n   if(deadline&&serverNow()>=deadline)throw Error('voting_closed');\n   try{\n    await api('day',{roomCode:request.roomCode,role:'player',token:request.token,action:'submit_vote',kind:request.kind,round:request.round,...request.selection});\n    feedback=request.selection.abstain?'已提交弃票，倒数结束前可更换':'已投给 '+request.selection.targetSeat+' 号，倒数结束前可更换';\n    return;\n   }catch(err){\n    if(err.message!=='state_conflict_retry'||attempt===maxAttempts-1)throw err;\n    const remaining=deadline?deadline-serverNow():Infinity;\n    if(remaining<=150)throw Error('voting_closed');\n    // Keep jitter to avoid synchronized requests, without burning the short vote window.\n    const backoff=60+Math.min(140,20*attempt)+Math.random()*180;\n    await new Promise(resolve=>setTimeout(resolve,Math.min(backoff,remaining-120)));\n   }\n  }\n }catch(err){\n  feedback=err.message==='voting_closed'?'投票倒数已结束，请查看最终记录':err.message==='state_conflict_retry'?'房间繁忙，投票尚未确认，请在倒数结束前重试':'投票失败：'+err.message;\n }finally{\n  if(playerDayVotePending===request){\n   playerDayVotePending=null;\n   if(samePlayerDayBallot(request,playerDayVoteView)){\n    setPlayerDayVoteBusy(false,feedback);\n    if(feedback)say(feedback);\n    await refresh().catch(()=>{});\n   }\n  }\n }\n}\n/* PLAYER_DAY_VOTE_RETRY_END */";
const src=fs.readFileSync('crossborder-v1/host.html','utf8');
const cfg=src.match(/const\s+URL\s*=\s*['"]([^'"]+)['"]\s*,\s*KEY\s*=\s*['"]([^'"]+)['"]/);
assert(cfg,'could not locate existing front-end config');
const [_,url,key]=cfg;
const sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
const N=8,roles={wolf:3,seer:1,witch:1,hunter:1,villager:2};
const metrics={voteConflicts:0,heartbeatFailures:0};
let code='',hostToken='',screenToken='',browser,actors=[],stage='create room';
const report=(s,o={})=>console.log('DARK_QA',s,JSON.stringify(o));
async function api(fn,body,oneAttempt=false){
 const endpoint='acho-werewolf-'+fn;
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
async function main(){
 let room;
 for(let i=0;i<3;i++){
  code=String(crypto.randomInt(100000,1000000));
  try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}
 }
 assert(room?.roomCode&&room?.hostSessionToken,'missing room/session');
 code=room.roomCode;hostToken=room.hostSessionToken;screenToken=room.screenTopic||room.credentials?.screenTopic;assert(screenToken,'missing screen credential');report('ROOM_CREATED',{roomCode:code,maxPlayers:N});
 stage='join eight real players';
 for(let i=1;i<=N;i++){
  const label='黑暗胜利实测'+i;
  const v=await api('room',{action:'join_room',roomCode:code,name:label,joinRequestId:crypto.randomBytes(16).toString('hex')});
  assert(v.playerToken&&v.me?.seat,'join failed');
  actors.push({seat:Number(v.me.seat),token:v.playerToken,name:label});
 }
 assert(new Set(actors.map(a=>a.token)).size===N,'sessions not independent');
 let s=await hstate();
 const initial=s.hostState?.players||[];
 assert(initial.length===N&&initial.every(a=>actors.some(b=>b.seat===Number(a.seat)&&b.name===a.name)&&!a.isBot),'unexpected participant');
 report('REAL_PLAYERS',{seats:actors.map(a=>a.seat),count:N,bots:0});
 stage='configure and start';
 await host('set_roles',{roles});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});
 await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});
 await host('start_game');
 s=await hstate();assert(phase(s)==='opening','opening phase missing');
 const assigned=engine(s).players||s.hostState?.players||[];
 assert(assigned.length===N,'role count');
 const privateStates=await Promise.all(actors.map(pstate));
 for(let index=0;index<actors.length;index++){const a=actors[index],ps=privateStates[index];
  const v=assigned.find(x=>Number(x.seat)===a.seat);assert(v?.role,'assigned role missing');
  a.role=v.role;assert(ps.role===v.role&&Number(ps.me?.seat)===a.seat,'private player view does not show assigned role or seat');
  assert(!(v.awakeningSkills||[]).length&&!(v.effectCards||[]).length,'unexpected skills or effect cards');
 }
 report('ROLES_CONFIRMED',{players:actors.map(({seat,role})=>({seat,role})),awakening:0,effects:0});
 const wolves=actors.filter(a=>a.role==='wolf'),witch=actors.find(a=>a.role==='witch'),seer=actors.find(a=>a.role==='seer'),hunter=actors.find(a=>a.role==='hunter'),villagers=actors.filter(a=>a.role==='villager');
 assert(wolves.length===3&&witch&&seer&&hunter&&villagers.length===2,'incorrect role distribution');
 const nightVictim=villagers[0],dayVictim=villagers[1];
 stage='normal 60-second opening countdown';
 const openingDeadline=engine(s).openingOperationsDeadline||s.publicState?.openingOperationsDeadline;
 await until(openingDeadline);
 await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening did not enter night');
 report('OPENING_COMPLETE',{phase:phase(s),normalCountdown:true});
 stage='first-night wolf-only chat';
 const chatMessages=wolves.map(a=>({seat:a.seat,message:'夜枭夜间发言实测 '+a.seat}));
 const chatResults=await Promise.all(wolves.map((a,i)=>player(a,'wolf_chat_send',{message:chatMessages[i].message})));
 assert(chatResults.every(r=>r.ok&&r.message?.message),'wolf chat send failed');
 const wolfStates=await Promise.all(wolves.map(pstate));
 for(const v of wolfStates){
  assert(v.canWolfChat===true&&chatMessages.every(m=>(v.wolfChat||[]).some(x=>Number(x.seat)===m.seat&&x.message===m.message)),'wolf chat conversation incomplete');
 }
 const villageState=await pstate(villagers[0]);
 assert(villageState.canWolfChat!==true&&!(villageState.wolfChat||[]).length,'wolf chat visible to villager');
 let denied=false;try{await player(villagers[0],'wolf_chat_send',{message:'非夜枭权限验证'});}catch(e){if(e.message.includes('role_not_allowed'))denied=true;else throw e;}
 assert(denied,'non-wolf permitted to send private wolf chat');
 report('WOLF_CHAT_CONFIRMED',{phase:phase(s),senders:wolves.length,messages:chatResults.length,allWolvesReceived:true,nonWolfDenied:true});

 const round=1;stage='normal first night';
 if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 const done=new Set();
 for(let i=0;i<10;i++){
  s=await hstate();let e=engine(s);
  if(e.nightComplete)break;
  assert(phase(s)==='night','night phase changed before all actions');
  let r=e.activeRole;
  if(e.pendingRole){r=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
  assert(['wolf','witch','seer'].includes(r)&&!done.has(r),'unexpected night role '+r);
  if(r==='wolf'){
   for(const a of wolves){const v=await player(a,'wolf_vote',{targetSeat:nightVictim.seat});assert(v.ok&&v.submitted,'wolf selection not accepted');}
   report('WOLF_ATTACK',{senders:wolves.length,target:nightVictim.seat});
  }else if(r==='witch'){
   const v=await player(witch,'witch_pass');assert(v.ok&&v.passed,'witch pass not accepted');report('WITCH_PASS',{seat:witch.seat});
  }else{
   const v=await player(seer,'seer_check',{targetSeat:wolves[0].seat});assert(v.ok&&v.submitted,'seer check not accepted');report('SEER_CHECK',{seat:seer.seat,target:wolves[0].seat});
  }
  done.add(r);s=await hstate();e=engine(s);
  const actual=(e.actions||[]).filter(a=>a.type===({wolf:'wolf_vote',witch:'witch_pass',seer:'seer_check'}[r]));assert(actual.length===(r==='wolf'?wolves.length:1),'host did not record '+r+' actions');
  if(!e.nightComplete&&e.activeRole===r)await host('next_night_role',{expectedStep:Number(e.nightStep)});
 }
 assert(done.size===3,'night actions incomplete');s=await hstate();assert(engine(s).nightComplete,'night not complete');
 await api('resolve',{roomCode:code,hostToken});s=await hstate();
 assert(phase(s)==='day','night did not reach day');
 const aliveActors=actors.filter(a=>engine(s).players.find(p=>Number(p.seat)===a.seat)?.alive!==false);
 assert(aliveActors.length===7&&!aliveActors.some(a=>a.seat===nightVictim.seat),'night elimination incorrect');
 const dead=await pstate(nightVictim);assert(dead.me.alive===false,'night death not persisted');
 report('NIGHT_RESOLVED',{round,alive:aliveActors.length,nightVictim:nightVictim.seat});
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
  const target=a.seat===dayVictim.seat?wolves[0].seat:dayVictim.seat;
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

 assert(recorded===7&&accepted===7&&failed.length===0,'not all votes recorded');
 assert((last.eliminated||[]).some(p=>Number(p.seat)===dayVictim.seat),'expected last villager not exiled');
 assert(pub.status==='ended'&&final.status==='ended'&&phase(s)==='ended','game did not end');
 const winner=pub.winner||final.winner;assert(winner==='黑暗阵营','wrong winner: '+winner);
 const living=final.players.filter(p=>p.alive!==false),livingWolves=living.filter(p=>p.role==='wolf'),livingVillagers=living.filter(p=>p.role==='villager'),livingGods=living.filter(p=>['witch','seer','hunter'].includes(p.role));
 assert(living.length===6&&livingWolves.length===3&&livingVillagers.length===0&&livingGods.length===3,'victory roster incorrect');
 for(const a of actors){const ps=await pstate(a);assert(ps.publicState.status==='ended'&&ps.publicState.winner==='黑暗阵营','player winner mismatch');assert(ps.me.alive===living.some(p=>Number(p.seat)===a.seat),'player survival mismatch')}
 report('DARK_GAME_COMPLETE',{winner,reason:pub.winReason||final.winReason,round:final.round,totalPlayers:N,living:living.length,livingWolves:livingWolves.length,livingGods:livingGods.length,livingVillagers:livingVillagers.length,votes:recorded,eligible:aliveActors.length,conflicts:metrics.voteConflicts,heartbeatFailures:metrics.heartbeatFailures,awakening:0,effects:0});
 stage='real screen victory and player victory UI';
 await verifyVictoryUI(wolves[0],dayVictim);
}
async function verifyVictoryUI(wolf,eliminated){
 const {chromium}=require('playwright');
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--no-sandbox']});
 const base='http://127.0.0.1:8765/crossborder-v1/',origin='http://127.0.0.1:8765';
 const wait=(p,f,a,timeout=40000)=>p.waitForFunction(f,a,{timeout});
 async function guard(p){await p.route('**/functions/v1/acho-screen-presets',async route=>{const req=route.request();let b={};try{b=req.postDataJSON()}catch{}if(req.method()==='OPTIONS'||b?.action==='list')return route.continue();return route.fulfill({status:403,headers:{'Access-Control-Allow-Origin':'*'},body:'{"error":"qa_read_only"}'})})}
 const screen=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});await guard(screen);
 const original=fs.readFileSync('crossborder-v1/index.html','utf8'),marker=" document.querySelectorAll('a[href]').forEach(link=>link.addEventListener('click',e=>{if(cloudPresetDirty||localSaveFailed)";
 assert(original.split(marker).length===2,'saved preset hook changed');
 await screen.route('**/crossborder-v1/index.html',r=>r.fulfill({status:200,contentType:'text/html; charset=utf-8',body:original.replace(marker,' window.__qaLoadCloudPreset=loadCloudPreset;'+marker)}));
 await screen.goto(base+'index.html#view=screen&room='+code+'&t='+encodeURIComponent(screenToken),{waitUntil:'domcontentloaded',timeout:45000});
 await wait(screen,()=>window.__achoLastScreenState?.status==='ended'&&window.__achoLastScreenState?.winner==='黑暗阵营',null,45000);
 await wait(screen,()=>[...document.querySelectorAll('#psCloudPresetSelect option')].some(x=>x.textContent==='旧墓圣堂'),null,30000);
 await screen.evaluate(async()=>{const sel=document.querySelector('#psCloudPresetSelect');sel.value=[...sel.options].find(x=>x.textContent==='旧墓圣堂').value;await window.__qaLoadCloudPreset()});
 await wait(screen,()=>window.__achoGetProjectionDanmakuSize?.()===28,null,15000);
 await wait(screen,()=>{const scene=document.querySelector('.acho-endgame-scene');return !!scene&&scene.classList.contains('is-revealed')&&!scene.classList.contains('is-stage-intro')&&!!scene.querySelector('.acho-eg-hero.dark-title')},null,15000);
 await screen.evaluate(()=>document.fonts.ready);
 const layout=await screen.evaluate(()=>{
  const scene=document.querySelector('.acho-endgame-scene'),hero=scene.querySelector('.acho-eg-hero'),titles=scene.querySelectorAll('.acho-eg-stat-value'),players=[...scene.querySelectorAll('.acho-eg-player')],bg=scene.querySelector('.acho-eg-backdrop');
  const inside=el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1};
  return {winner:window.__achoLastScreenState.winner,players:players.length,stats:[...titles].map(x=>x.textContent),reason:scene.querySelector('.acho-eg-reason')?.textContent,title:hero.alt,titleVisible:getComputedStyle(hero).display!=='none'&&inside(hero),titleAssetLoaded:hero.naturalWidth>0,titleHasAsset:!!hero.getAttribute('src'),darkBackdrop:bg.classList.contains('dark'),resultsVisible:getComputedStyle(scene.querySelector('.acho-eg-results')).visibility!=='hidden',allPlayersInside:players.every(inside)};
 });
 report('SCREEN_DARK_RESULT',{preset:'旧墓圣堂',...layout});
 assert(layout.winner==='黑暗阵营'&&layout.title==='黑暗阵营胜利'&&layout.darkBackdrop&&layout.resultsVisible&&layout.players===8&&layout.stats.join(',')==='1,6,2,黑暗','screen final winner/stats incorrect');
 assert(layout.allPlayersInside,'screen player list overflow');
 // Missing optional custom title must be distinguished from an incorrect faction.
 if(layout.titleHasAsset)assert(layout.titleAssetLoaded&&layout.titleVisible,'dark victory custom title did not display');
 for(const a of [wolf,eliminated]){
  const ctxt=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,storageState:{cookies:[],origins:[{origin,localStorage:[{name:'acho_ww_player_session_v1',value:JSON.stringify({mode:'player',code,player:a.token,me:{seat:a.seat,name:a.name}})}]}]}});
  const p=await ctxt.newPage();await guard(p);await p.goto(base+'player.html?entry=player',{waitUntil:'domcontentloaded',timeout:45000});
  await wait(p,()=>document.querySelector('#playerInfo')?.textContent.includes('黑暗阵营胜利'),null,45000);
  await wait(p,()=>document.querySelector('#victoryModalMessage')?.textContent==='黑暗阵营胜利'&&!document.querySelector('#victoryModal').classList.contains('hidden'),null,15000);
  const v=await p.evaluate(()=>({winner:document.querySelector('#victoryModalMessage').textContent,reason:document.querySelector('#victoryModalReason').textContent,visible:getComputedStyle(document.querySelector('#victoryModal')).display!=='none'}));
  assert(v.visible,'player result modal hidden');report('PLAYER_DARK_RESULT',{seat:a.seat,role:a.role,...v});
 }
 report('PASS',{realRoom:code,screenPreset:'旧墓圣堂',playerVictoryViews:2});
}
main().catch(e=>{const msg=String(e.message).split('\n')[0].replace(/([?#&](?:t|token)=)[^&\s]+/gi,'$1[redacted]');report('FAILED',{stage,roomCode:code||null,error:msg.slice(0,220)});process.exitCode=1}).finally(async()=>{if(browser)await browser.close().catch(()=>{});if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
