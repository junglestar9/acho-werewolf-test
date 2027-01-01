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
const N=15;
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












const codes=(process.env.QA_CARDS||'').split(',').map(s=>s.trim()).filter(Boolean);
const catalogCodes=['BUXIN','FANTAN','FANSHUI','HUANSHUAI','DIANSHICHENGSHA','SHENFA','SHIJIAN','FUHUO','YIHUAJEMU','YIZHI'];
assert(codes.length===3&&new Set(codes).size===3&&codes.every(c=>catalogCodes.includes(c)),'invalid QA triple');
const has=c=>codes.includes(c),holders={},desired={},allocated=new Set();
function assign(c,seat){assert(!allocated.has(seat),'holder collision');holders[c]=seat;desired[seat]=c;allocated.add(seat)}
function villager(){for(let i=8;i<=11;i++)if(!allocated.has(i))return i;throw Error('no holder seat')}
if(has('FANSHUI'))assign('FANSHUI',1);
if(has('BUXIN'))assign('BUXIN',has('FANTAN')?5:villager());
if(has('FANTAN'))assign('FANTAN',villager());
if(has('YIZHI'))assign('YIZHI',has('HUANSHUAI')?villager():6);
for(const c of codes)if(!holders[c])assign(c,villager());
const copiedRole=has('HUANSHUAI')?'witch':'seer';
const copyTarget=copiedRole==='witch'?5:6;
const legacyTarget=has('HUANSHUAI')?4:12,legacyRole=has('HUANSHUAI')?'villager':'seer';
const cards={},verified=new Set(),seerActorsActed=new Set();let reviveTarget=null,reviveSettled=false,legacySettled=false,viewerDone=false,firstDeaths=[];
const aliveSeat=(s,seat)=>engine(s).players.find(p=>Number(p.seat)===seat)?.alive!==false;
const aliveCount=s=>engine(s).players.filter(p=>p.alive!==false).length;
const wolfSeats=s=>engine(s).players.filter(p=>p.alive!==false&&p.faction==='wolf').map(p=>Number(p.seat)).sort((a,b)=>a-b);
const use=(c,target)=>player(pick(holders[c]),'use_effect_card',{cardId:cards[c],...(target?{targetSeat:target}:{}),usageId:crypto.randomUUID()});
async function cardState(c,expectedAlive,trigger=null){
 const st=await pstate(pick(holders[c])),rec=(st.me.usedEffectCards||[]).find(x=>x.cardCode===c);
 assert(st.me.alive===expectedAlive&&!(st.me.effectCards||[]).some(x=>x.cardCode===c)&&Number(st.me.effectCardsUsed)===1&&rec,'wrong card state '+c);
 if(trigger)assert(rec.triggerType===trigger,'wrong trigger '+c+' '+rec.triggerType);
 verified.add(c);report('CARD_STATE',{seat:holders[c],cardCode:c,alive:st.me.alive,uses:st.me.effectCardsUsed,trigger:rec.triggerType||null});
}
async function night(n){
 stage='night '+n;let s=await hstate(),wolves=wolfSeats(s);
 assert(wolves.length>0,'no wolf before nonterminal night');
 const witchTarget= n===1?(has('FANTAN')?holders.FANTAN:has('BUXIN')||has('YIHUAJEMU')&&copiedRole==='witch'?15:null):null;
 let knife;
 if(n===1)knife=has('BUXIN')&&!has('FANTAN')?holders.BUXIN:witchTarget===15?14:15;
 else if(n===2&&(has('BUXIN')||has('FANTAN')))knife=holders.BUXIN||holders.FANTAN;
 else knife=[15,14,13,11,10,9,8].find(x=>aliveSeat(s,x)&&!wolfSeats(s).includes(x)&&x!==legacyTarget&&!Object.values(holders).includes(x)&&x!==reviveTarget);
 if(!knife||!aliveSeat(s,knife))knife=[15,14,13,11,10,9,8].find(x=>aliveSeat(s,x)&&!wolves.includes(x)&&x!==legacyTarget);
 assert(knife&&aliveSeat(s,knife),'no valid knife target');
 let poisonActor=null,seerActor=null;
 if(n===1&&has('YIHUAJEMU')&&copiedRole==='witch')poisonActor=holders.YIHUAJEMU;
 else if(aliveSeat(s,5))poisonActor=5;
 if(n===1&&has('YIHUAJEMU')&&copiedRole==='seer')seerActor=holders.YIHUAJEMU;
 else if(n>1&&has('YIZHI')&&!has('HUANSHUAI'))seerActor=legacyTarget;
 else seerActor=has('HUANSHUAI')?holders.HUANSHUAI:6;
 if(!aliveSeat(s,seerActor))seerActor=null;
 if(Number(engine(s).nightStep??-1)<0&&!engine(s).pendingRole&&!engine(s).activeRole)await host('next_night_role',{expectedStep:-1});
 const done=new Set();
 for(let i=0;i<10;i++){
  s=await hstate();let e=engine(s);if(e.nightComplete)break;let role=e.activeRole;
  if(e.pendingRole){role=e.pendingRole;await until(e.roleIntroDeadline);await host('role_intro_timeout')}
  assert(['wolf','witch','seer'].includes(role)&&!done.has(role),'unexpected night role '+role);
  if(role==='wolf'){
   for(const seat of wolves)assert((await player(pick(seat),'wolf_vote',{targetSeat:knife})).submitted,'wolf action failed');
  }else if(role==='witch'){
   if(poisonActor){
    if(n===1&&has('YIHUAJEMU')&&copiedRole==='witch'){
     const native=await pstate(pick(5));assert(!native.canWitchPoison&&!native.canWitchSave,'copied witch native still enabled');
     const q=await player(pick(poisonActor),'witch_select_stolen_potion',{potionType:'poison'});assert(q.selected&&q.potionType==='poison','borrowed poison select failed');
     assert(witchTarget&& (await player(pick(poisonActor),'witch_poison',{targetSeat:witchTarget})).submitted,'borrowed poison denied');report('BORROWED_WITCH_ACTED',{seat:poisonActor,target:witchTarget});
    }else if(n===1&&witchTarget){assert((await player(pick(poisonActor),'witch_poison',{targetSeat:witchTarget})).submitted,'witch poison denied');}
    else{assert((await player(pick(poisonActor),'witch_pass')).passed,'witch pass failed');if(n===2&&has('YIHUAJEMU')&&copiedRole==='witch')report('NATIVE_WITCH_RESTORED',{seat:poisonActor});}
   }else report('DEAD_WITCH_PLACEHOLDER',{round:n});
  }else if(seerActor){
   if(n===1&&has('YIHUAJEMU')&&copiedRole==='seer'){const native=await pstate(pick(6));assert(!native.canSeerCheck,'copied seer native still enabled');}
   try{const hit=await player(pick(seerActor),'seer_check',{targetSeat:wolves[0]});assert(hit.submitted,'seer check denied');seerActorsActed.add(seerActor);report('SEER_ACTED',{round:n,seat:seerActor,borrowed:n===1&&has('YIHUAJEMU')&&copiedRole==='seer',inherited:n>1&&has('YIZHI')&&!has('HUANSHUAI')});}catch(err){if(n<=1||!seerActorsActed.has(seerActor)||!err.message.includes('role_turn_expired'))throw err;report('OPTIONAL_NATIVE_SEER_TIMEOUT',{round:n,seat:seerActor,previousActualCheck:true});}
  }else report('DEAD_SEER_PLACEHOLDER',{round:n});
  done.add(role);s=await hstate();e=engine(s);
  if(!e.nightComplete&&e.activeRole===role)await host('next_night_role',{expectedStep:Number(e.nightStep)});
 }
 assert(done.has('wolf')&&engine(s).nightComplete,'night incomplete');
 const before=s;await api('resolve',{roomCode:code,hostToken});s=await hstate();assert(phase(s)==='day'||phase(s)==='ended','unexpected hunter or other phase');
 const dead=engine(s).players.filter(p=>p.alive===false).map(p=>Number(p.seat));
 report('NIGHT_RESOLVED',{round:n,knife,poisonTarget:witchTarget,poisonActor,dead,phase:phase(s)});
 if(n===1){
  if(has('BUXIN')){await cardState('BUXIN',true,has('FANTAN')?'poison':'knife');assert(aliveSeat(s,holders.BUXIN),'immunity failed')}
  if(has('FANTAN')){await cardState('FANTAN',true,'poison');assert(aliveSeat(s,holders.FANTAN),'reflection target died');if(!has('BUXIN'))assert(!aliveSeat(s,poisonActor),'reflected poison source survived');}
  if(has('YIHUAJEMU')){const q=await pstate(pick(holders.YIHUAJEMU));assert(copiedRole==='witch'?q.privateState?.stolenPotion?.used===true:q.privateState?.stolenRoleSkillUsed===true,'borrowed skill not consumed');await cardState('YIHUAJEMU',q.me.alive);}
  assert(has('BUXIN')&&!has('FANTAN')?aliveSeat(s,knife):!aliveSeat(s,knife),'night1 knife result wrong');
  firstDeaths=dead;
 }
 if(n===2){
  if(has('BUXIN')||has('FANTAN')){const seat=holders.BUXIN||holders.FANTAN;assert(knife===seat&&!aliveSeat(s,seat),'spent defense still prevented second attack');report('SPENT_DEFENSE_PASS',{seat});}
  if(has('FUHUO')){const x=await pstate(pick(reviveTarget));assert(x.me.alive&&x.role==='villager'&&!(engine(s).pendingRevives||[]).length,'revival failed');reviveSettled=true;report('REVIVAL_SETTLED',{seat:reviveTarget,alive:true});}
 }
 return s;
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





async function view(s,target){
 const hit=await use('SHIJIAN',target);assert(hit.ok&&hit.executed&&hit.targetSeat===target,'voyeur not executed');
 const x=await pstate(pick(holders.SHIJIAN)),otherSeat=[8,9,10,11,12].find(z=>z!==holders.SHIJIAN&&aliveSeat(s,z));
 const other=await pstate(pick(otherSeat));assert(x.privateState?.lastVoyeurResult?.targetSeat===target&&!other.privateState?.lastVoyeurResult,'voyeur private info missing or leaked');
 if(screenToken){const scr=await api('state',{mode:'screen',roomCode:code,screenTopic:screenToken});assert(!JSON.stringify(scr).includes('"effect":"voyeur"')&&!JSON.stringify(scr).includes('voyeur_result_revealed'),'screen leak')}
 await cardState('SHIJIAN',true);viewerDone=true;report('VOYEUR_PASS',{seat:holders.SHIJIAN,target,role:hit.targetRole});
}
async function main(){
 let room;for(let i=0;i<3;i++){code=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',maxPlayers:N,roomCode:code});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 assert(room?.roomCode&&room.hostSessionToken,'missing host session');code=room.roomCode;hostToken=room.hostSessionToken;screenToken=room.screenTopic||room.credentials?.screenTopic;report('ROOM_CREATED',{roomCode:code,maxPlayers:N,effectCards:codes,holders});
 for(let i=1;i<=N;i++){const name='组合'+i,v=await api('room',{action:'join_room',roomCode:code,name,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(v.playerToken&&v.me?.seat,'join failed');actors.push({seat:Number(v.me.seat),token:v.playerToken,name})}
 const res=await fetch(url+'/functions/v1/acho-effect-card-library',{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify({roomCode:code,hostToken,action:'list'})});const catalog=await res.json();assert(res.ok&&!catalog.error,'card library unavailable');
 const assignments={};for(const [seat,c] of Object.entries(desired)){const entry=catalog.cards.find(x=>x.card_code===c&&x.enabled===true);assert(entry&&entry.usage_limit===1,'card unavailable '+c);cards[c]=entry.id;assignments[seat]=[entry.id]}
 const roles={1:'wolf',2:'wolf',3:'wolf',4:'wolf',5:'witch',6:'seer',7:'hunter'};for(let i=8;i<=N;i++)roles[i]='villager';
 await host('set_manual_roles',{assignments:roles});await host('set_effect_card_assignments',{assignments});await host('set_awakening_skill_assignments',{assignments:{}});
 await host('set_rules',{rules:{victoryMode:'parity',tieMode:'runoff',witchSelfSave:false,hunterPoisonShot:false,wolfSelfAttack:true,revealVotes:true}});await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 let s=await hstate();assert(phase(s)==='opening','opening missing');
 assert(engine(s).players.every(p=>!(p.awakeningSkills||[]).length)&&engine(s).players.reduce((a,p)=>a+(p.effectCards||[]).length,0)===3,'incorrect effect/awakening distribution');
 for(const [seat,c] of Object.entries(desired)){const p=await pstate(pick(seat));assert(p.me.effectCards.length===1&&p.me.effectCards[0].cardCode===c,'incorrect holder')}
 stage='opening choices';
 for(const c of ['FANTAN','HUANSHUAI','DIANSHICHENGSHA','YIHUAJEMU'])if(has(c)){
  const target=c==='HUANSHUAI'?6:c==='DIANSHICHENGSHA'?2:c==='YIHUAJEMU'?copyTarget:null;
  assert((await player(pick(holders[c]),'set_effect_card_decision',{cardId:cards[c],use:true,...(target?{targetSeat:target}:{})})).decision==='use','choice denied '+c);
 }
 if(has('FANSHUI')){const x=await use('FANSHUI');assert(x.executed&&x.faction==='good','defection denied');}
 await host('finish_opening_operations',{force:true});s=await hstate();assert(phase(s)==='night','opening did not settle');
 if(has('FANSHUI')){const p=await pstate(pick(1));assert(p.role==='villager'&&p.faction==='good'&&p.identityRole==='wolf'&&!p.canWolfChat,'defection state wrong');await cardState('FANSHUI',true);}
 if(has('DIANSHICHENGSHA')){const p=await pstate(pick(2));assert(p.role==='villager'&&p.faction==='good'&&!p.canWolfChat,'downgrade wrong');await cardState('DIANSHICHENGSHA',true);}
 if(has('HUANSHUAI')){const [a,b]=await Promise.all([pstate(pick(6)),pstate(pick(holders.HUANSHUAI))]);assert(a.role==='villager'&&b.role==='seer'&&b.identityRole==='seer','swap incorrect');await cardState('HUANSHUAI',true);}
 if(has('YIHUAJEMU')){const p=await pstate(pick(holders.YIHUAJEMU));assert(p.me.stolenRoleSkill===copiedRole,'copy role wrong');}
 if(has('SHENFA')){const hit=await use('SHENFA',3);assert(hit.executed&&hit.targetSeat===3,'Shenfa denied');s=await hstate();assert(!aliveSeat(s,3),'direct elimination missing');await cardState('SHENFA',true);}
 s=await night(1);assert(phase(s)==='day','unexpected early terminal night1');
 if(has('SHIJIAN')&&!has('FUHUO')){assert(!aliveSeat(s,15),'expected dead viewer target absent');await view(s,15);}
 if(has('FUHUO')){reviveTarget=15;assert(!aliveSeat(s,reviveTarget),'no eliminated villager for revive');const q=await use('FUHUO',reviveTarget);assert(q.queued&&q.targetSeat===reviveTarget,'revival not queued');await cardState('FUHUO',true);s=await hstate();assert(!aliveSeat(s,reviveTarget)&&(engine(s).pendingRevives||[]).length===1,'revival premature');}
 if(has('YIZHI')){const q=await use('YIZHI',legacyTarget);assert(q.queued&&q.deathProcessed&&q.sourceRole===legacyRole,'legacy not queued');await cardState('YIZHI',false);s=await hstate();assert((engine(s).pendingLegacy||[]).some(x=>Number(x.targetSeat)===legacyTarget&&x.sourceRole===legacyRole),'legacy queue absent');}
 s=await hstate();
 for(let n=1;n<=6;n++){
  const wolves=wolfSeats(s);assert(wolves.length,'day started without living wolves');
  const needNext=n===1&&(has('FUHUO')||has('YIZHI')||has('BUXIN')||has('FANTAN'));
  let exile=wolves.find(x=>!has('YIZHI')||n>1||x!==legacyTarget)||wolves[0];
  if(wolves.length===1&&needNext)exile=[11,13,14,12,15].find(x=>aliveSeat(s,x)&&x!==legacyTarget&&x!==reviveTarget&&!Object.values(holders).includes(x)&&!wolves.includes(x));
  assert(exile,'missing valid exile');
  const final=wolves.length===1&&wolves.includes(exile);
  s=await dayRound(n,exile,s,aliveCount(s),final?'光明阵营':null);
  if(final)break;
  if(n===1&&has('YIZHI')){const x=await pstate(pick(legacyTarget));assert(x.role===legacyRole&&x.faction==='good'&&x.me.alive&&!(engine(s).pendingLegacy||[]).length,'legacy applied state wrong');legacySettled=true;report('LEGACY_APPLIED',{seat:legacyTarget,role:legacyRole});}
  s=await night(n+1);
  if(n===1&&has('FUHUO')&&has('SHIJIAN')){
   let denied=false;try{await use('SHIJIAN',reviveTarget)}catch(e){if(e.message.includes('voyeur_target_not_eliminated'))denied=true;else throw e}
   const revived=await pstate(pick(reviveTarget)),viewer=await pstate(pick(holders.SHIJIAN));
   assert(denied&&revived.me.alive&&viewer.me.effectCardsUsed===0,'revived living target improperly accepted');
   const dead=engine(s).players.find(p=>p.alive===false&&Number(p.seat)!==holders.SHIJIAN);assert(dead,'no valid eliminated viewer target');await view(s,Number(dead.seat));
  }
  if(phase(s)==='ended')break;
 }
 const winner=s.publicState?.winner||engine(s).winner;
 assert(winner==='光明阵营'&&phase(s)==='ended','expected normal light victory absent');
 assert(verified.size===3&&codes.every(c=>verified.has(c)),'not every effect verified '+[...verified]);
 assert(!has('FUHUO')||reviveSettled,'revival never settled');assert(!has('YIZHI')||legacySettled,'legacy never settled');assert(!has('SHIJIAN')||viewerDone,'voyeur never used');
 assert(metrics.totalVotes===metrics.eligibleVotes&&metrics.voteConflicts===0,'vote conflict or omission');
 report('GAME_PASS',{roomCode:code,effectCards:codes,holders:3,awakening:0,accelerated:true,eachConsumedOnce:true,allEffectsVerified:[...verified],winner,totalVotes:metrics.totalVotes,eligibleVotes:metrics.eligibleVotes,conflicts:metrics.voteConflicts});
}
main().catch(e=>{report('FAILED',{stage,roomCode:code||null,error:String(e.message).split('\n')[0].slice(0,220)});process.exitCode=1}).finally(async()=>{if(code&&hostToken){try{const s=await hstate();if(s.publicState?.status==='in_game'||s.publicState?.status==='waiting')await host('end_game');report('ISOLATED_TEST_ENDED',{roomCode:code})}catch(e){report('ISOLATED_TEST_NOT_CLEANED',{roomCode:code})}}});
