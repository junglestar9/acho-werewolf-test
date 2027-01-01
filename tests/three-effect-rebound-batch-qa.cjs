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
const N=13;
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











const third=process.env.QA_THIRD;
const supported=['FANSHUI','HUANSHUAI','DIANSHICHENGSHA','SHIJIAN','FUHUO','YIHUAJEMU','YIZHI'];
assert(supported.includes(third),'unsupported third card');
const thirdSeat=third==='FANSHUI'?1:third==='YIZHI'?5:8;
const desired={4:'BUXIN',7:'FANTAN',[thirdSeat]:third};
const aliveSeat=(s,seat)=>engine(s).players.find(p=>Number(p.seat)===seat)?.alive!==false;
const aliveCount=s=>engine(s).players.filter(p=>p.alive!==false).length;
const use=(a,cardId,targetSeat)=>player(a,'use_effect_card',{cardId,...(targetSeat?{targetSeat}:{}),usageId:crypto.randomUUID()});
async function cardState(seat,cardCode,alive=true,trigger=null){
 const st=await pstate(pick(seat)),used=st.me.usedEffectCards.find(c=>c.cardCode===cardCode);
 assert(st.me.alive===alive&&!st.me.effectCards.some(c=>c.cardCode===cardCode)&&Number(st.me.effectCardsUsed)===1&&used,'wrong card state '+cardCode);
 if(trigger)assert(used.triggerType===trigger,'wrong trigger '+cardCode);
 report('CARD_STATE',{seat,cardCode,alive,uses:st.me.effectCardsUsed,trigger:used.triggerType||null});
}
async function night(n){
 let s=await hstate();stage='night '+n;if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 const expectedWolves=n===1?(['FANSHUI','DIANSHICHENGSHA'].includes(third)?[2,3]:[1,2,3]):n===2?(['FANSHUI','DIANSHICHENGSHA','YIZHI'].includes(third)?[2]:[1,2]):[1];
 const wolves=engine(s).players.filter(p=>p.alive!==false&&p.faction==='wolf').map(p=>Number(p.seat)).sort((a,b)=>a-b);
 assert(wolves.join(',')===expectedWolves.join(','),'wrong wolves '+wolves.join(','));
 const done=new Set();
 for(let i=0;i<9;i++){
  s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;
  if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
  assert(['wolf','witch','seer'].includes(role)&&!done.has(role),'unexpected night role '+role);
  if(role==='wolf'){
   for(const seat of wolves)assert((await player(pick(seat),'wolf_vote',{targetSeat:n===1?13:n===2?4:12})).submitted,'wolf action failed');
  }else if(role==='witch'){
   if(n===1)assert((await player(pick(4),'witch_poison',{targetSeat:7})).submitted,'witch poison denied');
   else if(n===2)assert((await player(pick(4),'witch_pass')).passed,'witch pass failed');
   else{const p=await pstate(pick(4));assert(p.me.alive===false&&!p.canWitchSave&&!p.canWitchPoison,'dead witch still has power');}
  }else{
   const seer=third==='HUANSHUAI'?8:third==='YIHUAJEMU'&&n===1?8:third==='YIZHI'&&n>1?1:5;
   if(third==='YIHUAJEMU'&&n===1){const p=await pstate(pick(5));assert(!p.canSeerCheck,'native seer not blocked');}
   assert((await player(pick(seer),'seer_check',{targetSeat:n===3?1:2})).submitted,'seer check failed');
   if(['HUANSHUAI','YIHUAJEMU','YIZHI'].includes(third))report('THIRD_SKILL_ACTED',{card:third,round:n,seat:seer});
  }
  done.add(role);s=await hstate();e=engine(s);
  if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)});
 }
 assert(done.has('wolf')&&done.has('seer')&&engine(s).nightComplete,'night incomplete');
 await api('resolve',{roomCode:code,hostToken});s=await hstate();assert(phase(s)==='day','unexpected early victory or hunter phase');
 report('NIGHT_RESOLVED',{round:n,dead:engine(s).players.filter(p=>p.alive===false).map(p=>Number(p.seat))});return s;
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
 assert(room?.roomCode&&room.hostSessionToken,'missing host session');code=room.roomCode;hostToken=room.hostSessionToken;screenToken=room.screenTopic||room.credentials?.screenTopic;report('ROOM_CREATED',{roomCode:code,maxPlayers:N,effectCards:['BUXIN','FANTAN',third]});
 for(let i=1;i<=N;i++){const name='三卡'+third.slice(0,3)+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 const res=await fetch(url+'/functions/v1/acho-effect-card-library',{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify({roomCode:code,hostToken,action:'list'})});const catalog=await res.json();assert(res.ok&&!catalog.error,'card library unavailable');
 const assignments={},cards={};for(const [seat,cardCode] of Object.entries(desired)){const c=catalog.cards.find(x=>x.card_code===cardCode&&x.enabled===true);assert(c&&c.usage_limit===1,'card unavailable '+cardCode);cards[cardCode]=c.id;assignments[seat]=[c.id]}
 await host('set_manual_roles',{assignments:{1:'wolf',2:'wolf',3:'wolf',4:'witch',5:'seer',6:'hunter',7:'villager',8:'villager',9:'villager',10:'villager',11:'villager',12:'villager',13:'villager'}});
 await host('set_effect_card_assignments',{assignments});await host('set_awakening_skill_assignments',{assignments:{}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate();assert(phase(s)==='opening','opening missing');
 assert(engine(s).players.every(p=>!(p.awakeningSkills||[]).length)&&engine(s).players.reduce((a,p)=>a+(p.effectCards||[]).length,0)===3,'incorrect effect/awakening distribution');
 for(const [seat,cardCode] of Object.entries(desired)){const p=await pstate(pick(seat));assert(p.me.effectCards.length===1&&p.me.effectCards[0].cardCode===cardCode,'incorrect holder')}
 stage='opening choices';
 assert((await player(pick(7),'set_effect_card_decision',{cardId:cards.FANTAN,use:true})).decision==='use','rebound not enabled');
 if(['HUANSHUAI','DIANSHICHENGSHA','YIHUAJEMU'].includes(third)){const target=third==='DIANSHICHENGSHA'?1:5;assert((await player(pick(thirdSeat),'set_effect_card_decision',{cardId:cards[third],use:true,targetSeat:target})).decision==='use','third opening choice denied');}
 if(third==='FANSHUI'){const q=await use(pick(1),cards[third]);assert(q.executed&&q.faction==='good','defection denied');}
 await host('finish_opening_operations',{force:true});s=await hstate();assert(phase(s)==='night','opening not settled');
 if(['FANSHUI','DIANSHICHENGSHA'].includes(third)){const x=await pstate(pick(1));assert(x.role==='villager'&&x.faction==='good'&&x.canWolfChat!==true,'role/faction change wrong');if(third==='FANSHUI')assert(x.identityRole==='wolf','original identity lost');}
 if(third==='HUANSHUAI'){const [a,b]=await Promise.all([pstate(pick(5)),pstate(pick(8))]);assert(a.role==='villager'&&b.role==='seer'&&a.identityRole==='villager'&&b.identityRole==='seer','swap incorrect');}
 if(third==='YIHUAJEMU'){const q=await pstate(pick(8));assert(q.role==='villager'&&q.me.stolenRoleSkill==='seer','borrowed seer missing');}
 if(['FANSHUI','HUANSHUAI','DIANSHICHENGSHA','YIHUAJEMU'].includes(third)){await cardState(thirdSeat,third);report('THIRD_OPENING_EFFECT_PASS',{card:third,seat:thirdSeat});}
 s=await night(1);assert(!aliveSeat(s,13)&&aliveSeat(s,4)&&aliveSeat(s,7)&&aliveCount(s)===12,'combined poison reflection or normal attack wrong');await cardState(4,'BUXIN',true,'poison');await cardState(7,'FANTAN',true,'poison');
 if(third==='YIHUAJEMU'){const p=await pstate(pick(8));assert(p.privateState?.stolenRoleSkillUsed===true,'borrowed check not consumed');}
 report('REBOUND_IMMUNITY_PASS',{bothAlive:true,normalVictim:13});
 stage='third active effect '+third;
 if(third==='SHIJIAN'){
  const q=await use(pick(8),cards[third],13);assert(q.executed&&q.targetRole==='villager'&&q.targetSeat===13,'valid voyeur failed');const [p,other]=await Promise.all([pstate(pick(8)),pstate(pick(9))]);assert(p.privateState?.lastVoyeurResult?.targetRole==='villager'&&!other.privateState?.lastVoyeurResult,'private result incorrect/leaked');await cardState(8,third);report('THIRD_VOYEUR_PASS',{seat:8,target:13});
 }else if(third==='FUHUO'){
  const q=await use(pick(8),cards[third],13);assert(q.queued&&q.targetSeat===13,'revival queue denied');await cardState(8,third);s=await hstate();assert(!aliveSeat(s,13)&&(engine(s).pendingRevives||[]).length===1,'revival prematurely applied');report('THIRD_REVIVE_QUEUED',{seat:13});
 }else if(third==='YIZHI'){
  const q=await use(pick(5),cards[third],1);assert(q.queued&&q.deathProcessed&&q.sourceRole==='seer','legacy denied');await cardState(5,third,false);s=await hstate();assert(!aliveSeat(s,5)&&(engine(s).pendingLegacy||[]).some(x=>Number(x.targetSeat)===1&&x.sourceRole==='seer'),'legacy not queued');report('THIRD_LEGACY_QUEUED',{source:5,target:1});
 }
 s=await hstate();s=await dayRound(1,3,s,third==='YIZHI'?11:12);
 if(third==='YIZHI'){const x=await pstate(pick(1));assert(x.role==='seer'&&x.faction==='good'&&x.me.alive&&!(engine(s).pendingLegacy||[]).length,'legacy role/faction not applied');report('THIRD_LEGACY_APPLIED',{seat:1,role:'seer'});}
 if(third==='FUHUO')assert(!aliveSeat(s,13),'revived before night settlement');
 s=await night(2);assert(!aliveSeat(s,4)&&aliveSeat(s,7),'spent immunity repeated or reflection holder eliminated');
 await cardState(4,'BUXIN',false,'poison');
 if(third==='FUHUO'){const q=await pstate(pick(13));assert(q.me.alive&&q.role==='villager'&&!(engine(s).pendingRevives||[]).length,'revival not settled');report('THIRD_REVIVE_PASS',{seat:13,alive:true});}
 const short=['FANSHUI','DIANSHICHENGSHA','YIZHI'].includes(third);
 const expected2=third==='FUHUO'?11:third==='YIZHI'?9:10;
 s=await dayRound(2,2,s,expected2,short?'光明阵营':null);
 if(!short){s=await night(3);assert(!aliveSeat(s,12)&&!aliveSeat(s,4)&&!aliveSeat(s,2)&&!aliveSeat(s,3),'third night death state wrong');s=await dayRound(3,1,s,expected2-2,'光明阵营');}
 assert(metrics.totalVotes===metrics.eligibleVotes&&metrics.voteConflicts===0,'vote conflict or omission');
 report('GAME_PASS',{roomCode:code,effectCards:['BUXIN','FANTAN',third],holders:3,awakening:0,accelerated:true,eachConsumedOnce:true,poisonReboundImmune:true,secondAttackNormal:true,thirdVerified:true,winner:'光明阵营',totalVotes:metrics.totalVotes,eligibleVotes:metrics.eligibleVotes,conflicts:metrics.voteConflicts});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
