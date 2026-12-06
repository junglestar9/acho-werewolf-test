import { createAwakeningRuntime, copyProfessionSkill, createGuardianRelation, invalidateGuardianRelation, chooseSilenceTarget, hasUsableNightProfessionSkill, resumeGuardianContinuationSnapshot } from "./runtime.js";
import { createOpeningOperationState, resolveOpeningChoices, OPENING_EFFECT_CARDS } from "./opening-operations-runtime.js";
import { createClient } from "npm:@supabase/supabase-js@2";
import { evaluateFactionVictory, isWolfFactionMember } from "./acho-werewolf-effects/faction-runtime.js";
import { buildArbitrationEventSnapshot } from "./acho-werewolf-effects/arbitration-snapshot.js";
import { NO_STATE_CHANGE_CANDIDATE_ID, SWAP_ROLES_CANDIDATE_ID, resolveArbitrationExecution } from "./arbitration-resolution-runtime.js";
import { buildGlobalArbitrationRuleDescriptor, buildReusableArbitrationOutcome, planGlobalArbitrationReuse } from "./arbitration-rule-runtime.js";
import { validateGlobalArbitrationFreshState } from "./global-arbitration-fresh-state.js";
import { validateGlobalArbitrationSpecialState } from "./global-arbitration-special-state.js";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
const out=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
const hash=async(s:string)=>{const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("")};
const eq=(a:string,b:string)=>a.length===b.length&&[...a].reduce((n,c,i)=>n|(c.charCodeAt(0)^b.charCodeAt(i)),0)===0;
async function authenticateHostCredential(roomId:string,credential:string,legacyHash:string){
 const suppliedHash=await hash(credential);
 const {data:session,error}=await db.from("ww_host_sessions")
  .select("id,slot,last_seen_at").eq("room_id",roomId)
  .eq("session_token_hash",suppliedHash).is("released_at",null).maybeSingle();
 if(error)throw error;
 if(session&&new Date(session.last_seen_at).getTime()>Date.now()-5*60*1000)
  return {valid:true,kind:"session",slot:Number(session.slot)};
 // Preserve the room recovery credential for existing host actions.
 if(eq(suppliedHash,legacyHash))return {valid:true,kind:"room"};
 return {valid:false,kind:"invalid"};
}
async function persistReusableGlobalArbitrationRule(arbitration:any,resolution:any,roomId:string){
 const descriptor=buildGlobalArbitrationRuleDescriptor(arbitration?.event_snapshot);
 const reusable=buildReusableArbitrationOutcome({status:resolution?.status,resolution_payload:resolution?.resolution_payload});
 if(!descriptor.eligible||!reusable.eligible)return {saved:false,reason:descriptor.reason||reusable.reason};
 try{
  const row={rule_key:descriptor.ruleKey,condition:descriptor.condition,outcome:reusable.outcome,
   source_room_id:roomId,created_from_arbitration_id:arbitration.id,active:true};
  const {error:insertError}=await db.from("ww_global_host_arbitration_rules")
   .upsert(row,{onConflict:"rule_key",ignoreDuplicates:true});
  if(insertError)throw insertError;
  const {data:existing,error:readError}=await db.from("ww_global_host_arbitration_rules")
   .select("id,outcome,active,conflicted").eq("rule_key",descriptor.ruleKey).maybeSingle();
  if(readError)throw readError;
  if(!existing)return {saved:false,reason:"global_rule_readback_missing"};
  if(existing.outcome?.kind!==reusable.outcome.kind||existing.outcome?.candidate?.id!==reusable.outcome.candidate.id){
   const {error:conflictError}=await db.from("ww_global_host_arbitration_rules")
    .update({conflicted:true,active:false,updated_at:new Date().toISOString()}).eq("id",existing.id);
   if(conflictError)throw conflictError;
   return {saved:false,conflicted:true,reason:"different_host_rulings_for_same_signature"};
  }
  if(existing.conflicted===true)return {saved:false,conflicted:true,reason:"existing_rule_conflicted"};
  if(existing.active!==true)return {saved:false,conflicted:false,reason:"existing_rule_inactive"};
  return {saved:true,conflicted:false};
 }catch(error){
  // Rule persistence is secondary to the already-committed arbitration.
  // Never turn a successful state transition into an apparent API failure.
  return {saved:false,reason:"global_rule_persistence_unavailable",
   detail:String((error as any)?.message||error).slice(0,500)};
 }
}

const ROLES=["villager","wolf","witch","hunter","seer"];
const NAMES:Record<string,string>={villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"};
const DEFAULT_RULES={witchSelfSave:false,hunterPoisonShot:false,victoryMode:"parity",tieMode:"runoff",lastWordsEnabled:true,wolfSelfAttack:true,revealVotes:false};
const SCENES=["lobby","night","day","speech","voting","results","elimination","victory","blank","announcement"];
const TITLES:Record<string,string>={lobby:"月夜大厅",night:"天黑请闭眼",day:"天亮了",speech:"玩家发言",voting:"投票进行中",results:"投票结果",elimination:"玩家出局",victory:"本局胜利",blank:""};
const alive=(p:any)=>p.is_alive!==false;
function pub(p:any){return{id:p.id,seat:p.seat,name:p.display_name,alive:alive(p),online:p.is_online,avatar:p.private_state?.avatar||null,isBot:!!p.private_state?.isTestBot};}
function roleConfigFor(n:number){const wolf=Math.max(1,Math.floor(n/4)),seer=1,witch=1,hunter=n>=9?1:0;return{villager:Math.max(0,n-wolf-seer-witch-hunter),wolf,witch,hunter,seer};}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return out({error:"method_not_allowed"},405);
 try{
  const b=await req.json(),code=String(b.roomCode||"").trim(),token=String(b.hostToken||"");
  if(!/^\d{6}$/.test(code)||!token)return out({error:"missing_credentials"},400);
  const {data:r,error:re}=await db.from("ww_rooms").select("*").eq("room_code",code).maybeSingle();
  if(re)throw re;if(!r||new Date(r.expires_at).getTime()<=Date.now())return out({error:"room_not_found_or_expired"},404);
  const hostCredential=await authenticateHostCredential(r.id,token,String(r.host_token_hash||""));
  if(!hostCredential.valid)return out({error:"invalid_host_token"},403);

  if(String(b.action||"")==="confirm_opening_victory" || String(b.action||"")==="cancel_opening_victory"){
   const action=String(b.action);
   const currentEngine=structuredClone(r.engine_state||{}),currentHost=structuredClone(r.host_state||{}),currentPublic=structuredClone(r.public_state||{});
   const pending=currentHost.pendingVictoryCheck;
   if(!pending || pending.status!=="awaiting_host_confirmation")return out({error:"opening_victory_not_pending"},409);
   if(r.status!=="waiting")return out({error:"opening_victory_window_closed"},409);
   if(action==="cancel_opening_victory"){
    currentHost.pendingVictoryCheck={...pending,status:"cancelled",cancelledAt:new Date().toISOString()};
    const {data:version,error}=await db.rpc("ww_commit_game_state",{
     p_room_id:r.id,p_expected_version:r.version,p_engine_state:currentEngine,
     p_public_state:currentPublic,p_host_state:currentHost,p_status:r.status,p_phase:r.phase,
     p_player_updates:[],p_events:[{audience:"host",event_type:"opening_victory_cancelled",payload:{sourceCard:pending.sourceCard||null}}]
    });
    if(error){if(error.code==="40001")return out({error:"state_conflict_retry"},409);throw error;}
    return out({ok:true,status:"cancelled",version});
   }
   const candidate=evaluateFactionVictory(currentEngine.players||[],currentEngine.rules||{});
   if(!candidate || candidate.winner!==pending.winner || candidate.reason!==pending.reason){
    return out({error:"opening_victory_candidate_stale",message:"当前身份已变化，胜负候选已失效，请重新检查。"},409);
   }
   currentEngine.status="ended";currentEngine.phase="ended";
   currentEngine.winner=candidate.winner;currentEngine.winReason=candidate.reason;
   currentHost.pendingVictoryCheck={...pending,status:"confirmed",confirmedAt:new Date().toISOString()};
   currentHost.room={...(currentHost.room||{}),status:"ended",phase:"ended"};
   currentHost.screenControlMode="auto";currentHost.screenScene="victory";currentHost.screenTitle="本局胜利";currentHost.screenMessage=candidate.reason;
   currentHost.winner=candidate.winner;currentHost.winReason=candidate.reason;
   currentPublic.status="ended";currentPublic.phase="ended";currentPublic.winner=candidate.winner;currentPublic.winReason=candidate.reason;
   const event={audience:"screen",event_type:"game_victory_confirmed",payload:{winner:candidate.winner,winReason:candidate.reason}};
   const {data:settled,error}=await db.rpc("ww_confirm_opening_victory_atomic",{
    p_room_id:r.id,p_expected_room_version:r.version,p_engine_state:currentEngine,
    p_public_state:currentPublic,p_host_state:currentHost,p_winner:candidate.winner,
    p_win_reason:candidate.reason,
    p_events:[event,{audience:"host",event_type:"opening_victory_confirmed",payload:{winner:candidate.winner,sourceCard:pending.sourceCard||null}}]
   });
   if(error){if(error.code==="40001")return out({error:"state_conflict_retry"},409);throw error;}
   return out({ok:true,status:"ended",winner:candidate.winner,winReason:candidate.reason,version:settled?.room_version});
  }
  if(String(b.action||"")==="repair_start_cleanup"){
   if(r.status!=="in_game")return out({error:"game_not_in_progress"},409);
   const startedAt=Number((r.engine_state||{}).gameStartedAt||0);
   if(!Number.isFinite(startedAt)||startedAt<=0)return out({error:"game_start_timestamp_missing"},409);
   const cutoff=new Date(startedAt).toISOString();
   const {data:deletedChats,error:deleteError}=await db.from("ww_wolf_chat").delete().eq("room_id",r.id).lte("created_at",cutoff).select("id");
   if(deleteError)throw deleteError;
   const {count:remainingChats,error:verifyError}=await db.from("ww_wolf_chat").select("id",{count:"exact",head:true}).eq("room_id",r.id).lte("created_at",cutoff);
   if(verifyError)throw verifyError;
   if((remainingChats||0)>0)throw new Error("pre_game_wolf_chat_clear_verification_failed");
   const {error:matchError}=await db.from("ww_awakening_matches").update({game_started:true}).eq("room_id",r.id).eq("status","active");
   if(matchError)throw matchError;
   return out({ok:true,chatCleared:true,chatDeletedCount:(deletedChats||[]).length,cutoff});
  }
  if(String(b.action||"")==="wolf_chat_send"){
   if(r.status!=="in_game")return out({error:"wolf_chat_closed"},409);
   const message=String(b.message||"").trim();if(!message||[...message].length>300)return out({error:"invalid_message"},400);
   const {data:inserted,error:insertError}=await db.from("ww_wolf_chat").insert({room_id:r.id,player_id:null,seat:0,sender_name:"主持人",sender_type:"host",message}).select("id,seat,sender_name,sender_type,message,created_at").single();
   if(insertError)throw insertError;return out({ok:true,message:inserted});
  }
  const {data:dbps,error:pe}=await db.from("ww_players").select("id,seat,display_name,is_alive,is_online,role,private_state,token_hash").eq("room_id",r.id).order("seat");
  if(pe)throw pe;
  const players=dbps||[], e=structuredClone(r.engine_state||{}), hs=structuredClone(r.host_state||{});
  e.players=players.map((p:any)=>({id:p.id,seat:p.seat,name:p.display_name,role:p.role,faction:p.private_state?.faction||(p.role==="wolf"?"wolf":p.role?"good":null),privateState:p.private_state||{},alive:alive(p),online:p.is_online,isBot:!!p.private_state?.isTestBot,used:p.private_state?.used||{save:false,poison:false},privateResult:p.private_state?.privateResult||null,lastWords:p.private_state?.lastWords||null}));
  e.rules={...DEFAULT_RULES,...(e.rules||{})};e.roleConfig=e.roleConfig||roleConfigFor(r.max_players);e.lockedSeats=Array.isArray(e.lockedSeats)?e.lockedSeats:[];
  hs.room=hs.room||r.public_state||{};hs.screenScene=hs.screenScene||"lobby";hs.screenTitle=hs.screenTitle??"月夜大厅";hs.screenMessage=hs.screenMessage??"等待玩家入场";hs.screenControlMode=hs.screenControlMode==="manual"?"manual":"auto";hs.screenPreset=[1,2].includes(Number(hs.screenPreset))?Number(hs.screenPreset):1;
  let status=r.status,phase=r.phase,updates:any[]=[],events:any[]=[],result:any={ok:true},action=String(b.action||""),removedPlayerId:string|null=null,seatSwap:{playerA:string,playerB:string|null,toA:number,toB:number|null}|null=null;
  const rosterSnapshot=()=>JSON.stringify(players.map((p:any)=>({id:String(p.id),seat:Number(p.seat),name:String(p.display_name||"")})).sort((a:any,b:any)=>a.seat-b.seat));
  const openingActive=hs.openingConfirmation?.active===true;
  const openingLockedActions=["set_roles","set_manual_roles","set_manual_role_mode","set_auto_role_mode","set_rules","set_effect_card_settings","set_flow_modes","end_game","add_test_bot","remove_test_bot","kick_player","replace_player","swap_player_seats","lock_seat","unlock_seat"];
  if(openingActive&&openingLockedActions.includes(action))return out({error:"opening_confirmation_locked",message:"开局确认窗口打开期间，分配与房间设置暂时锁定"},409);
  const hostEvent=(type:string,payload:any={})=>events.push({audience:"host",event_type:type,payload});
  const invalidateGuardianRelationsForPlayer=(playerId:string,reason:string)=>{
   e.guardianRelations=(Array.isArray(e.guardianRelations)?e.guardianRelations:[]).map((relation:any)=>{
    if(relation.status!=="active"||![String(relation.guardianId),String(relation.targetId)].includes(String(playerId)))return relation;
    return invalidateGuardianRelation(relation,reason);
   });
  };
  const removePlayerAwakeningState=(playerId:string)=>{
   const id=String(playerId),runtime=e.fixedAwakeningRuntime;
   if(!runtime||typeof runtime!=="object")return;
   if(runtime.byPlayer)delete runtime.byPlayer[id];
   if(runtime.copiedProfessionSkills)delete runtime.copiedProfessionSkills[id];
   if(runtime.silence){
    if(String(runtime.silence.lastTargetPlayerId||"")===id)runtime.silence.lastTargetPlayerId=null;
    if(String(runtime.silence.currentTargetPlayerId||"")===id){runtime.silence.currentTargetPlayerId=null;runtime.silence.currentRound=null;}
    if(Array.isArray(runtime.silence.history))runtime.silence.history=runtime.silence.history.filter((item:any)=>String(item?.holderId||item?.holderPlayerId||"")!==id&&String(item?.targetId||item?.targetPlayerId||"")!==id);
   }
  };
  if(action==="get_opening_confirmation")return out({ok:true,openingConfirmation:hs.openingConfirmation||null,players:players.map(pub)});
  const screenEvent=(type:string,payload:any={})=>events.push({audience:"screen",event_type:type,payload});
  const privateRoleEvents=(assigned:any[])=>assigned.map((p:any)=>({audience:"player_private",recipient_player_id:p.id,event_type:"role_assigned",payload:{role:p.role,roleName:NAMES[p.role]}}));
  if(e.guardianContinuation?.status==="awaiting_host_rolls"&&!["submit_guardian_rolls","list_arbitrations"].includes(action))return out({error:"guardian_interception_pending",message:"守护骰点尚未完成，请先完成当前守护裁定。"},409);
  if(e.guardianContinuation?.status==="ready_to_resume"&&action!=="list_arbitrations")return out({error:"guardian_resume_required",message:"守护骰点已完成，请先恢复原结算流程。"},409);
  const arbitrationActionScope:Record<string,string|string[]>={next_night_role:"night_actions",set_night_role:"night_actions",reset_night:"night_actions",start_day_flow:"day_speech",next_day_speaker:"day_speech",start_day_discussion:"day_speech",start_day_voting:"voting",day_flow_tick:"day_speech",set_day_speaker:"day_speech",set_roles:"identity_changes",set_manual_roles:"identity_changes",set_auto_role_mode:"identity_changes",set_manual_role_mode:"identity_changes",start_game:"identity_changes",end_game:"identity_changes",kick_player:"identity_changes",replace_player:"identity_changes"};
  const arbitrationScopesRaw=arbitrationActionScope[action];
  const arbitrationScopes=Array.isArray(arbitrationScopesRaw)?arbitrationScopesRaw:(arbitrationScopesRaw?[arbitrationScopesRaw]:[]);
  if(arbitrationScopes.length){
   const {data:pendingArbitration,error:arbitrationReadError}=await db.from("ww_host_arbitrations").select("event_number").eq("room_id",r.id).in("status",["pending","confirmed"]).overlaps("affected_scopes",arbitrationScopes).order("created_at",{ascending:true}).limit(1).maybeSingle();
   if(arbitrationReadError)throw arbitrationReadError;
   if(pendingArbitration)return out({error:"arbitration_pending",message:"当前事件等待主持人裁定",eventNumber:pendingArbitration.event_number},409);
  }


  if(action==="submit_guardian_rolls"){
   const snapshot=e.guardianContinuation;
   if(!snapshot||snapshot.status!=="awaiting_host_rolls")return out({error:"guardian_interception_not_pending"},409);
   if(Number(snapshot.round)!==Number(e.round||1))return out({error:"guardian_continuation_round_stale"},409);
   const sourcePhase=({day_vote:["voting","runoff"],night_resolve:["night"],hunter_shot:["hunter"]} as any)[snapshot.source];
   if(!sourcePhase||!sourcePhase.includes(phase))return out({error:"guardian_continuation_phase_mismatch"},409);
   const requestId=String(b.requestId||"");
   let resumed:any;
   try{
    resumed=resumeGuardianContinuationSnapshot(snapshot,{
     guardianRoll:Number(b.guardianRoll),
     hostRoll:Number(b.hostRoll),
     requestId
    },Number(e.round||1));
   }catch(error){
    const code=String((error as any)?.code||(error as any)?.message||"guardian_roll_rejected");
    const known=["invalid_guardian_roll","invalid_host_roll","invalid_guardian_request_id","guardian_request_already_applied","guardian_relation_unavailable","guardian_relation_changed","guardian_pending_snapshot_mismatch","guardian_continuation_round_stale","guardian_continuation_phase_mismatch"];
    return out({error:known.includes(code)?code:"guardian_roll_rejected"},409);
   }
   const before=new Map((e.players||[]).map((player:any)=>[String(player.id),player.alive!==false]));
   e.guardianContinuation=resumed.snapshot;
   e.players=resumed.snapshot.engineState.players;
   e.guardianRelations=resumed.snapshot.engineState.guardianRelations;
   e.fixedAwakeningRuntime=resumed.snapshot.engineState.fixedAwakeningRuntime;
   for(const player of e.players){
    const previous=before.get(String(player.id));
    if(previous!==undefined&&previous!==(player.alive!==false)){
     updates.push({player_id:player.id,is_alive:player.alive!==false});
    }
   }
   hostEvent("guardian_interception_roll_resolved",{
    guardianId:snapshot.pending.guardianId,
    targetId:snapshot.pending.targetId,
    guardianRoll:Number(b.guardianRoll),hostRoll:Number(b.hostRoll),
    success:resumed.resolution.success,
    guardianSacrifices:resumed.resolution.guardianSacrifices,
    guardianSurvives:resumed.resolution.guardianSurvives,
    nextTargetId:resumed.nextPending?.targetId||null,
    readyToResume:resumed.complete,
    requestId
   });
   result={...result,guardianInterception:{
    complete:resumed.complete,
    status:resumed.snapshot.status,
    nextPending:resumed.nextPending,
    resolution:resumed.resolution
   }};
  }else if(action==="list_arbitrations"){
   const {data:items,error}=await db.from("ww_host_arbitrations").select("id,event_number,event_key,phase,trigger_reason,issue,affected_scopes,involved_player_ids,event_snapshot,candidate_results,status,selected_candidate_id,custom_result,resolution_payload,resolution_scope,created_at,confirmed_at,applied_at,cancelled_at,resolved_by,execution_error").eq("room_id",r.id).in("status",["pending","confirmed","applied","failed","cancelled"]).order("created_at",{ascending:false}).limit(20);
   if(error)throw error;
   const normalized=(items||[]).map((item:any)=>{
    let failure:any={};
    try{failure=JSON.parse(item.execution_error||"{}")}catch{}
    return {...item,execution_retryable:failure.retryable===true,
     execution_error_message:failure.message||item.execution_error||null};
   });
   return out({ok:true,arbitrations:normalized});
  }
  if(action==="open_arbitration"){
   const eventKey=String(b.eventKey||"").trim(),issue=String(b.issue||"").trim(),phaseName=String(b.phase||phase||"").trim(),reason=String(b.triggerReason||"undefined_rule");
   const allowedReasons=["undefined_rule","rule_conflict","non_unique_result","uncovered_combination","missing_rule_data"];
   const allowedScopes=["night_actions","night_resolution","day_speech","voting","hunter_actions","awakening","identity_changes","victory_checks"];
   if(!eventKey||eventKey.length>180||!issue||issue.length>3000||!allowedReasons.includes(reason))return out({error:"invalid_arbitration_input"},400);
   const scopes=Array.isArray(b.affectedScopes)?[...new Set(b.affectedScopes.filter((x:any)=>typeof x==="string"&&allowedScopes.includes(x)))]:[];
   if(!scopes.length)return out({error:"affected_scope_required"},400);
   const candidates=Array.isArray(b.candidates)?b.candidates.slice(0,8):[];
   if(candidates.some((x:any)=>!x||typeof x.id!=="string"||typeof x.label!=="string"||!x.id.trim()||!x.label.trim()||x.id.length>40||x.label.length>500||x.id===NO_STATE_CHANGE_CANDIDATE_ID))return out({error:"invalid_arbitration_candidates"},400);
   if(new Set(candidates.map((x:any)=>x.id)).size!==candidates.length)return out({error:"duplicate_arbitration_candidate_id"},400);
   candidates.push({id:NO_STATE_CHANGE_CANDIDATE_ID,label:"维持当前状态，不额外改变游戏数据"});
   const playerIds=Array.isArray(b.involvedPlayerIds)?[...new Set(b.involvedPlayerIds.filter((x:any)=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i.test(x)))]:[];
   const knownPlayerIds=new Set(players.map((p:any)=>String(p.id)));
   if(playerIds.some((id:string)=>!knownPlayerIds.has(id)))return out({error:"arbitration_player_not_in_room"},400);
   // Capture authoritative state on the server; ignore browser-supplied snapshots.
   const {data:activeMatch,error:matchReadError}=await db.from("ww_awakening_matches")
    .select("id,match_number,status,game_started")
    .eq("room_id",r.id).eq("status","active")
    .order("started_at",{ascending:false}).limit(1).maybeSingle();
   if(matchReadError)throw matchReadError;
   const specialSystems:any={
    match:activeMatch?{id:activeMatch.id,matchNumber:activeMatch.match_number,status:activeMatch.status,gameStarted:activeMatch.game_started===true}:null,
    cards:[],submissions:[],cardLogs:[],awakenings:[],awakeningEvents:[],
   };
   if(activeMatch){
    const [cardsResult,submissionsResult,cardLogsResult,awakeningsResult,awakeningEventsResult]=await Promise.all([
     db.from("ww_effect_cards").select("id,player_id,card_name,source,grant_sequence,counts_toward_round_quota,status,used_at,used_round,metadata,granted_at").eq("match_id",activeMatch.id).order("grant_sequence"),
     db.from("ww_effect_card_submissions").select("id,card_id,player_id,submission_sequence,round_number,status,counts_toward_round_quota,request_payload,result_payload,submitted_at,confirmed_at,completed_at,error_code").eq("match_id",activeMatch.id).order("submission_sequence"),
     db.from("ww_effect_card_logs").select("id,card_id,submission_id,actor_type,actor_player_id,action,details,created_at").eq("match_id",activeMatch.id).order("created_at",{ascending:false}).limit(60),
     db.from("ww_player_awakenings").select("id,player_id,player_name_snapshot,player_seat_snapshot,ability_snapshot,granted_uses,remaining_uses,status,visibility,presentation_mode,stacking_decision,effect_state,granted_at,activated_at,revoked_at").eq("match_id",activeMatch.id).order("granted_at"),
     db.from("ww_awakening_event_logs").select("id,awakening_id,actor_type,actor_player_id,actor_label,event_type,payload,created_at").eq("match_id",activeMatch.id).order("created_at",{ascending:false}).limit(60),
    ]);
    for(const result of [cardsResult,submissionsResult,cardLogsResult,awakeningsResult,awakeningEventsResult])if(result.error)throw result.error;
    specialSystems.cards=cardsResult.data||[];
    specialSystems.submissions=submissionsResult.data||[];
    specialSystems.cardLogs=(cardLogsResult.data||[]).reverse();
    specialSystems.awakenings=awakeningsResult.data||[];
    specialSystems.awakeningEvents=(awakeningEventsResult.data||[]).reverse();
   }
   const eventSnapshot=buildArbitrationEventSnapshot({
    room:r,status,phase,engineState:e,hostState:hs,publicState:r.public_state||{},specialSystems,
    event:{eventKey,phase:phaseName,triggerReason:reason,issue,affectedScopes:scopes,involvedPlayerIds:playerIds},
   });
   const globalDescriptor=buildGlobalArbitrationRuleDescriptor(eventSnapshot);
   let globalReusePlan:any={action:"host_review",reason:"global_rule_lookup_unavailable"};
   if(globalDescriptor.eligible){
    try{
     const {data:globalRules,error:globalRulesError}=await db.from("ww_global_host_arbitration_rules")
      .select("id,rule_key,condition,outcome,active,conflicted").eq("rule_key",globalDescriptor.ruleKey);
     if(globalRulesError)throw globalRulesError;
     globalReusePlan=planGlobalArbitrationReuse(globalRules||[],globalDescriptor);
    }catch(_error){globalReusePlan={action:"host_review",reason:"global_rule_lookup_unavailable"};}
   }
   if(globalReusePlan.action==="auto_apply_candidate"){
    const reusableCandidate=globalReusePlan.outcome?.candidate;
    if(reusableCandidate?.id==="swap_roles"&&(playerIds.length!==2||status!=="waiting")){
     globalReusePlan={action:"host_review",reason:"swap_roles_current_room_precondition_failed"};
    }else if(reusableCandidate?.id==="no_state_change"||reusableCandidate?.id==="swap_roles"){
     if(!candidates.some((candidate:any)=>candidate.id===reusableCandidate.id))
      candidates.push({id:reusableCandidate.id,label:String(reusableCandidate.label||reusableCandidate.id)});
    }
   }
   if(globalReusePlan.previousRuling){
    eventSnapshot.specialSystems.previousRuling=globalReusePlan.previousRuling;
   }
   const {data:created,error}=await db.rpc("ww_open_host_arbitration",{
    p_room_id:r.id,p_event_key:eventKey,p_phase:phaseName,p_trigger_reason:reason,p_issue:issue,
    p_affected_scopes:scopes,p_involved_player_ids:playerIds,
    p_event_snapshot:eventSnapshot,
    p_candidate_results:candidates
   });
   if(error)throw error;
   const row=Array.isArray(created)?created[0]:created;
   if(!row?.arbitration_id)return out({error:"arbitration_create_failed"},500);
   const arbitrationId=String(row.arbitration_id);
   if(!row.existing&&globalReusePlan.action==="auto_apply_candidate"){
    try{
     const {data:openedArbitration,error:openedArbitrationError}=await db.from("ww_host_arbitrations")
      .select("id,status,event_snapshot,candidate_results").eq("id",arbitrationId).eq("room_id",r.id).maybeSingle();
     if(openedArbitrationError)throw openedArbitrationError;
     if(!openedArbitration||openedArbitration.status!=="pending")throw new Error("opened_arbitration_not_pending");
     const persistedDescriptor=buildGlobalArbitrationRuleDescriptor(openedArbitration.event_snapshot);
     if(!persistedDescriptor.eligible||persistedDescriptor.ruleKey!==globalDescriptor.ruleKey)
      throw new Error("opened_arbitration_signature_changed");
     const candidateId=String(globalReusePlan.outcome.candidate.id);
     const persistedCandidates=Array.isArray(openedArbitration.candidate_results)?openedArbitration.candidate_results:[];
     if(!persistedCandidates.some((candidate:any)=>candidate?.id===candidateId))
      throw new Error("global_candidate_not_in_opened_arbitration");
     const [{data:freshRoom,error:freshRoomError},{data:freshPlayers,error:freshPlayersError}]=await Promise.all([
      db.from("ww_rooms").select("*").eq("id",r.id).maybeSingle(),
      db.from("ww_players").select("id,seat,display_name,is_alive,is_online,role,private_state,token_hash").eq("room_id",r.id).order("seat")
     ]);
     if(freshRoomError)throw freshRoomError;
     if(freshPlayersError)throw freshPlayersError;
     if(!freshRoom)throw new Error("room_reload_missing");
     const freshStateCheck=validateGlobalArbitrationFreshState(openedArbitration.event_snapshot,freshRoom,freshPlayers||[]);
     if(!freshStateCheck.valid)throw new Error(freshStateCheck.reason||"global_rule_fresh_state_changed");
     const capturedSpecial=openedArbitration.event_snapshot?.specialSystems||{};
     let freshSpecial:any={match:null,cards:[],submissions:[],cardLogs:[],awakenings:[],awakeningEvents:[]};
     const {data:freshMatch,error:freshMatchError}=await db.from("ww_awakening_matches")
      .select("id,match_number,status,game_started").eq("room_id",r.id).eq("status","active")
      .order("started_at",{ascending:false}).limit(1).maybeSingle();
     if(freshMatchError)throw freshMatchError;
     freshSpecial.match=freshMatch?{id:freshMatch.id,matchNumber:freshMatch.match_number,status:freshMatch.status,gameStarted:freshMatch.game_started===true}:null;
     if(freshMatch){
      const [freshCards,freshSubmissions,freshCardLogs,freshAwakenings,freshAwakeningEvents]=await Promise.all([
       db.from("ww_effect_cards").select("id,player_id,card_name,source,grant_sequence,counts_toward_round_quota,status,used_at,used_round,metadata,granted_at").eq("match_id",freshMatch.id).order("grant_sequence"),
       db.from("ww_effect_card_submissions").select("id,card_id,player_id,submission_sequence,round_number,status,counts_toward_round_quota,request_payload,result_payload,submitted_at,confirmed_at,completed_at,error_code").eq("match_id",freshMatch.id).order("submission_sequence"),
       db.from("ww_effect_card_logs").select("id,card_id,submission_id,actor_type,actor_player_id,action,details,created_at").eq("match_id",freshMatch.id).order("created_at",{ascending:false}).limit(60),
       db.from("ww_player_awakenings").select("id,player_id,player_name_snapshot,player_seat_snapshot,ability_snapshot,granted_uses,remaining_uses,status,visibility,presentation_mode,stacking_decision,effect_state,granted_at,activated_at,revoked_at").eq("match_id",freshMatch.id).order("granted_at"),
       db.from("ww_awakening_event_logs").select("id,awakening_id,actor_type,actor_player_id,actor_label,event_type,payload,created_at").eq("match_id",freshMatch.id).order("created_at",{ascending:false}).limit(60),
      ]);
      for(const result of [freshCards,freshSubmissions,freshCardLogs,freshAwakenings,freshAwakeningEvents])if(result.error)throw result.error;
      freshSpecial.cards=freshCards.data||[];
      freshSpecial.submissions=freshSubmissions.data||[];
      freshSpecial.cardLogs=(freshCardLogs.data||[]).reverse();
      freshSpecial.awakenings=freshAwakenings.data||[];
      freshSpecial.awakeningEvents=(freshAwakeningEvents.data||[]).reverse();
     }
     const freshSpecialCheck=validateGlobalArbitrationSpecialState(capturedSpecial,freshSpecial);
     if(!freshSpecialCheck.valid)throw new Error(freshSpecialCheck.reason||"global_rule_special_system_state_changed");
     if(candidateId===SWAP_ROLES_CANDIDATE_ID){
      const involved=(openedArbitration.event_snapshot?.event?.involvedPlayerIds||[]).map(String);
      const currentIds=new Set((freshPlayers||[]).map((player:any)=>String(player.id)));
      if(freshRoom.status!=="waiting")throw new Error("swap_roles_window_closed");
      if(involved.length!==2||new Set(involved).size!==2||involved.some((id:string)=>!currentIds.has(id)))
       throw new Error("swap_roles_targets_changed");
     }
     const freshEngine=structuredClone(freshRoom.engine_state||{}),freshHost=structuredClone(freshRoom.host_state||{});
     freshEngine.players=(freshPlayers||[]).map((p:any)=>({id:p.id,seat:p.seat,name:p.display_name,role:p.role,
      faction:p.private_state?.faction||(p.role==="wolf"?"wolf":p.role?"good":null),privateState:p.private_state||{},
      alive:alive(p),online:p.is_online,isBot:!!p.private_state?.isTestBot,used:p.private_state?.used||{save:false,poison:false},
      privateResult:p.private_state?.privateResult||null,lastWords:p.private_state?.lastWords||null}));
     freshEngine.rules={...DEFAULT_RULES,...(freshEngine.rules||{})};
     freshEngine.roleConfig=freshEngine.roleConfig||roleConfigFor(freshRoom.max_players);
     freshEngine.lockedSeats=Array.isArray(freshEngine.lockedSeats)?freshEngine.lockedSeats:[];
     let engineForApply=freshEngine,hostForApply=freshHost,playerUpdates:any[]=[],applyEvents:any[]=[];
     let executionSummary:any={kind:candidateId,source:"global_rule_reuse",globalRuleId:globalReusePlan.ruleId};
     if(candidateId===SWAP_ROLES_CANDIDATE_ID){
      const resolved=resolveArbitrationExecution({kind:"candidate",candidate:{id:SWAP_ROLES_CANDIDATE_ID}},
       {...(openedArbitration.event_snapshot||{}),room:{...((openedArbitration.event_snapshot||{}).room||{}),status:freshRoom.status},players:freshEngine.players,engineState:freshEngine});
      if(!resolved.supported)throw new Error(resolved.reason||"global_swap_roles_precheck_failed");
      const involved=(openedArbitration.event_snapshot?.event?.involvedPlayerIds||[]).map(String),swappedIds=new Set(involved),nextPlayers=resolved.players;
      if(involved.length!==2||new Set(involved).size!==2)throw new Error("swap_roles_snapshot_targets_invalid");
      engineForApply={...freshEngine,players:nextPlayers,fixedAwakeningRuntime:resolved.awakeningRuntime??freshEngine.fixedAwakeningRuntime};
      hostForApply={...freshHost,players:nextPlayers.map((p:any)=>({...p,roleName:NAMES[p.role]}))};
      if(freshHost.pendingVictoryCheck?.status==="awaiting_host_confirmation")throw new Error("victory_confirmation_already_pending");
      const swapVictory=evaluateFactionVictory(nextPlayers,freshEngine.rules||{});
      if(swapVictory)hostForApply.pendingVictoryCheck={status:"awaiting_host_confirmation",winner:swapVictory.winner,reason:swapVictory.reason,sourceCard:"换帅",createdAt:new Date().toISOString()};
      playerUpdates=nextPlayers.filter((p:any)=>swappedIds.has(String(p.id))).map((p:any)=>({player_id:p.id,role:p.role,private_state:p.privateState||{}}));
      const byId=new Map(nextPlayers.map((p:any)=>[String(p.id),p]));
      applyEvents=involved.map((playerId:string)=>{const player:any=byId.get(playerId);return {audience:"player_private",recipient_player_id:playerId,event_type:"role_assigned",payload:{role:player.role,roleName:NAMES[player.role]}};});
      const first:any=byId.get(involved[0]),second:any=byId.get(involved[1]);
      applyEvents.push({audience:"host",event_type:"profession_identities_swapped",payload:{firstSeat:first.seat,firstRole:NAMES[first.role],secondSeat:second.seat,secondRole:NAMES[second.role]}});
      if(swapVictory)applyEvents.push({audience:"host",event_type:"opening_victory_confirmation_required",payload:{winner:swapVictory.winner,winReason:swapVictory.reason,sourceCard:"换帅"}});
      executionSummary={...executionSummary,playerIds:involved,victoryCheck:swapVictory?"pending_host_confirmation":"no_winner"};
     }
     const {data:autoResolution,error:autoError}=await db.rpc("ww_confirm_and_apply_host_arbitration_atomic",{
      p_room_id:r.id,p_arbitration_id:arbitrationId,p_candidate_id:candidateId,p_custom_result:null,
      p_expected_room_version:freshRoom.version,p_engine_state:engineForApply,p_public_state:freshRoom.public_state||{},
      p_host_state:hostForApply,p_status:freshRoom.status,p_phase:freshRoom.phase,p_player_updates:playerUpdates,
      p_events:applyEvents,p_execution_summary:executionSummary
     });
     if(autoError)throw autoError;
     if(autoResolution?.execution==="applied"||autoResolution?.execution==="applied_no_state_change")
      return out({ok:true,existing:false,autoApplied:true,globalRuleId:globalReusePlan.ruleId,
       arbitration:{id:arbitrationId,event_number:row.event_number,status:autoResolution.status},execution:autoResolution.execution});
     return out({ok:true,existing:false,autoApplied:false,autoApplyReason:autoResolution?.message||autoResolution?.execution||"global_rule_execution_not_applied",
      arbitration:{id:arbitrationId,event_number:row.event_number,status:autoResolution?.status||"pending"}});
    }catch(error){
     return out({ok:true,existing:false,autoApplied:false,autoApplyReason:"global_rule_execution_requires_host_review",
      detail:String((error as any)?.message||error).slice(0,500),arbitration:{id:arbitrationId,event_number:row.event_number,status:"pending"}});
    }
   }
   return out({ok:true,existing:!!row.existing,autoApplied:false,autoApplyReason:globalReusePlan.reason||"host_review_required",
    arbitration:{id:arbitrationId,event_number:row.event_number,status:"pending"}});

  }
  if(action==="cancel_arbitration"){
   const id=String(b.arbitrationId||"");
   if(!id)return out({error:"arbitration_id_required"},400);
   const {data:cancelled,error}=await db.rpc("ww_cancel_host_arbitration",{
    p_room_id:r.id,
    p_arbitration_id:id,
    p_reason:String(b.reason||"host_cancelled")
   });
   if(error){
    const message=String(error.message||"");
    if(message.includes("ARBITRATION_NOT_PENDING"))return out({error:"arbitration_not_pending"},409);
    throw error;
   }
   return out({ok:true,arbitration:{id,status:cancelled.status},existing:!!cancelled.existing});
  }
  if(action==="confirm_arbitration"){
   const id=String(b.arbitrationId||""),customResult=String(b.customResult||"").trim(),scope=b.scope==="room_rule"?"room_rule":"single_event";
   let candidateId=String(b.candidateId||"");
   if(scope==="room_rule")return out({error:"room_rule_validation_not_implemented"},409);
   if(!id)return out({error:"arbitration_id_required"},400);
   if(candidateId&&customResult)return out({error:"choose_candidate_or_custom_result"},400);
   const {data:arbitration,error:arbitrationReadError}=await db.from("ww_host_arbitrations")
    .select("id,status,event_snapshot,candidate_results,resolution_payload")
    .eq("id",id).eq("room_id",r.id).maybeSingle();
   if(arbitrationReadError)throw arbitrationReadError;
   if(!arbitration)return out({error:"arbitration_not_found"},404);
   if(arbitration.status==="confirmed"&&!candidateId&&!customResult){
    const saved=arbitration.resolution_payload;
    if(saved?.kind!=="candidate"||![NO_STATE_CHANGE_CANDIDATE_ID,SWAP_ROLES_CANDIDATE_ID].includes(String(saved?.candidate?.id||""))){
     return out({ok:true,arbitration:{id,status:"confirmed"},execution:"requires_manual_review",
      message:"该裁定没有安全的自动执行器，保留主持人裁定记录，不会自动改变游戏状态。"});
    }
    candidateId=String(saved.candidate.id);
   }
   if(!candidateId||![NO_STATE_CHANGE_CANDIDATE_ID,SWAP_ROLES_CANDIDATE_ID].includes(candidateId)){
    const {data:confirmed,error:confirmError}=await db.rpc("ww_confirm_host_arbitration",{
     p_room_id:r.id,p_arbitration_id:id,p_candidate_id:candidateId||null,p_custom_result:customResult||null
    });
    if(confirmError){
     const message=String(confirmError.message||"");
     if(message.includes("ARBITRATION_NOT_PENDING"))return out({error:"arbitration_not_pending"},409);
     if(message.includes("INVALID_ARBITRATION_CANDIDATE"))return out({error:"invalid_arbitration_candidate"},400);
     if(message.includes("ARBITRATION_RESULT_REQUIRED"))return out({error:"arbitration_result_required"},400);
     throw confirmError;
    }
    return out({ok:true,arbitration:{id,status:confirmed?.status||"confirmed"},
     execution:"requires_manual_review",message:"裁定已记录，但没有安全的自动执行器；游戏状态未改变，也不会保存为自动复用规则。"});
   }

   let engineForApply=e,hostForApply=hs,playerUpdates:any[]=[],applyEvents:any[]=[],executionSummary:any={
    kind:"no_state_change",confirmedBy:"host",note:"主持人选择维持当前状态"
   };
   if(candidateId===SWAP_ROLES_CANDIDATE_ID){
    const snapshot=arbitration.event_snapshot||{};
    const resolved=resolveArbitrationExecution(
     {kind:"candidate",candidate:{id:SWAP_ROLES_CANDIDATE_ID}},
     {...snapshot,room:{...(snapshot.room||{}),status:r.status},players:e.players,engineState:e}
    );
    if(!resolved.supported)return out({error:"arbitration_execution_rejected",reason:resolved.reason},409);
    const involved=(snapshot.event?.involvedPlayerIds||[]).map(String);
    if(involved.length!==2||new Set(involved).size!==2)return out({error:"swap_roles_requires_exactly_two_players"},409);
    const nextPlayers=resolved.players,swappedIds=new Set(involved);
    engineForApply={...e,players:nextPlayers,fixedAwakeningRuntime:resolved.awakeningRuntime??e.fixedAwakeningRuntime};
    hostForApply={...hs,players:nextPlayers.map((p:any)=>({...p,roleName:NAMES[p.role]}))};
    if(hs.pendingVictoryCheck?.status==="awaiting_host_confirmation"){
     return out({error:"victory_confirmation_already_pending"},409);
    }
    const swapVictory=evaluateFactionVictory(nextPlayers,e.rules||{});
    if(swapVictory){
     hostForApply.pendingVictoryCheck={status:"awaiting_host_confirmation",winner:swapVictory.winner,
      reason:swapVictory.reason,sourceCard:"换帅",createdAt:new Date().toISOString()};
    }
    playerUpdates=nextPlayers.filter((p:any)=>swappedIds.has(String(p.id))).map((p:any)=>({
     player_id:p.id,role:p.role,private_state:p.privateState||{}
    }));
    const byId=new Map(nextPlayers.map((p:any)=>[String(p.id),p]));
    applyEvents=involved.map((playerId:string)=>{
     const player:any=byId.get(playerId);
     return {audience:"player_private",recipient_player_id:playerId,event_type:"role_assigned",
      payload:{role:player.role,roleName:NAMES[player.role]}};
    });
    const first:any=byId.get(involved[0]),second:any=byId.get(involved[1]);
    applyEvents.push({audience:"host",event_type:"profession_identities_swapped",payload:{
     firstSeat:first.seat,firstRole:NAMES[first.role],secondSeat:second.seat,secondRole:NAMES[second.role]
    }});
    if(hostForApply.pendingVictoryCheck?.sourceCard==="换帅"){
     applyEvents.push({audience:"host",event_type:"opening_victory_confirmation_required",payload:{
      winner:swapVictory.winner,winReason:swapVictory.reason,sourceCard:"换帅"
     }});
    }
    executionSummary={kind:"swap_roles",confirmedBy:"host",playerIds:involved,victoryCheck:swapVictory?"pending_host_confirmation":"no_winner"};
   }

   const {data:resolution,error:resolutionError}=await db.rpc("ww_confirm_and_apply_host_arbitration_atomic",{
    p_room_id:r.id,p_arbitration_id:id,p_candidate_id:candidateId||null,p_custom_result:customResult||null,
    p_expected_room_version:r.version,p_engine_state:engineForApply,p_public_state:r.public_state||{},
    p_host_state:hostForApply,p_status:r.status,p_phase:r.phase,p_player_updates:playerUpdates,
    p_events:applyEvents,p_execution_summary:executionSummary
   });
   if(resolutionError){
    const message=String(resolutionError.message||"");
    if(message.includes("ARBITRATION_NOT_PENDING"))return out({error:"arbitration_not_pending"},409);
    if(message.includes("INVALID_ARBITRATION_CANDIDATE"))return out({error:"invalid_arbitration_candidate"},400);
    if(message.includes("ARBITRATION_RESULT_REQUIRED"))return out({error:"arbitration_result_required"},400);
    if(message.includes("ROOM_VERSION_CONFLICT")||resolutionError.code==="40001")return out({error:"state_conflict_retry",message:"房间状态已更新，请重新确认裁定"},409);
    throw resolutionError;
   }
   if(resolution.execution==="failed")return out({ok:true,arbitration:{id,status:"failed"},execution:"failed",
    message:resolution.message||"裁定执行失败",retryable:resolution.retryable===true,errorCode:resolution.error_code||null});
   if(resolution.execution==="applied_no_state_change"||resolution.execution==="applied"){
    const globalRule=await persistReusableGlobalArbitrationRule(
     {...arbitration,status:"applied"},resolution,r.id
    );
    return out({ok:true,arbitration:{id,status:resolution.status},execution:resolution.execution,
     existing:!!resolution.existing,globalRule});
   }
   return out({ok:true,arbitration:{id,status:resolution.status,resolution_payload:resolution.resolution_payload},
    execution:resolution.execution||"confirmed_not_yet_applied",existing:!!resolution.existing});
  }

  if(action==="set_screen_presentation"){
   if(b.preset!==undefined){const preset=Number(b.preset);if(![1,2].includes(preset))return out({error:"invalid_screen_preset"},400);hs.screenPreset=preset;}
   if(b.mode!==undefined){
    const mode=String(b.mode);if(!["auto","manual"].includes(mode))return out({error:"invalid_screen_control_mode"},400);
    hs.screenControlMode=mode;
    if(mode==="auto"){hs.manualScreenScene=null;}
   }
   if(String(b.mode||hs.screenControlMode)==="manual"&&b.scene!==undefined){
    const scene=String(b.scene);if(!SCENES.includes(scene))return out({error:"invalid_screen_scene"},400);
    if(scene==="victory"&&status!=="ended")return out({error:"game_not_ended"},409);
    hs.screenControlMode="manual";hs.manualScreenScene=scene;hs.screenScene=scene;hs.screenAnimationNonce=Number(hs.screenAnimationNonce||0)+1;
    hs.screenTitle=scene==="announcement"?(hs.screenTitle||"主持人公告"):(TITLES[scene]??"");
    if(scene==="elimination"){
     const deaths=Array.isArray(e.lastNight?.deaths)?e.lastNight.deaths:[];
     const departed=deaths.map((d:any)=>{const p=players.find((x:any)=>x.id===d.playerId);return p?{seat:p.seat,name:p.display_name}:null;}).filter(Boolean);
     hs.screenTitle="昨天夜晚";hs.screenMessage=departed.length?departed.map((p:any)=>`${p.seat}号玩家 ${p.name} 出局了`).join("\\n"):"昨夜平安，无人出局";
    }else if(scene!=="announcement"){hs.screenMessage=scene==="night"?"夜晚行动中，请所有玩家闭眼":scene==="day"?"天亮了，请存活玩家开始发言":scene==="voting"?"请玩家进行投票":"";}
    screenEvent("screen_scene",{scene,title:hs.screenTitle,message:hs.screenMessage,phase,round:e.round||0,manual:true});
   }
   hostEvent("screen_presentation_updated",{mode:hs.screenControlMode,scene:hs.manualScreenScene||hs.screenScene,preset:hs.screenPreset});
  }else if(action==="open_start_confirmation"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   const snapshot=rosterSnapshot();
   if(!hs.openingConfirmation?.active){
    const previousSnapshot=hs.openingOperations?.rosterSnapshot||hs.openingConfirmation?.rosterSnapshot||null;
    const changed=!!previousSnapshot&&previousSnapshot!==snapshot;
    hs.openingConfirmation={active:true,rosterSnapshot:snapshot,openedAt:new Date().toISOString(),requiresAcknowledgement:changed,rosterChanged:changed};
    hostEvent(changed?"opening_confirmation_reopened_after_roster_change":"opening_confirmation_opened",{playerCount:players.length});
   }
   result={...result,openingConfirmation:hs.openingConfirmation};
  }else if(action==="acknowledge_opening_roster"){
   if(status!=="waiting"||!hs.openingConfirmation?.active)return out({error:"opening_confirmation_not_active"},409);
   hs.openingConfirmation={...hs.openingConfirmation,rosterSnapshot:rosterSnapshot(),requiresAcknowledgement:false,acknowledgedAt:new Date().toISOString()};
   hostEvent("opening_roster_acknowledged",{playerCount:players.length});
   result={...result,openingConfirmation:hs.openingConfirmation};
  }else if(action==="cancel_start_confirmation"){
   if(hs.openingConfirmation?.active){
    hs.openingConfirmation={...hs.openingConfirmation,active:false,cancelledAt:new Date().toISOString()};
    hostEvent("opening_confirmation_cancelled",{});
   }
   result={...result,cancelled:true};
  }else if(action==="pause_game"){
   if(status!=="in_game"||e.paused)return out({error:"game_not_running"},409);
   const now=Date.now();e.pauseState={pausedAt:now,remaining:{wolfTurnDeadline:e.wolfTurnDeadline?Math.max(0,Number(e.wolfTurnDeadline)-now):null,roleTurnDeadline:e.roleTurnDeadline?Math.max(0,Number(e.roleTurnDeadline)-now):null,wolfRunoffDeadline:e.wolfRunoffDeadline?Math.max(0,Number(e.wolfRunoffDeadline)-now):null,roleIntroDeadline:e.roleIntroDeadline?Math.max(0,Number(e.roleIntroDeadline)-now):null}};e.paused=true;hostEvent("game_paused",{pausedAt:now});
  }else if(action==="resume_game"){
   if(!e.paused||!e.pauseState)return out({error:"game_not_paused"},409);
   const now=Date.now(),rem=e.pauseState.remaining||{};for(const [key,val] of Object.entries({wolfTurnDeadline:rem.wolfTurnDeadline,roleTurnDeadline:rem.roleTurnDeadline,wolfRunoffDeadline:rem.wolfRunoffDeadline,roleIntroDeadline:rem.roleIntroDeadline}))e[key]=val===null||val===undefined?null:now+Number(val);e.paused=false;e.pauseState=null;hostEvent("game_resumed",{resumedAt:now});
  }else if(action==="end_game"){
   if(status==="waiting"){const {error:chatClearError}=await db.from("ww_wolf_chat").delete().eq("room_id",r.id);if(chatClearError)throw chatClearError;}
   status="waiting";phase="waiting";e.status=status;e.phase=phase;e.paused=false;e.pauseState=null;e.players=(e.players||[]).map((p:any)=>({...p,role:null,alive:true,used:{save:false,poison:false},privateResult:null,lastWords:null}));e.fixedAwakeningRuntime=null;e.guardianRelations=[];e.guardianContinuation=null;e.effectCardRuntime=null;e.professionSkillState={};e.eliminationInterceptions=[];e.actions=[];e.actionLog=[];e.seerHistory=[];e.witchHistory=[];e.wolfSelectionHistory=[];e.hunterHistory=[];e.lastNight=null;e.nightHistory=[];e.dayVoteHistory=[];e.nightActionCounts={seer:0,wolf:0,witch:0};e.publicEvents=["本局已结束，等待下一局"];e.pendingHunters=[];e.nightQueue=[];e.nightStep=-1;e.activeRole=null;e.pendingRole=null;e.roleIntroDeadline=null;e.roleTurnDeadline=null;e.wolfTurnDeadline=null;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfVoteFinalType=null;e.nightComplete=false;e.winner=null;e.winReason=null;e.round=0;e.runoffCandidates=[];e.lastVoteResults=[];updates=players.map((p:any)=>({player_id:p.id,role:null,is_alive:true,private_state:{isTestBot:!!p.private_state?.isTestBot,avatar:p.private_state?.avatar||null,used:{save:false,poison:false},privateResult:null,lastWords:null}}));hostEvent("game_ended_to_lobby",{});
  }else if(e.paused&&["set_night_role","reset_night","next_night_role"].includes(action)){
   return out({error:"game_paused"},409);
  }else if(action==="replace_player"){
   if(status!=="waiting")return out({error:"replace_only_before_game",message:"点击开始游戏后不能更换玩家"},409);
   const seat=Number(b.seat),newName=String(b.name||"").trim();
   if(!Number.isInteger(seat)||seat<1)return out({error:"invalid_seat"},400);
   if(!newName||[...newName].length>16)return out({error:"invalid_player_name"},400);
   const target=players.find((x:any)=>x.seat===seat);
   if(!target)return out({error:"player_not_found"},404);
   invalidateGuardianRelationsForPlayer(String(target.id),"player_replaced");
   removePlayerAwakeningState(String(target.id));
   // A replacement inherits the seat, not the previous occupant's fixed awakening.
   e.fixedAwakeningAssignments=(Array.isArray(e.fixedAwakeningAssignments)?e.fixedAwakeningAssignments:[])
    .filter((assignment:any)=>String(assignment.playerId)!==String(target.id));
   // A roster change invalidates every pending opening operation snapshot and random draw.
   // Effect cards already issued to this occupant are invalidated atomically by ww_replace_player.
   if(e.openingOperations){
    e.openingOperations=null;
    if(e.randomCardDraw)e.randomCardDraw={...e.randomCardDraw,status:"voided",voidedAt:Date.now(),voidReason:"player_replaced"};
    e.fixedAwakeningRuntime=null;
    e.guardianRelations=[];
    e.guardianContinuation=null;
    hostEvent("opening_operations_invalidated_player_replaced",{playerId:String(target.id),seat,reason:"player_replaced"});
   }
   if(players.some((x:any)=>x.id!==target.id&&x.display_name===newName))return out({error:"player_name_taken"},409);
   const recoveryCode=[...crypto.getRandomValues(new Uint8Array(8))].map(x=>x.toString(16).padStart(2,"0")).join("");
   const recoveryHash=await hash(recoveryCode),expiresAt=new Date(Date.now()+10*60*1000).toISOString();
   const invalidatedToken=[...crypto.getRandomValues(new Uint8Array(32))].map(x=>x.toString(16).padStart(2,"0")).join("");
   // Keep the seat's current faction/identity, but never transfer the former occupant's private gameplay state.
   const privateState={...(target.private_state?.faction?{faction:target.private_state.faction}:{}),avatar:null,used:{save:false,poison:false},privateResult:null,lastWords:null,recoveryHash,recoveryExpiresAt:expiresAt};
   const updatedPlayers=players.map((x:any)=>x.id===target.id?{...x,display_name:newName,private_state:privateState}:x);
   const updatedEnginePlayers=(e.players||[]).map((x:any)=>x.id===target.id?{...x,name:newName,privateState,used:{save:false,poison:false},privateResult:null,lastWords:null,isBot:false}:x);
   e.players=updatedEnginePlayers;
   const publicPlayers=updatedPlayers.map((x:any)=>pub(x));
   const publicState={...(r.public_state||{}),roomCode:code,status,phase,round:e.round||0,maxPlayers:r.max_players,screenPreset:Number(hs.screenPreset)||1,players:publicPlayers,events:(e.publicEvents||[]).slice(-8),winner:status==="ended"?e.winner:null};
   const hostPlayers=(e.players||[]).map((x:any)=>({...x,roleName:NAMES[x.role]}));
   publicState.dayFlow=e.dayFlow||null;hs.dayFlow=e.dayFlow||null;hs.room=publicState;hs.players=hostPlayers;
   const {data:v,error:replaceError}=await db.rpc("ww_replace_player",{p_room_id:r.id,p_expected_version:r.version,p_player_id:target.id,p_display_name:newName,p_token_hash:await hash(invalidatedToken),p_private_state:privateState,p_engine_state:e,p_public_state:publicState,p_host_state:hs});
   if(replaceError){if(replaceError.code==="40001")return out({error:"state_conflict_retry"},409);throw replaceError;}
   return out({ok:true,replaced:true,seat,name:newName,recoveryCode,expiresAt,expiresInSeconds:600,version:v,phase});
  }else if(action==="issue_recovery_code"){
   const seat=Number(b.seat),p=players.find((x:any)=>x.seat===seat);
   if(!Number.isInteger(seat)||!p)return out({error:"player_not_found"},404);
   const recoveryCode=[...crypto.getRandomValues(new Uint8Array(8))].map(x=>x.toString(16).padStart(2,"0")).join(""),recoveryHash=await hash(recoveryCode),expiresAt=new Date(Date.now()+10*60*1000).toISOString();
   const {data:issued,error:issueError}=await db.rpc("ww_issue_player_recovery_code",{p_room_id:r.id,p_player_id:p.id,p_expected_token_hash:p.token_hash,p_recovery_hash:recoveryHash,p_recovery_expires_at:expiresAt});
   if(issueError){if(issueError.message?.includes("PLAYER_CREDENTIAL_CHANGED"))return out({error:"player_reconnected_retry"},409);throw issueError;}
   if(!issued)return out({error:"player_not_found"},404);
   return out({ok:true,seat,name:p.display_name,recoveryCode,expiresAt,expiresInSeconds:600});
  }else if(action==="start_day_flow"){
   if(phase!=="day")return out({error:"not_day_phase"},409);
   if(e.dayFlow&&["speech","discussion","voting"].includes(e.dayFlow.stage))return out({error:"day_flow_already_started"},409);
   const speakerSeats=players.filter((p:any)=>alive(p)).sort((a:any,b:any)=>a.seat-b.seat).map((p:any)=>p.seat);
   if(!speakerSeats.length)return out({error:"no_alive_players"},409);
   const now=Date.now();e.dayFlow={stage:"speech",speakerSeats,index:0,currentSeat:speakerSeats[0],deadline:now+20000,startedAt:now,speakerDuration:20000};
   hs.daySpeakerMessage="天亮了，按号码顺序依次发言";
   screenEvent("day_flow_started",{stage:"speech",seat:speakerSeats[0],deadline:e.dayFlow.deadline,round:e.round||0});
   hostEvent("day_flow_started",{stage:"speech",speakerSeats});
  }else if(action==="next_day_speaker"){
   const flow=e.dayFlow;
   if(phase!=="day"||!flow||flow.stage!=="speech")return out({error:"speech_not_active"},409);
   const seats=(flow.speakerSeats||[]).filter((seat:number)=>players.some((p:any)=>p.seat===seat&&alive(p)));
   let index=Number(flow.index||0)+1;
   while(index<seats.length&&!players.some((p:any)=>p.seat===seats[index]&&alive(p)))index++;
   flow.speakerSeats=seats;flow.index=index;
   if(index>=seats.length){flow.currentSeat=null;flow.stage="speech_complete";flow.deadline=0;
    screenEvent("day_speech_complete",{stage:"speech_complete",round:e.round||0});hostEvent("day_speech_complete",{stage:"speech_complete"});
   }else{flow.currentSeat=seats[index];flow.deadline=Date.now()+20000;flow.speakerDuration=20000;
    const speaker=players.find((p:any)=>p.seat===flow.currentSeat&&alive(p));
    hs.daySpeakerMessage=`请 ${speaker?.seat}号玩家 ${speaker?.name} 开始发言`;
    screenEvent("day_speaker_selected",{seat:speaker?.seat,name:speaker?.name,message:hs.daySpeakerMessage,phase,round:e.round||0});
    hostEvent("day_speaker_selected",{seat:speaker?.seat,name:speaker?.name,index,total:seats.length});
   }
  }else if(action==="start_day_discussion"){
   const flow=e.dayFlow;
   if(phase!=="day"||!flow||!["speech","speech_complete"].includes(flow.stage))return out({error:"speech_not_active"},409);
   // Host may force-end individual speeches and start the public discussion timer at any time.
   const now=Date.now();flow.stage="discussion";flow.currentSeat=null;flow.deadline=now+300000;flow.discussionStartedAt=now;
   screenEvent("day_discussion_started",{stage:"discussion",deadline:flow.deadline,round:e.round||0});
   hostEvent("day_discussion_started",{deadline:flow.deadline});
  }else if(action==="start_day_voting"){
   const flow=e.dayFlow;
   if(phase!=="day"||!flow||flow.stage!=="discussion")return out({error:"discussion_not_active"},409);
   flow.stage="voting";flow.deadline=Date.now()+20000;e.phase="voting";e.actions=[];e.lastVoteResults=[];
   screenEvent("day_voting_started",{stage:"voting",deadline:flow.deadline,round:e.round||0});
   hostEvent("day_voting_started",{deadline:flow.deadline});
  }else if(action==="day_flow_tick"){
   const flow=e.dayFlow;if(!flow||!["day","voting"].includes(phase))return out({error:"day_flow_not_active"},409);
   if(e.dayMode==="manual")return out({error:"manual_day_mode"},409);
   if(Date.now()<Number(flow.deadline||0))return out({error:"day_flow_not_expired"},409);
   const now=Date.now();
   if(flow.stage==="speech"){
    return out({error:"speech_requires_host_advance"},409);
   }else if(flow.stage==="speech_complete"){
    return out({error:"speech_already_complete"},409);
   }else if(flow.stage==="discussion"){
    flow.stage="voting";flow.deadline=now+20000;phase="voting";e.phase="voting";e.actions=[];e.lastVoteResults=[];
    screenEvent("day_discussion_started",{stage:"discussion",deadline:flow.deadline,round:e.round||0});
    hostEvent("day_discussion_started",{deadline:flow.deadline});
   }else return out({error:"day_flow_stage_invalid"},409);
  }else if(action==="set_screen_scene"){
   const scene=String(b.scene||"");if(!SCENES.includes(scene))return out({error:"invalid_screen_scene"},400);
   if(scene==="victory"&&status!=="ended")return out({error:"game_not_ended"},409);
   hs.screenControlMode="manual";hs.manualScreenScene=scene;hs.screenAnimationNonce=Number(hs.screenAnimationNonce||0)+1;hs.screenScene=scene;
   if(scene==="elimination"){
    const deaths=Array.isArray(e.lastNight?.deaths)?e.lastNight.deaths:[];
    const departed=deaths.map((d:any)=>{
     const p=players.find((x:any)=>x.id===d.playerId);
     return p?{seat:p.seat,name:p.display_name}:null;
    }).filter(Boolean);
    hs.screenTitle="昨天夜晚";
    const lines=departed.length
     ? departed.map((p:any)=>`${p.seat}号玩家 ${p.name} 出局了`)
     : ["昨夜平安，无人出局"];
    hs.screenMessage=lines.join("\n");
   }else{
    hs.screenTitle=scene==="announcement"?(hs.screenTitle||"主持人公告"):(TITLES[scene]??"");
    hs.screenMessage=hs.screenMessage||"";
   }
   screenEvent("screen_scene",{scene,title:hs.screenTitle,message:hs.screenMessage,phase,round:e.round||0});
   hostEvent("screen_scene_changed",{scene});
  }else if(action==="set_day_speaker"){
   if(phase!=="day")return out({error:"not_day_phase"},409);
   const seat=Number(b.seat);
   if(!Number.isInteger(seat))return out({error:"invalid_speaker_seat"},400);
   const speaker=players.find((p:any)=>p.seat===seat&&alive(p));
   if(!speaker)return out({error:"speaker_not_alive_or_not_found"},404);
   hs.daySpeakerMessage=`天亮了，请 ${speaker.seat}号玩家 ${speaker.display_name} 开始发言`;
   screenEvent("day_speaker_selected",{seat:speaker.seat,name:speaker.display_name,message:hs.daySpeakerMessage,phase,round:e.round||0});
   hostEvent("day_speaker_selected",{seat:speaker.seat,name:speaker.display_name});
  }else if(action==="set_screen_message"){
   hs.screenTitle=String(b.title||"主持人公告").trim().slice(0,40)||"主持人公告";
   hs.screenMessage=String(b.message||"").trim().slice(0,240);
   hs.screenControlMode="manual";hs.manualScreenScene="announcement";hs.screenAnimationNonce=Number(hs.screenAnimationNonce||0)+1;hs.screenScene="announcement";
   screenEvent("screen_scene",{scene:"announcement",title:hs.screenTitle,message:hs.screenMessage,phase,round:e.round||0,manual:true});
   hostEvent("screen_announcement_published",{title:hs.screenTitle});
  }else if(action==="set_room_capacity"){
    if(status!=="waiting")return out({error:"game_already_started"},409);
    const max=Number(b.maxPlayers);if(!Number.isInteger(max)||max<4||max>20)return out({error:"invalid_room_capacity"},400);
    if(players.length>max)return out({error:"capacity_below_current_players",players:players.length,maxPlayers:max},409);
    const {error:capacityError}=await db.from("ww_rooms").update({max_players:max}).eq("id",r.id);if(capacityError)throw capacityError;r.max_players=max;
    hostEvent("room_capacity_updated",{maxPlayers:max});
   }else if(action==="set_auto_role_mode"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   e.manualRoleMode=false;e.manualAssignments={};
   hostEvent("auto_role_mode_enabled",{roleConfig:e.roleConfig||roleConfigFor(players.length)});
  }else if(action==="set_manual_role_mode"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   e.manualRoleMode=true;e.manualAssignments=e.manualAssignments||{};
   hostEvent("manual_role_mode_enabled",{});
  }else if(action==="set_manual_roles"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   const assignments=b.assignments||{},next:Record<string,string>={},cfg:any={villager:0,wolf:0,witch:0,hunter:0,seer:0};
   for(const p of players){
    const role=String(assignments[String(p.seat)]||"");
    if(!ROLES.includes(role))return out({error:"manual_role_missing",seat:p.seat},400);
    next[String(p.seat)]=role;cfg[role]++;
   }
   if(Object.keys(assignments).length!==players.length)return out({error:"manual_role_count_mismatch"},400);
   if(cfg.wolf<1)return out({error:"at_least_one_wolf_required"},400);
   e.manualAssignments=next;e.manualRoleMode=true;e.roleConfig=cfg;
   hostEvent("manual_roles_assigned",{roleConfig:cfg});
  }else if(action==="set_roles"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   const cfg:any={};for(const role of ROLES){const n=Number(b.roles?.[role]??0);if(!Number.isInteger(n)||n<0||n>20)return out({error:"invalid_role_config"},400);cfg[role]=n;}
   if(Object.values(cfg).reduce((a:any,v:any)=>a+v,0)!==players.length)return out({error:"role_count_must_match_players",players:players.length,roles:Object.values(cfg).reduce((a:any,v:any)=>a+v,0)},409);
   if(cfg.wolf<1)return out({error:"at_least_one_wolf_required"},400);
   e.roleConfig=cfg;e.manualRoleMode=false;e.manualAssignments={};hostEvent("role_config_updated",{roleConfig:cfg,mode:"auto"});
  }else if(action==="set_rules"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   const x=b.rules||{};
   e.rules={witchSelfSave:!!x.witchSelfSave,hunterPoisonShot:!!x.hunterPoisonShot,victoryMode:["parity","edge","city"].includes(x.victoryMode)?x.victoryMode:"parity",tieMode:["runoff","no_kill","random"].includes(x.tieMode)?x.tieMode:"runoff",lastWordsEnabled:x.lastWordsEnabled!==false,wolfSelfAttack:x.wolfSelfAttack!==false,revealVotes:!!x.revealVotes};
   if(e.rules.victoryMode==="edge"&&(!(e.roleConfig.villager>0)||!(e.roleConfig.seer+e.roleConfig.witch+e.roleConfig.hunter>0)))return out({error:"edge_mode_requires_villager_and_god_role"},400);
   hostEvent("rules_updated",{rules:e.rules});
  }else if(action==="set_effect_card_settings"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   const incoming=b.stealableProfessions;
   if(!incoming||typeof incoming!=="object"||Array.isArray(incoming))return out({error:"invalid_stealable_professions"},400);
   const allowed=["seer","witch","hunter"];
   if(Object.keys(incoming).some((key)=>!allowed.includes(key))||allowed.some((key)=>typeof incoming[key]!=="boolean")){
    return out({error:"stealable_professions_must_explicitly_define_all_supported_roles"},400);
   }
   e.effectCardSettings={
    ...(e.effectCardSettings||{}),
    stealableProfessions:Object.fromEntries(allowed.map((key)=>[key,incoming[key]])),
   };
   hostEvent("effect_card_settings_updated",{stealableProfessions:e.effectCardSettings.stealableProfessions});
  }else if(action==="add_test_bot"){
   if(status!=="waiting")return out({error:"bots_only_before_game"},409);
   const name=String(b.name||"").trim();
   if(!name||[...name].length>16)return out({error:"invalid_player_name"},400);
   if(players.length>=r.max_players)return out({error:"room_full"},409);
   if(players.some((p:any)=>p.display_name===name))return out({error:"player_name_taken"},409);
   const used=new Set(players.map((p:any)=>Number(p.seat))),locked=new Set<number>(e.lockedSeats);
   const seat=Math.max(0,...used)+1;
   if(!seat)return out({error:"no_available_seat"},409);
   e.roleConfig=e.roleConfig||roleConfigFor(players.length);const special=Number(e.roleConfig.wolf||0)+Number(e.roleConfig.witch||0)+Number(e.roleConfig.hunter||0)+Number(e.roleConfig.seer||0);
   const hiddenToken=[...crypto.getRandomValues(new Uint8Array(32))].map(x=>x.toString(16).padStart(2,"0")).join("");
   const privateState={isTestBot:true,used:{save:false,poison:false},privateResult:null,lastWords:null};
   const {data:bot,error:insertError}=await db.from("ww_players").insert({room_id:r.id,seat,display_name:name,token_hash:await hash(hiddenToken),role:null,is_alive:true,is_online:false,private_state:privateState}).select("id,seat,display_name,is_alive,is_online,role,private_state,token_hash").single();
   if(insertError)throw insertError;
   players.push(bot);players.sort((a:any,b:any)=>a.seat-b.seat);
   e.players=players.map((p:any)=>({id:p.id,seat:p.seat,name:p.display_name,role:p.role,alive:alive(p),online:p.is_online,isBot:!!p.private_state?.isTestBot,used:p.private_state?.used||{save:false,poison:false},privateResult:p.private_state?.privateResult||null,lastWords:p.private_state?.lastWords||null}));
   e.roleConfig.villager=Math.max(0,players.length-special);e.manualRoleMode=false;e.manualAssignments={};
   hostEvent("test_bot_added",{seat,name});
  }else if(action==="remove_test_bot"){
   if(status!=="waiting")return out({error:"bots_only_before_game"},409);
   const seat=Number(b.seat),bot=players.find((p:any)=>p.seat===seat&&p.private_state?.isTestBot);
   if(!bot)return out({error:"test_bot_not_found"},404);
   invalidateGuardianRelationsForPlayer(String(bot.id),"guardian_or_target_removed");
   removePlayerAwakeningState(String(bot.id));
   const special=Number(e.roleConfig?.wolf||0)+Number(e.roleConfig?.witch||0)+Number(e.roleConfig?.hunter||0)+Number(e.roleConfig?.seer||0);if(special>players.length-1)return out({error:"role_config_exceeds_player_count"},409);
   e.fixedAwakeningAssignments=(Array.isArray(e.fixedAwakeningAssignments)?e.fixedAwakeningAssignments:[]).filter((assignment:any)=>String(assignment.playerId)!==String(bot.id));
   const oldRemaining=players.filter((p:any)=>p.id!==bot.id).sort((a:any,b:any)=>a.seat-b.seat);
   const {error:compactError}=await db.rpc("ww_kick_and_compact_players",{p_room_id:r.id,p_player_id:bot.id});if(compactError)throw compactError;
   const {data:renumberedPlayers,error:renumberReadError}=await db.from("ww_players").select("id,seat,display_name,is_alive,is_online,role,private_state,token_hash").eq("room_id",r.id).order("seat");
   if(renumberReadError)throw renumberReadError;
   const remaining=renumberedPlayers||[];
   if(remaining.length!==oldRemaining.length||remaining.some((p:any,i:number)=>Number(p.seat)!==i+1))throw new Error("player_renumber_verification_failed");
   const nextAssignments:Record<string,string>={};
   for(let i=0;i<remaining.length;i++){const oldSeat=oldRemaining[i].seat,newSeat=Number(remaining[i].seat);if(e.manualAssignments?.[String(oldSeat)])nextAssignments[String(newSeat)]=e.manualAssignments[String(oldSeat)];}
   e.manualAssignments=nextAssignments;
   players.splice(0,players.length,...remaining);
   e.players=remaining.map((p:any)=>({id:p.id,seat:p.seat,name:p.display_name,role:p.role,alive:alive(p),online:p.is_online,isBot:!!p.private_state?.isTestBot,used:p.private_state?.used||{save:false,poison:false},privateResult:p.private_state?.privateResult||null,lastWords:p.private_state?.lastWords||null}));
   e.roleConfig.villager=players.length-special;e.manualRoleMode=false;
   hostEvent("test_bot_removed",{seat,name:bot.display_name,playersRenumbered:true});
  }else if(action==="lock_seat"||action==="unlock_seat"){
   if(status!=="waiting")return out({error:"seat_management_only_before_game"},409);
   const seat=Number(b.seat);if(!Number.isInteger(seat)||seat<1||seat>r.max_players)return out({error:"invalid_seat"},400);
   if(players.some((p:any)=>p.seat===seat))return out({error:"seat_occupied"},409);
   const set=new Set<number>(e.lockedSeats);if(action==="lock_seat")set.add(seat);else set.delete(seat);e.lockedSeats=[...set].sort((a,b)=>a-b);
   hostEvent("seat_lock_changed",{seat,locked:action==="lock_seat"});
  }else if(action==="swap_player_seats"){
   if(status!=="waiting")return out({error:"seat_management_only_before_game"},409);
   const from=Number(b.fromSeat),to=Number(b.toSeat);if(!Number.isInteger(from)||!Number.isInteger(to)||from<1||to<1||from>r.max_players||to>r.max_players||from===to)return out({error:"invalid_seat"},400);
   const a=players.find((x:any)=>x.seat===from),z=players.find((x:any)=>x.seat===to);if(!a)return out({error:"player_not_found"},404);
   seatSwap={playerA:String(a.id),playerB:z?String(z.id):null,toA:to,toB:z?from:null};
   if(z)z.seat=from;a.seat=to;
   const mapped:Record<string,string>={};for(const [seat,role] of Object.entries(e.manualAssignments||{})){const n=Number(seat)===from?to:Number(seat)===to?from:Number(seat);mapped[String(n)]=String(role);}e.manualAssignments=mapped;e.players=players.map((x:any)=>({id:x.id,seat:x.seat,name:x.display_name,role:x.role,alive:alive(x),online:x.is_online,isBot:!!x.private_state?.isTestBot,used:x.private_state?.used||{save:false,poison:false},privateResult:x.private_state?.privateResult||null,lastWords:x.private_state?.lastWords||null}));hostEvent("player_seats_swapped",{fromSeat:from,toSeat:to});
  }else if(action==="kick_player"){
   if(status!=="waiting")return out({error:"kick_only_before_game"},409);
   const seat=Number(b.seat),p=players.find((x:any)=>x.seat===seat);if(!p)return out({error:"player_not_found"},404);
   invalidateGuardianRelationsForPlayer(String(p.id),"guardian_or_target_removed");
   removePlayerAwakeningState(String(p.id));
   e.fixedAwakeningAssignments=(Array.isArray(e.fixedAwakeningAssignments)?e.fixedAwakeningAssignments:[]).filter((assignment:any)=>String(assignment.playerId)!==String(p.id));
   const oldRemaining=players.filter((x:any)=>x.id!==p.id).sort((a:any,b:any)=>a.seat-b.seat);
   const remaining=oldRemaining.map((x:any,i:number)=>({...x,seat:i+1}));
   const nextAssignments:Record<string,string>={};
   for(let i=0;i<remaining.length;i++){const oldSeat=oldRemaining[i].seat,newSeat=remaining[i].seat;if(e.manualAssignments?.[String(oldSeat)])nextAssignments[String(newSeat)]=e.manualAssignments[String(oldSeat)];}
   e.manualAssignments=nextAssignments;
   players.splice(0,players.length,...remaining);
   e.players=remaining.map((x:any)=>({id:x.id,seat:x.seat,name:x.display_name,role:x.role,alive:alive(x),online:x.is_online,isBot:!!x.private_state?.isTestBot,used:x.private_state?.used||{save:false,poison:false},privateResult:x.private_state?.privateResult||null,lastWords:x.private_state?.lastWords||null}));
   removedPlayerId=String(p.id);
   hostEvent("player_kicked",{seat,name:p.display_name,playersRenumbered:true});
  }else if(action==="set_flow_modes"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   const nightMode=String(b.nightMode||"auto"),dayMode=String(b.dayMode||"auto");
   if(!["auto","manual"].includes(nightMode)||!["auto","manual"].includes(dayMode))return out({error:"invalid_flow_mode"},400);
   e.nightMode=nightMode;e.dayMode=dayMode;hostEvent("flow_modes_updated",{nightMode,dayMode});
  }else if(action==="set_rebellion_control"){
   if(status!=="waiting")return out({error:"rebellion_control_window_closed"},409);
   const opened=b.opened===true;
   const targetPlayerId=String(b.playerId||"");
   const targetFaction=String(b.targetFaction||"");
   if(opened){
    if(!players.some((p:any)=>String(p.id)===targetPlayerId&&p.is_alive))return out({error:"rebellion_target_player_not_alive"},409);
    if(!["good","wolf"].includes(targetFaction))return out({error:"invalid_rebellion_target_faction"},400);
    const {data:rebellionCards,error:rebellionCardError}=await db.from("ww_effect_cards").select("id").eq("room_id",r.id).eq("player_id",targetPlayerId).eq("card_name","反水").in("status",["available","processing"]).limit(1);
    if(rebellionCardError)throw rebellionCardError;
    if(!rebellionCards?.length)return out({error:"rebellion_card_not_owned"},409);
    const target=(e.players||[]).find((p:any)=>String(p.id)===targetPlayerId);
    const currentFaction=target?.faction??target?.alignment??null;
    if(!currentFaction)return out({error:"rebellion_current_faction_missing"},409);
    if(String(currentFaction)===targetFaction)return out({error:"rebellion_faction_must_change"},409);
    hs.rebellionControl={opened:true,targetPlayerId,targetFaction,openedAt:new Date().toISOString()};
    hostEvent("rebellion_control_opened",{targetPlayerId,targetFaction});
   }else{
    hs.rebellionControl={...(hs.rebellionControl||{}),opened:false,closedAt:new Date().toISOString()};
    hostEvent("rebellion_control_closed",{});
   }
   result={...result,rebellionControl:hs.rebellionControl};
  }else if(action==="begin_opening_operations"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   const currentRosterSnapshot=rosterSnapshot();
   if(e.openingOperations&&["collecting","resolved","awaiting_host_decision"].includes(e.openingOperations.status)&&e.openingOperations.rosterSnapshot===currentRosterSnapshot)return out({ok:true,existing:true,openingOperations:e.openingOperations});
   if(!hs.openingConfirmation?.active)return out({error:"opening_confirmation_required"},409);
   if(hs.openingConfirmation.rosterSnapshot!==currentRosterSnapshot)return out({error:"opening_roster_changed",message:"玩家名单已变化，请重新核对"},409);
   if(e.openingOperations&&["collecting","resolved","awaiting_host_decision"].includes(e.openingOperations.status)&&e.openingOperations.rosterSnapshot!==currentRosterSnapshot){
    if(e.randomCardDraw&&e.randomCardDraw.status==="granted"&&e.randomCardDraw.cardId){
     const {data:oldMatch,error:oldMatchError}=await db.from("ww_awakening_matches").select("id").eq("room_id",r.id).eq("status","active").maybeSingle();
     if(oldMatchError)throw oldMatchError;
     if(oldMatch?.id){
      const {error:reclaimError}=await db.rpc("ww_reclaim_effect_card",{p_match_id:oldMatch.id,p_card_id:e.randomCardDraw.cardId});
      if(reclaimError)return out({error:"random_card_reclaim_failed",message:"玩家名单变化，但旧随机卡无法收回，请主持人裁定后再开局"},409);
     }
    }
    if(e.randomCardDraw)e.randomCardDraw={...e.randomCardDraw,status:"voided",voidedAt:Date.now()};
    e.openingOperations=null;e.players=[];e.fixedAwakeningRuntime=null;e.guardianRelations=[];
   }
   if(players.length<4||players.length>r.max_players)return out({error:"invalid_player_count"},409);
   const cfg=e.roleConfig||{};
   if(ROLES.reduce((n,k)=>n+Number(cfg[k]||0),0)!==players.length)return out({error:"role_count_must_match_players"},409);
   if(!Number(cfg.wolf))return out({error:"at_least_one_wolf_required"},400);
   if(e.rules?.victoryMode==="edge"&&(!(cfg.villager>0)||!(cfg.seer+cfg.witch+cfg.hunter>0)))return out({error:"edge_mode_requires_villager_and_god_role"},409);
   const bag:string[]=[];for(const role of ROLES)for(let i=0;i<Number(cfg[role]||0);i++)bag.push(role);
   for(let i=bag.length-1;i>0;i--){const j=crypto.getRandomValues(new Uint32Array(1))[0]%(i+1);[bag[i],bag[j]]=[bag[j],bag[i]];}
   if(e.manualRoleMode&&players.some((p:any)=>!ROLES.includes(e.manualAssignments?.[String(p.seat)])))return out({error:"manual_role_missing"},409);
   const currentPlayerIds=new Set(players.map((p:any)=>String(p.id)));
   if((e.fixedAwakeningAssignments||[]).some((assignment:any)=>!currentPlayerIds.has(String(assignment.playerId))))return out({error:"awakening_assignment_stale",message:"觉醒分配中包含已离房玩家，请返回修改后再开局"},409);
   if(r.special_cards_enabled!==true&&(e.fixedAwakeningAssignments||[]).some((x:any)=>x.awakeningId==="awakening_03"))return out({error:"slash_requires_special_cards",message:"本房间未启用效果卡，无法完成斩击卡牌发放"},409);
   const ep=players.map((p:any,i:number)=>{const role=e.manualRoleMode?e.manualAssignments[String(p.seat)]:bag[i];return{id:p.id,seat:p.seat,name:p.display_name,role,faction:role==="wolf"?"wolf":"good",privateState:p.private_state||{},alive:true,online:p.is_online,isBot:!!p.private_state?.isTestBot,used:{save:false,poison:false},privateResult:null,lastWords:null};});
   e.nightMode=e.nightMode||"auto";e.dayMode=e.dayMode||"auto";
   // A new match must never inherit pending guardian resolution or per-match skill/effect runtime.
   e.guardianRelations=[];e.guardianContinuation=null;e.eliminationInterceptions=[];e.effectCardRuntime=null;e.professionSkillState={};
   e.players=ep;
   e.awakeningMatchNumber=Number(e.awakeningMatchNumber||0)+1;
   e.fixedAwakeningRuntime=createAwakeningRuntime(Array.isArray(e.fixedAwakeningAssignments)?e.fixedAwakeningAssignments:[],ep,e.awakeningMatchNumber);e.eliminationInterceptions=[];
   e.openingOperations=createOpeningOperationState({players:players.map((p:any)=>({id:p.id,seat:p.seat,display_name:p.display_name})),awakeningAssignments:Array.isArray(e.fixedAwakeningAssignments)?e.fixedAwakeningAssignments:[],startedAt:Date.now()});
   e.openingOperations.rosterSnapshot=currentRosterSnapshot;
   if(r.special_cards_enabled===true){
    const randomInt=(max:number)=>crypto.getRandomValues(new Uint32Array(1))[0]%max;
    const winner=players[randomInt(players.length)],cardName=OPENING_EFFECT_CARDS[randomInt(OPENING_EFFECT_CARDS.length)],drawStartedAt=Date.now();
    e.randomCardDraw={status:"animating",drawId:crypto.randomUUID(),playerId:String(winner.id),playerName:String(winner.display_name||"玩家"),cardName,startedAt:drawStartedAt,endsAt:drawStartedAt+5000,rosterSnapshot:currentRosterSnapshot,grantRequestId:crypto.randomUUID(),granted:false,cardId:null,revealUntil:null};
   }else{
    e.randomCardDraw={status:"disabled",rosterSnapshot:currentRosterSnapshot,granted:false};
   }
   hs.openingConfirmation={...hs.openingConfirmation,active:false,confirmedAt:new Date().toISOString()};
   hs.players=ep.map((p:any)=>({...p,roleName:NAMES[p.role]}));
   hostEvent("opening_operations_started",{deadline:e.openingOperations.deadline,seconds:60,operationCount:e.openingOperations.tasks.length});
   result={...result,openingOperations:e.openingOperations,players:ep.length};
  }else if(action==="complete_random_card_draw"){
   const draw=e.randomCardDraw;
   if(status!=="waiting"||!draw||draw.status==="disabled"||draw.status==="voided")return out({error:"random_card_draw_not_active"},409);
   if(draw.status==="granted")return out({ok:true,existing:true,randomCardDraw:draw});
   if(draw.status==="awaiting_host_decision")return out({error:"random_card_draw_requires_host_decision",randomCardDraw:draw},409);
   if(draw.rosterSnapshot!==rosterSnapshot())return out({error:"opening_roster_changed",message:"玩家名单已变化，请重新核对"},409);
   if(Date.now()<Number(draw.endsAt))return out({error:"random_card_animation_not_finished"},409);
   const {data:match,error:matchError}=await db.from("ww_awakening_matches").select("id").eq("room_id",r.id).eq("status","active").maybeSingle();
   if(matchError)throw matchError;
   if(!match?.id)return out({error:"active_match_not_found_for_random_card"},409);
   const {data:priorGrant,error:priorGrantError}=await db.from("ww_effect_cards").select("id").eq("grant_request_id",draw.grantRequestId).maybeSingle();
   if(priorGrantError)throw priorGrantError;
   const {data:ownedCards,error:ownedCardsError}=await db.from("ww_effect_cards").select("player_id").eq("match_id",match.id).eq("player_id",draw.playerId);
   if(ownedCardsError)throw ownedCardsError;
   if(!priorGrant&&(ownedCards||[]).length>=2){
    draw.status="awaiting_host_decision";
    draw.hostDecisionRequired={reason:"random_card_acquisition_cap_reached",playerId:draw.playerId,drawId:draw.drawId};
    hostEvent("random_card_requires_host_decision",draw.hostDecisionRequired);
    result={...result,randomCardDraw:draw,requiresHostDecision:true};
   }else{
    const {data:grantData,error:grantError}=await db.rpc("ww_grant_effect_card",{
     p_match_id:match.id,p_player_id:draw.playerId,p_card_name:draw.cardName,
     p_source:"match_random",p_grant_request_id:draw.grantRequestId,
     p_metadata:{drawId:draw.drawId,rosterSnapshot:draw.rosterSnapshot},
    });
    if(grantError)return out({error:"random_card_grant_failed",message:String(grantError.message||"随机卡发放失败").split("\n")[0]},409);
    const {data:card,error:cardError}=await db.from("ww_effect_cards").select("id").eq("match_id",match.id).eq("player_id",draw.playerId).eq("source","match_random").eq("card_name",draw.cardName).order("created_at",{ascending:false}).limit(1).maybeSingle();
    if(cardError)throw cardError;
    draw.status="granted";draw.granted=true;draw.cardId=card?.id||grantData?.card?.id||grantData?.id||null;draw.grantedAt=Date.now();draw.revealUntil=draw.grantedAt+5000;
    hostEvent("random_card_granted",{winnerName:draw.playerName,playerId:draw.playerId,cardName:draw.cardName,drawId:draw.drawId});
    screenEvent("random_card_winner",{winnerName:draw.playerName,drawId:draw.drawId,endsAt:draw.endsAt});
    result={...result,randomCardDraw:draw,granted:true};
   }
  }else if(action==="confirm_opening_slash_grants"){
   const opening=e.openingOperations;
   if(status!=="waiting"||!opening||opening.status!=="resolved")return out({error:"opening_operations_not_resolved"},409);
   if(opening.rosterSnapshot!==rosterSnapshot())return out({error:"opening_roster_changed",message:"玩家名单已变化，请重新核对"},409);
   const slashTasks=(opening.tasks||[]).filter((task:any)=>task.kind==="slash_card");
   if(!slashTasks.length){result={...result,confirmed:true,granted:0};}
   else{
    const {data:match,error:matchError}=await db.from("ww_awakening_matches").select("id").eq("room_id",r.id).eq("status","active").maybeSingle();
    if(matchError)throw matchError;
    if(!match?.id)return out({error:"active_match_not_found_for_slash"},409);
    const pendingSlashTasks=slashTasks.filter((task:any)=>!task.grantConfirmed);
    const slashRequestIds=pendingSlashTasks.map((task:any)=>String(task.grantRequestId||"")).filter(Boolean);
    const {data:priorSlashGrants,error:priorSlashError}=slashRequestIds.length
      ?await db.from("ww_effect_cards").select("grant_request_id").in("grant_request_id",slashRequestIds)
      :{data:[],error:null};
    if(priorSlashError)throw priorSlashError;
    const alreadyGranted=new Set((priorSlashGrants||[]).map((card:any)=>String(card.grant_request_id)));
    const freshSlashTasks=pendingSlashTasks.filter((task:any)=>!alreadyGranted.has(String(task.grantRequestId||"")));
    const freshSlashPlayerIds=[...new Set(freshSlashTasks.map((task:any)=>String(task.playerId)))];
    if(freshSlashPlayerIds.length){
     const {data:ownedCards,error:ownedCardsError}=await db.from("ww_effect_cards").select("player_id").eq("match_id",match.id).in("player_id",freshSlashPlayerIds);
     if(ownedCardsError)throw ownedCardsError;
     const acquiredCounts:Record<string,number>={};
     for(const card of ownedCards||[])acquiredCounts[String(card.player_id)]=(acquiredCounts[String(card.player_id)]||0)+1;
     const cappedPlayer=freshSlashPlayerIds.find((id:string)=>(acquiredCounts[id]||0)>=2);
     if(cappedPlayer)return out({error:"slash_acquisition_cap_reached",message:"该玩家本局已达到最多获得两张效果卡的上限，斩击卡无法发放",playerId:cappedPlayer},409);
    }
    let granted=0;
    for(const task of slashTasks){
     if(task.grantConfirmed)continue;
     if(!task.grantRequestId){
      task.grantRequestId=crypto.randomUUID();
      const preHostState={...hs,players:(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}))};
      const {data:preVersion,error:preError}=await db.rpc("ww_commit_game_state",{
       p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,
       p_public_state:r.public_state||{},p_host_state:preHostState,
       p_status:status,p_phase:phase,p_player_updates:[],p_events:[],
      });
      if(preError){if(preError.code==="40001")return out({error:"state_conflict_retry"},409);throw preError;}
      r.version=preVersion;
     }
     const {data:grantData,error:grantError}=await db.rpc("ww_grant_effect_card",{
      p_match_id:match.id,p_player_id:task.playerId,p_card_name:String(task.choice),
      p_source:"slash",p_grant_request_id:task.grantRequestId,
      p_metadata:{awakeningId:"awakening_03",operationId:task.id},
     });
     if(grantError)return out({error:"slash_grant_failed",message:String(grantError.message||"效果卡发放失败").split("\n")[0],operationId:task.id},409);
     const slashAwakening=e.fixedAwakeningRuntime?.byPlayer?.[String(task.playerId)];
     if(slashAwakening?.awakeningId==="awakening_03"){
      slashAwakening.used=true;
      slashAwakening.state={...(slashAwakening.state||{}),grantedCardId:String(task.choice),grantRequestId:String(task.grantRequestId),grantConfirmed:true};
     }
     task.grantConfirmed=true;task.grantResult=grantData;granted++;
    }
    hostEvent("opening_slash_grants_confirmed",{granted,total:slashTasks.length});
    result={...result,confirmed:true,granted,total:slashTasks.length};
   }
  }else if(action==="resolve_opening_operations"){
   const opening=e.openingOperations;
   if(!opening)return out({error:"opening_operations_not_found"},409);
   if(opening.rosterSnapshot!==rosterSnapshot())return out({error:"opening_roster_changed",message:"玩家名单已变化，请重新核对"},409);
   if(opening.status==="resolved")return out({ok:true,existing:true,openingOperations:opening});
   try{
    e.openingOperations=resolveOpeningChoices(opening,{now:Date.now(),random:()=>crypto.getRandomValues(new Uint32Array(1))[0]/4294967296});
   }catch(error:any){return out({error:error?.message||"opening_operations_resolve_failed"},409);}
   if(e.openingOperations.status==="awaiting_host_decision"){
    hostEvent("opening_operation_requires_host_decision",e.openingOperations.hostDecisionRequired||{});
    result={...result,openingOperations:e.openingOperations,requiresHostDecision:true};
   }else{
    const gamePlayers=Array.isArray(e.players)?e.players:[];
    e.guardianRelations=Array.isArray(e.guardianRelations)?e.guardianRelations:[];
    for(const task of e.openingOperations.tasks){
     if(task.effectApplied||task.choice===null||task.choice===undefined)continue;
     if(task.kind==="mirror_target"){
      const target=gamePlayers.find((p:any)=>String(p.id)===String(task.choice));
      const professionSkill=target&&["seer","witch","hunter"].includes(String(target.role))
       ?{
        kind:"profession_skill",role:target.role,
        skillId:target.role==="seer"?"seer_check":target.role==="witch"?"witch_potions":"hunter_shot",
        initialResourceState:target.role==="witch"?{used:{save:false,poison:false}}:{},
       }
       :null;
      e.fixedAwakeningRuntime=copyProfessionSkill(e.fixedAwakeningRuntime,task.playerId,target,professionSkill);
      task.effectApplied=true;
     }else if(task.kind==="guardian_target"){
      const protectedIds=e.guardianRelations.map((x:any)=>String(x.targetId));
      const assignedGuardianIds=e.guardianRelations.map((x:any)=>String(x.guardianId));
      const relation=createGuardianRelation(task.playerId,String(task.choice),protectedIds,assignedGuardianIds);
      e.guardianRelations.push(relation);task.effectApplied=true;
     }else if(task.kind==="silence_activation"){
      const entry=e.fixedAwakeningRuntime?.byPlayer?.[String(task.playerId)];
      if(entry){entry.state={...(entry.state||{}),preGameActivated:true};task.effectApplied=true;}
     }else if(task.kind==="slash_card"){
      task.grantPending=true;
     }
    }
    hostEvent("opening_operations_resolved",{resolvedAt:e.openingOperations.resolvedAt,operationCount:e.openingOperations.tasks.length,slashGrantsPending:e.openingOperations.tasks.filter((x:any)=>x.kind==="slash_card"&&!x.grantConfirmed).length});
    result={...result,openingOperations:e.openingOperations,resolved:true};
   }
  }else if(action==="start_game"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   if(!e.openingOperations)return out({error:"opening_operations_required",message:"必须先完成统一 60 秒开局操作阶段，不能直接进入第一夜"},409);
   if(e.openingOperations.status!=="resolved")return out({error:"opening_operations_not_resolved",message:"统一 60 秒操作阶段尚未完成"},409);
   if(!e.randomCardDraw||!["disabled","granted"].includes(String(e.randomCardDraw.status)))return out({error:"random_card_draw_not_completed",message:"随机卡抽选或发放尚未完成"},409);
   if(e.randomCardDraw?.status==="granted"&&Date.now()<Number(e.randomCardDraw.revealUntil||0))return out({error:"random_card_reveal_not_finished",message:"随机卡私密展示尚未结束，请等待五秒展示完成"},409);
   if(hs.openingConfirmation?.active){
    if(hs.openingConfirmation.rosterSnapshot!==rosterSnapshot())return out({error:"opening_roster_changed",message:"玩家名单已变化，请重新核对"},409);
    hs.openingConfirmation={...hs.openingConfirmation,active:false,confirmedAt:new Date().toISOString()};
   }
   if(players.length<4||players.length>r.max_players)return out({error:"invalid_player_count"},409);
   const cfg=e.roleConfig||{};if(ROLES.reduce((n,k)=>n+Number(cfg[k]||0),0)!==players.length)return out({error:"role_count_must_match_players"},409);
   if(!Number(cfg.wolf))return out({error:"at_least_one_wolf_required"},400);
   if(e.rules.victoryMode==="edge"&&(!(cfg.villager>0)||!(cfg.seer+cfg.witch+cfg.hunter>0)))return out({error:"edge_mode_requires_villager_and_god_role"},400);
   let ep:any[];
   if(e.openingOperations){
    if(e.openingOperations.status!=="resolved")return out({error:"opening_operations_not_resolved",message:"统一 60 秒操作阶段尚未完成"},409);
    if(e.randomCardDraw?.status==="animating")return out({error:"random_card_draw_not_completed",message:"本局随机卡五秒抽选动画尚未完成"},409);
    if(e.randomCardDraw?.status==="awaiting_host_decision")return out({error:"random_card_draw_requires_host_decision",message:"本局随机卡遇到卡牌获得上限问题，需要主持人裁定"},409);
    if(e.openingOperations.rosterSnapshot!==rosterSnapshot())return out({error:"opening_roster_changed",message:"开局操作期间玩家名单已变化，请重新核对"},409);
    if((e.openingOperations.tasks||[]).some((task:any)=>task.kind==="slash_card"&&!task.grantConfirmed))return out({error:"slash_grants_not_confirmed",message:"斩击卡牌尚未由主持人统一确认发放"},409);
    ep=Array.isArray(e.players)?e.players:[];
    if(ep.length!==players.length||ep.some((p:any)=>!players.some((row:any)=>String(row.id)===String(p.id))))return out({error:"opening_roster_changed",message:"开局操作期间玩家名单已变化，请重新核对"},409);
   }else{
    const bag:string[]=[];for(const role of ROLES)for(let i=0;i<Number(cfg[role]||0);i++)bag.push(role);
    for(let i=bag.length-1;i>0;i--){const j=crypto.getRandomValues(new Uint32Array(1))[0]%(i+1);[bag[i],bag[j]]=[bag[j],bag[i]];}
    if(e.manualRoleMode&&players.some((p:any)=>!ROLES.includes(e.manualAssignments?.[String(p.seat)])))return out({error:"manual_role_missing"},409);
    ep=players.map((p:any,i:number)=>{const role=e.manualRoleMode?e.manualAssignments[String(p.seat)]:bag[i];return{id:p.id,seat:p.seat,name:p.display_name,role,faction:role==="wolf"?"wolf":"good",alive:true,online:p.is_online,isBot:!!p.private_state?.isTestBot,used:{save:false,poison:false},privateResult:null,lastWords:null};});
    e.awakeningMatchNumber=Number(e.awakeningMatchNumber||0)+1;
    e.fixedAwakeningRuntime=createAwakeningRuntime(Array.isArray(e.fixedAwakeningAssignments)?e.fixedAwakeningAssignments:[],ep,e.awakeningMatchNumber);
   }
   e.nightMode=e.nightMode||"auto";e.dayMode=e.dayMode||"auto";
   e.players=ep;
   e.gameStartedAt=Date.now();
   e.openingOperations={...(e.openingOperations||{}),status:"closed",closedAt:Date.now()};
   if(e.randomCardDraw?.status==="granted")e.randomCardDraw={...e.randomCardDraw,status:"completed"};e.dayFlow=null;e.status="in_game";e.phase="night";e.paused=false;e.pauseState=null;e.round=1;hs.screenScene="night";hs.screenTitle=TITLES.night;hs.screenMessage="第一夜降临，请所有玩家闭眼，等待主持人引导。";hs.daySpeakerMessage="";e.actions=[];e.actionLog=[];e.seerHistory=[];e.witchHistory=[];e.wolfSelectionHistory=[];e.hunterHistory=[];e.nightHistory=[];e.dayVoteHistory=[];e.publicEvents=["第一夜降临"];e.pendingHunters=[];e.runoffCandidates=[];e.winner=null;e.winReason=null;
    const hasFragranceRanger=(player:any)=>player?.alive!==false&&player?.role==="hunter"&&e.fixedAwakeningRuntime?.byPlayer?.[String(player.id)]?.awakeningId==="awakening_01"&&e.fixedAwakeningRuntime?.byPlayer?.[String(player.id)]?.branch==="游侠"&&e.fixedAwakeningRuntime?.byPlayer?.[String(player.id)]?.disabled!==true;
    e.nightQueue=["wolf","witch","seer","hunter"].filter(role=>ep.some((p:any)=>p.alive&&(role==="wolf"?isWolfFactionMember(p):role==="hunter"?(p?.alive!==false&&p?.role==="hunter"&&e.fixedAwakeningRuntime?.byPlayer?.[String(p.id)]?.awakeningId==="awakening_01"&&e.fixedAwakeningRuntime?.byPlayer?.[String(p.id)]?.branch==="游侠"&&e.fixedAwakeningRuntime?.byPlayer?.[String(p.id)]?.disabled!==true):((p.role===role&&e.professionSkillState?.[String(p.id)]?.nativeSkillDisabled!==true&&e.professionSkillState?.[String(p.id)]?.frozenUntilRoundEnd!==true)||({seer:"seer_check",witch:"witch_potions"} as any)[role]===e.fixedAwakeningRuntime?.copiedProfessionSkills?.[String(p.id)]?.skill?.skillId||(e.effectCardRuntime?.stolenProfessionSkills?.[String(p.id)]?.status==="active"&&e.effectCardRuntime?.stolenProfessionSkills?.[String(p.id)]?.used!==true&&({seer:"seer_check",witch:"witch_potions"} as any)[role]===e.effectCardRuntime?.stolenProfessionSkills?.[String(p.id)]?.skill?.skillId)))));
   status="in_game";phase="night";
   updates=ep.map((p:any)=>({player_id:p.id,role:p.role,is_alive:true,private_state:{isTestBot:!!p.isBot,avatar:players.find((x:any)=>x.id===p.id)?.private_state?.avatar||null,faction:p.faction,used:p.used,privateResult:null,lastWords:null}}));
   events.push(...privateRoleEvents(ep));hostEvent("game_started",{phase,round:1,playerCount:players.length});
   // Screen is deliberately not switched here. Only an explicit host action changes the projection.
   result={...result,started:true,playerCount:players.length};
  }else if(action==="next_night_role"){
   if(phase!=="night")return out({error:"not_night_phase"},409);
   if(e.nightComplete)return out({error:"night_actions_complete"},409);
   if(Number(e.nightStep??-1)<0&&e.fixedAwakeningRuntime?.byPlayer){
    const silenceHolder=Object.values(e.fixedAwakeningRuntime.byPlayer).find((entry:any)=>entry?.awakeningId==="awakening_06"&&entry?.state?.preGameActivated===true&&!entry.disabled);
    if(silenceHolder){
     const candidates=(e.players||[]).map((p:any)=>({
      ...p,
      hasProfessionSkill:hasUsableNightProfessionSkill(p,e),
     }));
     const selected=chooseSilenceTarget(e.fixedAwakeningRuntime,String((silenceHolder as any).playerId),candidates,Number(e.round||1),()=>crypto.getRandomValues(new Uint32Array(1))[0]/4294967296);
     e.fixedAwakeningRuntime=selected.runtime;
     if(selected.target){
      const holder=(e.players||[]).find((p:any)=>String(p.id)===String((silenceHolder as any).playerId));
      const target=selected.target;
      hostEvent("silence_target_selected",{holderSeat:holder?.seat,targetSeat:target.seat,round:e.round});
      events.push({audience:"player_private",recipient_player_id:String((silenceHolder as any).playerId),event_type:"silence_target_selected",payload:{targetSeat:target.seat,round:e.round}});
      if(String(target.id)!==String((silenceHolder as any).playerId))events.push({audience:"player_private",recipient_player_id:String(target.id),event_type:"you_are_silenced",payload:{round:e.round,message:"你本夜不能使用职业技能，但觉醒技能不受影响。"}});
     }
    }
   }
   e.nightStep=Number(e.nightStep??-1)+1;
   // A Fragrance Ranger eliminated earlier in the same night cannot take a later awakening turn.
   while(e.nightStep<e.nightQueue.length&&e.nightQueue[e.nightStep]==="hunter"&&!(e.players||[]).some((p:any)=>p.alive!==false&&p.role==="hunter"&&e.fixedAwakeningRuntime?.byPlayer?.[String(p.id)]?.awakeningId==="awakening_01"&&e.fixedAwakeningRuntime?.byPlayer?.[String(p.id)]?.branch==="游侠"&&e.fixedAwakeningRuntime?.byPlayer?.[String(p.id)]?.disabled!==true)){
    hostEvent("night_role_skipped",{role:"hunter",roleName:NAMES.hunter,reason:"fragrance_ranger_eliminated",round:e.round});
    e.nightStep++;
   }
   if(e.nightStep>=e.nightQueue.length){e.activeRole=null;e.pendingRole=null;e.roleIntroDeadline=null;e.nightComplete=true;hostEvent("night_roles_complete",{round:e.round});}
   else{e.pendingRole=e.nightQueue[e.nightStep];e.activeRole=null;e.roleIntroDeadline=Date.now()+3000;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfTurnDeadline=null;e.roleTurnDeadline=null;hostEvent("night_role_countdown",{role:e.pendingRole,roleName:NAMES[e.pendingRole],step:e.nightStep,seconds:3});}
  }else if(action==="set_night_role"){
   if(phase!=="night")return out({error:"not_night_phase"},409);
   const role=String(b.role||"");
   if(!["wolf","seer","witch","hunter"].includes(role))return out({error:"invalid_night_role"},400);
   if(!(e.players||[]).some((p:any)=>p.alive&&(role==="wolf"?isWolfFactionMember(p):role==="hunter"?hasFragranceRanger(p):((p.role===role&&e.professionSkillState?.[String(p.id)]?.nativeSkillDisabled!==true&&e.professionSkillState?.[String(p.id)]?.frozenUntilRoundEnd!==true)||({seer:"seer_check",witch:"witch_potions"} as any)[role]===e.fixedAwakeningRuntime?.copiedProfessionSkills?.[String(p.id)]?.skill?.skillId||(e.effectCardRuntime?.stolenProfessionSkills?.[String(p.id)]?.status==="active"&&e.effectCardRuntime?.stolenProfessionSkills?.[String(p.id)]?.used!==true&&({seer:"seer_check",witch:"witch_potions"} as any)[role]===e.effectCardRuntime?.stolenProfessionSkills?.[String(p.id)]?.skill?.skillId)))))return out({error:"role_not_in_game"},409);
   const queue=Array.isArray(e.nightQueue)?e.nightQueue:[];
   const index=queue.indexOf(role);
   if(index<0)return out({error:"role_not_in_night_queue"},409);
   e.nightStep=index;e.activeRole=null;e.pendingRole=role;e.roleIntroDeadline=Date.now()+3000;e.nightComplete=false;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfTurnDeadline=null;e.roleTurnDeadline=null;
   hostEvent("night_role_countdown",{role,roleName:NAMES[role],step:index,manual:true,seconds:3});
  }else if(action==="reset_night"){
   if(phase!=="night")return out({error:"not_night_phase"},409);
   e.actions=(e.actions||[]).filter((a:any)=>!["wolf_vote","seer_check","witch_save","witch_poison"].includes(a.type));
   e.nightStep=-1;e.activeRole=null;e.wolfTurnDeadline=null;e.roleTurnDeadline=null;e.nightComplete=e.nightQueue.length===0;
   hostEvent("night_reset",{round:e.round});
  }else return out({error:"unsupported_action"},400);
  const hostPlayers=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));
  const publicPlayers=status==="waiting"&&Array.isArray(e.players)&&e.players.length?e.players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:true,online:p.online,avatar:p.privateState?.avatar||null})):action==="submit_guardian_rolls"?(e.players||[]).filter((p:any)=>p.id!==b.removedPlayerId).map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:p.alive!==false,online:p.online,avatar:p.privateState?.avatar||null})):players.filter((p:any)=>p.id!==b.removedPlayerId).map((p:any)=>pub(p));
  const publicState={...(r.public_state||{}),roomCode:code,status,phase,round:e.round||0,maxPlayers:r.max_players,screenPreset:Number(hs.screenPreset)||1,players:publicPlayers,events:(e.publicEvents||[]).slice(-8),winner:status==="ended"?e.winner:null};
  hs.room=publicState;hs.players=hostPlayers;hs.guardianInterception=e.guardianContinuation?.status==="awaiting_host_rolls"?{status:e.guardianContinuation.status,source:e.guardianContinuation.source,round:e.guardianContinuation.round,pending:e.guardianContinuation.pending}:null;hs.roleConfig=e.roleConfig;hs.manualRoleMode=!!e.manualRoleMode;hs.manualAssignments=e.manualAssignments||{};hs.rules=e.rules;hs.activeRole=e.activeRole||null;hs.nightStep=e.nightStep??-1;hs.nightQueue=e.nightQueue||[];hs.nightComplete=!!e.nightComplete;hs.lockedSeats=e.lockedSeats;
  const commitRpc=removedPlayerId
   ? await db.rpc("ww_kick_and_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_removed_player_id:removedPlayerId,p_engine_state:e,p_public_state:publicState,p_host_state:hs,p_status:status,p_phase:phase,p_player_updates:updates,p_events:events})
   : seatSwap
    ? await db.rpc("ww_swap_and_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_player_a:seatSwap.playerA,p_player_b:seatSwap.playerB,p_to_a:seatSwap.toA,p_to_b:seatSwap.toB,p_engine_state:e,p_public_state:publicState,p_host_state:hs,p_status:status,p_phase:phase,p_player_updates:updates,p_events:events})
    : await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hs,p_status:status,p_phase:phase,p_player_updates:updates,p_events:events});
  const {data:v,error:ce}=commitRpc;
  if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
  let chatCleared=false,chatDeletedCount=0;
  if(action==="end_game"||action==="start_game"){
   const cutoff=new Date(action==="start_game"?Number(e.gameStartedAt||Date.now()):Date.now()).toISOString();
   const {data:deletedChats,error:chatClearError}=await db.from("ww_wolf_chat").delete().eq("room_id",r.id).lte("created_at",cutoff).select("id");
   if(chatClearError)throw chatClearError;
   chatDeletedCount=(deletedChats||[]).length;
   const {count:remainingChats,error:verifyChatError}=await db.from("ww_wolf_chat").select("id",{count:"exact",head:true}).eq("room_id",r.id).lte("created_at",cutoff);
   if(verifyChatError)throw verifyChatError;
   if((remainingChats||0)>0)throw new Error("wolf_chat_clear_verification_failed");
   chatCleared=true;
   if(action==="start_game"){
    const {error:matchStartError}=await db.from("ww_awakening_matches").update({game_started:true})
      .eq("room_id",r.id).eq("status","active");
    if(matchStartError)throw matchStartError;
   }else if(action==="end_game"){
    const {error:matchEndError}=await db.from("ww_awakening_matches").update({status:"ended",ended_at:new Date().toISOString()})
      .eq("room_id",r.id).eq("status","active");
    if(matchEndError)throw matchEndError;
   }
  }
  return out({...result,version:v,phase,screenScene:hs.screenScene,chatCleared,chatDeletedCount});
 }catch(err){console.error("acho-werewolf-host",err);return out({error:"internal_error"},500);}
});