import { flameV2,registerFlameGrace,flameTargetBlocked } from "./flame-grace.js";
import { createClient } from "npm:@supabase/supabase-js@2";

// Room-scoped action durations in seconds. The current game keeps the saved values.
const TIMING_SPEC:Record<string,[number,number,number]>={"opening":[60,10,600],"wolf":[20,5,180],"wolfRunoff":[10,5,180],"seer":[10,5,180],"witch":[10,5,180],"hunter":[10,5,180],"speech":[20,5,600],"discussion":[300,10,1800],"vote":[20,5,180],"runoff":[10,5,180]};
function timingSeconds(engine:any,key:string):number{const spec=TIMING_SPEC[key];if(!spec)return 0;const n=engine?.timingSettings?.[key];return typeof n==="number"&&Number.isInteger(n)&&n>=spec[1]&&n<=spec[2]?n:spec[0];}
function timingMs(engine:any,key:string):number{return timingSeconds(engine,key)*1000;}
function timingSnapshot(engine:any){return Object.fromEntries(Object.keys(TIMING_SPEC).map(key=>[key,timingSeconds(engine,key)]));}
function nightRoleTimingKey(role:string):string{return role==="hunter_scent"?"hunter":role;}
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
const out=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
const hash=async(s:string)=>{const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("")};
const eq=(a:string,b:string)=>a.length===b.length&&[...a].reduce((n,c,i)=>n|(c.charCodeAt(0)^b.charCodeAt(i)),0)===0;
async function authenticateHostSession(roomId:string,credential:string,legacyHash:string){
 const suppliedHash=await hash(credential);
 const {data:session,error}=await db.from("ww_host_sessions").select("id,slot,last_seen_at").eq("room_id",roomId).eq("session_token_hash",suppliedHash).is("released_at",null).maybeSingle();
 if(error)throw error;
 if(session){
  const lastSeenMs=session.last_seen_at?new Date(session.last_seen_at).getTime():0;
  if(lastSeenMs&&Date.now()-lastSeenMs<10000)return {sessionId:session.id,slot:Number(session.slot),legacy:false};
  const {data:touched,error:touchError}=await db.from("ww_host_sessions").update({last_seen_at:new Date().toISOString()}).eq("id",session.id).is("released_at",null).select("id").maybeSingle();
  if(touchError)throw touchError;
  if(touched)return {sessionId:session.id,slot:Number(session.slot),legacy:false};
 }
 const {count,error:countError}=await db.from("ww_host_sessions").select("id",{count:"exact",head:true}).eq("room_id",roomId);
 if(countError)throw countError;
 if((count||0)>0)return null;
 if(eq(suppliedHash,legacyHash))return {sessionId:null,slot:1,legacy:true};
 return null;
}
const ROLES=["villager","wolf","witch","hunter","seer"];
const NAMES:Record<string,string>={villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师",hunter_scent:"寻香魅影狙击"};
const DEFAULT_RULES={witchSelfSave:false,hunterPoisonShot:false,victoryMode:"parity",tieMode:"runoff",lastWordsEnabled:true,wolfSelfAttack:true,revealVotes:false};
const SCENES=["lobby","night","day","speech","voting","results","elimination","victory","blank","announcement"];
const TITLES:Record<string,string>={lobby:"月夜大厅",night:"天黑请闭眼",day:"天亮了",speech:"玩家发言",voting:"投票进行中",results:"投票结果",elimination:"玩家出局",victory:"本局胜利",blank:""};
const alive=(p:any)=>p.is_alive!==false;
function pub(p:any){return{id:p.id,seat:p.seat,name:p.display_name,alive:alive(p),online:p.is_online,isBot:!!p.private_state?.isTestBot};}
function roleConfigFor(n:number){const wolf=Math.max(1,Math.floor(n/4)),seer=1,witch=1,hunter=n>=9?1:0;return{villager:Math.max(0,n-wolf-seer-witch-hunter),wolf,witch,hunter,seer};}
function firstFreeSeat(used,locked,maxPlayers){let seat=0;for(let candidate=1;candidate<=Number(maxPlayers);candidate++){if(!used.has(candidate)&&!locked.has(candidate)){seat=candidate;break}}return seat;}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return out({error:"method_not_allowed"},405);
 try{
  const b=await req.json(),code=String(b.roomCode||"").trim(),token=String(b.hostToken||"");
  if(!/^\d{6}$/.test(code)||!token)return out({error:"missing_credentials"},400);
  const {data:r,error:re}=await db.from("ww_rooms").select("*").eq("room_code",code).maybeSingle();
  if(re)throw re;if(!r||new Date(r.expires_at).getTime()<=Date.now())return out({error:"room_not_found_or_expired"},404);
  const hostAuth=await authenticateHostSession(r.id,token,String(r.host_token_hash||""));if(!hostAuth)return out({error:"invalid_host_token"},403);
  if(String(b.action||"")==="set_timing_settings"){
   if(!["waiting","ended"].includes(r.status))return out({error:"timing_settings_game_running"},409);
   const values=b.timingSettings,keys=Object.keys(TIMING_SPEC);
   if(!values||typeof values!=="object"||Array.isArray(values)||Object.keys(values).length!==keys.length||keys.some(key=>{const n=values[key],spec=TIMING_SPEC[key];return typeof n!=="number"||!Number.isInteger(n)||n<spec[1]||n>spec[2]}))return out({error:"invalid_timing_settings"},400);
   const timingSettings=Object.fromEntries(keys.map(key=>[key,values[key]])),engine={...(r.engine_state||{}),timingSettings},publicState={...(r.public_state||{}),timingSettings},hostState={...(r.host_state||{}),timingSettings};
   const {data:version,error:commitError}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:engine,p_public_state:publicState,p_host_state:hostState,p_status:r.status,p_phase:r.phase,p_player_updates:[],p_events:[{audience:"host",event_type:"timing_settings_updated",payload:{timingSettings}}]});
   if(commitError){if(commitError.code==="40001")return out({error:"state_conflict_retry"},409);throw commitError;}
   return out({ok:true,version,timingSettings});
  }
  if(String(b.action||"")==="clear_usage_records"){
   const gameStartMs=Number(r.engine_state?.gameStartedAt||0);
   if(!Number.isFinite(gameStartMs)||gameStartMs<=0)return out({error:"current_game_not_started"},409);
   const gameStartedAt=new Date(gameStartMs).toISOString();
   const {data:deletedUsage,error:deleteUsageError}=await db.from("ww_events").delete().eq("room_id",r.id).eq("audience","host").or("event_type.like.awakening_%,event_type.like.effect_card_%,event_type.eq.player_action_submitted").not("event_type","in","(awakening_skill_assignments_updated,awakening_split_card_assignments_updated,effect_card_assignments_updated)").gte("created_at",gameStartedAt).select("id");
   if(deleteUsageError)throw deleteUsageError;
   const deletedCount=(deletedUsage||[]).length;
   const {count:remainingUsage,error:verifyUsageError}=await db.from("ww_events").select("id",{count:"exact",head:true}).eq("room_id",r.id).eq("audience","host").or("event_type.like.awakening_%,event_type.like.effect_card_%,event_type.eq.player_action_submitted").not("event_type","in","(awakening_skill_assignments_updated,awakening_split_card_assignments_updated,effect_card_assignments_updated)").gte("created_at",gameStartedAt);
   if(verifyUsageError)throw verifyUsageError;
   if((remainingUsage||0)>0)throw new Error("usage_records_clear_verification_failed");
   return out({ok:true,usageRecordsCleared:true,deletedCount});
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
  const priorEnginePlayers=new Map<string,any>((Array.isArray(e.players)?e.players:[]).map((p:any)=>[String(p.id),p]));
  e.players=players.map((p:any)=>({id:p.id,seat:p.seat,name:p.display_name,role:p.role,originalRole:p.private_state?.originalRole||p.role,awakeningBaseRole:p.private_state?.awakeningBaseRole||p.role,awakeningScentDeathRound:r.status==="in_game"?(Number(priorEnginePlayers.get(String(p.id))?.awakeningScentDeathRound||0)||null):null,alive:alive(p),online:p.is_online,isBot:!!p.private_state?.isTestBot,used:p.private_state?.used||{save:false,poison:false},privateResult:p.private_state?.privateResult||null,lastWords:p.private_state?.lastWords||null,faction:p.private_state?.faction||(p.role==="wolf"?"wolf":p.role?"good":null),factionAlias:p.private_state?.factionAlias||null,effectCards:Array.isArray(p.private_state?.effectCards)?p.private_state.effectCards:[],effectCardsUsed:Number(p.private_state?.effectCardsUsed||0),awakeningSkills:Array.isArray(p.private_state?.awakeningSkills)?p.private_state.awakeningSkills:[],awakeningSplitCardId:p.private_state?.awakeningSplitCardId||null,awakeningSkillChoices:p.private_state?.awakeningSkillChoices||{},copiedRole:p.private_state?.copiedRole||null,copiedSkillUsed:p.private_state?.copiedSkillUsed===true,stolenPotion:p.private_state?.stolenPotion||null}));
  e.rules={...DEFAULT_RULES,...(e.rules||{})};e.roleConfig=e.roleConfig||roleConfigFor(r.max_players);
  // 等候室人数变化时，自动用平民人数补足/扣减，其他职业配置保持不变。
  if(r.status==="waiting"){
   const specialRoles=Number(e.roleConfig.wolf||0)+Number(e.roleConfig.seer||0)+Number(e.roleConfig.witch||0)+Number(e.roleConfig.hunter||0);
   e.roleConfig.villager=Math.max(0,players.length-specialRoles);
   e.roleConfigMismatch=specialRoles>players.length?{players:players.length,specialRoles,excess:specialRoles-players.length}:null;
  }
  e.lockedSeats=Array.isArray(e.lockedSeats)?e.lockedSeats:[];
  hs.room=hs.room||r.public_state||{};hs.screenScene=hs.screenScene||"lobby";hs.screenTitle=hs.screenTitle??"月夜大厅";hs.screenMessage=hs.screenMessage??"等待玩家入场";hs.screenControlMode=hs.screenControlMode==="manual"?"manual":"auto";hs.activeScreenPresetId=typeof hs.activeScreenPresetId==="string"?hs.activeScreenPresetId:"";hs.screenLayout=["cards","circle","sides"].includes(hs.screenLayout)?hs.screenLayout:"cards";hs.screenBackgroundMode=hs.screenBackgroundMode==="daynight"?"daynight":"unified";
  let status=r.status,phase=r.phase,updates:any[]=[],events:any[]=[],result:any={ok:true},action=String(b.action||""),approvalRequest:any=null,yizhiSpecialUsage:any=null;
  const hostEvent=(type:string,payload:any={})=>events.push({audience:"host",event_type:type,payload});
  const screenEvent=(type:string,payload:any={})=>events.push({audience:"screen",event_type:type,payload});
  const privateRoleEvents=(assigned:any[])=>assigned.map((p:any)=>({audience:"player_private",recipient_player_id:p.id,event_type:"role_assigned",payload:{role:p.role,roleName:NAMES[p.role]}}));
  if(e.pendingYizhiLegacyDeath&&action!=="resume_yizhi_legacy_death"&&action!=="resolve_awakening_guard")return out({error:"yizhi_death_pending"},409);
  if(e.pendingAwakeningGuard&&action!=="resolve_awakening_guard")return out({error:"awakening_guard_pending"},409);
  if(e.pendingAwakeningFlame&&!["confirm_awakening_flame","resolve_yizhi_flame_adjudication"].includes(action))return out({error:"awakening_flame_pending"},409);
  if(e.pendingDayDeath&&!["resolve_awakening_guard","confirm_awakening_flame"].includes(action))return out({error:"awakening_resolution_pending"},409);
  if(action==="resume_yizhi_legacy_death"){
   if(status!=="in_game"||!e.pendingYizhiLegacyDeath)return out({error:"yizhi_death_not_pending"},409);
   result={...result,yizhiDeathResumed:true};
  }else if(action==="resolve_effect_card_approval"){
   const requestId=String(b.requestId||"");
   if(typeof b.allowEffect!=="boolean"||!requestId)return out({error:"invalid_effect_card_decision"},400);
   if(status!=="in_game"||phase!=="opening"||e.paused||Date.now()>=Number(e.openingOperationsDeadline||0))return out({error:"opening_operations_closed"},409);
   const pending=Array.isArray(e.pendingEffectCardApprovals)?e.pendingEffectCardApprovals:[];
   const request=pending.find((x:any)=>x.requestId===requestId);
   if(!request)return out({error:"effect_card_request_not_found"},404);
   const source=dbps.find((p:any)=>p.id===request.playerId);
   if(!source)return out({error:"effect_card_player_not_found"},404);
   e.pendingEffectCardApprovals=pending.filter((x:any)=>x.requestId!==requestId);
   approvalRequest={...request,requestId,requestedAllow:!!b.allowEffect,privateStateBase:structuredClone(source.private_state||{})};
   result={...result,approvalResolved:true};
  }else if(action==="resolve_awakening_guard"){
   if(status!=="in_game"||!e.pendingAwakeningGuard)return out({error:"awakening_guard_not_pending"},409);
   const requestId=String(b.requestId||""),decision=String(b.decision||"");
   if(!requestId||requestId!==e.pendingAwakeningGuard.requestId)return out({error:"awakening_guard_request_mismatch"},409);
   if(!["success","failure"].includes(decision))return out({error:"invalid_awakening_guard_decision"},400);
   const pending=e.pendingAwakeningGuard;
   e.awakeningGuardResolutions={...(e.awakeningGuardResolutions||{}),[String(pending.targetPlayerId)]:{requestId,decision,guardianPlayerId:pending.guardianPlayerId,guardianSeat:pending.guardianSeat,targetPlayerId:pending.targetPlayerId,targetSeat:pending.targetSeat,reason:pending.reason,source:pending.source,round:Number(e.round||1),decidedAt:new Date().toISOString()}};
   e.awakeningGuards=(Array.isArray(e.awakeningGuards)?e.awakeningGuards:[]).map((g:any)=>String(g.guardianPlayerId)===String(pending.guardianPlayerId)&&String(g.targetPlayerId)===String(pending.targetPlayerId)?{...g,used:true,triggered:true,lastDecision:decision,lastDecidedAt:new Date().toISOString()}:g);
   e.pendingAwakeningGuard=null;
   hostEvent("awakening_guard_decision_saved",{requestId,decision,guardianSeat:pending.guardianSeat,targetSeat:pending.targetSeat});
   result={...result,decisionSaved:true,requestId,decision};
  }else if(action==="resolve_yizhi_flame_adjudication"){
   const pending=e.pendingAwakeningFlame;
   const requestId=String(b.requestId||""),decision=String(b.decision||"");
   if(status!=="in_game"||!pending||pending.adjudicationType!=="yizhi_flame"||pending.source!=="effect_card")return out({error:"yizhi_flame_adjudication_not_pending"},409);
   if(!requestId||requestId!==pending.requestId)return out({error:"awakening_flame_request_mismatch"},409);
   if(!["flame_keep_card","flame_consume_card","legacy_only"].includes(decision))return out({error:"invalid_yizhi_flame_decision"},400);
   const playerRow=players.find((x:any)=>String(x.id)===String(pending.playerId));
   const player=(e.players||[]).find((x:any)=>String(x.id)===String(pending.playerId));
   if(!playerRow||!player)return out({error:"effect_card_player_not_found"},404);
   const privateState=structuredClone(playerRow.private_state||{});
   const cards=Array.isArray(privateState.effectCards)?privateState.effectCards:[];
   const card=cards.find((x:any)=>String(x.id)===String(pending.cardId));
   if(!card)return out({error:"effect_card_not_owned"},409);
   const consume=decision!=="flame_keep_card";
   const sourceRole=String(pending.sourceRole||player.role||"");
   const sourceFaction=String(pending.sourceFaction||(isWolfFactionMember(player)?"wolf":"good"));
   const sourceFactionAlias=String(pending.sourceFactionAlias||player.factionAlias||"");
   if(consume&&Number(privateState.effectCardsUsed||0)>=2)return out({error:"effect_card_game_limit_reached"},409);
   const target=players.find((x:any)=>String(x.id)===String(pending.targetPlayerId)&&x.is_alive!==false);
   if(consume&&!target)return out({error:"legacy_target_not_alive"},409);
   const pendingLegacy=Array.isArray(e.pendingLegacy)?e.pendingLegacy.slice():[];
   if(consume&&pendingLegacy.some((item:any)=>String(item.sourcePlayerId)===String(player.id)||String(item.targetPlayerId)===String(target.id)))return out({error:"legacy_already_pending"},409);
   if(consume){
    const nextCards=cards.filter((x:any)=>String(x.id)!==String(pending.cardId));
    const usedCards=Array.isArray(privateState.usedEffectCards)?privateState.usedEffectCards.slice():[];
    usedCards.push({...card,usedCount:1,usedAt:new Date().toISOString(),usedUsageId:pending.usageId,targetSeat:target.seat,targetName:target.display_name||target.name});
    privateState.effectCards=nextCards;privateState.usedEffectCards=usedCards;privateState.effectCardsUsed=Number(privateState.effectCardsUsed||0)+1;
    e.pendingLegacy=[...pendingLegacy,{sourcePlayerId:player.id,sourceSeat:player.seat,sourceName:player.name,sourceRole,sourceFaction,sourceFactionAlias,targetPlayerId:target.id,targetSeat:target.seat,targetName:target.display_name||target.name,createdRound:Number(pending.round||e.round||1),createdAt:new Date().toISOString(),status:"pending_next_night"}];
    player.effectCards=nextCards;player.privateState=privateState;player.effectCardsUsed=Number(privateState.effectCardsUsed||0);
    if(decision==="legacy_only"){
     e.pendingYizhiLegacyDeath={requestId,playerId:player.id,reason:"使用遗志",round:Number(pending.round||e.round||1),createdAt:new Date().toISOString()};
    }
    playerRow.private_state=privateState;
    updates.push({player_id:player.id,is_alive:true,private_state:privateState});
    yizhiSpecialUsage={playerId:player.id,usageId:pending.usageId};
    hostEvent("effect_card_used",{usageId:pending.usageId,cardId:pending.cardId,cardName:pending.cardName||"遗志",cardCode:"YIZHI",playerId:player.id,playerSeat:player.seat,playerName:player.name,effect:"legacy_pending",targetPlayerId:target.id,targetSeat:target.seat,targetName:target.display_name||target.name,sourceRole,sourceRoleName:NAMES[sourceRole],outcome:"success",activation:"next_night",adjudicationDecision:decision});
    events.push({audience:"player_private",recipient_player_id:player.id,event_type:"effect_card_executed",payload:{usageId:pending.usageId,cardId:pending.cardId,cardName:pending.cardName||"遗志",effect:"legacy_pending",targetSeat:target.seat,targetName:target.display_name||target.name,sourceRole,activation:"next_night",message:"legacy_queued"}});
   }
   const confirmedAt=new Date().toISOString();
   e.awakeningFlameUsed={...(e.awakeningFlameUsed||{}),[String(player.id)]:true};
   const grace=decision!=="legacy_only"&&flameV2(e)?registerFlameGrace(e,player,"effect_card",pending.reason,requestId,pending.phase||e.phase):null;
   const resolution={...(grace||{}),requestId,playerId:player.id,playerSeat:player.seat,playerName:player.name,reason:pending.reason,source:"effect_card",phase:pending.phase||"effect_card",round:Number(pending.round||e.round||1),confirmed:true,confirmedAt,applied:decision!=="legacy_only",adjudicationDecision:decision};
   if(grace)events.push({audience:"player_private",recipient_player_id:player.id,event_type:"awakening_flame_triggered",payload:{requestId,round:grace.round,expiryRound:grace.expiryRound,expiryPhase:grace.expiryPhase,message:"烈焰重生已触发"}});
   e.awakeningFlameResolutions={...(e.awakeningFlameResolutions||{}),[String(player.id)]:resolution};
   e.awakeningFlameHistory=[...(Array.isArray(e.awakeningFlameHistory)?e.awakeningFlameHistory:[]),{...resolution,cardName:pending.cardName||null}].slice(-30);
   hostEvent("awakening_flame_rebirth_confirmed",{...resolution,cardName:pending.cardName||null,used:true});
   e.pendingAwakeningFlame=null;hs.pendingAwakeningFlame=null;
   hostEvent("yizhi_flame_adjudication_saved",{requestId,playerId:player.id,playerSeat:player.seat,decision,cardConsumed:consume,playerEliminated:decision==="legacy_only",targetSeat:pending.targetSeat});
   result={...result,yizhiFlameAdjudicated:true,decision,cardConsumed:consume,playerEliminated:decision==="legacy_only",playerSeat:player.seat};
  }else if(action==="confirm_awakening_flame"){
   const pending=e.pendingAwakeningFlame;
   const requestId=String(b.requestId||"");
   if(status!=="in_game"||!pending)return out({error:"awakening_flame_not_pending"},409);
   if(!requestId||requestId!==pending.requestId)return out({error:"awakening_flame_request_mismatch"},409);
   const player=(e.players||[]).find((p:any)=>String(p.id)===String(pending.playerId));
   const flameChoice=player?.awakeningSkillChoices?.["AW-006"]||player?.privateState?.awakeningSkillChoices?.["AW-006"]||{};
   if(!player||flameChoice.enabled!==true||e.awakeningFlameUsed?.[String(player.id)]===true)return out({error:"awakening_flame_not_eligible"},409);
   const confirmedAt=new Date().toISOString();
   e.awakeningFlameUsed={...(e.awakeningFlameUsed||{}),[String(player.id)]:true};
   const resolution={requestId,playerId:player.id,playerSeat:player.seat,playerName:player.name,reason:pending.reason,source:pending.source,phase:pending.phase||pending.source,round:Number(pending.round||e.round||1),confirmed:true,confirmedAt,applied:false};
   e.awakeningFlameResolutions={...(e.awakeningFlameResolutions||{}),[String(player.id)]:resolution};
   e.awakeningFlameHistory=[...(Array.isArray(e.awakeningFlameHistory)?e.awakeningFlameHistory:[]),{...resolution,cardName:pending.cardName||null}].slice(-30);
   e.pendingAwakeningFlame=null;
   hostEvent("awakening_flame_rebirth_confirmed",{...resolution,cardName:pending.cardName||null,used:true});
   result={...result,flameRebirthConfirmed:true,playerSeat:player.seat,source:pending.source,used:true};
  }else if(action==="set_screen_presentation"){
   if(b.presetId!==undefined){
    const presetId=String(b.presetId||"");if(presetId.length>100)return out({error:"invalid_screen_preset_id"},400);
    const layout=String(b.layout||"");if(!["cards","circle","sides"].includes(layout))return out({error:"invalid_screen_layout"},400);
    const backgroundMode=String(b.backgroundMode||"");if(!["unified","daynight"].includes(backgroundMode))return out({error:"invalid_screen_background_mode"},400);
    hs.activeScreenPresetId=presetId;hs.screenLayout=layout;hs.screenBackgroundMode=backgroundMode;
    screenEvent("screen_preset_updated",{presetId,layout,backgroundMode});
   }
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
   hostEvent("screen_presentation_updated",{mode:hs.screenControlMode,scene:hs.manualScreenScene||hs.screenScene,presetId:hs.activeScreenPresetId||"",layout:hs.screenLayout||"cards",backgroundMode:hs.screenBackgroundMode||"unified"});
  }else if(action==="pause_game"){
   if(status!=="in_game"||e.paused)return out({error:"game_not_running"},409);
   const now=Date.now();e.pauseState={pausedAt:now,remaining:{openingOperationsDeadline:e.openingOperationsDeadline?Math.max(0,Number(e.openingOperationsDeadline)-now):null,wolfTurnDeadline:e.wolfTurnDeadline?Math.max(0,Number(e.wolfTurnDeadline)-now):null,roleTurnDeadline:e.roleTurnDeadline?Math.max(0,Number(e.roleTurnDeadline)-now):null,wolfRunoffDeadline:e.wolfRunoffDeadline?Math.max(0,Number(e.wolfRunoffDeadline)-now):null,roleIntroDeadline:e.roleIntroDeadline?Math.max(0,Number(e.roleIntroDeadline)-now):null}};e.paused=true;hostEvent("game_paused",{pausedAt:now});
  }else if(action==="resume_game"){
   if(!e.paused||!e.pauseState)return out({error:"game_not_paused"},409);
   const now=Date.now(),rem=e.pauseState.remaining||{};for(const [key,val] of Object.entries({openingOperationsDeadline:rem.openingOperationsDeadline,wolfTurnDeadline:rem.wolfTurnDeadline,roleTurnDeadline:rem.roleTurnDeadline,wolfRunoffDeadline:rem.wolfRunoffDeadline,roleIntroDeadline:rem.roleIntroDeadline}))e[key]=val===null||val===undefined?null:now+Number(val);e.paused=false;e.pauseState=null;hostEvent("game_resumed",{resumedAt:now});
  }else if(action==="end_game"){
   if(status==="waiting"){const {error:chatClearError}=await db.from("ww_wolf_chat").delete().eq("room_id",r.id);if(chatClearError)throw chatClearError;}
   status="waiting";phase="waiting";e.status=status;e.phase=phase;e.paused=false;e.pauseState=null;e.openingOperationsDeadline=null;e.openingOperationsCompleted=false;e.pendingEffectCardApprovals=[];e.awakeningGuards=[];e.awakeningGuardResolutions={};e.pendingAwakeningGuard=null;e.pendingDayDeath=null;e.pendingAwakeningFlame=null;e.awakeningFlameUsed={};e.awakeningFlameResolutions={};e.players=(e.players||[]).map((p:any)=>({...p,role:null,alive:true,used:{save:false,poison:false},privateResult:null,lastWords:null}));e.actions=[];e.nightActionCounts={seer:0,wolf:0,witch:0};e.publicEvents=["本局已结束，等待下一局"];e.pendingHunters=[];e.nightQueue=[];e.nightStep=-1;e.activeRole=null;e.pendingRole=null;e.roleIntroDeadline=null;e.roleTurnDeadline=null;e.wolfTurnDeadline=null;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfVoteFinalType=null;e.nightComplete=false;e.round=0;e.runoffCandidates=[];updates=players.map((p:any)=>({player_id:p.id,role:null,is_alive:true,private_state:{isTestBot:!!p.private_state?.isTestBot,testBotToken:p.private_state?.testBotToken||null,avatar:p.private_state?.avatar||null,used:{save:false,poison:false},privateResult:null,lastWords:null}}));hostEvent("game_ended_to_lobby",{});
  }else if(e.paused&&["set_night_role","reset_night","next_night_role"].includes(action)){
   return out({error:"game_paused"},409);
  }else if(action==="replace_player"){
   const seat=Number(b.seat),newName=String(b.name||"").trim();
   if(!Number.isInteger(seat)||seat<1)return out({error:"invalid_seat"},400);
   if(!newName||[...newName].length>16)return out({error:"invalid_player_name"},400);
   const target=players.find((x:any)=>x.seat===seat);
   if(!target)return out({error:"player_not_found"},404);
   if(players.some((x:any)=>x.id!==target.id&&x.display_name===newName))return out({error:"player_name_taken"},409);
   const recoveryCode=[...crypto.getRandomValues(new Uint8Array(8))].map(x=>x.toString(16).padStart(2,"0")).join("");
   const recoveryHash=await hash(recoveryCode),expiresAt=new Date(Date.now()+10*60*1000).toISOString();
   const invalidatedToken=[...crypto.getRandomValues(new Uint8Array(32))].map(x=>x.toString(16).padStart(2,"0")).join("");
   const {avatar:_oldAvatar,...previousPrivateState}=target.private_state||{};const privateState={...previousPrivateState,avatar:null,recoveryHash,recoveryExpiresAt:expiresAt};
   const updatedPlayers=players.map((x:any)=>x.id===target.id?{...x,display_name:newName,private_state:privateState}:x);
   const updatedEnginePlayers=(e.players||[]).map((x:any)=>x.id===target.id?{...x,name:newName}:x);
   e.players=updatedEnginePlayers;
   const publicPlayers=updatedPlayers.map((x:any)=>pub(x));
   const publicState={...(r.public_state||{}),roomCode:code,status,phase,round:e.round||0,maxPlayers:r.max_players,players:publicPlayers,events:(e.publicEvents||[]).slice(-8),winner:status==="ended"?e.winner:null,openingOperationsDeadline:phase==="opening"?(e.openingOperationsDeadline||null):null};
   const hostPlayers=(e.players||[]).map((x:any)=>({...x,roleName:NAMES[x.role]}));
   publicState.dayFlow=e.dayFlow||null;hs.dayFlow=e.dayFlow||null;hs.room=publicState;hs.players=hostPlayers;
   const {data:v,error:replaceError}=await db.rpc("ww_replace_player",{p_room_id:r.id,p_expected_version:r.version,p_player_id:target.id,p_display_name:newName,p_token_hash:await hash(invalidatedToken),p_private_state:privateState,p_engine_state:e,p_public_state:publicState,p_host_state:hs});
   if(replaceError){if(replaceError.code==="40001")return out({error:"state_conflict_retry"},409);throw replaceError;}
   return out({ok:true,replaced:true,seat,name:newName,recoveryCode,expiresAt,expiresInSeconds:600,version:v,phase});
  }else if(action==="issue_recovery_code"){
   const seat=Number(b.seat),p=players.find((x:any)=>x.seat===seat);
   if(!Number.isInteger(seat)||!p)return out({error:"player_not_found"},404);
   const recoveryCode=[...crypto.getRandomValues(new Uint8Array(8))].map(x=>x.toString(16).padStart(2,"0")).join(""),recoveryHash=await hash(recoveryCode),expiresAt=new Date(Date.now()+10*60*1000).toISOString();
   const privateState={...(p.private_state||{}),recoveryHash,recoveryExpiresAt:expiresAt};
   const {error:updateError}=await db.from("ww_players").update({private_state:privateState,updated_at:new Date().toISOString()}).eq("id",p.id).eq("room_id",r.id);
   if(updateError)throw updateError;
   return out({ok:true,seat,name:p.display_name,recoveryCode,expiresAt,expiresInSeconds:600});
  }else if(action==="start_day_flow"){
   if(phase!=="day")return out({error:"not_day_phase"},409);
   if(e.dayFlow&&["speech","discussion","voting"].includes(e.dayFlow.stage))return out({error:"day_flow_already_started"},409);
   const allAlive=players.filter((p:any)=>alive(p)).sort((a:any,b:any)=>a.seat-b.seat);
   if(!allAlive.length)return out({error:"no_alive_players"},409);
   const skippedBots=e.testModeEnabled===true?allAlive.filter((p:any)=>p.isBot):[];
   const speakerSeats=allAlive.filter((p:any)=>!skippedBots.some((bot:any)=>bot.id===p.id)).map((p:any)=>p.seat);
   const now=Date.now();
   e.dayFlow={stage:speakerSeats.length?"speech":"speech_complete",speakerSeats,index:0,currentSeat:speakerSeats[0]??null,deadline:speakerSeats.length?now+timingMs(e,"speech"):0,startedAt:now,speakerDuration:timingMs(e,"speech")};
   hs.daySpeakerMessage=speakerSeats.length?"天亮了，按号码顺序依次发言":"测试人机已自动略过发言，等待主持人开始讨论";
   if(speakerSeats.length)screenEvent("day_flow_started",{stage:"speech",seat:speakerSeats[0],deadline:e.dayFlow.deadline,round:e.round||0});
   else screenEvent("day_speech_complete",{stage:"speech_complete",round:e.round||0});
   if(skippedBots.length)hostEvent("test_bot_speech_skipped",{seats:skippedBots.map((p:any)=>p.seat)});
   hostEvent("day_flow_started",{stage:e.dayFlow.stage,speakerSeats,skippedBotSeats:skippedBots.map((p:any)=>p.seat)});
  }else if(action==="next_day_speaker"){
   const flow=e.dayFlow;
   if(phase!=="day"||!flow||flow.stage!=="speech")return out({error:"speech_not_active"},409);
   const seats=(flow.speakerSeats||[]).filter((seat:number)=>players.some((p:any)=>p.seat===seat&&alive(p)&&!(e.testModeEnabled===true&&players.find((x:any)=>x.seat===seat)?.isBot)));
   let index=Number(flow.index||0)+1;
   while(index<seats.length&&!players.some((p:any)=>p.seat===seats[index]&&alive(p)))index++;
   flow.speakerSeats=seats;flow.index=index;
   if(index>=seats.length){flow.currentSeat=null;flow.stage="speech_complete";flow.deadline=0;
    screenEvent("day_speech_complete",{stage:"speech_complete",round:e.round||0});hostEvent("day_speech_complete",{stage:"speech_complete"});
   }else{flow.currentSeat=seats[index];flow.deadline=Date.now()+timingMs(e,"speech");flow.speakerDuration=timingMs(e,"speech");
    const speaker=players.find((p:any)=>p.seat===flow.currentSeat&&alive(p));
    hs.daySpeakerMessage=`请 ${speaker?.seat}号玩家 ${speaker?.name} 开始发言`;
    screenEvent("day_speaker_selected",{seat:speaker?.seat,name:speaker?.name,message:hs.daySpeakerMessage,phase,round:e.round||0});
    hostEvent("day_speaker_selected",{seat:speaker?.seat,name:speaker?.name,index,total:seats.length});
   }
  }else if(action==="start_day_discussion"){
   const flow=e.dayFlow;
   if(phase!=="day"||!flow||!["speech","speech_complete"].includes(flow.stage))return out({error:"speech_not_active"},409);
   // Host may force-end individual speeches and start the public discussion timer at any time.
   const now=Date.now();flow.stage="discussion";flow.currentSeat=null;flow.deadline=now+timingMs(e,"discussion");flow.discussionStartedAt=now;
   screenEvent("day_discussion_started",{stage:"discussion",deadline:flow.deadline,round:e.round||0});
   hostEvent("day_discussion_started",{deadline:flow.deadline});
  }else if(action==="start_day_voting"){
   const flow=e.dayFlow;
   if(phase!=="day"||!flow||flow.stage!=="discussion")return out({error:"discussion_not_active"},409);
   flow.stage="voting";flow.deadline=Date.now()+timingMs(e,"vote");e.phase="voting";e.actions=[];e.lastVoteResults=[];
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
    flow.stage="voting";flow.deadline=now+timingMs(e,"vote");phase="voting";e.phase="voting";e.actions=[];e.lastVoteResults=[];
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
  }else if(action==="set_player_assignment_bundle"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   const keepAutoRoleMode=b.keepAutoRoleMode===true;
   if((keepAutoRoleMode&&e.manualRoleMode===true)||(b.expectedRoleMode==="manual"&&e.manualRoleMode!==true)||(b.expectedRoleMode==="auto"&&e.manualRoleMode===true))return out({error:"role_mode_changed"},409);
   const roleIncoming=b.roleAssignments||{},roleNext:Record<string,string>={},cfg:any={villager:0,wolf:0,witch:0,hunter:0,seer:0};
   if(!keepAutoRoleMode){
    for(const p of players){const role=String(roleIncoming[String(p.seat)]||"");if(!ROLES.includes(role))return out({error:"manual_role_missing",seat:p.seat},400);roleNext[String(p.seat)]=role;cfg[role]++;}
    if(Object.keys(roleIncoming).length!==players.length)return out({error:"manual_role_count_mismatch"},400);
   }
   const validSeats=new Set(players.map((p:any)=>String(p.seat)));
   const effectIncoming=b.effectCardAssignments||{},effectNext:Record<string,string[]>={};
   for(const [seat,rawIds] of Object.entries(effectIncoming)){if(!validSeats.has(String(seat)))return out({error:"invalid_player_seat",seat},400);if(!Array.isArray(rawIds))return out({error:"effect_card_ids_must_be_array",seat},400);const ids=rawIds.map((x:any)=>String(x));if(ids.some((x:string)=>!x))return out({error:"invalid_effect_card_ids",seat},400);effectNext[String(seat)]=ids;}
   const allIds=[...new Set(Object.values(effectNext).flat())];
   if(allIds.length){const {data:cards,error:cardsError}=await db.from("acho_effect_cards").select("id,enabled").in("id",allIds);if(cardsError)throw cardsError;const found=new Set((cards||[]).filter((c:any)=>c.enabled===true).map((c:any)=>String(c.id)));const missing=allIds.filter((id:string)=>!found.has(id));if(missing.length)return out({error:"effect_card_missing_or_disabled",cardIds:missing},409);}
   const skillIncoming=b.awakeningSkillAssignments||{},skillNext:Record<string,string[]>={};
   for(const [seat,rawCodes] of Object.entries(skillIncoming)){if(!validSeats.has(String(seat)))return out({error:"invalid_player_seat",seat},400);if(!Array.isArray(rawCodes))return out({error:"awakening_skill_codes_must_be_array",seat},400);const codes=[...new Set(rawCodes.map((x:any)=>String(x).trim().toUpperCase()))];if(codes.some((x:string)=>!/^AW-[0-9]{3}$/.test(x)))return out({error:"invalid_awakening_skill_codes",seat},400);if(codes.length>1)return out({error:"one_awakening_skill_per_player",limit:1,seat},409);skillNext[String(seat)]=codes;}
   const mirrorOwners=Object.entries(skillNext).filter(([,codes])=>codes.includes("AW-001")).map(([seat])=>seat);
   if(mirrorOwners.length>1)return out({error:"awakening_mirror_once_per_game",limit:1,seats:mirrorOwners},409);
   const guardianOwners=Object.entries(skillNext).filter(([,codes])=>codes.includes("AW-004")).map(([seat])=>seat);
   if(guardianOwners.length>1)return out({error:"awakening_guard_once_per_game",message:"守护每局只能分配给一名玩家。",limit:1,seats:guardianOwners},409);
   for(const skillCode of [...new Set((Object.values(skillNext) as any[][]).flat().map(code=>String(code).toUpperCase()))]){const seats=Object.entries(skillNext).filter(([,codes])=>(codes as any[]).some(code=>String(code).toUpperCase()===skillCode)).map(([seat])=>seat);if(seats.length>1)return out({error:skillCode==="AW-001"?"awakening_mirror_once_per_game":skillCode==="AW-003"?"awakening_split_once_per_game":skillCode==="AW-004"?"awakening_guard_once_per_game":"awakening_skill_once_per_game",skillCode,limit:1,seats},409);}
   const allCodes=[...new Set(Object.values(skillNext).flat())];
   if(allCodes.length){const {data:skills,error:skillsError}=await db.from("acho_awakening_skills").select("skill_code,enabled").in("skill_code",allCodes);if(skillsError)throw skillsError;const found=new Set((skills||[]).filter((x:any)=>x.enabled===true).map((x:any)=>String(x.skill_code)));const missing=allCodes.filter((x:string)=>!found.has(x));if(missing.length)return out({error:"awakening_skill_missing_or_disabled",skillCodes:missing},409);}
   const splitIncoming=b.awakeningSplitCardAssignments||{},splitNext:Record<string,string>={};
   for(const [seat,rawId] of Object.entries(splitIncoming)){if(!validSeats.has(String(seat)))return out({error:"invalid_player_seat",seat},400);const id=String(rawId||"").trim();if(!id)continue;if(!(skillNext[String(seat)]||[]).includes("AW-003"))return out({error:"斩击未分配，不能指定分裂卡",seat},409);if(!(effectNext[String(seat)]||[]).includes(id))return out({error:"斩击指定卡必须是该玩家已分配的效果卡",seat},409);splitNext[String(seat)]=id;}
   const slashOwners=Object.entries(skillNext).filter(([,codes])=>codes.includes("AW-003")).map(([seat])=>seat);
   if(slashOwners.length>1)return out({error:"awakening_split_once_per_game",limit:1,seats:slashOwners},409);
   for(const seat of slashOwners){if(!splitNext[seat])return out({error:"斩击必须指定一张已分配的效果卡",seat},409);}
   if(Object.keys(splitNext).length>1)return out({error:"awakening_split_once_per_game",limit:1},409);
   const splitIds=[...new Set(Object.values(splitNext))];
   if(splitIds.length){const {data:cards,error:cardsError}=await db.from("acho_effect_cards").select("id,enabled").in("id",splitIds);if(cardsError)throw cardsError;const found=new Set((cards||[]).filter((c:any)=>c.enabled===true).map((c:any)=>String(c.id)));const missing=splitIds.filter((id:string)=>!found.has(id));if(missing.length)return out({error:"effect_card_missing_or_disabled",cardIds:missing},409);}
   if(!keepAutoRoleMode){e.manualAssignments=roleNext;e.manualRoleMode=true;e.roleConfig=cfg;hostEvent("manual_roles_assigned",{roleConfig:cfg});}
   e.effectCardAssignments=effectNext;e.awakeningSkillAssignments=skillNext;e.awakeningSplitCardAssignments=splitNext;
   if(keepAutoRoleMode)result.roleModePreserved=true;
  }else if(action==="set_manual_roles"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   const assignments=b.assignments||{},next:Record<string,string>={},cfg:any={villager:0,wolf:0,witch:0,hunter:0,seer:0};
   for(const p of players){
    const role=String(assignments[String(p.seat)]||"");
    if(!ROLES.includes(role))return out({error:"manual_role_missing",seat:p.seat},400);
    next[String(p.seat)]=role;cfg[role]++;
   }
   if(Object.keys(assignments).length!==players.length)return out({error:"manual_role_count_mismatch"},400);
   e.manualAssignments=next;e.manualRoleMode=true;e.roleConfig=cfg;
   hostEvent("manual_roles_assigned",{roleConfig:cfg});
  }else if(action==="set_awakening_skill_assignments"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   const incoming=b.assignments||{},next:Record<string,string[]>={};
   const validSeats=new Set(players.map((p:any)=>String(p.seat)));
   for(const [seat,rawCodes] of Object.entries(incoming)){
    if(!validSeats.has(String(seat)))return out({error:"invalid_player_seat",seat},400);
    if(!Array.isArray(rawCodes))return out({error:"awakening_skill_codes_must_be_array",seat},400);
    const codes=[...new Set(rawCodes.map((x:any)=>String(x).trim().toUpperCase()))];
    if(codes.some((x:string)=>!/^AW-[0-9]{3}$/.test(x)))return out({error:"invalid_awakening_skill_codes",seat},400);
    if(codes.length>1)return out({error:"one_awakening_skill_per_player",limit:1,seat},409);
    next[String(seat)]=codes;
   }
   const mirrorOwners=Object.entries(next).filter(([,codes])=>codes.includes("AW-001")).map(([seat])=>seat);
   if(mirrorOwners.length>1)return out({error:"awakening_mirror_once_per_game",limit:1,seats:mirrorOwners},409);
   const guardianOwners=Object.entries(next).filter(([,codes])=>codes.includes("AW-004")).map(([seat])=>seat);
   if(guardianOwners.length>1)return out({error:"awakening_guard_once_per_game",message:"守护每局只能分配给一名玩家。",limit:1,seats:guardianOwners},409);
   for(const skillCode of [...new Set((Object.values(next) as any[][]).flat().map(code=>String(code).toUpperCase()))]){const seats=Object.entries(next).filter(([,codes])=>(codes as any[]).some(code=>String(code).toUpperCase()===skillCode)).map(([seat])=>seat);if(seats.length>1)return out({error:skillCode==="AW-001"?"awakening_mirror_once_per_game":skillCode==="AW-003"?"awakening_split_once_per_game":skillCode==="AW-004"?"awakening_guard_once_per_game":"awakening_skill_once_per_game",skillCode,limit:1,seats},409);}
   const allCodes=[...new Set(Object.values(next).flat())];
   if(allCodes.length){
    const {data:skills,error:skillsError}=await db.from("acho_awakening_skills").select("skill_code,enabled").in("skill_code",allCodes);
    if(skillsError)throw skillsError;
    const found=new Set((skills||[]).filter((x:any)=>x.enabled===true).map((x:any)=>String(x.skill_code)));
    const missing=allCodes.filter((x:string)=>!found.has(x));
    if(missing.length)return out({error:"awakening_skill_missing_or_disabled",skillCodes:missing},409);
   }
   e.awakeningSkillAssignments=next;
   // Assignment configuration is stored in engine_state; it is not a host activity-log event.
  }else if(action==="set_awakening_split_card_assignments"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   const incoming=b.assignments||{},next:Record<string,string>={},validSeats=new Set(players.map((p:any)=>String(p.seat)));
   for(const [seat,rawId] of Object.entries(incoming)){
    if(!validSeats.has(String(seat)))return out({error:"invalid_player_seat",seat},400);
    const id=String(rawId||"").trim();if(!id)continue;
    if(!(e.awakeningSkillAssignments?.[String(seat)]||[]).includes("AW-003"))return out({error:"斩击未分配，不能指定分裂卡",seat},409);
    if(!(e.effectCardAssignments?.[String(seat)]||[]).map(String).includes(id))return out({error:"斩击指定卡必须是该玩家已分配的效果卡",seat},409);
    next[String(seat)]=id;
   }
   if(Object.keys(next).length>1)return out({error:"awakening_split_once_per_game",limit:1},409);
   const ids=[...new Set(Object.values(next))];
   if(ids.length){
    const {data:cards,error:cardsError}=await db.from("acho_effect_cards").select("id,enabled").in("id",ids);
    if(cardsError)throw cardsError;
    const found=new Set((cards||[]).filter((c:any)=>c.enabled===true).map((c:any)=>String(c.id)));
    const missing=ids.filter((id:string)=>!found.has(id));
    if(missing.length)return out({error:"effect_card_missing_or_disabled",cardIds:missing},409);
   }
   e.awakeningSplitCardAssignments=next;
   // Split-card configuration is stored in engine_state; it is not a host activity-log event.
  }else if(action==="set_effect_card_assignments"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   const incoming=b.assignments||{},next:Record<string,string[]>={};
   const validSeats=new Set(players.map((p:any)=>String(p.seat)));
   for(const [seat,rawIds] of Object.entries(incoming)){
    if(!validSeats.has(String(seat)))return out({error:"invalid_player_seat",seat},400);
    if(!Array.isArray(rawIds))return out({error:"effect_card_ids_must_be_array",seat},400);
    const ids=rawIds.map((x:any)=>String(x));
    if(ids.some((x:string)=>!x))return out({error:"invalid_effect_card_ids",seat},400);
    next[String(seat)]=ids;
   }
   const allIds=[...new Set(Object.values(next).flat())];
   if(allIds.length){
    const {data:cards,error:cardsError}=await db.from("acho_effect_cards").select("id,card_code,name,image_url,effect_text,usage_condition,usage_limit,allow_duplicate,enabled").in("id",allIds);
    if(cardsError)throw cardsError;
    const found=new Set((cards||[]).filter((c:any)=>c.enabled===true).map((c:any)=>String(c.id)));
    const missing=allIds.filter((id:string)=>!found.has(id));
    if(missing.length)return out({error:"effect_card_missing_or_disabled",cardIds:missing},409);
   }
   e.effectCardAssignments=next;
   // Effect-card assignment configuration is stored in engine_state; it is not a host activity-log event.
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
  }else if(action==="set_test_mode"){
   if(status!=="waiting")return out({error:"test_mode_only_before_game"},409);
   e.testModeEnabled=b.enabled===true;
   hostEvent("test_mode_updated",{enabled:e.testModeEnabled});
  }else if(action==="add_test_bot"){
   if(status!=="waiting")return out({error:"bots_only_before_game"},409);
   const name=String(b.name||"").trim();
   if(!name||[...name].length>16)return out({error:"invalid_player_name"},400);
   if(players.length>=r.max_players)return out({error:"room_full"},409);
   if(players.some((p:any)=>p.display_name===name))return out({error:"player_name_taken"},409);
   const used=new Set(players.map((p:any)=>Number(p.seat))),locked=new Set<number>(e.lockedSeats);
   const seat=firstFreeSeat(used,locked,r.max_players);
   if(!seat)return out({error:"no_available_seat"},409);
   e.roleConfig=e.roleConfig||roleConfigFor(players.length);const special=Number(e.roleConfig.wolf||0)+Number(e.roleConfig.witch||0)+Number(e.roleConfig.hunter||0)+Number(e.roleConfig.seer||0);
   const hiddenToken=[...crypto.getRandomValues(new Uint8Array(32))].map(x=>x.toString(16).padStart(2,"0")).join("");
   const privateState={isTestBot:true,testBotToken:hiddenToken,used:{save:false,poison:false},privateResult:null,lastWords:null};
   const {data:bot,error:insertError}=await db.from("ww_players").insert({room_id:r.id,seat,display_name:name,token_hash:await hash(hiddenToken),role:null,is_alive:true,is_online:false,private_state:privateState}).select("id,seat,display_name,is_alive,is_online,role,private_state,token_hash").single();
   if(insertError)throw insertError;
   players.push(bot);players.sort((a:any,b:any)=>a.seat-b.seat);
   e.players=players.map((p:any)=>({id:p.id,seat:p.seat,name:p.display_name,role:p.role,originalRole:p.private_state?.originalRole||p.role,alive:alive(p),online:p.is_online,isBot:!!p.private_state?.isTestBot,used:p.private_state?.used||{save:false,poison:false},privateResult:p.private_state?.privateResult||null,lastWords:p.private_state?.lastWords||null}));
   e.roleConfig.villager=Math.max(0,players.length-special);
   // 新增人机不重置真人玩家的手动职业分配；手动模式下人机默认平民。
   if(e.manualRoleMode===true){e.manualAssignments=e.manualAssignments||{};e.manualAssignments[String(seat)]="villager";}
   hostEvent("test_bot_added",{seat,name});
  }else if(action==="remove_test_bot"){
   if(status!=="waiting")return out({error:"bots_only_before_game"},409);
   const seat=Number(b.seat),bot=players.find((p:any)=>p.seat===seat&&p.private_state?.isTestBot);
   if(!bot)return out({error:"test_bot_not_found"},404);
   // Atomic DB routine owns deletion, compaction, stale-reference cleanup, role counts,
   // host event logging, and the single room-version increment. Do not commit stale state again.
   const {error:compactError}=await db.rpc("ww_kick_and_compact_players",{p_room_id:r.id,p_player_id:bot.id});
   if(compactError){
    const message=String(compactError.message||"");
    if(message.includes("BOTS_ONLY_BEFORE_GAME"))return out({error:"bots_only_before_game"},409);
    if(message.includes("TEST_BOT_NOT_FOUND")||message.includes("PLAYER_NOT_FOUND"))return out({error:"test_bot_not_found"},404);
    throw compactError;
   }
   const {data:updatedRoom,error:versionError}=await db.from("ww_rooms").select("version").eq("id",r.id).single();
   if(versionError)throw versionError;
   return out({ok:true,removed:true,seat,name:bot.display_name,playersRenumbered:true,version:updatedRoom.version});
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
   if(z){const {error:swapError}=await db.rpc("ww_swap_player_seats",{p_room_id:r.id,p_player_a:a.id,p_player_b:z.id,p_to_a:to,p_to_b:from});if(swapError)throw swapError;z.seat=from;a.seat=to;}else{const {error:e1}=await db.from("ww_players").update({seat:to}).eq("id",a.id).eq("room_id",r.id);if(e1)throw e1;a.seat=to;}
   const mapped:Record<string,string>={};for(const [seat,role] of Object.entries(e.manualAssignments||{})){const n=Number(seat)===from?to:Number(seat)===to?from:Number(seat);mapped[String(n)]=String(role);}e.manualAssignments=mapped;const mappedCards:Record<string,string[]>={};for(const [seat,ids] of Object.entries(e.effectCardAssignments||{})){const n=Number(seat)===from?to:Number(seat)===to?from:Number(seat);mappedCards[String(n)]=ids as string[];}e.effectCardAssignments=mappedCards;const mappedSplit:Record<string,string>={};for(const [seat,id] of Object.entries(e.awakeningSplitCardAssignments||{})){const n=Number(seat)===from?to:Number(seat)===to?from:Number(seat);mappedSplit[String(n)]=String(id);}e.awakeningSplitCardAssignments=mappedSplit;const mappedAwakening:Record<string,string[]>={};for(const [seat,codes] of Object.entries(e.awakeningSkillAssignments||{})){const n=Number(seat)===from?to:Number(seat)===to?from:Number(seat);mappedAwakening[String(n)]=codes as string[];}e.awakeningSkillAssignments=mappedAwakening;e.players=players.map((x:any)=>({id:x.id,seat:x.seat,name:x.display_name,role:x.role,alive:alive(x),online:x.is_online,isBot:!!x.private_state?.isTestBot,used:x.private_state?.used||{save:false,poison:false},privateResult:x.private_state?.privateResult||null,lastWords:x.private_state?.lastWords||null}));hostEvent("player_seats_swapped",{fromSeat:from,toSeat:to});
  }else if(action==="kick_player"){
   if(status!=="waiting")return out({error:"kick_only_before_game"},409);
   const seat=Number(b.seat),p=players.find((x:any)=>x.seat===seat);if(!p)return out({error:"player_not_found"},404);
   const {error:compactError}=await db.rpc("ww_kick_and_compact_players",{p_room_id:r.id,p_player_id:p.id});
   if(compactError)throw compactError;
   // The RPC atomically deletes the player, compacts seats, scrubs room state and increments version.
   // Return immediately so the generic commit path cannot reuse the stale pre-RPC room version.
   const {data:updatedRoom,error:versionError}=await db.from("ww_rooms").select("version").eq("id",r.id).single();
   if(versionError)throw versionError;
   return out({ok:true,kicked:true,seat,name:p.display_name,playersRenumbered:true,version:updatedRoom.version});
  }else if(action==="set_flow_modes"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   const nightMode=String(b.nightMode||"auto"),dayMode=String(b.dayMode||"auto");
   if(!["auto","manual"].includes(nightMode)||!["auto","manual"].includes(dayMode))return out({error:"invalid_flow_mode"},400);
   e.nightMode=nightMode;e.dayMode=dayMode;hostEvent("flow_modes_updated",{nightMode,dayMode});
  }else if(action==="finish_opening_operations"){
   // 倒计时到期后由主持端轮询触发；统一通过服务端身份调用玩家端权威结算，不依赖任何玩家在线。
   if(status!=="in_game"||phase!=="opening")return out({ok:true,alreadyFinished:true,phase});
   if(e.paused)return out({error:"game_paused"},409);
   const force=b.force===true;
   if(Date.now()<Number(e.openingOperationsDeadline||0)&&!force)return out({error:"opening_operations_not_expired"},409);
   const playerUrl=String(Deno.env.get("SUPABASE_URL")||"")+"/functions/v1/acho-werewolf-player";
   const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
   const response=await fetch(playerUrl,{method:"POST",headers:{"Content-Type":"application/json","apikey":serviceKey,"Authorization":"Bearer "+serviceKey},body:JSON.stringify({roomCode:code,action:"finish_opening_operations",force:true})});
   const payload=await response.json().catch(()=>({error:"invalid_player_response"}));
   if(!response.ok)return out({error:payload.error||"opening_settlement_failed",manualForce:force},response.status);
   return out({ok:true,manualForce:force,automatic:!force,settlement:payload,phase:payload.phase||"opening",version:payload.version||null});
  }else if(action==="start_game"){
   if(status!=="waiting")return out({error:"game_already_started"},409);
   if(players.length<4||players.length>r.max_players)return out({error:"invalid_player_count"},409);
   const cfg=e.roleConfig||{};if(ROLES.reduce((n,k)=>n+Number(cfg[k]||0),0)!==players.length)return out({error:"role_count_must_match_players"},409);
   if(!Number(cfg.wolf))return out({error:"at_least_one_wolf_required"},400);
   if(e.rules.victoryMode==="edge"&&(!(cfg.villager>0)||!(cfg.seer+cfg.witch+cfg.hunter>0)))return out({error:"edge_mode_requires_villager_and_god_role"},400);
   const bag:string[]=[];for(const role of ROLES)for(let i=0;i<Number(cfg[role]||0);i++)bag.push(role);
   for(let i=bag.length-1;i>0;i--){const j=crypto.getRandomValues(new Uint32Array(1))[0]%(i+1);[bag[i],bag[j]]=[bag[j],bag[i]];}
   if(e.manualRoleMode&&players.some((p:any)=>!ROLES.includes(e.manualAssignments?.[String(p.seat)])))return out({error:"manual_role_missing"},409);
   const effectAssignments=e.effectCardAssignments||{},skillAssignments=e.awakeningSkillAssignments||{},splitAssignments=e.awakeningSplitCardAssignments||{};
   const assignedCardIds=[...new Set(Object.values(effectAssignments).flat().map((id:any)=>String(id)))];
   for(const skillCode of [...new Set((Object.values(skillAssignments) as any[][]).flat().map(code=>String(code).toUpperCase()))]){const seats=Object.entries(skillAssignments).filter(([,codes])=>(codes as any[]).some(code=>String(code).toUpperCase()===skillCode)).map(([seat])=>seat);if(seats.length>1)return out({error:skillCode==="AW-001"?"awakening_mirror_once_per_game":skillCode==="AW-003"?"awakening_split_once_per_game":skillCode==="AW-004"?"awakening_guard_once_per_game":"awakening_skill_once_per_game",skillCode,limit:1,seats},409);}
   const assignedSkillCodes=[...new Set(Object.values(skillAssignments).flat().map((code:any)=>String(code).toUpperCase()))];
   const [cardResult,skillResult]=await Promise.all([
    assignedCardIds.length?db.from("acho_effect_cards").select("id,card_code,name,image_url,effect_text,usage_condition,usage_limit,allow_duplicate,enabled").in("id",assignedCardIds):Promise.resolve({data:[],error:null}),
    assignedSkillCodes.length?db.from("acho_awakening_skills").select("id,skill_code,name,description,image_url,rules_json,enabled,sort_order").in("skill_code",assignedSkillCodes):Promise.resolve({data:[],error:null})
   ]);
   if(cardResult.error)throw cardResult.error;if(skillResult.error)throw skillResult.error;
   const cardById=new Map((cardResult.data||[]).filter((c:any)=>c.enabled===true).map((c:any)=>[String(c.id),c]));
   const skillByCode=new Map((skillResult.data||[]).filter((x:any)=>x.enabled===true).map((x:any)=>[String(x.skill_code),x]));
   const missingCards=assignedCardIds.filter((id:string)=>!cardById.has(id)),missingSkills=assignedSkillCodes.filter((code:string)=>!skillByCode.has(code));
   if(missingCards.length)return out({error:"effect_card_missing_or_disabled",cardIds:missingCards},409);
   if(missingSkills.length)return out({error:"awakening_skill_missing_or_disabled",skillCodes:missingSkills},409);
   const slashSeats=Object.entries(skillAssignments).filter(([,codes])=>(codes as any[]).includes("AW-003")).map(([seat])=>seat);
   if(slashSeats.length>1)return out({error:"awakening_split_once_per_game",limit:1,seats:slashSeats},409);
   for(const seat of slashSeats){const splitId=String(splitAssignments[seat]||"");if(!splitId||!(effectAssignments[seat]||[]).map(String).includes(splitId))return out({error:"斩击必须指定一张该玩家已分配的效果卡",seat},409);}
   const ep=players.map((p:any,i:number)=>{
    const seat=String(p.seat);
    const effectCards=(effectAssignments[seat]||[]).map((id:any)=>{const c=cardById.get(String(id));return {id:c.id,cardCode:c.card_code,name:c.name,imageUrl:c.image_url||null,effectText:c.effect_text||"",usageCondition:c.usage_condition||"",usageLimit:Number(c.usage_limit||1),allowDuplicate:c.allow_duplicate===true};});
    const role=e.manualRoleMode?e.manualAssignments[seat]:bag[i];
    const awakeningSkills=(skillAssignments[seat]||[]).map((code:any)=>{const x=skillByCode.get(String(code));return {id:x.id,code:x.skill_code,skill_code:x.skill_code,name:x.name,description:x.description||"",imageUrl:x.image_url||null,rulesJson:x.rules_json||{}};});
    const awakeningSplitCardId=String(splitAssignments[seat]||"")||null;
    return {id:p.id,seat:p.seat,name:p.display_name,role,originalRole:role,awakeningBaseRole:role,alive:true,online:p.is_online,isBot:!!p.private_state?.isTestBot,used:{save:false,poison:false},privateResult:null,lastWords:null,faction:role==="wolf"?"wolf":"good",factionAlias:null,effectCards,effectCardsUsed:0,awakeningSkills,awakeningSplitCardId,awakeningSkillChoices:{}};
   });
   e.nightMode=e.nightMode||"auto";e.dayMode=e.dayMode||"auto";
   e.players=ep;e.dayFlow=null;delete e.awakeningSilence;e.awakeningSilences=[];e.awakeningGuards=[];e.awakeningGuardResolutions={};e.pendingAwakeningGuard=null;e.pendingDayDeath=null;e.pendingAwakeningFlame=null;e.awakeningFlameUsed={};e.awakeningFlameResolutions={};e.awakeningFlameHistory=[];e.awakeningFlameRuleVersion=2;e.awakeningFlameGrace={};delete e.awakeningFlameDayBoundary;delete e.pendingNightFlameProtectedTargets;e.awakeningSlashUsed=false;e.gameStartedAt=Date.now();e.status="in_game";e.phase="opening";e.timingSettings=timingSnapshot(e);e.openingOperationsDeadline=Date.now()+timingMs(e,"opening");e.openingOperationsCompleted=false;e.pendingEffectCardApprovals=[];e.paused=false;e.pauseState=null;e.round=1;hs.screenScene="lobby";hs.screenTitle="第一夜";hs.screenMessage="第一夜即将开始。";hs.daySpeakerMessage="";e.actions=[];e.actionLog=[];e.seerHistory=[];e.witchHistory=[];e.wolfSelectionHistory=[];e.hunterHistory=[];e.lastNight=null;e.nightHistory=[];e.dayVoteHistory=[];e.lastVoteResults=[];e.publicEvents=["第一夜降临"];e.pendingHunters=[];e.runoffCandidates=[];e.winner=null;e.winReason=null;
   e.nightQueue=["wolf","witch","seer"].filter(role=>ep.some((p:any)=>p.alive&&p.role===role));e.nightStep=-1;e.activeRole=null;e.wolfTurnDeadline=null;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfVoteFinalType=null;e.nightComplete=e.nightQueue.length===0;
   status="in_game";phase="opening";
   updates=ep.map((p:any)=>({player_id:p.id,role:p.role,is_alive:true,private_state:{...(players.find((x:any)=>x.id===p.id)?.private_state||{}),isTestBot:!!p.isBot,testBotToken:players.find((x:any)=>x.id===p.id)?.private_state?.testBotToken||null,avatar:players.find((x:any)=>x.id===p.id)?.private_state?.avatar||null,customAvatar:players.find((x:any)=>x.id===p.id)?.private_state?.customAvatar||null,used:p.used,privateResult:null,lastWords:null,originalRole:p.role,awakeningBaseRole:p.role,faction:p.faction,factionAlias:null,effectCards:p.effectCards,effectCardsUsed:0,effectCardUsageIds:[],awakeningSkills:p.awakeningSkills,awakeningSplitCardId:p.awakeningSplitCardId||null,awakeningSkillChoices:{},effectCardChoices:{}}}));
   events.push(...privateRoleEvents(ep));events.push(...ep.map((p:any)=>({audience:"player_private",recipient_player_id:p.id,event_type:"effect_cards_assigned",payload:{effectCards:p.effectCards,effectCardsUsed:0}})));hostEvent("game_started",{phase,round:1,playerCount:players.length});
   // Screen is deliberately not switched here. Only an explicit host action changes the projection.
   result={...result,started:true,playerCount:players.length};
  }else if(action==="activate_test_bot_role"){
   if(r.status!=="in_game"||phase!=="night"||!e.pendingRole||!e.roleIntroDeadline)return out({error:"role_intro_not_active"},409);
   if(Date.now()<Number(e.roleIntroDeadline))return out({error:"role_intro_not_expired"},409);
   if(e.testModeEnabled!==true)return out({error:"test_mode_disabled"},403);
   const bot=players.find((p:any)=>p.private_state?.isTestBot===true&&!!p.private_state?.testBotToken&&p.is_alive!==false);
   if(!bot)return out({error:"test_bot_credential_missing"},409);
   const response=await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/acho-werewolf-player`,{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":`Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`},body:JSON.stringify({roomCode:code,playerToken:bot.private_state.testBotToken,action:"role_intro_timeout"})});
   const payload=await response.json().catch(()=>({error:"invalid_player_response"}));
   if(!response.ok)return out({error:payload.error||"test_bot_role_activation_failed"},response.status);
   return out({ok:true,activated:true,activeRole:payload.activeRole||e.pendingRole,botActions:payload.testBotActions||[],version:payload.version});
  }else if(action==="advance_test_bot_role_timeout"){
   if(r.status!=="in_game"||phase!=="night"||!e.activeRole)return out({error:"test_bot_role_not_active"},409);
   if(e.testModeEnabled!==true)return out({error:"test_mode_disabled"},403);
   const role=String(e.activeRole),deadline=role==="wolf"?e.wolfTurnDeadline:e.roleTurnDeadline;
   if(!["wolf","seer","witch","hunter_scent"].includes(role)||!deadline)return out({error:"test_bot_role_not_active"},409);
   if(Date.now()<Number(deadline))return out({error:"role_turn_not_expired"},409);
   const livingWolves=(dbps||[]).filter((row:any)=>row.is_alive!==false&&(row.role==="wolf"||row.private_state?.faction==="wolf"));
   const wolfVoters=livingWolves.length===1?livingWolves:livingWolves.filter((row:any)=>row.private_state?.factionAlias!=="反水者");
   const bot=(dbps||[]).find((row:any)=>{
    if(row.private_state?.isTestBot!==true||!row.private_state?.testBotToken||row.is_alive===false)return false;
    const copied=String(row.private_state?.copiedRole||"");
    if(role==="wolf")return row.role==="wolf"&&wolfVoters.some((p:any)=>p.id===row.id);
    if(role==="seer")return row.role==="seer"||(String(row.private_state?.awakeningBaseRole||row.role)==="seer"&&(row.private_state?.awakeningSkills||[]).some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-002")&&row.private_state?.awakeningSkillChoices?.["AW-002"]?.enabled===true)||(copied==="seer"&&row.private_state?.copiedSkillUsed!==true);
    if(role==="witch")return row.role==="witch"||(copied==="witch"&&row.private_state?.stolenPotion?.used!==true);
    if(role==="hunter_scent")return String(row.private_state?.awakeningBaseRole||row.role)==="hunter"&&row.private_state?.faction!=="wolf"&&(row.private_state?.awakeningSkills||[]).some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-002")&&row.private_state?.awakeningSkillChoices?.["AW-002"]?.enabled===true;
    return false;
   });
   if(!bot)return out({error:"test_bot_role_not_active"},409);
   const botAction=role==="wolf"?"wolf_turn_timeout":role==="hunter_scent"?"hunter_scent_pass":"role_turn_timeout";
   const response=await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/acho-werewolf-player`,{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":`Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`},body:JSON.stringify({roomCode:code,playerToken:bot.private_state.testBotToken,action:botAction})});
   const payload=await response.json().catch(()=>({error:"invalid_player_response"}));
   if(!response.ok)return out({error:payload.error||"test_bot_role_timeout_failed"},response.status);
   return out({ok:true,advanced:true,activeRole:role,version:payload.version});
  }else if(action==="skip_hunter_scent_timeout"){
   if(status!=="in_game"||phase!=="night"||e.activeRole!=="hunter_scent"||!e.roleTurnDeadline)return out({error:"hunter_scent_not_active"},409);
   if(Date.now()<Number(e.roleTurnDeadline))return out({error:"hunter_scent_not_expired"},409);
   const hunters=(e.players||[]).filter((p:any)=>p.alive!==false&&p.faction!=="wolf"&&String(p.awakeningBaseRole||p.privateState?.awakeningBaseRole||p.originalRole||p.role)==="hunter"&&(p.awakeningSkills||[]).some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-002")&&p.awakeningSkillChoices?.["AW-002"]?.enabled===true);
   const actions=Array.isArray(e.actions)?e.actions:[];
   const skipped:any[]=[];
   for(const hunter of hunters){
    if(actions.some((a:any)=>a.playerId===hunter.id&&(a.type==="hunter_scent_shot"||a.type==="hunter_scent_pass")))continue;
    actions.push({type:"hunter_scent_pass",playerId:hunter.id,targetPlayerId:null,createdAt:new Date().toISOString(),autoSkipped:true});
    skipped.push({seat:hunter.seat,playerId:hunter.id});
    events.push({audience:"player_private",recipient_player_id:hunter.id,event_type:"awakening_scent_hunter_action_saved",payload:{action:"hunter_scent_pass",autoSkipped:true}});
   }
   if(!skipped.length)return out({ok:true,alreadySkipped:true,phase:e.phase});
   e.actions=actions;hostEvent("awakening_scent_hunter_timeout",{skipped});result={...result,skipped,phase:e.phase};
  }else if(action==="role_intro_timeout"){
   if(phase!=="night"||!e.pendingRole||!e.roleIntroDeadline)return out({error:"role_intro_not_active"},409);
   if(Date.now()<Number(e.roleIntroDeadline))return out({error:"role_intro_not_expired"},409);
   const role=e.pendingRole;
   e.activeRole=role;e.pendingRole=null;e.roleIntroDeadline=null;
   e.wolfTurnDeadline=role==="wolf"?Date.now()+timingMs(e,"wolf"):null;
   e.roleTurnDeadline=(role==="seer"||role==="witch"||role==="hunter_scent")?Date.now()+timingMs(e,nightRoleTimingKey(role)):null;
   hostEvent("night_role_activated",{role,roleName:role==="hunter_scent"?"寻香魅影狙击":NAMES[role],step:e.nightStep,automatic:true,source:"host_fallback"});
  }else if(action==="role_turn_timeout_fallback"){
   const role=String(b.expectedRole||""),step=Number(b.expectedStep);
   if(phase!=="night"||!["seer","witch"].includes(role)||e.activeRole!==role||step!==Number(e.nightStep??-1))return out({error:"role_turn_not_active"},409);
   if(e.nightMode==="manual")return out({error:"manual_night_mode"},409);
   const deadline=Number(e.roleTurnDeadline||0);
   if(!deadline)return out({error:"role_turn_not_active"},409);
   if(Date.now()<deadline)return out({error:"role_turn_not_expired"},409);
   // Host-side fallback must also finalize AW-001's copied-witch potion choice.
   // This prevents an offline player or a timeout race from skipping the required random potion assignment.
   if(role==="witch"&&Number(e.round||1)===1){
    const mirrorRow=players.find((row:any)=>{
     const ps=row.private_state||{};
     const skills=Array.isArray(ps.awakeningSkills)?ps.awakeningSkills:[];
     const choice=ps.awakeningSkillChoices?.["AW-001"]||{};
     return row.is_alive!==false&&ps.copiedRole==="witch"&&skills.some((skill:any)=>String(skill.code||skill.skill_code||"").toUpperCase()==="AW-001")&&choice.enabled===true&&!ps.stolenPotion?.type;
    });
    if(mirrorRow){
     const privateState={...(mirrorRow.private_state||{})};
     const potionType=crypto.getRandomValues(new Uint32Array(1))[0]%2===0?"save":"poison";
     privateState.stolenPotion={type:potionType,used:false,selectedAt:new Date().toISOString(),source:"万镜复制",expiresAt:"game_end",autoSelected:true};
     mirrorRow.private_state=privateState;
     const enginePlayer=(e.players||[]).find((player:any)=>String(player.id)===String(mirrorRow.id));
     if(enginePlayer)enginePlayer.stolenPotion=privateState.stolenPotion;
     updates.push({player_id:mirrorRow.id,private_state:privateState});
     events.push({audience:"player_private",recipient_player_id:mirrorRow.id,event_type:"mirror_potion_auto_selected",payload:{potionType,autoSelected:true,message:potionType==="save"?"未在规定时间内选择，系统随机给予解药，保留至之后符合条件的夜晚使用。":"未在规定时间内选择，系统随机给予毒药，保留至之后符合条件的夜晚使用。"}});
     hostEvent("mirror_potion_auto_selected",{playerId:mirrorRow.id,seat:mirrorRow.seat,potionType,autoSelected:true,source:"host_timeout_fallback"});
    }
   }
   e.nightStep=Number(e.nightStep??-1)+1;
   if(e.nightStep>=e.nightQueue.length){e.activeRole=null;e.pendingRole=null;e.roleIntroDeadline=null;e.nightComplete=true;hostEvent("night_roles_complete",{round:e.round,automatic:true,source:"host_timeout_fallback"});}
   else{e.pendingRole=e.nightQueue[e.nightStep];e.activeRole=null;e.roleIntroDeadline=Date.now()+3000;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfTurnDeadline=null;e.roleTurnDeadline=null;hostEvent("night_role_countdown",{role:e.pendingRole,roleName:e.pendingRole==="hunter_scent"?"寻香魅影狙击":NAMES[e.pendingRole],step:e.nightStep,seconds:3,source:"host_timeout_fallback"});}
  }else if(action==="next_night_role"){
   if(phase!=="night")return out({error:"not_night_phase"},409);
   if(e.nightComplete)return out({error:"night_actions_complete"},409);
   const expectedStep=Number(b.expectedStep);
   if(!Number.isInteger(expectedStep)||expectedStep!==Number(e.nightStep??-1))return out({error:"night_step_conflict",currentStep:Number(e.nightStep??-1)},409);
   e.nightStep=Number(e.nightStep??-1)+1;
   if(e.nightStep>=e.nightQueue.length){e.activeRole=null;e.pendingRole=null;e.roleIntroDeadline=null;e.nightComplete=true;hostEvent("night_roles_complete",{round:e.round});}
   else{e.pendingRole=e.nightQueue[e.nightStep];e.activeRole=null;e.roleIntroDeadline=Date.now()+3000;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfTurnDeadline=null;e.roleTurnDeadline=null;hostEvent("night_role_countdown",{role:e.pendingRole,roleName:e.pendingRole==="hunter_scent"?"寻香魅影狙击":NAMES[e.pendingRole],step:e.nightStep,seconds:3});}
  }else if(action==="set_night_role"){
   if(phase!=="night")return out({error:"not_night_phase"},409);
   const role=String(b.role||"");
   if(!["wolf","seer","witch","hunter_scent"].includes(role))return out({error:"invalid_night_role"},400);
   if(role==="hunter_scent"){if(!(e.players||[]).some((p:any)=>p.alive&&p.faction!=="wolf"&&String(p.awakeningBaseRole||p.privateState?.awakeningBaseRole||p.originalRole||p.role)==="hunter"&&(p.awakeningSkills||[]).some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-002")&&p.awakeningSkillChoices?.["AW-002"]?.enabled===true))return out({error:"role_not_in_game"},409);}
   else if(!(e.players||[]).some((p:any)=>p.alive&&(p.role===role||(role==="seer"&&String(p.awakeningBaseRole||p.privateState?.awakeningBaseRole||p.originalRole||p.role)==="seer"&&!isWolfFactionMember(p)&&(p.awakeningSkills||[]).some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-002")&&p.awakeningSkillChoices?.["AW-002"]?.enabled===true)||(p.copiedRole===role&&(role!=="seer"||p.copiedSkillUsed!==true)&&(role!=="witch"||p.stolenPotion?.used!==true)))))return out({error:"role_not_in_game"},409);
   const queue=Array.isArray(e.nightQueue)?e.nightQueue:[];
   const index=queue.indexOf(role);
   if(index<0)return out({error:"role_not_in_night_queue"},409);
   e.nightStep=index;e.activeRole=null;e.pendingRole=role;e.roleIntroDeadline=Date.now()+3000;e.nightComplete=false;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfTurnDeadline=null;e.roleTurnDeadline=null;
   hostEvent("night_role_countdown",{role,roleName:role==="hunter_scent"?"寻香魅影狙击":NAMES[role],step:index,manual:true,seconds:3});
  }else if(action==="reset_night"){
   if(phase!=="night")return out({error:"not_night_phase"},409);
   e.actions=(e.actions||[]).filter((a:any)=>!["wolf_vote","seer_check","witch_save","witch_poison","hunter_scent_shot","hunter_scent_pass"].includes(a.type));
   e.nightStep=-1;e.activeRole=null;e.wolfTurnDeadline=null;e.roleTurnDeadline=null;e.nightComplete=e.nightQueue.length===0;
   hostEvent("night_reset",{round:e.round});
  }else return out({error:"unsupported_action"},400);
  const hostPlayers=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role],originalRoleName:NAMES[p.originalRole||p.role]||p.originalRole||p.role}));
  const publicPlayers=status==="waiting"&&Array.isArray(e.players)&&e.players.length?e.players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:true,online:p.online})):players.filter((p:any)=>p.id!==b.removedPlayerId).map((p:any)=>pub(p));
  const publicState={...(r.public_state||{}),roomCode:code,status,phase,round:e.round||0,maxPlayers:r.max_players,players:publicPlayers,events:(e.publicEvents||[]).slice(-8),winner:status==="ended"?e.winner:null,openingOperationsDeadline:phase==="opening"?(e.openingOperationsDeadline||null):null};
  hs.room=publicState;hs.players=hostPlayers;hs.roleConfig=e.roleConfig;hs.roleConfigMismatch=e.roleConfigMismatch||null;hs.manualRoleMode=!!e.manualRoleMode;hs.manualAssignments=e.manualAssignments||{};hs.effectCardAssignments=e.effectCardAssignments||{};hs.awakeningSplitCardAssignments=e.awakeningSplitCardAssignments||{};hs.rules=e.rules;hs.activeRole=e.activeRole||null;hs.nightStep=e.nightStep??-1;hs.nightQueue=e.nightQueue||[];hs.nightComplete=!!e.nightComplete;hs.lockedSeats=e.lockedSeats;hs.pendingAwakeningGuard=e.pendingAwakeningGuard||null;hs.pendingAwakeningFlame=e.pendingAwakeningFlame||null;
  let v:any;
  if(action==="resolve_yizhi_flame_adjudication"&&yizhiSpecialUsage){
   const {data:settlement,error:settlementError}=await db.rpc("ww_commit_effect_card_settlement_atomic",{
    p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hs,p_status:status,p_phase:phase,
    p_player_updates:updates,p_events:events,p_usage_player_id:yizhiSpecialUsage.playerId,p_usage_id:yizhiSpecialUsage.usageId,p_usage_kind:"active",p_count_usage:true
   });
   if(settlementError){if(settlementError.code==="40001")return out({error:"state_conflict_retry"},409);if(String(settlementError.message||"").includes("EFFECT_CARD_GAME_LIMIT_REACHED"))return out({error:"effect_card_game_limit_reached"},409);throw settlementError;}
   v=settlement?.version;
  }else if(action==="resolve_effect_card_approval"&&approvalRequest){
   const {data:approvalCommit,error:approvalError}=await db.rpc("ww_resolve_effect_card_approval_atomic",{
    p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hs,p_status:status,p_phase:phase,
    p_player_id:approvalRequest.playerId,p_private_state_base:approvalRequest.privateStateBase,
    p_request_id:approvalRequest.requestId,p_card_id:approvalRequest.cardId,p_card_name:approvalRequest.cardName||"",
    p_trigger_key:approvalRequest.triggerKey,p_trigger_label:approvalRequest.triggerLabel||"",
    p_requested_allow:approvalRequest.requestedAllow,
    p_usage_id:approvalRequest.usageId||approvalRequest.requestId,
    p_usage_kind:approvalRequest.usageKind||"active"
   });
   if(approvalError){if(approvalError.code==="40001")return out({error:"state_conflict_retry"},409);throw approvalError;}
   v=approvalCommit?.version;
   result={...result,approvalResolved:true,allowEffect:!!approvalCommit?.allowEffect,created:!!approvalCommit?.created};
  }else{
   const {data:committedVersion,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hs,p_status:status,p_phase:phase,p_player_updates:updates,p_events:events});
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   v=committedVersion;
  }
  let yizhiDeathResult:any=null;
  if(e.pendingYizhiLegacyDeath&&["resolve_yizhi_flame_adjudication","resolve_awakening_guard","resume_yizhi_legacy_death"].includes(action)){
   const response=await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/acho-werewolf-day`,{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":`Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`},body:JSON.stringify({roomCode:code,token,role:"host",action:"resolve_yizhi_legacy_death",requestId:e.pendingYizhiLegacyDeath.requestId})});
   const payload=await response.json().catch(()=>({error:"invalid_yizhi_death_response"}));
   if(!response.ok)return out({error:"yizhi_death_resolution_pending",detail:payload.error||"day_resolution_failed"},502);
   yizhiDeathResult=payload;v=payload.version??v;phase=payload.phase??phase;
  }
  let awakeningResumeResult:any=null;
  if(!e.pendingYizhiLegacyDeath&&["resolve_awakening_guard","confirm_awakening_flame"].includes(action)){
   let resumeSource="",resumeAction="",resumeRequestId="";
   if(action==="confirm_awakening_flame"){
    const resolution=(e.awakeningFlameResolutions||{})[String(b.playerId||"")]||Object.values(e.awakeningFlameResolutions||{}).find((x:any)=>x?.requestId===String(b.requestId||""));
    resumeSource=String((resolution as any)?.source||"");
    resumeRequestId=String((resolution as any)?.requestId||"");
    resumeAction=resumeSource==="day"?"resume_awakening_flame":"resolve_night";
   }else{
    const resolution=Object.values(e.awakeningGuardResolutions||{}).find((x:any)=>String(x?.requestId||"")===String(b.requestId||""));
    resumeSource=String((resolution as any)?.source||"");
    resumeAction=resumeSource==="day"?"resume_awakening_guard":"resolve_night";
    resumeRequestId=String((resolution as any)?.requestId||"");
   }
   if(resumeSource==="day"||resumeSource==="night"){
    // Preview-only adjudication resume: use the matching test endpoint and its actual credential field.
    const slug=resumeSource==="day"?"acho-werewolf-day-test":"acho-werewolf-resolve-test";
    const body:any=resumeSource==="day"?{roomCode:code,token,role:"host"}:{roomCode:code,hostToken:token};
    if(resumeSource==="day"){body.action=resumeAction;if(resumeRequestId)body.requestId=resumeRequestId;}
    const response=await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/${slug}`,{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":`Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`},body:JSON.stringify(body)});
    const payload=await response.json().catch(()=>({error:"invalid_awakening_resume_response"}));
    if(!response.ok)return out({error:"awakening_resume_pending",detail:payload.error||"resume_failed"},502);
    awakeningResumeResult=payload;v=payload.version??v;phase=payload.phase??phase;
   }
  }
  let testBotOpeningActions:any[]=[];
  let testBotEffectCardActions:any[]=[];
  if(action==="start_game"&&e.testModeEnabled===true){
   const botUrl=`${Deno.env.get("SUPABASE_URL")}/functions/v1/acho-werewolf-player`;
   const living=(e.players||[]).filter((p:any)=>p.alive!==false);
   const submitOpening=async(bot:any,skillCode:string,enabled:boolean,target:any=null,stealPotion:string|null=null)=>{
    const row=players.find((x:any)=>x.id===bot.id);
    const token=row?.private_state?.testBotToken;
    if(!token)return;
    const body:any={roomCode:code,playerToken:token,action:"set_awakening_activation",skillCode,enabled};
    if(target)body.targetSeat=Number(target.seat);
    if(stealPotion)body.stealPotion=stealPotion;
    const response=await fetch(botUrl,{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":`Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`},body:JSON.stringify(body)});
    const payload=await response.json().catch(()=>({error:"invalid_bot_response"}));
    testBotOpeningActions.push({seat:bot.seat,skillCode,enabled,targetSeat:target?.seat||null,ok:response.ok,...(!response.ok?{error:payload.error||"bot_action_failed"}:{})});
   };
   for(const bot of living.filter((p:any)=>p.isBot&&Array.isArray(p.awakeningSkills)&&p.awakeningSkills.some((s:any)=>String(s.code||"").toUpperCase()==="AW-001"))){
    const targets=living.filter((p:any)=>p.id!==bot.id&&["seer","witch","hunter"].includes(String(p.role||"")));
    let target:any=null,stealPotion:string|null=null;
    const seers=targets.filter((p:any)=>p.role==="seer");
    const hunters=targets.filter((p:any)=>p.role==="hunter");
    const witches=targets.filter((p:any)=>p.role==="witch");
    const choose=(arr:any[])=>arr.length?arr[crypto.getRandomValues(new Uint32Array(1))[0]%arr.length]:null;
    const eligibleWitches=witches.map((w:any)=>{
     const row=players.find((x:any)=>x.id===w.id),used={save:false,poison:false,...(row?.private_state?.used||{})};
     if(!used.save)return {target:w,stealPotion:"save"};
     if(!used.poison)return {target:w,stealPotion:"poison"};
     return null;
    }).filter(Boolean);
    const candidates:any[]=[
     ...seers.map((p:any)=>({target:p,stealPotion:null})),
     ...hunters.map((p:any)=>({target:p,stealPotion:null})),
     ...eligibleWitches
    ];
    const selected=choose(candidates);
    target=selected?.target||null;
    stealPotion=selected?.stealPotion||null;
    await submitOpening(bot,"AW-001",!!target,target,stealPotion);
   }
   // Test-mode bots automatically queue assigned FANSHUI cards during the 60-second opening window.
   // The player endpoint only records the decision here; faction changes remain deferred to opening settlement.
   const botRows=players.filter((row:any)=>row.private_state?.isTestBot===true&&!!row.private_state?.testBotToken&&row.is_alive!==false);
   for(const bot of living.filter((p:any)=>p.isBot===true)){
    const row=botRows.find((x:any)=>x.id===bot.id);
    if(!row)continue;
    const cards=Array.isArray(bot.effectCards)?bot.effectCards:[];
    const fanshuiCards=cards.filter((card:any)=>String(card.cardCode||"").toUpperCase()==="FANSHUI");
    if(!fanshuiCards.length)continue;
    const callBot=async(body:any)=>{
     const response=await fetch(botUrl,{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":`Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`},body:JSON.stringify({roomCode:code,playerToken:row.private_state.testBotToken,...body})});
     const payload=await response.json().catch(()=>({error:"invalid_bot_response"}));
     return {ok:response.ok,payload};
    };
    for(const fanshui of fanshuiCards){
     const decision=await callBot({action:"set_effect_card_decision",cardId:String(fanshui.id),use:true});
     if(!decision.ok){testBotEffectCardActions.push({seat:bot.seat,cardCode:"FANSHUI",cardId:fanshui.id,step:"decision",ok:false,error:decision.payload.error||"bot_action_failed"});continue;}
     const usageId="TESTBOT-FANSHUI:"+r.id+":"+bot.id+":"+String(fanshui.id);
     const queued=await callBot({action:"use_effect_card",cardId:String(fanshui.id),usageId});
     testBotEffectCardActions.push({seat:bot.seat,cardCode:"FANSHUI",cardId:fanshui.id,step:"queue",ok:queued.ok,pending:queued.payload.pending===true,...(!queued.ok?{error:queued.payload.error||"bot_action_failed"}:{})});
    }
   }
   if(testBotOpeningActions.length||testBotEffectCardActions.length){
    const {data:latestRoom,error:latestError}=await db.from("ww_rooms").select("version").eq("id",r.id).single();
    if(latestError)throw latestError;
    v=latestRoom.version;
   }
  }
  let testBotVotes:any[]=[];
  if(action==="start_day_voting"&&e.testModeEnabled===true){
   const botUrl=`${Deno.env.get("SUPABASE_URL")}/functions/v1/acho-werewolf-day`;
   const living=(e.players||[]).filter((p:any)=>p.alive!==false);
   const candidates=living.filter((p:any)=>!!p.id);
   for(const bot of living.filter((p:any)=>p.isBot===true)){
    const row=players.find((p:any)=>p.id===bot.id),botToken=String(row?.private_state?.testBotToken||"");
    if(!botToken){testBotVotes.push({seat:bot.seat,ok:false,error:"test_bot_token_missing"});continue;}
    const choices=candidates.filter((p:any)=>p.id!==bot.id&&!flameTargetBlocked(e,p));
    if(!choices.length){testBotVotes.push({seat:bot.seat,ok:false,abstain:true,error:"no_legal_vote_target"});continue;}
    const target=choices[crypto.getRandomValues(new Uint32Array(1))[0]%choices.length];
    const response=await fetch(botUrl,{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":`Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`},body:JSON.stringify({roomCode:code,token:botToken,action:"submit_vote",kind:"vote",targetSeat:Number(target.seat)})});
    const payload=await response.json().catch(()=>({error:"invalid_bot_response"}));
    testBotVotes.push({seat:bot.seat,targetSeat:Number(target.seat),ok:response.ok,...(!response.ok?{error:payload.error||"bot_vote_failed"}:{})});
   }
   if(testBotVotes.length){
    const {data:latestRoom,error:latestError}=await db.from("ww_rooms").select("version").eq("id",r.id).single();
    if(latestError)throw latestError;
    v=latestRoom.version;
   }
  }
  let chatCleared=false,chatDeletedCount=0;
  if(action==="end_game"||action==="start_game"){
   const {data:deletedChats,error:chatClearError}=await db.from("ww_wolf_chat").delete().eq("room_id",r.id).select("id");
   if(chatClearError)throw chatClearError;
   chatDeletedCount=(deletedChats||[]).length;
   const {count:remainingChats,error:verifyChatError}=await db.from("ww_wolf_chat").select("id",{count:"exact",head:true}).eq("room_id",r.id);
   if(verifyChatError)throw verifyChatError;
   if((remainingChats||0)>0)throw new Error("wolf_chat_clear_verification_failed");
   chatCleared=true;
  }
  return out({...result,...(yizhiDeathResult?{yizhiDeathResult}:{}),...(awakeningResumeResult?{awakeningResumeResult}:{}),version:v,phase,screenScene:hs.screenScene,chatCleared,chatDeletedCount,...(testBotOpeningActions.length?{testBotOpeningActions}:{}),...(testBotEffectCardActions.length?{testBotEffectCardActions}:{}),...(testBotVotes.length?{testBotVotes}:{})});
 }catch(err){console.error("acho-werewolf-host",err);return out({error:"internal_error"},500);}
});