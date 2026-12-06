import { createClient } from "npm:@supabase/supabase-js@2";
import { resolveHunterSkillSources, consumeStolenHunterSkill } from "./hunter-skill-runtime.js";
import { isSilencedForNight, clearNightSilence, resolveFlameRebirthElimination, completeFlameRebirthRound, expireFlameRebirthAtGameEnd, recordFragranceRebirthElimination, resolveFragranceRebirthAtRoundStart } from "../acho-werewolf-host/runtime.js";
import { prepareGuardianInterception, createDayVoteGuardianContinuation, createGuardianContinuationSnapshot } from "../acho-werewolf-host/runtime.js";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
const out=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...cors,"Content-Type":"application/json"}});
const hash=async(s:string)=>{const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("")};
const eq=(a:string,b:string)=>a.length===b.length&&[...a].reduce((n,c,i)=>n|(c.charCodeAt(0)^b.charCodeAt(i)),0)===0;
const alive=(p:any)=>p?.alive!==false;
const roleName:Record<string,string>={villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"};
function victory(players:any[],rules:any){
 const live=players.filter(alive),wolves=live.filter(p=>p.role==="wolf").length,good=live.length-wolves;
 const villagers=live.filter(p=>p.role==="villager").length,gods=live.filter(p=>["seer","witch","hunter"].includes(p.role)).length;
 const mode=rules?.victoryMode||"parity";
 if(!wolves)return {winner:"好人阵营",reason:"所有夜枭已出局，好人阵营获胜！"};
 if(mode==="parity"&&wolves>=good)return {winner:"狼人阵营",reason:"夜枭数量达到或超过好人，夜枭阵营获胜！"};
 if(mode==="city"&&good===0)return {winner:"狼人阵营",reason:"所有好人均已出局，夜枭阵营获胜！"};
 if(mode==="edge"&&villagers===0)return {winner:"狼人阵营",reason:"所有平民均已出局，夜枭屠边获胜！"};
 if(mode==="edge"&&gods===0)return {winner:"狼人阵营",reason:"所有神职均已出局，夜枭屠边获胜！"};
 return null;
}
function die(e:any,p:any,reason:string){
 if(!p||!alive(p))return false;
 if(e.fixedAwakeningRuntime){const rebirth=resolveFlameRebirthElimination(e.fixedAwakeningRuntime,String(p.id),Number(e.round||1));e.fixedAwakeningRuntime=rebirth.runtime;if(rebirth.survives){const event={text:"烈焰重生触发，获得额外一整轮",seat:p.seat,name:p.name,playerId:p.id,round:Number(e.round||1),outcome:rebirth.outcome};(e.publicEvents??=[]).push(event);e.eliminationInterceptions=Array.isArray(e.eliminationInterceptions)?e.eliminationInterceptions:[];e.eliminationInterceptions.push(event);return false;}}
 p.alive=false;p.lastWords=null;
 if(e.fixedAwakeningRuntime)e.fixedAwakeningRuntime=recordFragranceRebirthElimination(e.fixedAwakeningRuntime,String(p.id),Number(e.round||1));
 const hunterSkillSources=resolveHunterSkillSources(e,p);
 if(hunterSkillSources.hasAnyHunterSkill){
  e.pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];
  if(!e.pendingHunters.includes(p.seat))e.pendingHunters.push(p.seat);
 }
 (e.publicEvents??=[]).push({text:reason,seat:p.seat,name:p.name});
 return true;
}
function pauseVoteForGuardian(e:any,player:any,reason:string,phase:string,voteResolution:any){
 if(!Array.isArray(e.guardianRelations)||!e.fixedAwakeningRuntime)return false;
 const prepared=prepareGuardianInterception(e.guardianRelations,player,reason,Number(e.round||1));
 if(!prepared.required)return false;
 e.guardianContinuation=createDayVoteGuardianContinuation({
  engineState:e,
  round:Number(e.round||1),
  phase,
  eliminations:[{player:structuredClone(player),reason}],
  pending:prepared.pending,
  voteResolution,
 });
 return true;
}
function finishAfterDeaths(e:any,players:any[],resume:string){
 if(e.pendingHunters.length){e.resumePhase=resume;e.phase="hunter";e.hunterIntroDeadline=Date.now()+3000;e.hunterTurnDeadline=Date.now()+13000;return null;}
 let win=victory(players,e.rules);
 if(win){
  if(e.fixedAwakeningRuntime?.byPlayer)for(const playerId of Object.keys(e.fixedAwakeningRuntime.byPlayer))e.fixedAwakeningRuntime=expireFlameRebirthAtGameEnd(e.fixedAwakeningRuntime,playerId);
  e.status="ended";e.phase="ended";e.winner=win.winner;e.winReason=win.reason;return win;
 }
 e.phase=resume;
 if(resume==="night"){
  if(e.fixedAwakeningRuntime?.byPlayer){
   for(const playerId of Object.keys(e.fixedAwakeningRuntime.byPlayer)){
    if(!e.fixedAwakeningRuntime.byPlayer[playerId]?.state?.extraRoundActive)continue;
    const completed=completeFlameRebirthRound(e.fixedAwakeningRuntime,playerId,Number(e.round||1));
    e.fixedAwakeningRuntime=completed.runtime;
    if(completed.eliminate){
     const player=players.find((p:any)=>String(p.id)===String(playerId));
     if(player&&alive(player)){
      const wasAlive=alive(player);
      die(e,player,"烈焰重生额外回合结束，玩家出局");
      if(wasAlive&&!alive(player)){
       e.pendingPlayerUpdates=Array.isArray(e.pendingPlayerUpdates)?e.pendingPlayerUpdates:[];
       e.pendingPlayerUpdates.push({player_id:player.id,is_alive:false});
      }
      (e.publicEvents??=[]).push({text:"烈焰重生额外回合结束",seat:player.seat,name:player.name,playerId:player.id,round:Number(e.round||1),outcome:"extra_round_expired"});
     }
    }
   }
  }
  if(e.pendingHunters.length){
   e.resumePhase=resume;e.phase="hunter";e.hunterIntroDeadline=Date.now()+3000;e.hunterTurnDeadline=Date.now()+13000;return null;
  }
  win=victory(players,e.rules);
  if(win){
   if(e.fixedAwakeningRuntime?.byPlayer)for(const playerId of Object.keys(e.fixedAwakeningRuntime.byPlayer))e.fixedAwakeningRuntime=expireFlameRebirthAtGameEnd(e.fixedAwakeningRuntime,playerId);
   e.status="ended";e.phase="ended";e.winner=win.winner;e.winReason=win.reason;return win;
  }
  // End-of-round boundary: release every original skill freeze created by
  // 移花接木 before preparing the next round's role queue.
  for(const state of Object.values(e.professionSkillState||{}) as any[]){
   if(state?.frozenUntilRoundEnd===true){state.frozenUntilRoundEnd=false;state.frozenReason=null;}
  }
  e.round=(e.round||1)+1;e.nightStep=-1;e.activeRole=null;e.nightComplete=false;e.actions=[];
  if(e.fixedAwakeningRuntime){
   const fragrance=resolveFragranceRebirthAtRoundStart(e.fixedAwakeningRuntime,players,Number(e.round));
   e.fixedAwakeningRuntime=fragrance.runtime;
   if(fragrance.revivedPlayerIds.length){
    e.pendingPlayerUpdates=Array.isArray(e.pendingPlayerUpdates)?e.pendingPlayerUpdates:[];
    for(const playerId of fragrance.revivedPlayerIds){
     const player=players.find((p:any)=>String(p.id)===String(playerId));
     if(!player)continue;
     e.pendingPlayerUpdates.push({player_id:player.id,is_alive:true});
     (e.publicEvents??=[]).push({text:"余香生效，玩家复活",seat:player.seat,name:player.name,playerId:player.id,round:Number(e.round),outcome:"fragrance_revival"});
    }
   }
  }
  e.nightQueue=["wolf","seer","witch"].filter(role=>players.some((p:any)=>{
   if(!alive(p))return false;
   const native=e.professionSkillState?.[String(p.id)]||{};
   const nativeAvailable=p.role===role&&native.nativeSkillDisabled!==true&&native.frozenUntilRoundEnd!==true;
   const copiedSkill=({seer:"seer_check",witch:"witch_potions"} as any)[role];
   const stolen=e.effectCardRuntime?.stolenProfessionSkills?.[String(p.id)];
   const stolenAvailable=stolen?.status==="active"&&stolen?.used!==true&&copiedSkill===stolen?.skill?.skillId;
   return nativeAvailable||copiedSkill===e.fixedAwakeningRuntime?.copiedProfessionSkills?.[String(p.id)]?.skill?.skillId||stolenAvailable;
  }));
 }
 return null;
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return out({error:"method_not_allowed"},405);
 try{
  const b=await req.json(),code=String(b.roomCode||""),action=String(b.action||""),token=String(b.token||"");
  if(!/^\d{6}$/.test(code)||!token||!action)return out({error:"invalid_input"},400);
  const {data:r,error:re}=await db.from("ww_rooms").select("*").eq("room_code",code).maybeSingle();
  if(re)throw re;if(!r||(r.status!=="in_game"&&new Date(r.expires_at).getTime()<=Date.now()))return out({error:"room_not_found_or_expired"},404);
  if(r.status==="waiting"){
   const {error:touchError}=await db.from("ww_rooms").update({expires_at:new Date(Date.now()+24*60*60*1000).toISOString(),updated_at:new Date().toISOString()}).eq("id",r.id);
   if(touchError)throw touchError;
  }
  const e=structuredClone(r.engine_state||{}),players=Array.isArray(e.players)?e.players:[];
  let actor:any=null,host=false;
  if(b.role==="host"){
   if(!eq(await hash(token),r.host_token_hash))return out({error:"invalid_host_token"},403);
   host=true;
  }else{
   const {data:dbps,error:pe}=await db.from("ww_players").select("id,token_hash").eq("room_id",r.id);
   if(pe)throw pe;
   const th=await hash(token),record=(dbps||[]).find((p:any)=>eq(p.token_hash,th));
   if(!record)return out({error:"invalid_player_token"},403);
   actor=players.find((p:any)=>p.id===record.id);
   if(!actor)return out({error:"player_state_missing"},409);
  }
  if(e.guardianContinuation?.status==="awaiting_host_rolls")return out({error:"guardian_interception_pending",message:"守护骰点尚未完成，暂时不能推进游戏流程。"},409);
  if(e.guardianContinuation?.status==="ready_to_resume"&&!["resume_guardian_vote","resume_guardian_hunter"].includes(action))return out({error:"guardian_resume_required",message:"守护骰点已完成，请先恢复白天投票结算。"},409);
  const dayActionScope:Record<string,string|string[]>={speech_timeout:"day_speech",submit_vote:"voting",start_voting:"voting",resolve_vote:["voting","victory_checks"],start_next_night:"night_actions",force_skip_hunters:"hunter_actions",hunter_shot:"hunter_actions",hunter_pass:"hunter_actions",submit_last_words:"day_speech"};
  const arbitrationScopesRaw=dayActionScope[action];
  const arbitrationScopes=Array.isArray(arbitrationScopesRaw)?arbitrationScopesRaw:(arbitrationScopesRaw?[arbitrationScopesRaw]:[]);
  if(arbitrationScopes.length){
   const {data:pendingArbitration,error:arbitrationReadError}=await db.from("ww_host_arbitrations").select("event_number").eq("room_id",r.id).in("status",["pending","confirmed"]).overlaps("affected_scopes",arbitrationScopes).order("created_at",{ascending:true}).limit(1).maybeSingle();
   if(arbitrationReadError)throw arbitrationReadError;
   if(pendingArbitration)return out({error:"arbitration_pending",message:"当前事件等待主持人裁定",eventNumber:pendingArbitration.event_number},409);
  }


  const updates:any[]=[],events:any[]=[];
  let result:any={ok:true};
  if(action==="resume_guardian_hunter"){
   if(!host)return out({error:"host_only"},403);
   const snapshot=e.guardianContinuation;
   if(!snapshot||snapshot.source!=="hunter_shot"||snapshot.status!=="ready_to_resume"||!snapshot.continuation?.context)return out({error:"guardian_hunter_not_ready_to_resume"},409);
   const context=snapshot.continuation.context;
   const state=snapshot.engineState||{};
   players.splice(0,players.length,...(state.players||[]));
   e.players=players;e.guardianRelations=state.guardianRelations;e.fixedAwakeningRuntime=state.fixedAwakeningRuntime;
   const target=players.find((p:any)=>String(p.id)===String(context.targetId));
   const hunter=players.find((p:any)=>String(p.id)===String(context.hunterId));
   if(!target||!hunter)return out({error:"guardian_hunter_snapshot_player_missing"},409);
   target.alive=true;
   e.hunterHistory=Array.isArray(e.hunterHistory)?e.hunterHistory:[];
   e.hunterHistory.push({round:e.round,hunterSeat:context.hunterSeat,targetSeat:context.targetSeat,action:"shot"});
   e.pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];
   e.publicEvents=Array.isArray(e.publicEvents)?e.publicEvents:[];
   for(const item of (snapshot.appliedEliminations||[])){
    const eliminated=e.players.find((p:any)=>String(p.id)===String(item.id));
    if(!eliminated)continue;
    eliminated.alive=false;eliminated.lastWords=null;
    const sources=resolveHunterSkillSources(e,eliminated);
    if(sources.hasAnyHunterSkill&&!e.pendingHunters.includes(eliminated.seat))e.pendingHunters.push(eliminated.seat);
    updates.push({player_id:eliminated.id,is_alive:false});
    e.publicEvents.push({text:String(item.reason||"出局"),seat:eliminated.seat,name:eliminated.name});
   }
   for(const trigger of (snapshot.awakeningTriggers||[])){
    const reborn=e.players.find((p:any)=>String(p.id)===String(trigger.playerId));
    const event={text:trigger.text||"烈焰重生触发，获得额外一整轮",seat:trigger.seat??reborn?.seat??null,name:trigger.name??reborn?.name??null,playerId:trigger.playerId,round:Number(trigger.round||e.round||1),outcome:trigger.outcome};
    e.publicEvents.push(event);
    e.eliminationInterceptions=Array.isArray(e.eliminationInterceptions)?e.eliminationInterceptions:[];
    e.eliminationInterceptions.push(event);
   }
   const hunterSources=resolveHunterSkillSources(e,hunter);
   if(hunterSources.useStolenHunterSkill)consumeStolenHunterSkill(e,hunter.id);
   if(e.pendingHunters[0]!==hunter.seat)return out({error:"guardian_hunter_turn_stale"},409);
   e.pendingHunters.shift();
   delete e.hunterTurnDeadline;delete e.hunterIntroDeadline;
   let win=null;
   if(e.pendingHunters.length){e.phase="hunter";e.hunterIntroDeadline=Date.now()+3000;e.hunterTurnDeadline=Date.now()+13000;}
   else{if(e.fixedAwakeningRuntime)e.fixedAwakeningRuntime=clearNightSilence(e.fixedAwakeningRuntime,Number(e.round||1));if(e.specialEvent?.type==="fragrance_ranger_attack"&&e.specialEvent.status==="awaiting_hunter_retaliation"){e.specialEvent.status="completed";e.specialEvent.completedAt=new Date().toISOString();}win=finishAfterDeaths(e,players,e.specialEvent?.type==="fragrance_ranger_attack"?e.specialEvent.resumePhase:(e.resumePhase||"day"));}
   snapshot.status="completed";snapshot.completedAt=new Date().toISOString();e.guardianContinuation=snapshot;
   events.push({audience:"host",event_type:"hunter_shot",payload:{hunterSeat:hunter.seat,targetSeat:target.seat,guardianInterceptionResolved:true}});
   events.push({audience:"screen",event_type:"guardian_interception_completed",payload:{round:e.round,protectedSeat:target.seat}});
   result={...result,phase:e.phase,targetSeat:target.seat,guardianInterceptionCompleted:true,winner:win?.winner||null};
  }else if(action==="resume_guardian_vote"){
   if(!host)return out({error:"host_only"},403);
   const snapshot=e.guardianContinuation;
   if(!snapshot||snapshot.source!=="day_vote"||snapshot.status!=="ready_to_resume")return out({error:"guardian_vote_not_ready_to_resume"},409);
   if(Number(snapshot.round)!==Number(e.round||1)||!snapshot.continuation?.voteResolution)return out({error:"guardian_vote_snapshot_stale"},409);
   players.splice(0,players.length,...snapshot.engineState.players);
   e.players=players;
   e.guardianRelations=snapshot.engineState.guardianRelations;
   e.fixedAwakeningRuntime=snapshot.engineState.fixedAwakeningRuntime;
   const applied=Array.isArray(snapshot.appliedEliminations)?snapshot.appliedEliminations:[];
   e.pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];
   e.publicEvents=Array.isArray(e.publicEvents)?e.publicEvents:[];
   for(const item of applied){
    const player=e.players.find((p:any)=>String(p.id)===String(item.id));
    if(!player)continue;
    player.alive=false;player.lastWords=null;
    if(!e.pendingHunters.includes(player.seat)){
     const hunterSources=resolveHunterSkillSources(e,player);
     if(hunterSources.hasAnyHunterSkill)e.pendingHunters.push(player.seat);
    }
    updates.push({player_id:player.id,is_alive:false});
    e.publicEvents.push({text:String(item.reason||"出局"),seat:player.seat,name:player.name});
   }
   for(const trigger of (snapshot.awakeningTriggers||[])){
    const event={text:trigger.text||"烈焰重生触发，获得额外一整轮",seat:trigger.seat??e.players.find((p:any)=>String(p.id)===String(trigger.playerId))?.seat??null,name:trigger.name??e.players.find((p:any)=>String(p.id)===String(trigger.playerId))?.name??null,playerId:trigger.playerId,round:Number(trigger.round||e.round||1),outcome:trigger.outcome};
    e.publicEvents.push(event);
    e.eliminationInterceptions=Array.isArray(e.eliminationInterceptions)?e.eliminationInterceptions:[];
    e.eliminationInterceptions.push(event);
   }
   const vote=snapshot.continuation.voteResolution;
   const phase=snapshot.phase;
   const submissions=vote.submissions||[];
   const voterLabel=(id:string)=>{const p=e.players.find((x:any)=>String(x.id)===String(id));return p?{playerId:p.id,seat:p.seat,name:p.name}:null;};
   const ballotRows=submissions.map((v:any)=>({voter:voterLabel(v.playerId),abstain:!!v.abstain,target:v.abstain?null:(()=>{const p=e.players.find((x:any)=>x.seat===Number(v.target));return p?{seat:p.seat,name:p.name}:null;})()}));
   const countRows=Object.entries(vote.counts||{}).map(([seat,count])=>{const p=e.players.find((x:any)=>x.seat===Number(seat));return{target:p?{seat:p.seat,name:p.name}:{seat:Number(seat),name:"未知玩家"},votes:count};});
   e.runoffCandidates=[];
   e.dayFlow=null;
   const win=finishAfterDeaths(e,e.players,"day");
   const finalResult={...vote.result,phase:e.phase,eliminatedSeat:null,protectedSeat:vote.eliminatedSeat??null,winner:win?.winner||null,guardianInterceptionResolved:true};
   e.dayVoteHistory=Array.isArray(e.dayVoteHistory)?e.dayVoteHistory:[];
   e.dayVoteHistory.push({round:e.round||1,awakeningTriggers:(e.eliminationInterceptions||[]).filter((x:any)=>Number(x.round)===Number(e.round||1)),ballot:phase==="runoff"?"第二轮复投":"第一轮投票",at:Date.now(),votes:ballotRows,counts:countRows,abstentions:ballotRows.filter((v:any)=>v.abstain).map((v:any)=>v.voter),tiedSeats:Array.isArray(vote.tiedSeats)?vote.tiedSeats:[],resultPhase:e.phase,runoffStarted:false,eliminated:applied.map((item:any)=>{const p=e.players.find((x:any)=>String(x.id)===String(item.id));return p?{seat:p.seat,name:p.name}:null;}).filter(Boolean),outcome:String(e.phase),eliminatedSeat:applied.length===1?(e.players.find((p:any)=>String(p.id)===String(applied[0].id))?.seat??null):null,protectedSeat:vote.eliminatedSeat??null});
   snapshot.status="completed";snapshot.completedAt=new Date().toISOString();snapshot.finalResult=finalResult;
   e.guardianContinuation=snapshot;
   events.push({audience:"host",event_type:"vote_resolved",payload:{phase:e.phase,result:finalResult,eliminated:applied.map((item:any)=>{const p=e.players.find((x:any)=>String(x.id)===String(item.id));return p?{seat:p.seat,name:p.name}:null;}).filter(Boolean),voteReveal:e.lastVoteResults}});
   events.push({audience:"screen",event_type:"guardian_interception_completed",payload:{round:e.round,eliminated:applied.map((item:any)=>{const p=e.players.find((x:any)=>String(x.id)===String(item.id));return p?{seat:p.seat,name:p.name}:null;}).filter(Boolean)}});
   result={...result,phase:e.phase,guardianInterceptionCompleted:true,eliminated:applied.length,winner:win?.winner||null};
  }else if(action==="speech_timeout"){
   if(host||!actor)return out({error:"players_only"},403);
   const flow=e.dayFlow;
   if(e.phase!=="day"||!flow||flow.stage!=="speech")return out({error:"speech_not_active"},409);
   if(!alive(actor)||Number(flow.currentSeat)!==Number(actor.seat))return out({error:"not_your_speech_turn"},409);
   if(Date.now()<Number(flow.deadline||0))return out({error:"speech_not_expired"},409);
   const seats=(flow.speakerSeats||[]).filter((seat:number)=>players.some((p:any)=>p.seat===seat&&alive(p)));
   let index=Number(flow.index||0)+1;
   while(index<seats.length&&!players.some((p:any)=>p.seat===seats[index]&&alive(p)))index++;
   flow.speakerSeats=seats;flow.index=index;
   if(index>=seats.length){
    flow.currentSeat=null;flow.stage="speech_complete";flow.deadline=0;
    events.push({audience:"host",event_type:"day_speech_complete",payload:{stage:"speech_complete"}});
    events.push({audience:"screen",event_type:"day_speech_complete",payload:{stage:"speech_complete"}});
   }else{
    flow.currentSeat=seats[index];flow.deadline=Date.now()+20000;flow.speakerDuration=20000;
    const speaker=players.find((p:any)=>p.seat===flow.currentSeat&&alive(p));
    events.push({audience:"host",event_type:"day_speaker_selected",payload:{seat:speaker?.seat,name:speaker?.name,index,total:seats.length}});
    events.push({audience:"screen",event_type:"day_speaker_selected",payload:{seat:speaker?.seat,name:speaker?.name,index,total:seats.length}});
   }
   result={...result,advanced:true,currentSeat:flow.currentSeat,stage:flow.stage};
  }else if(action==="submit_vote"){
   if(host)return out({error:"players_only"},403);
   const expected=e.phase==="runoff"?"runoff_vote":"vote";
   if(!["voting","runoff"].includes(e.phase)||String(b.kind||"")!==expected)return out({error:"not_voting_phase"},409);
   if(!alive(actor))return out({error:"player_eliminated"},403);
   const abstain=b.abstain===true,targetSeat=Number(b.targetSeat);
   let target=null;
   if(!abstain){
    target=players.find((p:any)=>alive(p)&&p.seat===targetSeat);
    if(!target||target.id===actor.id)return out({error:"invalid_vote_target"},400);
    if(e.phase==="runoff"&&!(e.runoffCandidates||[]).includes(targetSeat))return out({error:"target_not_in_runoff"},400);
   }
   const actions=Array.isArray(e.actions)?e.actions:[];
   if(["vote","runoff_vote"].includes(expected)&&e.dayFlow?.stage==="voting"&&Date.now()>=Number(e.dayFlow.deadline||0))return out({error:"voting_closed"},409);
   const previous=actions.find((a:any)=>a.playerId===actor.id&&a.kind===expected);
   e.actions=[...actions.filter((a:any)=>!(a.playerId===actor.id&&a.kind===expected)),{kind:expected,playerId:actor.id,target:abstain?null:targetSeat,abstain,updatedAt:new Date().toISOString()}];
   events.push({audience:"host",event_type:previous?"vote_changed":"vote_submitted",payload:{seat:actor.seat,kind:expected,targetSeat:abstain?null:targetSeat}});
   result={...result,submitted:true,updated:!!previous,abstain,targetSeat:abstain?null:targetSeat};
   const eligible=players.filter(alive).length,submitted=e.actions.filter((a:any)=>a.kind===expected).length;
   if(e.autoVote&&submitted>=eligible)result.allVotesSubmitted=true;
  }else if(action==="start_voting"){
   if(!host)return out({error:"host_only"},403);
   if(!["day","runoff"].includes(e.phase))return out({error:"not_day_or_runoff_phase"},409);
   const isRunoff=e.phase==="runoff";
   if(!isRunoff)e.phase="voting";
   const voteNow=Date.now();e.dayFlow={stage:"voting",deadline:voteNow+(isRunoff?10000:20000),startedAt:voteNow,runoff:isRunoff};
   e.actions=[];e.lastVoteResults=[];
   events.push({audience:"host",event_type:"voting_started",payload:{round:e.round,phase:e.phase}});
   
   result={...result,phase:"voting"};
  }else if(action==="resolve_vote"){
   if(!host)return out({error:"host_only"},403);
   if(!["voting","runoff"].includes(e.phase))return out({error:"not_voting_phase"},409);
   const phase=e.phase,kind=phase==="runoff"?"runoff_vote":"vote";
   const submissions=(e.actions||[]).filter((a:any)=>a.kind===kind);
   const eligible=players.filter(alive);
   const seen=new Set(submissions.map((a:any)=>a.playerId));
   for(const p of eligible)if(!seen.has(p.id))submissions.push({kind,playerId:p.id,target:null,abstain:true});
   const votes=submissions.filter((a:any)=>!a.abstain&&eligible.some((p:any)=>p.seat===Number(a.target)));
   const counts:Record<string,number>={};for(const v of votes)counts[String(v.target)]=(counts[String(v.target)]||0)+1;
   const vals=Object.values(counts),max=vals.length?Math.max(...vals):0;
   const tied=Object.keys(counts).filter(k=>counts[k]===max);
   const reveal=e.rules?.revealVotes===true;
   e.lastVoteResults=reveal?submissions.map((v:any)=>{const voter=players.find((p:any)=>p.id===v.playerId),t=players.find((p:any)=>p.seat===Number(v.target));return{seat:voter?.seat,target:v.abstain?null:Number(v.target),targetName:v.abstain?"弃票":t?.name||"玩家",abstain:!!v.abstain};}):[];
   e.actions=[];e.dayFlow=null;
   let deaths:any[]=[];
   if(!votes.length){
    e.publicEvents=[...(e.publicEvents||[]),submissions.length?"本轮所有投票均为弃票，无人出局":"本轮无人投票，无人出局"];
    e.runoffCandidates=[];
    const win=finishAfterDeaths(e,players,"day");
    result={...result,phase:e.phase,winner:win?.winner||null};
   }else if(tied.length>1){
    const mode=e.rules?.tieMode||"runoff";
    if(mode==="random"){
     const seat=Number(tied[crypto.getRandomValues(new Uint32Array(1))[0]%tied.length]);
     const p=players.find((x:any)=>x.seat===seat);
     const voteResult={phase,eliminatedSeat:seat,winner:null};
     const paused=p?pauseVoteForGuardian(e,p,"平票后随机抽选放逐",phase,{
      submissions,counts,tiedSeats:tied.map(Number),result:voteResult,eliminatedSeat:seat,
     }):false;
     if(paused){
      result={...result,phase:e.phase,eliminatedSeat:seat,guardianInterceptionPending:true};
      events.push({audience:"host",event_type:"guardian_interception_required",payload:{guardianId:e.guardianContinuation.pending.guardianId,targetId:p.id,targetSeat:p.seat,reason:"平票后随机抽选放逐",source:"day_vote"}});
     }else{
      if(p&&die(e,p,"平票后随机抽选放逐")){deaths.push(p);updates.push({player_id:p.id,is_alive:false});}
      e.runoffCandidates=[];
      const win=finishAfterDeaths(e,players,"day");
      result={...result,phase:e.phase,eliminatedSeat:seat,winner:win?.winner||null};
     }
    }else if(mode==="no_kill"||phase==="runoff"){
     e.publicEvents=[...(e.publicEvents||[]),phase==="runoff"?"二次投票仍然平票，本轮无人出局":"投票平票，本轮无人出局"];
     e.runoffCandidates=[];
     const win=finishAfterDeaths(e,players,"day");
     result={...result,phase:e.phase,winner:win?.winner||null};
    }else{
     e.runoffCandidates=tied.map(Number);e.phase="runoff";const runoffNow=Date.now();e.dayFlow={stage:"voting",deadline:runoffNow+10000,startedAt:runoffNow,runoff:true};
     e.publicEvents=[...(e.publicEvents||[]),`出现平票，进入二次投票：${e.runoffCandidates.map((x:number)=>x+"号").join("、")}`];
     result={...result,phase:"runoff",runoffCandidates:e.runoffCandidates};
    }
   }else{
    const seat=Number(tied[0]),p=players.find((x:any)=>x.seat===seat);
    const voteResult={phase,eliminatedSeat:seat,winner:null};
    const paused=p?pauseVoteForGuardian(e,p,"被投票放逐",phase,{
     submissions,counts,tiedSeats:tied.map(Number),result:voteResult,eliminatedSeat:seat,
    }):false;
    if(paused){
     result={...result,phase:e.phase,eliminatedSeat:seat,guardianInterceptionPending:true};
     events.push({audience:"host",event_type:"guardian_interception_required",payload:{guardianId:e.guardianContinuation.pending.guardianId,targetId:p.id,targetSeat:p.seat,reason:"被投票放逐",source:"day_vote"}});
    }else{
     if(p&&die(e,p,"被投票放逐")){deaths.push(p);updates.push({player_id:p.id,is_alive:false});}
     e.runoffCandidates=[];
     const win=finishAfterDeaths(e,players,"day");
     result={...result,phase:e.phase,eliminatedSeat:seat,winner:win?.winner||null};
    }
   }
   

   if(e.guardianContinuation?.status==="awaiting_host_rolls"&&e.guardianContinuation.source==="day_vote"){
    e.dayVoteHistory=Array.isArray(e.dayVoteHistory)?e.dayVoteHistory:[];
   }else{
   e.dayVoteHistory=Array.isArray(e.dayVoteHistory)?e.dayVoteHistory:[];
   const voterLabel=(id:string)=>{const p=players.find((x:any)=>x.id===id);return p?{playerId:p.id,seat:p.seat,name:p.name}:null;};
   const ballotRows=submissions.map((v:any)=>({voter:voterLabel(v.playerId),abstain:!!v.abstain,target:v.abstain?null:(()=>{const p=players.find((x:any)=>x.seat===Number(v.target));return p?{seat:p.seat,name:p.name}:null;})()}));
   const countRows=Object.entries(counts).map(([seat,count])=>{const p=players.find((x:any)=>x.seat===Number(seat));return{target:p?{seat:p.seat,name:p.name}:{seat:Number(seat),name:"未知玩家"},votes:count};});
   e.dayVoteHistory.push({round:e.round||1,awakeningTriggers:(e.eliminationInterceptions||[]).filter((x:any)=>Number(x.round)===Number(e.round||1)),ballot:phase==="runoff"?"第二轮复投":"第一轮投票",at:Date.now(),votes:ballotRows,counts:countRows,abstentions:ballotRows.filter((v:any)=>v.abstain).map((v:any)=>v.voter),tiedSeats:tied.length>1?tied.map(Number):[],resultPhase:e.phase,runoffStarted:e.phase==="runoff",eliminated:deaths.map((p:any)=>({seat:p.seat,name:p.name})),outcome:String(result.phase||e.phase),eliminatedSeat:result.eliminatedSeat??null});
   events.push({audience:"host",event_type:"vote_resolved",payload:{phase:e.phase,result,eliminated:deaths.map((p:any)=>({seat:p.seat,name:p.name})),voteReveal:e.lastVoteResults}});
   }
  }else if(action==="start_next_night"){
   if(!host)return out({error:"host_only"},403);
   if(e.phase!=="day")return out({error:"not_day_phase"},409);
   e.pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];
   if(e.pendingHunters.length)return out({error:"hunter_action_pending"},409);
   const latest=e.dayVoteHistory?.[e.dayVoteHistory.length-1];
   if(!latest||Number(latest.round)!==Number(e.round||1))return out({error:"day_vote_not_resolved"},409);
   finishAfterDeaths(e,players,"night");
   e.dayFlow=null;
   events.push({audience:"host",event_type:"next_night_started",payload:{round:e.round,nightQueue:e.nightQueue}});
   events.push({audience:"screen",event_type:"night_started",payload:{round:e.round}});
   result={...result,phase:e.phase,round:e.round,nightQueue:e.nightQueue||[],winner:e.winner||null};
  }else if(action==="force_skip_hunters"){
   if(!host)return out({error:"host_only"},403);
   if(e.phase!=="hunter"||!Array.isArray(e.pendingHunters)||!e.pendingHunters.length)return out({error:"no_pending_hunter_action"},409);
   const skipped=[...e.pendingHunters];
   e.hunterHistory=Array.isArray(e.hunterHistory)?e.hunterHistory:[];
   for(const hunterSeat of skipped)e.hunterHistory.push({round:e.round,hunterSeat,targetSeat:null,action:"forced_skip"});
   e.pendingHunters=[];
   delete e.hunterTurnDeadline;delete e.hunterIntroDeadline;
   const resume=e.resumePhase||"day";
   if(e.fixedAwakeningRuntime)e.fixedAwakeningRuntime=clearNightSilence(e.fixedAwakeningRuntime,Number(e.round||1));
   const win=finishAfterDeaths(e,players,resume);
   events.push({audience:"host",event_type:"hunter_forced_skipped",payload:{hunterSeats:skipped,phase:e.phase,winner:win?.winner||null}});
   events.push({audience:"screen",event_type:"hunter_phase_skipped",payload:{phase:e.phase}});
   result={...result,phase:e.phase,skippedHunterSeats:skipped,winner:win?.winner||null};
  }else if(action==="hunter_shot"||action==="hunter_pass"){
   if(host||!actor)return out({error:"players_only"},403);
   const hunterSkillSources=resolveHunterSkillSources(e,actor);
   if(e.phase!=="hunter"||e.pendingHunters?.[0]!==actor.seat||!hunterSkillSources.hasAnyHunterSkill||alive(actor))return out({error:"not_your_hunter_turn"},409);
   if(action==="hunter_shot"&&isSilencedForNight(e.fixedAwakeningRuntime||{},actor.id,Number(e.round||1)))return out({error:"profession_skill_silenced",message:"你本夜不能使用职业技能。"},403);
   if(Date.now()<Number(e.hunterIntroDeadline||0))return out({error:"hunter_intro_not_expired"},409);
   if(Date.now()>=Number(e.hunterTurnDeadline||0)&&action==="hunter_shot")return out({error:"hunter_turn_expired"},409);
   let target=null;
   if(action==="hunter_shot"){
    const seat=Number(b.targetSeat);target=players.find((p:any)=>alive(p)&&p.is_alive!==false&&p.seat===seat);
    if(!target||target.id===actor.id)return out({error:"invalid_hunter_target"},400);
    const prepared=Array.isArray(e.guardianRelations)&&e.fixedAwakeningRuntime?prepareGuardianInterception(e.guardianRelations,target,"被游侠开枪带走",Number(e.round||1)):{required:false};
    if(prepared.required){
     const snapshot=createGuardianContinuationSnapshot({source:"hunter_shot",round:Number(e.round||1),phase:"hunter",engineState:e,eliminations:[{player:structuredClone(target),reason:"被游侠开枪带走"}],pending:prepared.pending});
     snapshot.continuation={kind:"hunter_shot",context:{hunterId:String(actor.id),hunterSeat:actor.seat,targetId:String(target.id),targetSeat:target.seat}};
     e.guardianContinuation=snapshot;
     events.push({audience:"host",event_type:"guardian_interception_required",payload:{source:"hunter_shot",guardianId:prepared.pending.guardianId,targetId:target.id,targetSeat:target.seat,reason:"被游侠开枪带走"}});
     result={...result,phase:e.phase,targetSeat:target.seat,guardianInterceptionPending:true};
    }else{
     if(die(e,target,"被游侠开枪带走"))updates.push({player_id:target.id,is_alive:false});
     e.hunterHistory=Array.isArray(e.hunterHistory)?e.hunterHistory:[];e.hunterHistory.push({round:e.round,hunterSeat:actor.seat,targetSeat:target.seat,action:"shot"});
     events.push({audience:"host",event_type:"hunter_shot",payload:{hunterSeat:actor.seat,targetSeat:target.seat}});
    }
   }else{
    e.hunterHistory=Array.isArray(e.hunterHistory)?e.hunterHistory:[];e.hunterHistory.push({round:e.round,hunterSeat:actor.seat,targetSeat:null,action:"pass"});
    events.push({audience:"host",event_type:"hunter_passed",payload:{hunterSeat:actor.seat}});
   }
   if(!e.guardianContinuation||e.guardianContinuation.status!=="awaiting_host_rolls"){
    if(hunterSkillSources.useStolenHunterSkill)consumeStolenHunterSkill(e,actor.id);
    e.pendingHunters.shift();
    let win=null;
    if(e.pendingHunters.length){e.phase="hunter";e.hunterIntroDeadline=Date.now()+3000;e.hunterTurnDeadline=Date.now()+13000;}
    else{delete e.hunterTurnDeadline;delete e.hunterIntroDeadline;if(e.fixedAwakeningRuntime)e.fixedAwakeningRuntime=clearNightSilence(e.fixedAwakeningRuntime,Number(e.round||1));win=finishAfterDeaths(e,players,e.resumePhase||"day");}
    result={...result,phase:e.phase,targetSeat:target?.seat||null,winner:win?.winner||null};
   }
   
  }else if(action==="submit_last_words"){
   if(host||!actor)return out({error:"players_only"},403);
   return out({error:"last_words_disabled"},403);
   if(alive(actor)||actor.lastWords||actor.privateState?.lastWords)return out({error:"last_words_not_allowed"},409);
   const text=String(b.text||"").trim();
   if(!text||[...text].length>240)return out({error:"invalid_last_words"},400);
   actor.lastWords=text;
   updates.push({player_id:actor.id,private_state:{...(actor.private_state||{}),lastWords:text}});
   events.push({audience:"host",event_type:"last_words_submitted",payload:{seat:actor.seat,name:actor.name,text}});
   events.push({audience:"screen",event_type:"last_words_notice",payload:{seat:actor.seat,name:actor.name}});
   result={...result,submitted:true};
  }else return out({error:"unsupported_action"},400);

  e.status=e.status||r.status;
  const status=e.status,phase=e.phase;
  const publicPlayers=players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:alive(p),online:p.online}));
  const publicState={...(r.public_state||{}),status,phase,round:e.round,dayFlow:e.dayFlow||null,dayReactions:(e.dayReactions||[]).slice(-60),players:publicPlayers,events:(e.publicEvents||[]).slice(-8),screenMessage:phase==="hunter"&&e.specialEvent?.type==="fragrance_ranger_attack"?"寻香魅影特殊事件：等待猎人被动反击":(r.public_state||{}).screenMessage,winner:status==="ended"?e.winner:null,winReason:status==="ended"?e.winReason:null,runoffCandidates:phase==="runoff"?(e.runoffCandidates||[]):[]};
  const hostState={...(r.host_state||{}),room:{...(r.host_state?.room||{}),status,phase,round:e.round},screenScene:status==="ended"?"victory":(r.host_state||{}).screenScene,screenTitle:status==="ended"?"本局胜利":(r.host_state||{}).screenTitle,screenMessage:status==="ended"?(e.winReason||((e.winner||"好人阵营")+"获胜！")):phase==="hunter"&&e.specialEvent?.type==="fragrance_ranger_attack"?"寻香魅影特殊事件：等待猎人被动反击":(r.host_state||{}).screenMessage,players:players.map((p:any)=>({...p,roleName:roleName[p.role]})),actions:e.actions||[],pendingHunterSeat:e.pendingHunters?.[0]||null,guardianInterception:e.guardianContinuation?.status==="awaiting_host_rolls"?{status:e.guardianContinuation.status,source:e.guardianContinuation.source,round:e.guardianContinuation.round,pending:e.guardianContinuation.pending}:null,runoffCandidates:e.runoffCandidates||[],lastVoteResults:e.lastVoteResults||[],winner:e.winner||null,winReason:e.winReason||null};
  if(Array.isArray(e.pendingPlayerUpdates)&&e.pendingPlayerUpdates.length){
   const merged=new Map<string,any>();
   for(const item of [...updates,...e.pendingPlayerUpdates])merged.set(String(item.player_id??item.id),item);
   updates.splice(0,updates.length,...merged.values());
   delete e.pendingPlayerUpdates;
  }
  const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:status,p_phase:phase,p_player_updates:updates,p_events:events});
  if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
  if(status==="ended"){
   const {data:activeMatch,error:matchReadError}=await db.from("ww_awakening_matches").select("id,match_number").eq("room_id",r.id).eq("status","active").maybeSingle();
   if(matchReadError)throw matchReadError;
   if(activeMatch){
    const endedAt=new Date().toISOString();
    const {error:matchEndError}=await db.from("ww_awakening_matches").update({status:"ended",ended_at:endedAt}).eq("id",activeMatch.id).eq("status","active");
    if(matchEndError)throw matchEndError;
    const {error:matchLogError}=await db.from("ww_awakening_event_logs").insert({match_id:activeMatch.id,room_id:r.id,room_code_snapshot:code,actor_type:"system",actor_label:"系统",event_type:"match_ended",payload:{matchNumber:activeMatch.match_number,roomStatus:"ended",source:"game_victory",endedAt}});
    if(matchLogError)throw matchLogError;
   }
  }
  return out({...result,version:v});
 }catch(err){console.error("acho-werewolf-day",err);return out({error:"internal_error"},500);}
});