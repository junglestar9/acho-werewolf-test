import { createClient } from "npm:@supabase/supabase-js@2";
import { evaluateFactionVictory } from "./faction-runtime.js";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
const out=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...cors,"Content-Type":"application/json"}});
const hash=async(s:string)=>{const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("")};
const eq=(a:string,b:string)=>a.length===b.length&&[...a].reduce((n,c,i)=>n|(c.charCodeAt(0)^b.charCodeAt(i)),0)===0;
const alive=(p:any)=>p?.alive!==false;
const roleName:Record<string,string>={villager:"平民",wolf:"夜枭",witch:"掌药师",hunter:"游侠",seer:"言灵师"};
function victory(players:any[],rules:any){
 return evaluateFactionVictory(players,rules);
}
function die(e:any,p:any,reason:string){
 if(!p||!alive(p))return false;
 p.alive=false;p.lastWords=null;
 if(p.copiedRole==="hunter"){
  // 万镜复制的游侠反击不受普通游侠毒杀限制影响：刀杀、毒杀、投票出局均可反击。
  e.pendingHunters.push(p.seat);
 }else if(p.role==="hunter"){
  // 原生游侠中毒后也能反击，与万镜复制的游侠规则一致。
  e.pendingHunters.push(p.seat);
 }
 (e.publicEvents??=[]).push({text:reason,seat:p.seat,name:p.name});
 return true;
}
function guardianFor(e:any,target:any){
 const candidates=(e.players||[]).filter((p:any)=>alive(p)&&p.id!==target?.id);
 return candidates.find((p:any)=>{
  const skills=Array.isArray(p.awakeningSkills)?p.awakeningSkills:[];
  const assigned=skills.some((s:any)=>String(s.code||s.skill_code||"").toUpperCase()==="AW-004");
  const choice=p.awakeningSkillChoices?.["AW-004"];
  return assigned&&choice?.enabled===true&&choice?.targetPlayerId===target.id&&choice?.consumed!==true;
 })||null;
}
function queueDeath(e:any,p:any,reason:string,source:string){
 if(!p||!alive(p))return false;
 const request={playerId:p.id,seat:p.seat,name:p.name,reason,source,queuedAt:new Date().toISOString()};
 e.pendingDeathQueue=Array.isArray(e.pendingDeathQueue)?e.pendingDeathQueue:[];
 if(e.pendingAwakeningGuard){e.pendingDeathQueue.push(request);return false;}
 const guardian=guardianFor(e,p);
 if(guardian){
  e.pendingAwakeningGuard={requestId:crypto.randomUUID(),source,guardianPlayerId:guardian.id,guardianSeat:guardian.seat,guardianName:guardian.name,targetPlayerId:p.id,targetSeat:p.seat,targetName:p.name,reason,queuedAt:request.queuedAt};
  return false;
 }
 return die(e,p,reason);
}
function finishAfterDeaths(e:any,players:any[],resume:string){
 if(e.pendingAwakeningGuard||e.pendingDeathQueue?.length){e.pendingResumePhase=resume;return null;}
 if(e.pendingHunters.length){e.resumePhase=resume;e.phase="hunter";e.hunterIntroDeadline=Date.now()+3000;e.hunterTurnDeadline=Date.now()+13000;return null;}
 const win=victory(players,e.rules);
 if(win){e.status="ended";e.phase="ended";e.winner=win.winner;e.winReason=win.reason;return win;}
 e.phase=resume;
 if(resume==="night"){e.round=(e.round||1)+1;e.nightStep=-1;e.activeRole=null;e.nightComplete=false;e.actions=[];e.nightQueue=["wolf","witch","seer"].filter(role=>players.some((p:any)=>alive(p)&&(p.role===role||(p.copiedRole===role&&(role!=="seer"||p.copiedSkillUsed!==true)&&(role!=="witch"||p.stolenPotion?.used!==true)))));}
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
   const supplied=await hash(token);let valid=eq(supplied,String(r.host_token_hash||""));
   if(!valid){const {data:session,error:sessionError}=await db.from("ww_host_sessions").select("id").eq("room_id",r.id).eq("session_token_hash",supplied).is("released_at",null).maybeSingle();if(sessionError)throw sessionError;valid=!!session;}
   if(!valid)return out({error:"invalid_host_token"},403);
   host=true;
  }else{
   const {data:dbps,error:pe}=await db.from("ww_players").select("id,token_hash").eq("room_id",r.id);
   if(pe)throw pe;
   const th=await hash(token),record=(dbps||[]).find((p:any)=>eq(p.token_hash,th));
   if(!record)return out({error:"invalid_player_token"},403);
   actor=players.find((p:any)=>p.id===record.id);
   if(!actor)return out({error:"player_state_missing"},409);
  }
  const updates:any[]=[],events:any[]=[];
  let result:any={ok:true};
  if(action==="activate_test_bot_hunter"){
   if(!host)return out({error:"host_only"},403);
   if(e.testModeEnabled!==true)return out({error:"test_mode_disabled"},409);
   if(e.phase!=="hunter"||!Array.isArray(e.pendingHunters)||!e.pendingHunters.length)return out({error:"no_pending_hunter_action"},409);
   if(Date.now()<Number(e.hunterIntroDeadline||0))return out({error:"hunter_intro_not_expired"},409);
   const hunterSeat=Number(e.pendingHunters[0]);
   const bot=players.find((p:any)=>Number(p.seat)===hunterSeat&&p.isBot===true&&(p.role==="hunter"||p.copiedRole==="hunter"));
   if(!bot)return out({error:"pending_hunter_is_not_test_bot"},409);
   const {data:botRow,error:botError}=await db.from("ww_players").select("private_state").eq("id",bot.id).eq("room_id",r.id).maybeSingle();
   if(botError)throw botError;
   const botToken=String(botRow?.private_state?.testBotToken||"");
   if(!botToken)return out({error:"test_bot_token_missing"},409);
   const choices=players.filter((p:any)=>alive(p)&&p.id!==bot.id);
   if(!choices.length)return out({error:"no_legal_hunter_target"},409);
   const target=choices[crypto.getRandomValues(new Uint32Array(1))[0]%choices.length];
   const response=await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/acho-werewolf-day`,{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":`Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`},body:JSON.stringify({roomCode:code,token:botToken,action:"hunter_shot",targetSeat:Number(target.seat)})});
   const payload=await response.json().catch(()=>({error:"invalid_bot_response"}));
   if(!response.ok)return out({error:payload.error||"test_bot_hunter_shot_failed",hunterSeat,targetSeat:target.seat},response.status);
   return out({ok:true,activated:true,hunterSeat,targetSeat:target.seat,action:"hunter_shot",version:payload.version});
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
     const p=players.find((x:any)=>x.seat===seat);if(p&&queueDeath(e,p,"平票后随机抽选放逐","day")){deaths.push(p);updates.push({id:p.id,is_alive:false});}
     e.runoffCandidates=[];
     const win=finishAfterDeaths(e,players,"day");
     result={...result,phase:e.phase,eliminatedSeat:seat,winner:win?.winner||null};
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
    if(p&&queueDeath(e,p,"被投票放逐","day")){deaths.push(p);updates.push({id:p.id,is_alive:false});}
    e.runoffCandidates=[];
    const win=finishAfterDeaths(e,players,"day");
    result={...result,phase:e.phase,eliminatedSeat:seat,winner:win?.winner||null};
   }
   

   e.dayVoteHistory=Array.isArray(e.dayVoteHistory)?e.dayVoteHistory:[];
   const voterLabel=(id:string)=>{const p=players.find((x:any)=>x.id===id);return p?{playerId:p.id,seat:p.seat,name:p.name}:null;};
   const ballotRows=submissions.map((v:any)=>({voter:voterLabel(v.playerId),abstain:!!v.abstain,target:v.abstain?null:(()=>{const p=players.find((x:any)=>x.seat===Number(v.target));return p?{seat:p.seat,name:p.name}:null;})()}));
   const countRows=Object.entries(counts).map(([seat,count])=>{const p=players.find((x:any)=>x.seat===Number(seat));return{target:p?{seat:p.seat,name:p.name}:{seat:Number(seat),name:"未知玩家"},votes:count};});
   e.dayVoteHistory.push({round:e.round||1,ballot:phase==="runoff"?"第二轮复投":"第一轮投票",at:Date.now(),votes:ballotRows,counts:countRows,abstentions:ballotRows.filter((v:any)=>v.abstain).map((v:any)=>v.voter),tiedSeats:tied.length>1?tied.map(Number):[],resultPhase:e.phase,runoffStarted:e.phase==="runoff",eliminated:deaths.map((p:any)=>({seat:p.seat,name:p.name})),outcome:String(result.phase||e.phase),eliminatedSeat:result.eliminatedSeat??null});
   events.push({audience:"host",event_type:"vote_resolved",payload:{phase:e.phase,result,eliminated:deaths.map((p:any)=>({seat:p.seat,name:p.name})),voteReveal:e.lastVoteResults}});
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
   const resume=e.resumePhase||"day",win=finishAfterDeaths(e,players,resume);
   events.push({audience:"host",event_type:"hunter_forced_skipped",payload:{hunterSeats:skipped,phase:e.phase,winner:win?.winner||null}});
   events.push({audience:"screen",event_type:"hunter_phase_skipped",payload:{phase:e.phase}});
   result={...result,phase:e.phase,skippedHunterSeats:skipped,winner:win?.winner||null};
  }else if(action==="hunter_shot"||action==="hunter_pass"){
   if(host||!actor)return out({error:"players_only"},403);
   if(e.phase!=="hunter"||e.pendingHunters?.[0]!==actor.seat||(actor.role!=="hunter"&&actor.copiedRole!=="hunter")||alive(actor))return out({error:"not_your_hunter_turn"},409);
   if(e.awakeningSilence?.enabled&&e.awakeningSilence.targetPlayerId===actor.id)return out({error:"awakening_silenced",message:"你已被沉默，本局结束前不能使用神职技能。"},403);
   if(Date.now()<Number(e.hunterIntroDeadline||0))return out({error:"hunter_intro_not_expired"},409);
   if(Date.now()>=Number(e.hunterTurnDeadline||0)&&action==="hunter_shot")return out({error:"hunter_turn_expired"},409);
   let target=null;
   if(action==="hunter_shot"){
    const seat=Number(b.targetSeat);target=players.find((p:any)=>alive(p)&&p.seat===seat);
    if(!target||target.id===actor.id)return out({error:"invalid_hunter_target"},400);
    if(queueDeath(e,target,"被游侠开枪带走","hunter"))updates.push({id:target.id,is_alive:false});
    e.hunterHistory=Array.isArray(e.hunterHistory)?e.hunterHistory:[];e.hunterHistory.push({round:e.round,hunterSeat:actor.seat,targetSeat:target.seat,action:"shot"});
    events.push({audience:"host",event_type:"hunter_shot",payload:{hunterSeat:actor.seat,targetSeat:target.seat}});
   }else{
    e.hunterHistory=Array.isArray(e.hunterHistory)?e.hunterHistory:[];e.hunterHistory.push({round:e.round,hunterSeat:actor.seat,targetSeat:null,action:"pass"});
    events.push({audience:"host",event_type:"hunter_passed",payload:{hunterSeat:actor.seat}});
   }
   e.pendingHunters.shift();
   let win=null;
   if(e.pendingAwakeningGuard){e.pendingResumePhase=e.resumePhase||"day";e.phase="hunter";delete e.hunterTurnDeadline;delete e.hunterIntroDeadline;}
   else if(e.pendingHunters.length){e.phase="hunter";e.hunterIntroDeadline=Date.now()+3000;e.hunterTurnDeadline=Date.now()+13000;}
   else{delete e.hunterTurnDeadline;delete e.hunterIntroDeadline;win=finishAfterDeaths(e,players,e.resumePhase||"day");}
   result={...result,phase:e.phase,targetSeat:target?.seat||null,winner:win?.winner||null};
   
  }else if(action==="resume_awakening_guard"){
   if(!host)return out({error:"host_only"},403);
   const pending=e.pendingAwakeningGuard;
   if(!pending||!["success","failure"].includes(String(pending.decision||"")))return out({error:"awakening_guard_decision_missing"},409);
   const target=players.find((p:any)=>p.id===pending.targetPlayerId),guardian=players.find((p:any)=>p.id===pending.guardianPlayerId);
   if(!target||!guardian)return out({error:"awakening_guard_player_missing"},409);
   const choices={...(guardian.awakeningSkillChoices||{})},guardChoice={...(choices["AW-004"]||{})};
   guardChoice.enabled=false;guardChoice.consumed=true;guardChoice.decision=pending.decision;guardChoice.resolvedAt=new Date().toISOString();choices["AW-004"]=guardChoice;guardian.awakeningSkillChoices=choices;
   const guardianRow=(dbps||[]).find((x:any)=>x.id===guardian.id),guardianPrivate={...(guardianRow?.private_state||{}),awakeningSkillChoices:choices};
   const guardianUpdate:any={player_id:guardian.id,private_state:guardianPrivate};
   const applyDeath=(player:any,reason:string,source="day",persist=true)=>{
    if(!player||!alive(player))return;
    player.alive=false;player.lastWords=null;
    if(player.role==="witch"&&player.awakeningSkillChoices?.["AW-002"]?.enabled===true)player.awakeningScentDeathRound=Number(e.round||1);
    const hunterSkill=player.role==="hunter"||player.copiedRole==="hunter",poisonDeath=source==="witch_poison"||reason.includes("中毒");
    if(hunterSkill&&source!=="AW-002-hunter-sacrifice"&&(!poisonDeath||(e.rules||{}).hunterPoisonShot===true))e.pendingHunters.push(Number(player.seat));
    if(persist)updates.push({player_id:player.id,is_alive:false});
    (e.publicEvents??=[]).push({text:reason,seat:player.seat,name:player.name});
    if(e.pendingNightResolution){e.pendingNightResolution.resolvedDeaths=Array.isArray(e.pendingNightResolution.resolvedDeaths)?e.pendingNightResolution.resolvedDeaths:[];e.pendingNightResolution.resolvedDeaths.push({id:player.id,reason});}
   };
   if(pending.decision==="failure"){applyDeath(target,pending.reason||"守护失败，目标出局",pending.source||"day");applyDeath(guardian,"守护失败，守护者替目标死亡","guard_substitute",false);guardianUpdate.is_alive=false;}
   else (e.publicEvents??=[]).push({text:"守护成功，目标免于本次死亡",seat:target.seat,name:target.name});
   updates.push(guardianUpdate);
   events.push({audience:"player_private",recipient_player_id:guardian.id,event_type:"awakening_guard_resolved",payload:{decision:pending.decision,targetSeat:target.seat,targetName:target.name,guardianDied:pending.decision==="failure"}});
   events.push({audience:"player_private",recipient_player_id:target.id,event_type:"awakening_guard_result",payload:{decision:pending.decision,guardianSeat:guardian.seat,guardianName:guardian.name,targetAlive:pending.decision==="success"}});
   e.awakeningGuardHistory=Array.isArray(e.awakeningGuardHistory)?e.awakeningGuardHistory:[];
   e.awakeningGuardHistory.push({requestId:pending.requestId,round:e.round,guardianSeat:guardian.seat,targetSeat:target.seat,decision:pending.decision,source:pending.source,reason:pending.reason,decidedAt:new Date().toISOString()});
   e.pendingAwakeningGuard=null;
   const queue=Array.isArray(e.pendingDeathQueue)?e.pendingDeathQueue:[];e.pendingDeathQueue=[];
   while(queue.length&&!e.pendingAwakeningGuard){
    const item=queue.shift(),queuedTarget=players.find((p:any)=>p.id===item.playerId&&alive(p));if(!queuedTarget)continue;
    const nextGuardian=item.source==="AW-002-hunter-sacrifice"?null:guardianFor(e,queuedTarget);
    if(nextGuardian){e.pendingAwakeningGuard={requestId:crypto.randomUUID(),source:item.source||"day",guardianPlayerId:nextGuardian.id,guardianSeat:nextGuardian.seat,guardianName:nextGuardian.name,targetPlayerId:queuedTarget.id,targetSeat:queuedTarget.seat,targetName:queuedTarget.name,reason:item.reason,queuedAt:item.queuedAt};e.pendingDeathQueue=queue;e.pendingResumePhase=resume;break;}
    applyDeath(queuedTarget,item.reason||"死亡结算",item.source||"day");
   }
   if(!e.pendingAwakeningGuard){
    const resume=e.pendingResumePhase||e.resumePhase||"day";delete e.pendingResumePhase;
    if(e.pendingNightResolution){
     const nr=e.pendingNightResolution,nightDeaths=Array.isArray(nr.resolvedDeaths)?nr.resolvedDeaths:[];
     e.lastNight={wolfTargetId:nr.wolfTargetId,witchSave:!!nr.witchSave,poisonTargetId:nr.poisonTargetId||null,wolfTied:!!nr.wolfTied,deaths:nightDeaths.map((x:any)=>({playerId:x.id,reason:x.reason}))};
     e.nightHistory=Array.isArray(e.nightHistory)?e.nightHistory:[];
     e.nightHistory.push({...nr.history,deathResults:nightDeaths.map((x:any)=>{const p=players.find((z:any)=>z.id===x.id);return{target:p?{playerId:p.id,seat:p.seat,name:p.name}:null,reason:x.reason};})});
     e.actions=[];e.activeRole=null;e.pendingRole=null;e.nightComplete=false;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfTurnDeadline=null;e.wolfVoteFinalType=null;
     e.publicEvents=[...(e.publicEvents||[]),...(nr.publicEvents||[]),"夜间结算完成"].slice(-30);
     delete e.pendingNightResolution;
     if(e.pendingHunters.length){e.phase="hunter";e.resumePhase="day";e.hunterIntroDeadline=Date.now()+3000;e.hunterTurnDeadline=Date.now()+13000;}
     else{const win=evaluateFactionVictory(players,e.rules||{});if(win){e.status="ended";e.phase="ended";e.winner=win.winner;e.winReason=win.reason;}else e.phase="day";}
    }else if(e.pendingHunters.length){e.phase="hunter";e.hunterIntroDeadline=Date.now()+3000;e.hunterTurnDeadline=Date.now()+13000;}
    else{
     const win=evaluateFactionVictory(players,e.rules||{});
     if(win){e.status="ended";e.phase="ended";e.winner=win.winner;e.winReason=win.reason;}
     else{e.phase=resume;if(resume==="night"){e.round=(e.round||1)+1;e.nightStep=-1;e.activeRole=null;e.nightComplete=false;e.actions=[];e.nightQueue=["wolf","witch","seer"].filter((role:string)=>players.some((p:any)=>alive(p)&&(p.role===role||(p.copiedRole===role&&(role!=="seer"||p.copiedSkillUsed!==true)&&(role!=="witch"||p.stolenPotion?.used!==true)))));
 const scentHunter=players.some((p:any)=>alive(p)&&p.role==="hunter"&&(p.awakeningSkills||[]).some((s:any)=>String(s.code||s.skill_code||"").toUpperCase()==="AW-002")&&p.awakeningSkillChoices?.["AW-002"]?.enabled===true);
 if(scentHunter)e.nightQueue.push("hunter_scent");
 const scentHunter=players.some((p:any)=>alive(p)&&p.role==="hunter"&&(p.awakeningSkills||[]).some((s:any)=>String(s.code||s.skill_code||"").toUpperCase()==="AW-002")&&p.awakeningSkillChoices?.["AW-002"]?.enabled===true);
 if(scentHunter)e.nightQueue.push("hunter_scent");}}
    }
   }
   events.push({audience:"host",event_type:"awakening_guard_resolved",payload:{guardianSeat:guardian.seat,targetSeat:target.seat,decision:pending.decision,phase:e.phase,pendingGuard:!!e.pendingAwakeningGuard,pendingHunters:e.pendingHunters||[]}});
   events.push({audience:"screen",event_type:"awakening_guard_resolved",payload:{decision:pending.decision,phase:e.phase}});
   result={...result,guardResolved:true,decision:pending.decision,phase:e.phase,pendingGuard:!!e.pendingAwakeningGuard,pendingHunters:e.pendingHunters||[],winner:e.winner||null};
  }else if(action==="submit_last_words"){
   if(host||!actor)return out({error:"players_only"},403);
   return out({error:"last_words_disabled"},403);
   if(alive(actor)||actor.lastWords||actor.privateState?.lastWords)return out({error:"last_words_not_allowed"},409);
   const text=String(b.text||"").trim();
   if(!text||[...text].length>240)return out({error:"invalid_last_words"},400);
   actor.lastWords=text;
   updates.push({id:actor.id,private_state:{...(actor.private_state||{}),lastWords:text}});
   events.push({audience:"host",event_type:"last_words_submitted",payload:{seat:actor.seat,name:actor.name,text}});
   events.push({audience:"screen",event_type:"last_words_notice",payload:{seat:actor.seat,name:actor.name}});
   result={...result,submitted:true};
  }else return out({error:"unsupported_action"},400);

  e.status=e.status||r.status;
  const status=e.status,phase=e.phase;
  const publicPlayers=players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:alive(p),online:p.online}));
  const publicState={...(r.public_state||{}),status,phase,round:e.round,dayFlow:e.dayFlow||null,dayReactions:(e.dayReactions||[]).slice(-60),players:publicPlayers,events:(e.publicEvents||[]).slice(-8),winner:status==="ended"?e.winner:null,winReason:status==="ended"?e.winReason:null,runoffCandidates:phase==="runoff"?(e.runoffCandidates||[]):[]};
  const hostState={...(r.host_state||{}),pendingAwakeningGuard:e.pendingAwakeningGuard||null,room:{...(r.host_state?.room||{}),status,phase,round:e.round},screenScene:status==="ended"?"victory":phase==="hunter"?"elimination":phase==="day"?"day":(r.host_state||{}).screenScene,screenTitle:status==="ended"?"本局胜利":phase==="hunter"?"玩家出局":phase==="day"?"天亮了":(r.host_state||{}).screenTitle,screenMessage:status==="ended"?(e.winReason||((e.winner||"光明阵营")+"获胜！")):phase==="hunter"?"夜间结算完成，等待游侠反击":phase==="day"?"天亮了，请存活玩家开始发言":(r.host_state||{}).screenMessage,players:players.map((p:any)=>({...p,roleName:roleName[p.role]})),actions:e.actions||[],pendingHunterSeat:e.pendingHunters?.[0]||null,runoffCandidates:e.runoffCandidates||[],lastVoteResults:e.lastVoteResults||[],winner:e.winner||null,winReason:e.winReason||null};
  const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:status,p_phase:phase,p_player_updates:updates,p_events:events});
  if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
  let testBotVotes:any[]=[];
  if(action==="start_voting"&&e.testModeEnabled===true){
   const {data:botRows,error:botRowsError}=await db.from("ww_players").select("id,seat,private_state").eq("room_id",r.id);
   if(botRowsError)throw botRowsError;
   const botUrl=`${Deno.env.get("SUPABASE_URL")}/functions/v1/acho-werewolf-day`;
   const kind=e.phase==="runoff"?"runoff_vote":"vote";
   const eligible=players.filter((p:any)=>alive(p));
   const candidates=eligible.filter((p:any)=>p.id!==null&&(e.phase!=="runoff"||(e.runoffCandidates||[]).includes(Number(p.seat))));
   for(const bot of eligible.filter((p:any)=>p.isBot)){
    const row=(botRows||[]).find((x:any)=>x.id===bot.id),botToken=row?.private_state?.testBotToken;
    if(!botToken)continue;
    const choices=candidates.filter((p:any)=>p.id!==bot.id);
    const target=choices.length?choices[crypto.getRandomValues(new Uint32Array(1))[0]%choices.length]:null;
    const response=await fetch(botUrl,{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":`Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`},body:JSON.stringify({roomCode:code,token:botToken,action:"submit_vote",kind,...(target?{targetSeat:Number(target.seat)}:{abstain:true})})});
    const payload=await response.json().catch(()=>({error:"invalid_bot_response"}));
    testBotVotes.push({seat:bot.seat,targetSeat:target?.seat||null,abstain:!target,ok:response.ok,...(!response.ok?{error:payload.error||"bot_vote_failed"}:{})});
   }
   if(testBotVotes.length){
    const {data:latestRoom,error:latestError}=await db.from("ww_rooms").select("version").eq("id",r.id).single();
    if(latestError)throw latestError;
    return out({...result,version:latestRoom.version,testBotVotes});
   }
  }
  return out({...result,version:v,...(testBotVotes.length?{testBotVotes}:{})});
 }catch(err){console.error("acho-werewolf-day",err);return out({error:"internal_error"},500);}
});