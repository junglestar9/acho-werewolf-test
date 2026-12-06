import { createClient } from "npm:@supabase/supabase-js@2";
import { inspectAwakeningEffect } from "./effect-registry.js";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const hash = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((v) => v.toString(16).padStart(2, "0")).join("");
};
const safeEqual = (a: string, b: string) =>
  a.length === b.length && [...a].reduce((n, c, i) => n | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;

const CATEGORIES = ["information", "attack", "defense", "support", "control", "special"];
const EXECUTION_MODES = ["automatic", "player", "host", "passive"];
const STACKING = ["host_decides", "stack", "replace", "strongest", "reject"];
const VISIBILITY = ["private", "public_event"];
const own = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v);
const cleanText = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

function normalizeAbility(input: any) {
  if (!own(input)) throw fail("invalid_ability");
  const name = cleanText(input.name, 80);
  const category = String(input.category || "");
  if (!name || !CATEGORIES.includes(category)) throw fail("invalid_ability_fields");
  const uses = input.uses_per_grant === null || input.uses_per_grant === "" || input.uses_per_grant === undefined
    ? null : Number(input.uses_per_grant);
  if (uses !== null && (!Number.isInteger(uses) || uses < 1 || uses > 99)) throw fail("invalid_uses_per_grant");
  const execution = String(input.execution_mode || "player");
  const stacking = String(input.stacking_policy || "host_decides");
  const visibility = String(input.default_visibility || "private");
  if (!EXECUTION_MODES.includes(execution) || !STACKING.includes(stacking) || !VISIBILITY.includes(visibility)) {
    throw fail("invalid_ability_options");
  }
  if (input.effect_config !== undefined && !own(input.effect_config)) throw fail("invalid_effect_config");
  if (input.allowed_factions !== undefined && (!Array.isArray(input.allowed_factions) || input.allowed_factions.some((x: unknown) => typeof x !== "string" || x.length > 40))) {
    throw fail("invalid_allowed_factions");
  }
  return {
    name, category, description: cleanText(input.description, 1000),
    // Legacy field retained for snapshot compatibility; awakening is not profession-bound.
    allowed_roles: [],
    allowed_factions: Array.isArray(input.allowed_factions) ? [...new Set(input.allowed_factions.map((x: string) => cleanText(x, 40)))] : [],
    uses_per_grant: uses, execution_mode: execution,
    effect_type: cleanText(input.effect_type || "custom", 60),
    effect_config: input.effect_config || {},
    allow_duplicate: input.allow_duplicate !== false,
    stacking_policy: stacking, default_visibility: visibility,
    is_active: input.is_active !== false,
  };
}

function normalizeTemplateItems(items: unknown) {
  if (!Array.isArray(items) || items.length > 50) throw fail("invalid_template_items");
  const seen = new Set<string>();
  return items.map((raw: any, index: number) => {
    const abilityId = String(raw?.ability_id || raw?.abilityId || "");
    if (!/^[0-9a-f-]{36}$/i.test(abilityId) || seen.has(abilityId)) throw fail("invalid_or_duplicate_template_ability");
    seen.add(abilityId);
    const overrides = raw?.config_overrides ?? raw?.configOverrides ?? {};
    if (!own(overrides)) throw fail("invalid_template_override");
    return { ability_id: abilityId, position: Number.isInteger(raw.position) ? raw.position : index, config_overrides: overrides };
  });
}

async function authenticateHostSession(roomId:string,credential:string,legacyHash:string){
 const suppliedHash=await hash(credential);
 const {data:session,error}=await db.from("ww_host_sessions").select("id,slot,last_seen_at").eq("room_id",roomId).eq("session_token_hash",suppliedHash).is("released_at",null).maybeSingle();
 if(error)throw error;
 if(session&&new Date(session.last_seen_at).getTime()>Date.now()-5*60*1000)return {sessionId:session.id,slot:Number(session.slot),legacy:false};
 const {count,error:countError}=await db.from("ww_host_sessions").select("id",{count:"exact",head:true}).eq("room_id",roomId);
 if(countError)throw countError;
 if((count||0)>0)return null;
 if(safeEqual(suppliedHash,legacyHash))return {sessionId:null,slot:1,legacy:true};
 return null;
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "method_not_allowed" }, 405);
  try {
    const body = await req.json();
    const roomCode = String(body.roomCode || "").trim();
    const hostToken = String(body.hostToken || "");
    const action = String(body.action || "");
    if (!/^[A-Z0-9]{4,12}$/.test(roomCode) || !hostToken || !action) return out({ error: "missing_credentials_or_action" }, 400);

    const { data: room, error: roomError } = await db.from("ww_rooms").select("id,room_code,status,phase,expires_at,host_token_hash,host_state,special_cards_enabled,engine_state,public_state,version,max_players")
      .eq("room_code", roomCode.toUpperCase()).is("deleted_at",null).maybeSingle();
    if (roomError) throw roomError;
    if (!room || (room.status !== "in_game" && new Date(room.expires_at).getTime() <= Date.now())) {
      return out({ error: "room_not_found_or_expired" }, 404);
    }
    const hostAuth=await authenticateHostSession(room.id,hostToken,String(room.host_token_hash||""));if(!hostAuth)return out({error:"invalid_host_token"},403);

    const roomId = room.id;
    const awakeningMutationActions=["grant_awakening","revoke_awakening","decide_use_request","settle_use_request","save_ability","set_ability_active","save_template","duplicate_template","set_template_active","delete_template","apply_template","import_template"];
    if(awakeningMutationActions.includes(action)){
      const {data:pendingArbitration,error:arbitrationReadError}=await db.from("ww_host_arbitrations").select("event_number").eq("room_id",roomId).in("status",["pending","confirmed"]).overlaps("affected_scopes",["awakening"]).order("created_at",{ascending:true}).limit(1).maybeSingle();
      if(arbitrationReadError)throw arbitrationReadError;
      if(pendingArbitration)return out({error:"arbitration_pending",message:"当前事件等待主持人裁定",eventNumber:pendingArbitration.event_number},409);
    }
    if(!["sync_match","prepare_match","list_fixed_awakenings","save_fixed_awakenings"].includes(action)&&room.special_cards_enabled!==true)return out({error:"special_cards_disabled_for_room"},409);
    const logEvent = async (eventType: string, payload: Record<string, unknown>) => {
      const { error } = await db.from("ww_awakening_event_logs").insert({
        room_id: roomId, room_code_snapshot: roomCode, actor_type: "host",
        actor_label: "主持人", event_type: eventType, payload,
      });
      if (error) throw error;
      const target=(payload as any).seat??(payload as any).playerId??null;
      const {error:actionLogError}=await db.from("ww_host_action_logs").insert({
        room_id:roomId,host_session_id:hostAuth.sessionId,actor_slot:hostAuth.slot,
        actor_label:"主持端 "+hostAuth.slot,action:eventType,
        target:target===null?null:String(target),result:"success",details:payload,
      });
      if(actionLogError)throw actionLogError;
    };
    const getAbility = async (id: string) => {
      const { data, error } = await db.from("ww_awakening_abilities").select("*")
        .eq("id", id).eq("room_id", roomId).maybeSingle();
      if (error) throw error;
      if (!data) throw fail("ability_not_found", 404);
      return data;
    };
    const getTemplate = async (id: string) => {
      const { data, error } = await db.from("ww_awakening_templates").select("*")
        .eq("id", id).eq("room_id", roomId).maybeSingle();
      if (error) throw error;
      if (!data) throw fail("template_not_found", 404);
      return data;
    };
    const getTemplateItems = async (templateId: string) => {
      const { data, error } = await db.from("ww_awakening_template_items").select("*")
        .eq("template_id", templateId).order("position", { ascending: true });
      if (error) throw error;
      return data || [];
    };


    if(action==="decide_use_request"){
      const requestRecordId=String(body.requestRecordId||"");
      const decision=String(body.decision||"");
      if(!/^[0-9a-f-]{36}$/i.test(requestRecordId)||!["approve","reject"].includes(decision))return out({error:"invalid_awakening_use_decision"},400);
      const note=String(body.note||"").slice(0,500);
      const {data:decisionResult,error:decisionError}=await db.rpc("ww_decide_awakening_use_request_atomic",{
        p_room_id:roomId,p_request_record_id:requestRecordId,p_decision:decision,p_note:note,
        p_host_label:"主持端 "+hostAuth.slot
      });
      if(decisionError){
        const message=String(decisionError.message||"");
        if(["ALREADY_DECIDED","NOT_PENDING","NOT_ACTIVE","USES_DEPLETED","PLAYER_NOT_ACTIVE","MATCH_NOT_ACTIVE"].some(code=>message.includes(code)))return out({error:"awakening_use_request_conflict",reason:message.split(":")[0]},409);
        if(message.includes("NOT_FOUND"))return out({error:"awakening_use_request_not_found"},404);
        throw decisionError;
      }
      const decided=decisionResult?.request||{};
      if(decisionResult?.duplicateDecision!==true){
        const {error:actionLogError}=await db.from("ww_host_action_logs").insert({
          room_id:roomId,host_session_id:hostAuth.sessionId,actor_slot:hostAuth.slot,
          actor_label:"主持端 "+hostAuth.slot,action:"awakening_use_"+decision,
          target:String(decided.player_id||requestRecordId),result:"success",
          details:{requestRecordId,decision,effectApplied:false,usesConsumed:false}
        });
        if(actionLogError)throw actionLogError;
      }
      return out({ok:true,request:decided,duplicateDecision:decisionResult?.duplicateDecision===true,effectApplied:false,usesConsumed:false});
    }

    if(action==="settle_use_request"){
      const requestRecordId=String(body.requestRecordId||"");
      if(!/^[0-9a-f-]{36}$/i.test(requestRecordId))return out({error:"invalid_awakening_use_request_id"},400);
      const note=String(body.note||"").slice(0,500);
      const {data:settlement,error:settlementError}=await db.rpc("ww_settle_awakening_use_request_atomic",{
        p_room_id:roomId,p_request_record_id:requestRecordId,p_note:note,
        p_host_label:"主持端 "+hostAuth.slot
      });
      if(settlementError){
        const message=String(settlementError.message||"");
        if(["NOT_APPROVED","NOT_ACTIVE","USES_DEPLETED","PLAYER_NOT_ACTIVE","MATCH_NOT_ACTIVE"].some(code=>message.includes(code)))return out({error:"awakening_use_settlement_conflict",reason:message.split(":")[0]},409);
        if(message.includes("NOT_FOUND"))return out({error:"awakening_use_request_not_found"},404);
        throw settlementError;
      }
      const settled=settlement?.request||{};
      if(settlement?.duplicateSettlement!==true){
        const {error:actionLogError}=await db.from("ww_host_action_logs").insert({
          room_id:roomId,host_session_id:hostAuth.sessionId,actor_slot:hostAuth.slot,
          actor_label:"主持端 "+hostAuth.slot,action:"awakening_use_settled",
          target:String(settled.player_id||requestRecordId),result:"success",
          details:{requestRecordId,remainingUses:settlement?.remainingUses??null,grantStatus:settlement?.grantStatus||null,
            resolutionMode:"host_confirmed_manual",effectApplied:false,usesConsumed:settlement?.usesConsumed===true}
        });
        if(actionLogError)throw actionLogError;
      }
      return out({ok:true,...settlement});
    }

    if(action==="list_use_requests"){
      const statuses=Array.isArray(body.statuses)?body.statuses.map(String).filter((x:string)=>["pending","approved","rejected","applied","cancelled"].includes(x)):["pending"];
      const {data:activeMatch,error:activeMatchError}=await db.from("ww_awakening_matches")
        .select("id").eq("room_id",roomId).eq("status","active").order("started_at",{ascending:false}).limit(1).maybeSingle();
      if(activeMatchError)throw activeMatchError;
      if(!activeMatch)return out({ok:true,matchId:null,requests:[]});
      const {data:requests,error:requestError}=await db.from("ww_awakening_use_requests")
        .select("id,match_id,awakening_id,player_id,request_id,ability_snapshot,request_payload,game_phase,status,created_at,host_decision,decided_by,decided_at")
        .eq("room_id",roomId).eq("match_id",activeMatch.id).in("status",statuses).order("created_at",{ascending:true}).limit(100);
      if(requestError)throw requestError;
      const playerIds=[...new Set((requests||[]).map((x:any)=>String(x.player_id)))];
      const {data:players,error:playersError}=playerIds.length
        ?await db.from("ww_players").select("id,seat,display_name,role,is_alive").in("id",playerIds)
        :{data:[],error:null};
      if(playersError)throw playersError;
      const byId=new Map((players||[]).map((p:any)=>[String(p.id),p]));
      return out({ok:true,matchId:activeMatch.id,requests:(requests||[]).map((x:any)=>({...x,player:byId.get(String(x.player_id))||null,effectCapability:inspectAwakeningEffect(x.ability_snapshot?.effect_type)}))});
    }

    if (action === "list_fixed_awakenings") {
      const { data: players, error: playersError } = await db.from("ww_players")
        .select("id,seat,display_name,role,is_alive,is_online").eq("room_id", roomId).order("seat");
      if (playersError) throw playersError;
      const engine = room.engine_state && typeof room.engine_state === "object" ? room.engine_state : {};
      const openingStatus = String(engine.openingOperations?.status || "");
      const openingLocked = ["collecting", "resolved", "awaiting_host_decision"].includes(openingStatus);
      return out({
        ok: true, editable: room.status === "waiting" && room.host_state?.openingConfirmation?.active !== true && !openingLocked,
        assignments: Array.isArray(engine.fixedAwakeningAssignments) ? engine.fixedAwakeningAssignments : [],
        players: players || [],
        skills: [
          { id: "awakening_01", name: "寻香魅影" }, { id: "awakening_02", name: "万镜" },
          { id: "awakening_03", name: "斩击" }, { id: "awakening_04", name: "烈焰重生" },
          { id: "awakening_05", name: "守护" }, { id: "awakening_06", name: "沉默" },
        ],
      });
    }

    if (action === "save_fixed_awakenings") {
      if (room.status !== "waiting") return out({ error: "game_already_started" }, 409);
      if (room.host_state?.openingConfirmation?.active === true) return out({ error: "opening_confirmation_locked", message: "开局确认窗口打开期间，觉醒分配暂时锁定" }, 409);
      const currentEngine = room.engine_state && typeof room.engine_state === "object" ? room.engine_state : {};
      const openingStatus = String(currentEngine.openingOperations?.status || "");
      if (["collecting", "resolved", "awaiting_host_decision"].includes(openingStatus)) {
        return out({ error: "opening_operations_locked", message: "开局操作阶段已开始，觉醒分配已锁定" }, 409);
      }
      const assignments = body.assignments;
      if (!Array.isArray(assignments) || assignments.length > 6) return out({ error: "invalid_fixed_awakening_assignments" }, 400);
      const { data: players, error: playersError } = await db.from("ww_players")
        .select("id,seat,display_name,role,is_alive").eq("room_id", roomId).order("seat");
      if (playersError) throw playersError;
      const playerIds = new Set((players || []).map((p: any) => String(p.id)));
      const playerSet = new Set<string>(), skillSet = new Set<string>();
      const normalized = assignments.map((item: any) => {
        const playerId = String(item?.playerId || ""), awakeningId = String(item?.awakeningId || "");
        if (!playerIds.has(playerId)) throw fail("awakening_player_not_in_room");
        if (!/^awakening_0[1-6]$/.test(awakeningId)) throw fail("invalid_awakening_id");
        if (playerSet.has(playerId)) throw fail("player_has_multiple_awakenings");
        if (skillSet.has(awakeningId)) throw fail("awakening_already_assigned");
        playerSet.add(playerId); skillSet.add(awakeningId);
        return { playerId, awakeningId };
      });
      const engine = room.engine_state && typeof room.engine_state === "object" ? structuredClone(room.engine_state) : {};
      engine.fixedAwakeningAssignments = normalized;
      const hostState = room.host_state && typeof room.host_state === "object" ? structuredClone(room.host_state) : {};
      const events = [{ audience: "host", event_type: "fixed_awakenings_saved",
        payload: { assignmentCount: normalized.length, assignments: normalized } }];
      const { data: version, error: saveError } = await db.rpc("ww_commit_game_state", {
        p_room_id: roomId, p_expected_version: room.version, p_engine_state: engine,
        p_public_state: room.public_state || {}, p_host_state: hostState,
        p_status: room.status, p_phase: room.phase, p_player_updates: [], p_events: events,
      });
      if (saveError) {
        if (saveError.code === "40001") return out({ error: "state_conflict_retry" }, 409);
        throw saveError;
      }
      await logEvent("fixed_awakenings_saved", { assignmentCount: normalized.length });
      return out({ ok: true, assignments: normalized, version });
    }

    if (action === "prepare_match") {
      if (room.status !== "waiting") return out({ error: "game_already_started" }, 409);
      if (room.special_cards_enabled !== true) return out({ error: "special_cards_disabled_for_room" }, 409);
      const engine = room.engine_state && typeof room.engine_state === "object" ? room.engine_state : {};
      const cfg = engine.roleConfig || {};
      const { data: players, error: playersError } = await db.from("ww_players")
        .select("id,seat,role,is_alive").eq("room_id", roomId).order("seat");
      if (playersError) throw playersError;
      const playerCount = (players || []).length;
      const configuredCount = ROLES.reduce((n, role) => n + Number(cfg[role] || 0), 0);
      if (playerCount < 4 || configuredCount !== playerCount || Number(cfg.wolf || 0) < 1) {
        return out({ error: "role_count_must_match_players", players: playerCount, configuredRoles: configuredCount }, 409);
      }
      if (engine.manualRoleMode && (players || []).some((p: any) => !ROLES.includes(engine.manualAssignments?.[String(p.seat)]))) {
        return out({ error: "manual_role_missing" }, 409);
      }
      let { data: existing, error: existingError } = await db.from("ww_awakening_matches")
        .select("*").eq("room_id", roomId).eq("status", "active").maybeSingle();
      if (existingError) throw existingError;
      if (existing?.game_started === false) return out({ ok: true, match: existing, existing: true });
      if (existing) {
        const { error: closeError } = await db.from("ww_awakening_matches")
          .update({ status: "ended", ended_at: new Date().toISOString() })
          .eq("id", existing.id).eq("status", "active");
        if (closeError) throw closeError;
      }
      const { data: latest, error: latestError } = await db.from("ww_awakening_matches")
        .select("match_number").eq("room_id", roomId)
        .order("match_number", { ascending: false }).limit(1).maybeSingle();
      if (latestError) throw latestError;
      const nextNumber = Number(latest?.match_number || 0) + 1;
      const { data: created, error: createError } = await db.from("ww_awakening_matches").insert({
        room_id: roomId, room_code_snapshot: roomCode, match_number: nextNumber,
        status: "active", special_cards_in_match: true, game_started: false,
      }).select("*").single();
      if (createError) throw createError;
      await logEvent("match_prepared", { matchNumber: nextNumber, playerCount });
      return out({ ok: true, match: created, prepared: true });
    }

    if (action === "sync_match") {
      let { data: activeMatch, error: activeError } = await db.from("ww_awakening_matches")
        .select("*").eq("room_id", roomId).eq("status", "active").maybeSingle();
      if (activeError) throw activeError;

      if (room.status === "in_game") {
        if (activeMatch && activeMatch.game_started !== true) {
          const { data: started, error: startedError } = await db.from("ww_awakening_matches")
            .update({ game_started: true }).eq("id", activeMatch.id).eq("status", "active").select("*").single();
          if (startedError) throw startedError;
          activeMatch = started;
        }
        if (!activeMatch) {
          const { data: latest, error: latestError } = await db.from("ww_awakening_matches")
            .select("match_number").eq("room_id", roomId)
            .order("match_number", { ascending: false }).limit(1).maybeSingle();
          if (latestError) throw latestError;
          const nextNumber = Number(latest?.match_number || 0) + 1;
          const { data: created, error: createError } = await db.from("ww_awakening_matches").insert({
            room_id: roomId, room_code_snapshot: roomCode, match_number: nextNumber, status: "active",
            special_cards_in_match: room.special_cards_enabled===true, game_started: true,
          }).select("*").single();
          if (createError) {
            // Concurrent refreshes may race to create the same active match.
            const { data: raced, error: racedError } = await db.from("ww_awakening_matches")
              .select("*").eq("room_id", roomId).eq("status", "active").maybeSingle();
            if (racedError || !raced) throw createError;
            activeMatch = raced;
          } else {
            activeMatch = created;
            const { error: logError } = await db.from("ww_awakening_event_logs").insert({
              match_id: activeMatch.id, room_id: roomId, room_code_snapshot: roomCode,
              actor_type: "host", actor_label: "主持人", event_type: "match_started",
              payload: { matchNumber: activeMatch.match_number, source: "host_game_lifecycle" },
            });
            if (logError) throw logError;
          }
        }
        return out({ ok: true, match: activeMatch });
      }

      if (activeMatch && (room.status !== "waiting" || activeMatch.game_started === true)) {
        const endedAt = new Date().toISOString();
        const { data: ended, error: endError } = await db.from("ww_awakening_matches").update({
          status: "ended", ended_at: endedAt,
        }).eq("id", activeMatch.id).eq("status", "active").select("*").single();
        if (endError) throw endError;
        const { error: logError } = await db.from("ww_awakening_event_logs").insert({
          match_id: activeMatch.id, room_id: roomId, room_code_snapshot: roomCode,
          actor_type: "host", actor_label: "主持人", event_type: "match_ended",
          payload: { matchNumber: activeMatch.match_number, roomStatus: room.status, endedAt },
        });
        if (logError) throw logError;
        return out({ ok: true, match: ended, ended: true });
      }
      if (activeMatch && room.status === "waiting" && activeMatch.game_started === false) {
        return out({ ok: true, match: activeMatch, prepared: true });
      }
      return out({ ok: true, match: null, ended: false });
    }

    if (action === "list_grants") {
      const { data: match, error: matchError } = await db.from("ww_awakening_matches").select("*")
        .eq("room_id", roomId).eq("status", "active").maybeSingle();
      if (matchError) throw matchError;
      const { data: players, error: playersError } = await db.from("ww_players")
        .select("id,seat,display_name,role,is_alive").eq("room_id", roomId).order("seat");
      if (playersError) throw playersError;
      if (!match) return out({ ok: true, match: null, players: players || [], grants: [] });
      const { data: grants, error: grantsError } = await db.from("ww_player_awakenings").select("*")
        .eq("room_id", roomId).eq("match_id", match.id).order("granted_at", { ascending: false });
      if (grantsError) throw grantsError;
      return out({ ok: true, match, players: players || [], grants: grants || [] });
    }

    if (action === "grant_awakening") {
      if (room.status !== "in_game") return out({ error: "game_not_in_progress" }, 409);
      const matchId = String(body.matchId || "");
      if (!/^[0-9a-f-]{36}$/i.test(matchId)) return out({ error: "invalid_match_id" }, 400);
      const { data: match, error: matchError } = await db.from("ww_awakening_matches").select("id,match_number,status,special_cards_in_match")
        .eq("id", matchId).eq("room_id", roomId).maybeSingle();
      if (matchError) throw matchError;
      if (!match || match.status !== "active") return out({ error: "active_match_not_found" }, 409);
      if(match.special_cards_in_match!==true)return out({error:"special_cards_disabled_for_match"},409);

      const requestId = String(body.grantRequestId || "");
      if (!/^[0-9a-f-]{36}$/i.test(requestId)) return out({ error: "invalid_grant_request_id" }, 400);
      const { data: prior, error: priorError } = await db.from("ww_player_awakenings").select("*")
        .eq("grant_request_id", requestId).maybeSingle();
      if (priorError) throw priorError;
      if (prior) {
        if (prior.room_id !== roomId || prior.match_id !== matchId) return out({ error: "grant_request_id_conflict" }, 409);
        return out({ ok: true, grant: prior, duplicateRequest: true });
      }

      const ability = await getAbility(String(body.abilityId || ""));
      if (ability.is_active !== true) return out({ error: "ability_inactive" }, 409);
      const playerId = String(body.playerId || "");
      const { data: player, error: playerError } = await db.from("ww_players")
        .select("id,seat,display_name,role,is_alive").eq("id", playerId).eq("room_id", roomId).maybeSingle();
      if (playerError) throw playerError;
      if (!player) return out({ error: "player_not_found" }, 404);

      const visibility = String(body.visibility || ability.default_visibility || "private");
      if (!VISIBILITY.includes(visibility)) return out({ error: "invalid_visibility" }, 400);
      const presentationMode = String(body.presentationMode || "hidden");
      if (!["hidden", "animation", "player", "player_ability"].includes(presentationMode)) {
        return out({ error: "invalid_presentation_mode" }, 400);
      }
      const rawUses = body.uses === undefined || body.uses === "" ? ability.uses_per_grant : body.uses;
      const uses = rawUses === null ? null : Number(rawUses);
      if (uses !== null && (!Number.isInteger(uses) || uses < 1 || uses > 99)) return out({ error: "invalid_grant_uses" }, 400);

      const { data: existing, error: existingError } = await db.from("ww_player_awakenings").select("id,status")
        .eq("match_id", matchId).eq("player_id", playerId).eq("ability_id", ability.id).eq("status", "active");
      if (existingError) throw existingError;
      const activeDuplicates = existing || [];
      if (activeDuplicates.length && ability.allow_duplicate !== true) return out({ error: "duplicate_ability_not_allowed" }, 409);
      const decision = String(body.stackingDecision || (ability.stacking_policy === "host_decides" ? "" : ability.stacking_policy));
      if (!["independent", "stack", "replace", "strongest", "reject"].includes(decision)) {
        return out({ error: "stacking_decision_required" }, 400);
      }
      if (activeDuplicates.length && decision === "reject") return out({ error: "duplicate_ability_rejected_by_stacking_rule" }, 409);

      const abilitySnapshot = {
        id: ability.id, name: ability.name, category: ability.category, description: ability.description,
        allowed_roles: ability.allowed_roles, uses_per_grant: ability.uses_per_grant,
        execution_mode: ability.execution_mode, effect_type: ability.effect_type,
        effect_config: ability.effect_config, stacking_policy: ability.stacking_policy,
        default_visibility: ability.default_visibility,
      };
      const { data: grantResult, error: grantError } = await db.rpc("ww_awaken_grant_atomic", {
        p_match_id: matchId, p_room_id: roomId, p_room_code_snapshot: roomCode,
        p_player_id: player.id, p_player_name_snapshot: player.display_name,
        p_player_seat_snapshot: player.seat, p_ability_id: ability.id,
        p_ability_snapshot: abilitySnapshot, p_grant_request_id: requestId,
        p_granted_uses: uses, p_visibility: visibility, p_presentation_mode: presentationMode,
        p_stacking_decision: decision, p_allow_duplicate: ability.allow_duplicate === true,
      });
      if (grantError) {
        const message = String(grantError.message || "");
        if (message.includes("duplicate_ability_not_allowed")) return out({ error: "duplicate_ability_not_allowed" }, 409);
        if (message.includes("duplicate_ability_rejected_by_stacking_rule")) return out({ error: "duplicate_ability_rejected_by_stacking_rule" }, 409);
        if (message.includes("grant_request_id_conflict")) return out({ error: "grant_request_id_conflict" }, 409);
        throw grantError;
      }
      return out({ ok: true, ...(grantResult || {}) });
    }

    if (action === "revoke_awakening") {
      const awakeningId = String(body.awakeningId || "");
      if (!/^[0-9a-f-]{36}$/i.test(awakeningId)) return out({ error: "invalid_awakening_id" }, 400);
      const reason = cleanText(body.reason || "主持人撤销", 300);
      const { data: revokeResult, error: revokeError } = await db.rpc("ww_awaken_revoke_atomic", {
        p_awakening_id: awakeningId, p_room_id: roomId,
        p_room_code_snapshot: roomCode, p_reason: reason,
      });
      if (revokeError) {
        const message = String(revokeError.message || "");
        if (message.includes("awakening_not_found")) return out({ error: "awakening_not_found" }, 404);
        if (message.includes("awakening_not_active")) return out({ error: "awakening_not_active" }, 409);
        throw revokeError;
      }
      return out({ ok: true, ...(revokeResult || {}) });
    }

    if (action === "list_abilities") {
      let query = db.from("ww_awakening_abilities").select("*").eq("room_id", roomId).order("created_at", { ascending: false });
      if (body.includeInactive !== true) query = query.eq("is_active", true);
      const { data, error } = await query;
      if (error) throw error;
      return out({ ok: true, abilities: data || [] });
    }

    if (action === "save_ability") {
      const ability = normalizeAbility(body.ability);
      const abilityId = body.abilityId ? String(body.abilityId) : null;
      const expectedVersion = abilityId ? Number(body.expectedVersion) : null;
      if (abilityId && (!Number.isInteger(expectedVersion) || expectedVersion < 1)) {
        return out({ error: "ability_version_required" }, 400);
      }
      const { data, error } = await db.rpc("ww_save_awakening_ability_atomic", {
        p_room_id: roomId,
        p_room_code_snapshot: roomCode,
        p_ability_id: abilityId,
        p_expected_version: expectedVersion,
        p_ability: ability,
      });
      if (error) {
        const message = String(error.message || "").split("\\n")[0];
        if (message.includes("ability_version_conflict")) return out({ error: "ability_version_conflict", message: "能力已被其他操作更新，请刷新后再编辑。" }, 409);
        if (message.includes("ability_not_found")) return out({ error: "ability_not_found" }, 404);
        throw error;
      }
      await logEvent(abilityId ? "ability_updated" : "ability_created", { abilityId: data.id, name: data.name, version: data.version });
      return out({ ok: true, ability: data });
    }

    if (action === "set_ability_active") {
      const id = String(body.abilityId || "");
      const expectedVersion = Number(body.expectedVersion);
      if (!Number.isInteger(expectedVersion) || expectedVersion < 1) return out({ error: "ability_version_required" }, 400);
      const { data, error } = await db.rpc("ww_set_awakening_ability_active_atomic", {
        p_room_id: roomId,
        p_ability_id: id,
        p_expected_version: expectedVersion,
        p_active: body.active === true,
      });
      if (error) {
        const message = String(error.message || "").split("\\n")[0];
        if (message.includes("ability_version_conflict")) return out({ error: "ability_version_conflict", message: "能力状态已被其他操作更新，请刷新后重试。" }, 409);
        if (message.includes("ability_not_found")) return out({ error: "ability_not_found" }, 404);
        throw error;
      }
      await logEvent(data.is_active ? "ability_activated" : "ability_deactivated", { abilityId: id, version: data.version });
      return out({ ok: true, ability: data });
    }

    if (action === "list_templates") {
      const { data, error } = await db.from("ww_awakening_templates").select("*").eq("room_id", roomId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      const templates = [];
      for (const template of data || []) {
        const items = await getTemplateItems(template.id);
        templates.push({ ...template, items });
      }
      return out({ ok: true, templates });
    }

    if (action === "save_template") {
      const name = cleanText(body.name, 80);
      const description = cleanText(body.description, 1000);
      if (!name) return out({ error: "template_name_required" }, 400);
      const items = normalizeTemplateItems(body.items);
      const templateId = body.templateId ? String(body.templateId) : null;
      const expectedVersion = templateId ? Number(body.expectedVersion) : null;
      if (templateId && (!Number.isInteger(expectedVersion) || expectedVersion < 1)) {
        return out({ error: "template_version_required" }, 400);
      }
      const { data, error } = await db.rpc("ww_save_awakening_template_atomic", {
        p_room_id: roomId,
        p_room_code_snapshot: roomCode,
        p_template_id: templateId,
        p_expected_version: expectedVersion,
        p_name: name,
        p_description: description,
        p_items: items,
      });
      if (error) {
        const message = String(error.message || "").split("\\n")[0];
        if (message.includes("template_version_conflict")) return out({ error: "template_version_conflict", message: "方案已被其他操作更新，请刷新后再编辑。" }, 409);
        if (message.includes("template_not_found")) return out({ error: "template_not_found" }, 404);
        if (message.includes("template_contains_foreign_or_missing_ability")) return out({ error: "template_contains_foreign_or_missing_ability" }, 400);
        if (message.includes("duplicate_template_ability")) return out({ error: "duplicate_template_ability" }, 400);
        throw error;
      }
      const template = data?.template || null;
      const savedItems = data?.items || [];
      await logEvent(templateId ? "template_updated" : "template_created", { templateId: template?.id, name, version: template?.version });
      return out({ ok: true, template: { ...template, items: savedItems } });
    }

    if (action === "duplicate_template") {
      const source = await getTemplate(String(body.templateId || ""));
      const expectedVersion = Number(body.expectedVersion);
      if (!Number.isInteger(expectedVersion) || expectedVersion < 1) return out({ error: "template_version_required" }, 400);
      const name = cleanText(body.name || (source.name + " 副本"), 80);
      const { data, error } = await db.rpc("ww_duplicate_awakening_template_atomic", {
        p_room_id: roomId, p_room_code_snapshot: roomCode, p_source_template_id: source.id,
        p_expected_version: expectedVersion, p_name: name,
      });
      if (error) {
        const message = String(error.message || "");
        if (message.includes("template_version_conflict")) return out({ error: "template_version_conflict" }, 409);
        if (message.includes("template_not_found")) return out({ error: "template_not_found" }, 404);
        throw error;
      }
      await logEvent("template_duplicated", { sourceTemplateId: source.id, templateId: data.template.id, version: expectedVersion });
      return out({ ok: true, template: { ...data.template, items: data.items || [] } });
    }

    if (action === "set_template_active" || action === "delete_template") {
      const id = String(body.templateId || "");
      const expectedVersion = Number(body.expectedVersion);
      if (!Number.isInteger(expectedVersion) || expectedVersion < 1) return out({ error: "template_version_required" }, 400);
      const active = action === "delete_template" ? false : body.active === true;
      const { data, error } = await db.rpc("ww_set_awakening_template_active_atomic", {
        p_room_id: roomId, p_template_id: id, p_expected_version: expectedVersion, p_active: active,
      });
      if (error) {
        const message = String(error.message || "");
        if (message.includes("template_version_conflict")) return out({ error: "template_version_conflict" }, 409);
        if (message.includes("template_not_found")) return out({ error: "template_not_found" }, 404);
        throw error;
      }
      await logEvent(action === "delete_template" ? "template_deleted" : (active ? "template_activated" : "template_deactivated"),
        { templateId: id, softDelete: action === "delete_template", version: data.version });
      return out({ ok: true, template: data, deleted: action === "delete_template" });
    }

    if (action === "apply_template") {
      const template = await getTemplate(String(body.templateId || ""));
      const expectedVersion = Number(body.expectedVersion);
      if (!Number.isInteger(expectedVersion) || expectedVersion < 1) return out({ error: "template_version_required" }, 400);
      const matchId = String(body.matchId || "");
      if (!/^[0-9a-f-]{36}$/i.test(matchId)) return out({ error: "invalid_match_id" }, 400);
      const { data, error } = await db.rpc("ww_apply_awakening_template_atomic", {
        p_room_id: roomId, p_template_id: template.id, p_expected_version: expectedVersion, p_match_id: matchId,
      });
      if (error) {
        const message = String(error.message || "");
        if (message.includes("template_version_conflict")) return out({ error: "template_version_conflict" }, 409);
        if (message.includes("template_inactive")) return out({ error: "template_inactive" }, 409);
        if (message.includes("template_contains_inactive_or_missing_ability")) return out({ error: "template_contains_inactive_or_missing_ability", message: "方案内含已停用或不存在的能力，请先编辑方案。" }, 409);
        if (message.includes("active_match_not_found")) return out({ error: "active_match_not_found" }, 404);
        if (message.includes("special_cards_disabled_for_match")) return out({ error: "special_cards_disabled_for_match" }, 409);
        throw error;
      }
      await logEvent("template_applied_to_match", { templateId: template.id, matchId, grantsCreated: 0, version: expectedVersion });
      return out({ ok: true, ...data });
    }

    if (action === "export_template") {
      const templateId = String(body.templateId || "");
      if (!/^[0-9a-f-]{36}$/i.test(templateId)) return out({ error: "template_not_found" }, 404);
      const { data, error } = await db.rpc("ww_export_awakening_template_atomic", {
        p_room_id: roomId, p_template_id: templateId,
      });
      if (error) {
        if (String(error.message || "").includes("template_not_found")) return out({ error: "template_not_found" }, 404);
        throw error;
      }
      return out({
        ok: true,
        export: {
          format: "acho-awakening-template", version: 1,
          exportedAt: new Date().toISOString(),
          template: data.template,
          abilities: data.abilities || [],
          items: data.items || [],
        },
      });
    }

    if (action === "import_template") {
      const pack = body.import;
      if (!own(pack) || pack.format !== "acho-awakening-template" || Number(pack.version) !== 1 ||
          !own(pack.template) || !Array.isArray(pack.abilities) || !Array.isArray(pack.items) ||
          pack.abilities.length > 50 || pack.items.length > 50) return out({ error: "invalid_import_package" }, 400);
      const normalizedAbilities = pack.abilities.map((raw: any) => ({
        id: String(raw?.id || ""),
        ...normalizeAbility(raw),
      }));
      const sourceIds = new Set(normalizedAbilities.map((x: any) => x.id));
      if (sourceIds.size !== normalizedAbilities.length || normalizedAbilities.some((x: any) => !x.id)) {
        return out({ error: "invalid_import_ability_ids" }, 400);
      }
      const itemSourceIds = pack.items.map((item: any) => String(item?.ability_id || ""));
      if (new Set(itemSourceIds).size !== itemSourceIds.length ||
          itemSourceIds.some((id: string) => !sourceIds.has(id)) ||
          pack.items.some((item: any) => !own(item?.config_overrides || {}))) {
        return out({ error: "invalid_import_template_items" }, 400);
      }
      const name = cleanText(body.name || pack.template.name || "导入方案", 80);
      if (!name) return out({ error: "template_name_required" }, 400);
      const description = cleanText(pack.template.description, 1000);
      const { data, error } = await db.rpc("ww_import_awakening_template_atomic", {
        p_room_id: roomId,
        p_room_code_snapshot: roomCode,
        p_name: name,
        p_description: description,
        p_abilities: normalizedAbilities,
        p_items: pack.items.map((item: any, index: number) => ({
          ability_id: String(item.ability_id),
          position: Number.isInteger(item.position) ? item.position : index,
          config_overrides: item.config_overrides || {},
        })),
      });
      if (error) {
        const message = String(error.message || "");
        if (message.includes("invalid_import_ability_ids")) return out({ error: "invalid_import_ability_ids" }, 400);
        if (message.includes("invalid_import_template_items")) return out({ error: "invalid_import_template_items" }, 400);
        if (message.includes("invalid_import_ability")) return out({ error: "invalid_import_package" }, 400);
        if (message.includes("invalid_import_package")) return out({ error: "invalid_import_package" }, 400);
        if (message.includes("room_not_found")) return out({ error: "room_not_found_or_expired" }, 404);
        throw error;
      }
      const template = data?.template || null;
      await logEvent("template_imported", { templateId: template?.id, abilityCount: Number(data?.abilityCount || 0) });
      return out({ ok: true, template: { ...template, items: data?.items || [] } });
    }

    if (action === "preview_template") {
      const templateId = String(body.templateId || "");
      const expectedVersion = Number(body.expectedVersion);
      if (!/^[0-9a-f-]{36}$/i.test(templateId)) return out({ error: "template_not_found" }, 404);
      if (!Number.isInteger(expectedVersion) || expectedVersion < 1) return out({ error: "template_version_required" }, 400);
      const { data, error } = await db.rpc("ww_preview_awakening_template_atomic", {
        p_room_id: roomId, p_template_id: templateId, p_expected_version: expectedVersion,
      });
      if (error) {
        const message = String(error.message || "");
        if (message.includes("template_not_found")) return out({ error: "template_not_found" }, 404);
        if (message.includes("template_version_conflict")) return out({ error: "template_version_conflict", message: "方案已更新，请刷新列表后重新预览。" }, 409);
        throw error;
      }
      return out({
        ok: true, applied: false, grantsCreated: 0,
        readyToApply: data.readyToApply === true,
        preview: data,
      });
    }

    return out({ error: "unknown_action" }, 400);
  } catch (error: any) {
    if (error && typeof error === "object" && "status" in error) {
      return out({ error: String(error.message || "request_failed") }, Number(error.status) || 400);
    }
    console.error("acho-werewolf-awakening", error);
    return out({ error: "internal_error" }, 500);
  }
});
