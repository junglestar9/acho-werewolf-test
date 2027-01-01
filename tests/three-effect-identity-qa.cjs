// Three effects in one real isolated room; normal timers, no awakening.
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









const desired={3:'FANSHUI',4:'HUANSHUAI',8:'SHIJIAN'};
const aliveSeat=(s,seat)=>engine(s).players.find(p=>Number(p.seat)===seat)?.alive!==false;
async function cardState(seat,cardCode,alive=true){
 const st=await pstate(pick(seat));
 assert(st.me.alive===alive&&!st.me.effectCards.some(c=>c.cardCode===cardCode)&&Number(st.me.effectCardsUsed)===1&&st.me.usedEffectCards.some(c=>c.cardCode===cardCode),'wrong survival/card consumption '+cardCode);
 report('CARD_STATE',{seat,cardCode,alive:st.me.alive,uses:st.me.effectCardsUsed});
}
async function night(){
 let s=await hstate();stage='first night with exchanged identities';
 if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 const done=new Set();
 for(let i=0;i<9;i++){
  s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;
  if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
  assert(['wolf','witch','seer'].includes(role)&&!done.has(role),'unexpected night role '+role);
  if(role==='wolf'){for(const a of [pick(2),pick(4)])assert((await player(a,'wolf_vote',{targetSeat:1})).submitted,'swapped wolf action failed');report('SWAPPED_WOLF_ATTACK',{seat:4,target:1});}
  else if(role==='witch'){assert((await player(pick(1),'witch_poison',{targetSeat:2})).submitted,'swapped witch poison denied');report('SWAPPED_WITCH_POISON',{seat:1,target:2});}
  else assert((await player(pick(5),'seer_check',{targetSeat:4})).submitted,'seer check failed');
  done.add(role);s=await hstate();e=engine(s);
  if(!e.nightComplete&&e.activeRole===role){if((role==='seer'||role==='witch')&&e.roleTurnDeadline){await until(e.roleTurnDeadline);s=await hstate();e=engine(s)}if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)})}
 }
 assert(done.size===3&&engine(s).nightComplete,'night incomplete');
 await api('resolve',{roomCode:code,hostToken});s=await hstate();assert(phase(s)==='day','unexpected early end or hunter phase');
 report('NIGHT_RESOLVED',{round:1,dead:engine(s).players.filter(p=>p.alive===false).map(p=>Number(p.seat))});return s;
}
async function dayRound(n,exile,s,expectedAlive,expectedWinner=null){
  const round=n;const aliveActors=actors.filter(a=>engine(s).players.some(p=>Number(p.seat)===a.seat&&p.alive!==false));assert(aliveActors.length===expectedAlive,'living count incorrect before vote');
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
 // The real player token and atomic vote endpoint are unchanged. Avoid an unnecessary
 // concurrent state read just before voting; the host has confirmed this ballot's public phase.
 const voteResults=await Promise.allSettled(aliveActors.map(async(a,index)=>{
  await sleep(index*15);const target=a.seat===exile?5:exile;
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
 assert(room?.roomCode&&room.hostSessionToken,'missing host session');code=room.roomCode;hostToken=room.hostSessionToken;screenToken=room.screenTopic||room.credentials?.screenTopic;assert(screenToken,'screen credential missing');report('ROOM_CREATED',{roomCode:code,maxPlayers:N,variant:'role_faction_and_voyeur'});
 for(let i=1;i<=N;i++){const name='三卡身份实测'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 const res=await fetch(url+'/functions/v1/acho-effect-card-library',{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify({roomCode:code,hostToken,action:'list'})});const catalog=await res.json();assert(res.ok&&!catalog.error,'card library unavailable');
 const assignments={},cards={};
 for(const [seat,cardCode] of Object.entries(desired)){const c=catalog.cards.find(x=>x.card_code===cardCode&&x.enabled===true);assert(c&&c.usage_limit===1,'card unavailable '+cardCode);cards[cardCode]=c.id;assignments[seat]=[c.id]}
 await host('set_manual_roles',{assignments:{1:'wolf',2:'wolf',3:'wolf',4:'witch',5:'seer',6:'hunter',7:'villager',8:'villager',9:'villager',10:'villager'}});
 await host('set_effect_card_assignments',{assignments});await host('set_awakening_skill_assignments',{assignments:{}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate(),opening=engine(s).openingOperationsDeadline;assert(phase(s)==='opening','opening missing');
 assert(engine(s).players.every(p=>!(p.awakeningSkills||[]).length)&&engine(s).players.reduce((a,p)=>a+(p.effectCards||[]).length,0)===3,'incorrect effect/awakening distribution');
 for(const [seat,cardCode] of Object.entries(desired)){const p=await pstate(pick(seat));assert(p.me.effectCards.length===1&&p.me.effectCards[0].cardCode===cardCode,'incorrect holder')}
 report('THREE_ASSIGNED',{holders:desired,awakening:0});
 stage='opening swap selection and defection';
 assert((await player(pick(4),'set_effect_card_decision',{cardId:cards.HUANSHUAI,use:true,targetSeat:1})).decision==='use','swap selection denied');
 const flip=await player(pick(3),'use_effect_card',{cardId:cards.FANSHUI,usageId:crypto.randomUUID()});assert(flip.ok&&flip.executed&&flip.faction==='good'&&Number(flip.used)===1,'rebel conversion denied');
 const pre=await pstate(pick(4));assert(pre.role==='witch'&&pre.me.effectCardsUsed===0,'swap applied early');
 await until(opening);s=await hstate();if(phase(s)==='opening')await host('finish_opening_operations');s=await hstate();assert(phase(s)==='night','opening not settled');
 const [one,three,four]=await Promise.all([pstate(pick(1)),pstate(pick(3)),pstate(pick(4))]);
 assert(one.role==='witch'&&one.faction==='good'&&four.role==='wolf'&&four.faction==='wolf'&&four.canWolfChat===true&&one.canWolfChat!==true,'swap permissions or roles wrong');
 assert(three.role==='villager'&&three.faction==='good'&&three.identityRole==='wolf'&&three.canWolfChat!==true&&!(three.wolfChat||[]).length,'defection identity or chat permission wrong');
 for(const seat of [1,3]){let denied=false;try{await player(pick(seat),'wolf_chat_send',{message:'权限拒绝验证'})}catch(e){if(e.message.includes('role_not_allowed'))denied=true;else throw e}assert(denied,'former wolf retained chat permission')}
 await cardState(3,'FANSHUI');await cardState(4,'HUANSHUAI');
 report('SWAP_AND_DEFECTION_PASS',{seat1:one.role,seat3:three.role,seat3Identity:three.identityRole,seat4:four.role,oldWolvesLoseChat:true,newWolfChat:true});
 s=await night();
 assert(!aliveSeat(s,1)&&!aliveSeat(s,2)&&engine(s).players.filter(p=>p.alive===false).length===2,'swapped night powers did not settle');
 stage='inspect eliminated exchanged identity';
 const hit=await player(pick(8),'use_effect_card',{cardId:cards.SHIJIAN,targetSeat:1,usageId:crypto.randomUUID()});assert(hit.ok&&hit.executed&&hit.targetSeat===1&&hit.targetRole==='witch'&&Number(hit.used)===1,'voyeur did not reveal exchanged identity');
 const [owner,other,hs,screen]=await Promise.all([pstate(pick(8)),pstate(pick(7)),hstate(),api('state',{mode:'screen',roomCode:code,screenTopic:screenToken})]);
 assert(owner.privateState?.lastVoyeurResult?.targetRole==='witch'&&owner.privateState?.lastVoyeurResult?.targetSeat===1,'owner private result wrong');
 assert(!other.privateState?.lastVoyeurResult&&!(other.playerUsageRecords||[]).some(x=>x.payload?.effect==='voyeur'||x.payload?.cardName==='视奸'),'viewer result leaked');
 const seenTarget=(screen.publicState?.players||[]).find(p=>Number(p.seat)===1);
 assert(!JSON.stringify(screen).includes('voyeur_result_revealed')&&!JSON.stringify(screen).includes('"effect":"voyeur"')&&!seenTarget?.role&&!seenTarget?.roleName,'viewing result leaked on screen');
 const audits=(hs.hostState?.usageRecords||[]).filter(x=>x.event_type==='effect_card_used'&&(x.payload?.cardCode==='SHIJIAN'||x.payload?.cardName==='视奸'));
 assert(audits.length===1&&audits[0].payload.targetRole==='witch','host audit missed exchanged identity');
 await cardState(8,'SHIJIAN');
 report('VOYEUR_SWAPPED_IDENTITY_PASS',{viewer:8,target:1,exchangedRole:'witch',viewerAndHostOnly:true,screenProtected:true});
 s=await dayRound(1,4,s,8,'光明阵营');
 assert(!aliveSeat(s,4)&&aliveSeat(s,3),'victory ignored faction or old identity incorrectly');
 assert(metrics.totalVotes===metrics.eligibleVotes&&metrics.voteConflicts===0,'vote conflict or omission');
 report('GAME_PASS',{roomCode:code,effectCards:['HUANSHUAI','FANSHUI','SHIJIAN'],holders:3,awakening:0,eachConsumedOnce:true,swappedSkills:true,defectionPermissions:true,swappedIdentityPrivate:true,winner:'光明阵营',totalVotes:metrics.totalVotes,eligibleVotes:metrics.eligibleVotes,conflicts:metrics.voteConflicts});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
