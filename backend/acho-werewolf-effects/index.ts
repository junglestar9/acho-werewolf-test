import { createClient } from "npm:@supabase/supabase-js@2";
import { validateOpeningEffectCard } from "./opening-effect-card-validation.js";
import { buildSwapSettlement, buildPointStoneSettlement, buildRebellionSettlement, buildStealProfessionSkillSettlement, mergeDurablePlayerUpdates } from "./opening-card-settlement-builder.js";
import { buildArbitrationEventSnapshot } from "./arbitration-snapshot.js";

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
const eq = (a: string, b: string) =>
  a.length === b.length && [...a].reduce((n, c, i) => n | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;

const CARD_NAMES = ["换帅", "不信", "复活", "遗志", "反水", "视奸", "点石成渣", "移花接木", "神罚", "反弹"];
const SOURCES = ["awakening_designated", "match_random", "slash"];
const sourceRank: Record<string, number> = { awakening_designated: 0, match_random: 1, slash: 2 };
const sortCards = (cards: any[]) => cards.sort((a,b) => (sourceRank[a.source] ?? 99) - (sourceRank[b.source] ?? 99) || Number(a.grant_sequence || 0) - Number(b.grant_sequence || 0));

async function getActiveMatch(roomId: string) {
  const { data, error } = await db.from("ww_awakening_matches")
    .select("id,room_id,status,match_number,special_cards_in_match,game_started")
    .eq("room_id", roomId).eq("status", "active")
    .order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  if (!data || data.special_cards_in_match !== true) return null;
  return data;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "method_not_allowed" }, 405);

  try {
    const b = await req.json();
    const code = String(b.roomCode || "").trim();
    const action = String(b.action || "");
    if (!/^\d{6}$/.test(code)) return out({ error: "invalid_room_code" }, 400);

    const { data: room, error: roomError } = await db.from("ww_rooms")
      .select("id,status,phase,version,host_token_hash,engine_state,public_state,host_state")
      .eq("room_code", code).maybeSingle();
    if (roomError) throw roomError;
    if (!room) return out({ error: "room_not_found" }, 404);

    const isHostAction = [
      "host_list_cards", "host_list_submissions", "grant_card",
      "confirm_card", "reject_card", "cancel_card",
      "freeze_player_cards", "restore_player_cards", "invalidate_player_cards",
      "reclaim_card", "validate_opening_card", "execute_opening_card",
      "host_prepare_divine_defense", "host_resolve_divine_defense_timeout",
      "host_start_divine_punishment", "host_list_divine_chains",
      "host_confirm_divine_terminal_decision", "host_finalize_divine_punishment",
    ].includes(action);

    let actorPlayerId: string | null = null;
    if (isHostAction) {
      const hostToken = String(b.hostToken || "");
      if (!hostToken || !eq(await hash(hostToken), String(room.host_token_hash || ""))) {
        return out({ error: "invalid_host_token" }, 403);
      }
    } else {
      const playerToken = String(b.playerToken || "");
      if (!playerToken) return out({ error: "missing_player_token" }, 400);
      const { data: players, error } = await db.from("ww_players")
        .select("id,token_hash,is_alive")
        .eq("room_id", room.id);
      if (error) throw error;
      const tokenHash = await hash(playerToken);
      const player = (players || []).find((p: any) => eq(String(p.token_hash || ""), tokenHash));
      if (!player) return out({ error: "invalid_player_token" }, 403);
      actorPlayerId = String(player.id);
      if (!player.is_alive && action === "submit_card") return out({ error: "player_eliminated" }, 403);
    }

    const match = await getActiveMatch(room.id);
    if (!match) return out({ error: "effect_cards_not_enabled_for_active_match" }, 409);

    if (action === "host_confirm_divine_terminal_decision") {
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      const chainId = String(b.chainId || "");
      const requestId = String(b.requestId || "");
      const unbeliefOutcome = b.unbeliefOutcome == null ? null : String(b.unbeliefOutcome);
      const guardianOutcome = b.guardianOutcome == null ? null : String(b.guardianOutcome);
      if (!uuid.test(chainId) || !uuid.test(requestId) ||
          (unbeliefOutcome !== null && !["success", "failed"].includes(unbeliefOutcome)) ||
          (guardianOutcome !== null && !["success", "failure"].includes(guardianOutcome))) {
        return out({ error: "invalid_divine_terminal_decision_input" }, 400);
      }
      // Guardian identity is deliberately not accepted from the client.
      // The RPC derives the active, unused relation from the locked room snapshot.
      if (Object.prototype.hasOwnProperty.call(b, "guardianId")) {
        return out({ error: "guardian_id_must_be_derived_from_room_state" }, 400);
      }
      const { data, error } = await db.rpc("ww_divine_punishment_terminal_decision_atomic", {
        p_chain_id: chainId,
        p_request_id: requestId,
        p_unbelief_outcome: unbeliefOutcome,
        p_guardian_outcome: guardianOutcome,
      });
      if (error) {
        const message = String(error.message || "divine_terminal_decision_failed").split("\\n")[0];
        return out({ error: message }, 409);
      }
      return out({ ok: true, terminalDecision: data });
    }

    if (action === "host_finalize_divine_punishment") {
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      const chainId = String(b.chainId || "");
      const requestId = String(b.requestId || "");
      if (!uuid.test(chainId) || !uuid.test(requestId)) {
        return out({ error: "invalid_divine_finalization_input" }, 400);
      }
      const { data, error } = await db.rpc("ww_divine_punishment_finalize_atomic", {
        p_chain_id: chainId,
        p_request_id: requestId,
      });
      if (error) {
        const message = String(error.message || "divine_finalization_failed").split("\\n")[0];
        return out({ error: message }, 409);
      }
      return out({ ok: true, finalization: data });
    }

    if (action === "execute_opening_card") {
      const submissionId = String(b.submissionId || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(submissionId)) {
        return out({ error: "invalid_submission_id" }, 400);
      }
      // Players submit during the shared 60-second window. Host settlement
      // happens only after that window has resolved, while the room is still waiting.
      if (room.status !== "waiting" || match.game_started === true ||
          room.engine_state?.openingOperations?.status !== "resolved") {
        return out({
          error: "opening_operations_not_resolved",
          message: "请先结束统一60秒操作窗口并完成开局操作结算，再执行开局效果卡",
        }, 409);
      }

      const { data: submission, error: submissionError } = await db.from("ww_effect_card_submissions")
        .select("id,card_id,player_id,request_payload,status,match_id,room_id,round_number,counts_toward_round_quota")
        .eq("id", submissionId).eq("match_id", match.id).eq("room_id", room.id).maybeSingle();
      if (submissionError) throw submissionError;
      if (!submission) return out({ error: "submission_not_found" }, 404);
      if (!["awaiting_confirmation", "processing"].includes(submission.status)) {
        return out({ error: "submission_not_executable" }, 409);
      }

      const { data: card, error: cardError } = await db.from("ww_effect_cards")
        .select("id,card_name,status,player_id")
        .eq("id", submission.card_id).eq("match_id", match.id).eq("room_id", room.id).maybeSingle();
      if (cardError) throw cardError;
      if (!card || !["换帅", "点石成渣", "反水", "移花接木"].includes(card.card_name) ||
          String(card.player_id) !== String(submission.player_id)) {
        return out({ error: "opening_card_not_supported" }, 409);
      }

      const arbitrationEventKey = "opening-effect-card:" + String(submission.id);
      const { data: activeArbitrations, error: activeArbitrationError } = await db.from("ww_host_arbitrations")
        .select("id,event_key,event_number,status,involved_player_ids,issue")
        .eq("room_id", room.id).in("status", ["pending", "confirmed"])
        .overlaps("affected_scopes", ["awakening", "identity_changes", "victory_checks"])
        .order("created_at", { ascending: true }).limit(20);
      if (activeArbitrationError) throw activeArbitrationError;
      const involvedNow = new Set([
        submission.player_id,
        submission.request_payload?.playerAId,
        submission.request_payload?.playerBId,
        submission.request_payload?.targetPlayerId,
      ].filter(Boolean).map(String));
      for (const pending of activeArbitrations || []) {
        const pendingIds = (pending.involved_player_ids || []).map(String);
        const overlapsPlayers = !pendingIds.length || pendingIds.some((id: string) => involvedNow.has(id));
        if (pending.event_key === arbitrationEventKey) {
          return out({
            ok: true, awaitingHostArbitration: true,
            arbitration: { id: pending.id, eventNumber: pending.event_number, status: pending.status, existing: true },
            reason: pending.issue, executable: false,
          });
        }
        if (overlapsPlayers) {
          return out({
            error: "arbitration_pending",
            message: "相关玩家的身份、觉醒或胜负结算正在等待主持人裁定",
            eventNumber: pending.event_number,
          }, 409);
        }
      }

      const { data: players, error: playersError } = await db.from("ww_players")
        .select("id,seat,display_name,is_online,role,is_alive,private_state")
        .eq("room_id", room.id);
      if (playersError) throw playersError;

      const buildArgs = {
        room: { id: room.id, version: room.version, status: room.status },
        submission,
        card,
        engineState: room.engine_state || {},
        hostState: room.host_state || {},
        publicState: room.public_state || {},
      };
      const built = card.card_name === "换帅"
        ? buildSwapSettlement(buildArgs)
        : card.card_name === "点石成渣"
          ? buildPointStoneSettlement(buildArgs)
          : card.card_name === "反水"
            ? buildRebellionSettlement(buildArgs)
            : buildStealProfessionSkillSettlement(buildArgs);
      if (built.status !== "planned") {
        if (built.reason === "profession_steal_whitelist_not_configured") {
          return out({
            error: "profession_steal_whitelist_not_configured",
            message: "主持人尚未明确设置可偷取职业。请先保存移花接木职业设置，再重试本次提交。",
            requiresHostSettings: true,
            executable: false,
          }, 409);
        }
        if (built.status === "awaiting_host_arbitration") {
          // Only genuine rule gaps enter arbitration. Missing authoritative
          // snapshots or identity data must use recovery, never host guessing.
          const arbitrationEligibleReasons = new Set([
            "target_role_not_classified_as_profession",
          ]);
          if (!arbitrationEligibleReasons.has(String(built.reason || ""))) {
            return out({
              error: "arbitration_not_allowed_for_state_recovery",
              reason: String(built.reason || "authoritative_state_incomplete"),
              executable: false,
              requiresHostArbitration: false,
            }, 409);
          }
          const eventKey = "opening-effect-card:" + String(submission.id);
          const { data: existingArbitration, error: existingArbitrationError } = await db.from("ww_host_arbitrations")
            .select("id,event_number,status")
            .eq("room_id", room.id).eq("event_key", eventKey)
            .in("status", ["pending", "confirmed", "applied", "failed"])
            .order("created_at", { ascending: false }).limit(1).maybeSingle();
          if (existingArbitrationError) throw existingArbitrationError;
          if (existingArbitration) {
            return out({
              ok: true, awaitingHostArbitration: true,
              arbitration: { id: existingArbitration.id, eventNumber: existingArbitration.event_number, status: existingArbitration.status, existing: true },
              reason: String(built.reason || "uncovered_effect_interaction"),
              executable: false,
            });
          }

          const involvedPlayerIds = [...new Set([
            submission.player_id,
            submission.request_payload?.playerAId,
            submission.request_payload?.playerBId,
            submission.request_payload?.targetPlayerId,
          ].filter((id) => typeof id === "string" && (players || []).some((p: any) => String(p.id) === String(id))).map(String))];
          const snapshotEngine = {
            ...(room.engine_state || {}),
            players: (players || []).map((p: any) => ({
              id: String(p.id), seat: Number(p.seat || 0), name: String(p.display_name || ""),
              role: p.role || null, faction: p.private_state?.faction || (p.role === "wolf" ? "wolf" : p.role ? "good" : null),
              privateState: p.private_state || {}, alive: p.is_alive !== false, online: p.is_online !== false,
            })),
          };
          const [cardsResult, submissionsResult, cardLogsResult, awakeningsResult, awakeningEventsResult] = await Promise.all([
            db.from("ww_effect_cards").select("id,player_id,card_name,source,grant_sequence,counts_toward_round_quota,status,used_at,used_round,metadata,granted_at").eq("match_id", match.id).order("grant_sequence"),
            db.from("ww_effect_card_submissions").select("id,card_id,player_id,submission_sequence,round_number,status,counts_toward_round_quota,request_payload,result_payload,submitted_at,confirmed_at,completed_at,error_code").eq("match_id", match.id).order("submission_sequence"),
            db.from("ww_effect_card_logs").select("id,card_id,submission_id,actor_type,actor_player_id,action,details,created_at").eq("match_id", match.id).order("created_at", { ascending: false }).limit(60),
            db.from("ww_player_awakenings").select("id,player_id,player_name_snapshot,player_seat_snapshot,ability_snapshot,granted_uses,remaining_uses,status,visibility,presentation_mode,stacking_decision,effect_state,granted_at,activated_at,revoked_at").eq("match_id", match.id).order("granted_at"),
            db.from("ww_awakening_event_logs").select("id,awakening_id,actor_type,actor_player_id,actor_label,event_type,payload,created_at").eq("match_id", match.id).order("created_at", { ascending: false }).limit(60),
          ]);
          for (const result of [cardsResult, submissionsResult, cardLogsResult, awakeningsResult, awakeningEventsResult]) {
            if (result.error) throw result.error;
          }
          const eventSnapshot = buildArbitrationEventSnapshot({
            room, status: room.status, phase: room.phase, engineState: snapshotEngine,
            hostState: room.host_state || {}, publicState: room.public_state || {},
            specialSystems: {
              match: { id: match.id, matchNumber: match.match_number, status: match.status, gameStarted: match.game_started === true },
              cards: cardsResult.data || [],
              submissions: submissionsResult.data || [],
              cardLogs: (cardLogsResult.data || []).reverse(),
              awakenings: awakeningsResult.data || [],
              awakeningEvents: (awakeningEventsResult.data || []).reverse(),
            },
            event: {
              eventKey, phase: "opening",
              triggerReason: "uncovered_combination",
              issue: String(built.reason || "开局效果卡遇到未覆盖的交互组合"),
              affectedScopes: ["awakening", "identity_changes", "victory_checks"],
              involvedPlayerIds,
            },
          });
          const { data: opened, error: openError } = await db.rpc("ww_open_host_arbitration", {
            p_room_id: room.id,
            p_event_key: eventKey,
            p_phase: "opening",
            p_trigger_reason: "uncovered_combination",
            p_issue: String(card.card_name + "： " + (built.reason || "遇到未覆盖的交互组合")).slice(0, 3000),
            p_affected_scopes: ["awakening", "identity_changes", "victory_checks"],
            p_involved_player_ids: involvedPlayerIds,
            p_event_snapshot: eventSnapshot,
            p_candidate_results: [],
          });
          if (openError) throw openError;
          const row = Array.isArray(opened) ? opened[0] : opened;
          return out({
            ok: true, awaitingHostArbitration: true,
            arbitration: { id: row?.arbitration_id, eventNumber: row?.event_number, status: "pending", existing: !!row?.existing },
            reason: String(built.reason || "uncovered_effect_interaction"),
            executable: false,
          });
        }
        return out({
          error: built.reason || built.status,
          validation: built,
          executable: false,
          requiresHostArbitration: false,
        }, 409);
      }

      // Refuse to commit when any involved player's durable identity/alive
      // state differs from the engine snapshot, including 移花接木 where the
      // target is not itself mutated by the settlement.
      const involvedIds = [...new Set([
        submission.player_id,
        submission.request_payload?.playerAId,
        submission.request_payload?.playerBId,
        submission.request_payload?.targetPlayerId,
      ].filter(Boolean).map(String))];
      for (const playerId of involvedIds) {
        const row = (players || []).find((p: any) => String(p.id) === playerId);
        const snapshot = (room.engine_state?.players || []).find((p: any) => String(p.id) === playerId);
        const snapshotAlive = snapshot && snapshot.alive !== false && snapshot.is_alive !== false;
        if (!row || !snapshot || String(row.role || "") !== String(snapshot.role || "") ||
            Boolean(row.is_alive) !== Boolean(snapshotAlive)) {
          return out({ error: "player_identity_snapshot_mismatch", playerId }, 409);
        }
      }
      for (const update of built.playerUpdates) {
        const row = (players || []).find((p: any) => String(p.id) === String(update.player_id));
        if (!row || !row.is_alive || String(row.role) !== String(
          (room.engine_state?.players || []).find((p: any) => String(p.id) === String(update.player_id))?.role
        )) {
          return out({ error: "player_identity_snapshot_mismatch" }, 409);
        }
      }

      // Merge partial updates into the latest durable rows before committing.
      const durablePlayerUpdates = mergeDurablePlayerUpdates(built.playerUpdates || [], players || []);

      const { data: settled, error: settleError } = await db.rpc("ww_settle_opening_effect_card", {
        p_submission_id: submission.id,
        p_expected_room_version: built.expectedRoomVersion,
        p_success: built.success !== false,
        p_engine_state: built.engineState,
        p_public_state: built.publicState,
        p_host_state: built.hostState,
        p_player_updates: durablePlayerUpdates,
        p_events: built.events,
        p_result_payload: built.resultPayload,
        p_error_code: null,
        p_consume_on_failure: built.consumeOnFailure === true,
      });
      if (settleError) {
        const message = String(settleError.message || "opening_card_settlement_failed");
        return out({ error: message.split("\\n")[0] }, settleError.code === "40001" ? 409 : 409);
      }
      return out({
        ok: true,
        settlement: settled,
        effect: built.resultPayload?.effect,
        recheckVictory: built.recheckVictory,
      });
    }

    if (action === "validate_opening_card") {
      const cardName = String(b.cardName || "");
      const submissionId = String(b.submissionId || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(submissionId)) {
        return out({ error: "invalid_submission_id" }, 400);
      }
      const { data: submission, error: submissionError } = await db.from("ww_effect_card_submissions")
        .select("id,card_id,player_id,request_payload,status,match_id,room_id")
        .eq("id", submissionId).eq("match_id", match.id).maybeSingle();
      if (submissionError) throw submissionError;
      if (!submission) return out({ error: "submission_not_found" }, 404);
      if (submission.status !== "processing") return out({ error: "submission_not_processing" }, 409);
      const { data: card, error: cardError } = await db.from("ww_effect_cards")
        .select("id,card_name,status,player_id")
        .eq("id", submission.card_id).eq("match_id", match.id).maybeSingle();
      if (cardError) throw cardError;
      if (!card || card.card_name !== cardName || card.status !== "processing") {
        return out({ error: "submission_card_mismatch" }, 409);
      }
      const { data: players, error: playersError } = await db.from("ww_players")
        .select("id,role,is_alive,private_state")
        .eq("room_id", room.id);
      if (playersError) throw playersError;
      const result = validateOpeningEffectCard({
        cardName,
        actorId: submission.player_id,
        payload: submission.request_payload || {},
        room: {
          status: room.status,
          gameStarted: room.status !== "waiting" || match.game_started === true,
        },
        players: (players || []).map((p: any) => ({
          id: p.id, role: p.role, is_alive: p.is_alive,
          alive: p.is_alive, privateState: p.private_state || {},
        })),
        // Host-only settings must be explicitly persisted before this endpoint
        // can authorize rebellion or newly-added profession theft.
        hostSettings: room.engine_state?.effectCardSettings || {},
      });
      return out({ ok: true, validation: result, executable: false,
        note: "Validation only. No identity, faction, skill or card state has been mutated." });
    }

    if (action === "host_list_cards") {
      const { data, error } = await db.from("ww_effect_cards")
        .select("id,player_id,card_name,source,counts_toward_round_quota,status,granted_at,used_at,used_round,invalid_reason,grant_sequence")
        .eq("match_id", match.id).order("grant_sequence");
      if (error) throw error;
      return out({ ok: true, cards: sortCards(data || []) });
    }

    if (action === "host_list_submissions") {
      const { data, error } = await db.from("ww_effect_card_submissions")
        .select("id,card_id,player_id,round_number,status,request_payload,result_payload,submitted_at,confirmed_at,completed_at,error_code,submission_sequence")
        .eq("match_id", match.id).order("submission_sequence");
      if (error) throw error;
      return out({ ok: true, submissions: data || [] });
    }

    if (action === "my_cards") {
      const { data, error } = await db.from("ww_effect_cards")
        .select("id,card_name,source,counts_toward_round_quota,status,granted_at,used_at,used_round,invalid_reason,grant_sequence")
        .eq("match_id", match.id).eq("player_id", actorPlayerId).order("grant_sequence");
      if (error) throw error;
      return out({ ok: true, cards: data || [] });
    }

    if (action === "my_submissions") {
      // Player tokens may read only their own submission history. Never expose
      // another player's targets, payloads, or host decisions.
      const { data, error } = await db.from("ww_effect_card_submissions")
        .select("id,card_id,status,round_number,submitted_at,confirmed_at,completed_at,error_code,submission_sequence,result_payload")
        .eq("match_id", match.id).eq("room_id", room.id).eq("player_id", actorPlayerId)
        .order("submission_sequence", { ascending: false }).limit(30);
      if (error) throw error;
      return out({ ok: true, submissions: data || [] });
    }

    if (action === "host_start_divine_punishment") {
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      const submissionId = String(b.submissionId || "");
      const requestId = String(b.requestId || "");
      const targetPlayerId = String(b.targetPlayerId || "");
      if (!uuid.test(submissionId) || !uuid.test(requestId) || !uuid.test(targetPlayerId)) {
        return out({ error: "invalid_divine_punishment_start_input" }, 400);
      }
      const { data, error } = await db.rpc("ww_divine_punishment_start_atomic", {
        p_submission_id: submissionId,
        p_request_id: requestId,
        p_target_player_id: targetPlayerId,
      });
      if (error) return out({ error: String(error.message || "divine_punishment_start_failed").split("\\n")[0] }, 409);
      return out({ ok: true, chain: data });
    }

    if (action === "my_divine_punishment") {
      const { data: chains, error } = await db.from("ww_divine_punishment_chains")
        .select("id,status,pending_action,pending_payload,current_target_player_id")
        .eq("match_id", match.id).eq("room_id", room.id)
        .eq("current_target_player_id", actorPlayerId)
        .in("status", ["active", "awaiting_player_choice", "awaiting_unbelief_resolution", "awaiting_guardian_roll", "awaiting_host_arbitration"])
        .order("created_at", { ascending: false });
      if (error) throw error;
      return out({ ok: true, chains: (chains || []).map((chain: any) => ({
        id: chain.id, status: chain.status, pendingAction: chain.pending_action,
        deadline: chain.pending_payload?.deadline || null,
        choices: chain.pending_payload?.choices || [],
      })) });
    }

    if (action === "divine_defense_choice") {
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      const chainId = String(b.chainId || "");
      const requestId = String(b.requestId || "");
      const choice = b.choice == null ? null : String(b.choice);
      if (!uuid.test(chainId) || !uuid.test(requestId) ||
          (choice !== null && choice !== "不信" && choice !== "反弹")) {
        return out({ error: "invalid_divine_defense_choice_input" }, 400);
      }
      const { data: actor, error: actorError } = await db.from("ww_players")
        .select("id,is_alive").eq("id", actorPlayerId).eq("room_id", room.id).maybeSingle();
      if (actorError) throw actorError;
      if (!actor || actor.is_alive !== true) return out({ error: "player_not_alive" }, 403);
      const { data, error } = await db.rpc("ww_divine_punishment_defense_choice_atomic", {
        p_chain_id: chainId, p_request_id: requestId,
        p_actor_player_id: actorPlayerId, p_choice: choice, p_timed_out: false,
      });
      if (error) return out({ error: String(error.message || "divine_defense_choice_failed").split("\\n")[0] }, 409);
      return out({ ok: true, defense: data });
    }

    if (action === "host_list_divine_chains") {
      const { data, error } = await db.from("ww_divine_punishment_chains")
        .select("id,status,pending_action,pending_payload,current_target_player_id,previous_target_player_id,attacker_player_id,step_number,termination_reason,created_at,completed_at")
        .eq("room_id", room.id).eq("match_id", match.id)
        .in("status", ["active", "awaiting_player_choice", "awaiting_unbelief_resolution", "awaiting_guardian_roll", "awaiting_host_arbitration", "awaiting_terminal_settlement", "terminated", "completed"])
        .order("created_at", { ascending: true });
      if (error) throw error;
      const ids = [...new Set((data || []).flatMap((x: any) => [
        x.current_target_player_id, x.previous_target_player_id, x.attacker_player_id,
      ]).filter(Boolean))];
      const { data: people, error: peopleError } = await db.from("ww_players")
        .select("id,seat,display_name,is_alive").in("id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
      if (peopleError) throw peopleError;
      const byId = new Map((people || []).map((p: any) => [String(p.id), p]));
      // A divine-punishment chain explicitly marked by its server-side
      // state machine as awaiting_host_arbitration is a real runtime rule gap.
      // Convert it into a durable host arbitration automatically; never ask
      // the host to manually register the event. Technical/data-recovery
      // failures do not enter this path.
      const unresolvedChains = (data || []).filter((x: any) =>
        x.status === "awaiting_host_arbitration"
      );
      if (unresolvedChains.length) {
        const { data: roomPlayers, error: roomPlayersError } = await db.from("ww_players")
          .select("id,seat,display_name,is_online,role,is_alive,private_state")
          .eq("room_id", room.id);
        if (roomPlayersError) throw roomPlayersError;
        const snapshotPlayers = (roomPlayers || []).map((p: any) => ({
          id: String(p.id), seat: Number(p.seat || 0), name: String(p.display_name || ""),
          role: p.role || null,
          faction: p.private_state?.faction || (p.role === "wolf" ? "wolf" : p.role ? "good" : null),
          privateState: p.private_state || {}, alive: p.is_alive !== false, online: p.is_online !== false,
        }));
        const playerIdsInRoom = new Set(snapshotPlayers.map((p: any) => String(p.id)));
        for (const chain of unresolvedChains) {
          const eventKey = "divine-punishment-runtime:" + String(chain.id);
          const involvedPlayerIds = [...new Set([
            chain.attacker_player_id, chain.previous_target_player_id, chain.current_target_player_id,
          ].filter((id: any) => id && playerIdsInRoom.has(String(id))).map(String))];
          const { data: existing, error: existingError } = await db.from("ww_host_arbitrations")
            .select("id,event_number,status")
            .eq("room_id", room.id).eq("event_key", eventKey)
            .in("status", ["pending", "confirmed", "applied", "failed"])
            .order("created_at", { ascending: false }).limit(1).maybeSingle();
          if (existingError) throw existingError;
          if (existing) continue;
          const pendingAction = String(chain.pending_action || "unknown");
          const issue = ("神罚链运行中遇到系统无法自动判定的特殊情况：" + pendingAction +
            "。相关链条已暂停，等待主持人裁定。").slice(0, 3000);
          const engineSnapshot = {
            ...(room.engine_state || {}),
            players: snapshotPlayers,
          };
          const eventSnapshot = buildArbitrationEventSnapshot({
            room, status: room.status, phase: room.phase,
            engineState: engineSnapshot, hostState: room.host_state || {},
            publicState: room.public_state || {},
            specialSystems: {
              match: { id: match.id, matchNumber: match.match_number, status: match.status, gameStarted: match.game_started === true },
              divinePunishmentChains: [{
                id: chain.id, status: chain.status, pendingAction: chain.pending_action,
                pendingPayload: chain.pending_payload || {}, stepNumber: chain.step_number,
                attackerPlayerId: chain.attacker_player_id || null,
                previousTargetPlayerId: chain.previous_target_player_id || null,
                currentTargetPlayerId: chain.current_target_player_id || null,
                terminationReason: chain.termination_reason || null,
              }],
            },
            event: {
              eventKey, phase: String(room.phase || "runtime"),
              triggerReason: "uncovered_combination", issue,
              affectedScopes: ["night_actions", "night_resolution", "victory_checks"],
              involvedPlayerIds,
            },
          });
          const { data: opened, error: openError } = await db.rpc("ww_open_host_arbitration", {
            p_room_id: room.id, p_event_key: eventKey,
            p_phase: String(room.phase || "runtime"),
            p_trigger_reason: "uncovered_combination", p_issue: issue,
            p_affected_scopes: ["night_actions", "night_resolution", "victory_checks"],
            p_involved_player_ids: involvedPlayerIds,
            p_event_snapshot: eventSnapshot, p_candidate_results: [],
          });
          if (openError) throw openError;
          const row = Array.isArray(opened) ? opened[0] : opened;
          if (!row?.arbitration_id) throw new Error("divine_punishment_arbitration_create_failed");
        }
      }
      return out({ ok: true, chains: (data || []).map((x: any) => ({
        id: x.id, status: x.status, pendingAction: x.pending_action,
        pendingPayload: x.pending_payload || {}, stepNumber: x.step_number,
        terminationReason: x.termination_reason || null,
        createdAt: x.created_at, completedAt: x.completed_at || null,
        currentTarget: byId.get(String(x.current_target_player_id)) || null,
        previousTarget: byId.get(String(x.previous_target_player_id)) || null,
        attacker: byId.get(String(x.attacker_player_id)) || null,
      })) });
    }

    if (action === "host_prepare_divine_defense" || action === "host_resolve_divine_defense_timeout") {
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      const chainId = String(b.chainId || "");
      const requestId = String(b.requestId || "");
      if (!uuid.test(chainId) || !uuid.test(requestId)) return out({ error: "invalid_divine_defense_input" }, 400);
      const { data: chain, error: chainError } = await db.from("ww_divine_punishment_chains")
        .select("id,current_target_player_id,status,pending_action")
        .eq("id", chainId).eq("room_id", room.id).eq("match_id", match.id).maybeSingle();
      if (chainError) throw chainError;
      if (!chain) return out({ error: "divine_chain_not_found" }, 404);
      const { data, error } = await db.rpc("ww_divine_punishment_defense_choice_atomic", {
        p_chain_id: chainId, p_request_id: requestId,
        p_actor_player_id: chain.current_target_player_id,
        p_choice: null, p_timed_out: action === "host_resolve_divine_defense_timeout",
      });
      if (error) return out({ error: String(error.message || "divine_defense_checkpoint_failed").split("\\n")[0] }, 409);
      return out({ ok: true, defense: data });
    }

    if (action === "reflect_divine_punishment") {
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      const chainId = String(b.chainId || "");
      const requestId = String(b.requestId || "");
      const reflectionCardId = String(b.reflectionCardId || "");
      if (!uuid.test(chainId) || !uuid.test(requestId) || !uuid.test(reflectionCardId)) {
        return out({ error: "invalid_divine_reflection_input" }, 400);
      }
      const { data: actor, error: actorError } = await db.from("ww_players")
        .select("id,is_alive").eq("id", actorPlayerId).eq("room_id", room.id).maybeSingle();
      if (actorError) throw actorError;
      if (!actor || actor.is_alive !== true) return out({ error: "player_not_alive" }, 403);

      const { data, error } = await db.rpc("ww_divine_punishment_reflect_atomic", {
        p_chain_id: chainId,
        p_request_id: requestId,
        p_actor_player_id: actorPlayerId,
        p_reflection_card_id: reflectionCardId,
      });
      if (error) {
        const message = String(error.message || "divine_reflection_failed").split("\\n")[0];
        return out({ error: message }, 409);
      }
      return out({ ok: true, reflection: data });
    }

    if (action === "grant_card") {
      const playerId = String(b.playerId || "");
      const cardName = String(b.cardName || "");
      const source = "awakening_designated";
      const requestId = String(b.grantRequestId || "");
      if (!playerId || !CARD_NAMES.includes(cardName) ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
        return out({ error: "invalid_grant_input" }, 400);
      }
      const { data, error } = await db.rpc("ww_grant_effect_card", {
        p_match_id: match.id, p_player_id: playerId, p_card_name: cardName,
        p_source: source, p_grant_request_id: requestId,
        p_metadata: b.metadata && typeof b.metadata === "object" ? b.metadata : {},
      });
      if (error) {
        const message = String(error.message || "grant_failed");
        return out({ error: message.split("\n")[0] }, 409);
      }
      return out(data);
    }

    if (action === "submit_card") {
      const cardId = String(b.cardId || "");
      const round = Math.max(1, Number(room.engine_state?.round) || 1);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cardId)) {
        return out({ error: "invalid_card_id" }, 400);
      }
      const safePayload = b.payload && typeof b.payload === "object" && !Array.isArray(b.payload) ? b.payload : {};
      const { data: ownedCard, error: ownedCardError } = await db.from("ww_effect_cards")
        .select("id,card_name,status,player_id").eq("id", cardId).eq("match_id", match.id)
        .eq("room_id", room.id).eq("player_id", actorPlayerId).maybeSingle();
      if (ownedCardError) throw ownedCardError;
      if (!ownedCard) return out({ error: "card_not_owned" }, 403);
      const openingCardNames = new Set(["换帅", "点石成渣", "反水", "移花接木"]);
      if (openingCardNames.has(ownedCard.card_name)) {
        const opening = room.engine_state?.openingOperations;
        if (room.status !== "waiting" || match.game_started === true ||
            opening?.status !== "collecting" || Number(opening.deadline || 0) <= Date.now()) {
          return out({ error: "opening_card_window_closed", message: "这张卡只能在开局前统一60秒操作窗口内提交" }, 409);
        }
      }
      if (ownedCard.card_name === "换帅") {
        const playerAId = String(safePayload.playerAId || "");
        const playerBId = String(safePayload.playerBId || "");
        if (playerAId !== String(actorPlayerId) || !playerBId || playerAId === playerBId) {
          return out({ error: "invalid_swap_targets" }, 400);
        }
        const statePlayers = Array.isArray(room.engine_state?.players) ? room.engine_state.players : [];
        const a = statePlayers.find((p: any) => String(p.id) === playerAId);
        const target = statePlayers.find((p: any) => String(p.id) === playerBId);
        if (!a || !target || a.alive === false || a.is_alive === false || target.alive === false || target.is_alive === false ||
            !a.role || !target.role) return out({ error: "swap_targets_must_be_alive_and_assigned" }, 409);
      }
      if (ownedCard.card_name === "点石成渣" || ownedCard.card_name === "移花接木") {
        const targetPlayerId = String(safePayload.targetPlayerId || "");
        if (!targetPlayerId) return out({ error: "target_player_required" }, 400);
        const { data: target, error: targetError } = await db.from("ww_players")
          .select("id,role,is_alive").eq("id", targetPlayerId).eq("room_id", room.id).maybeSingle();
        if (targetError) throw targetError;
        if (!target || target.is_alive !== true || !target.role) {
          return out({ error: "target_must_be_alive_and_assigned" }, 409);
        }
      }
      // Submission is a mutation too: do not let a new effect-card request
      // enter the queue while a related identity/awakening/victory event awaits host arbitration.
      const involvedNow = new Set([
        actorPlayerId,
        safePayload.playerAId,
        safePayload.playerBId,
        safePayload.targetPlayerId,
      ].filter(Boolean).map(String));
      const { data: pendingArbitrations, error: arbitrationError } = await db.from("ww_host_arbitrations")
        .select("event_number,involved_player_ids")
        .eq("room_id", room.id).in("status", ["pending", "confirmed"])
        .overlaps("affected_scopes", ["awakening", "identity_changes", "victory_checks"])
        .order("created_at", { ascending: true }).limit(20);
      if (arbitrationError) throw arbitrationError;
      for (const pending of pendingArbitrations || []) {
        const pendingIds = (pending.involved_player_ids || []).map(String);
        if (!pendingIds.length || pendingIds.some((id: string) => involvedNow.has(id))) {
          return out({
            error: "arbitration_pending",
            message: "相关玩家的身份、觉醒或胜负结算正在等待主持人裁定",
            eventNumber: pending.event_number,
          }, 409);
        }
      }
      const { data, error } = await db.rpc("ww_submit_effect_card", {
        p_match_id: match.id, p_player_id: actorPlayerId, p_card_id: cardId,
        p_round_number: round, p_request_payload: safePayload,
      });
      if (error) return out({ error: String(error.message || "card_submit_failed").split("\n")[0] }, 409);
      return out(data, 201);
    }

    if (action === "confirm_card" || action === "reject_card" || action === "cancel_card") {
      const submissionId = String(b.submissionId || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(submissionId)) {
        return out({ error: "invalid_submission_id" }, 400);
      }
      let rpc: string;
      let args: Record<string, unknown>;
      if (action === "confirm_card") {
        // No card currently has a complete server-side executor + atomic
        // settlement path. Never reserve a physical card in "processing"
        // until its effect can be durably applied in the same transaction.
        return out({
          error: "effect_executor_not_ready",
          message: "该效果卡的服务端执行器尚未接通，暂不能确认执行；请保留提交，等待功能完成。",
        }, 409);
      } else if (action === "reject_card") {
        rpc = "ww_reject_effect_card";
        args = { p_submission_id: submissionId, p_reason: String(b.reason || "host_rejected").slice(0, 160) };
      } else {
        rpc = "ww_cancel_effect_card_submission";
        args = { p_submission_id: submissionId, p_host_cancel: true };
      }
      const { data, error } = await db.rpc(rpc, args);
      if (error) return out({ error: String(error.message || "submission_action_failed").split("\n")[0] }, 409);
      return out(data);
    }

    if (action === "freeze_player_cards" || action === "restore_player_cards" || action === "invalidate_player_cards") {
      const playerId = String(b.playerId || "");
      if (!playerId) return out({ error: "player_id_required" }, 400);
      const state = action === "freeze_player_cards" ? "freeze" :
        action === "restore_player_cards" ? "restore" : "invalidate";
      const { data, error } = await db.rpc("ww_set_effect_cards_player_state", {
        p_match_id: match.id, p_player_id: playerId, p_state: state,
        p_reason: String(b.reason || "player_left").slice(0, 160),
      });
      if (error) return out({ error: String(error.message || "card_state_update_failed").split("\n")[0] }, 409);
      return out(data);
    }

    if (action === "reclaim_card") {
      const cardId = String(b.cardId || "");
      if (!cardId) return out({ error: "card_id_required" }, 400);
      const { data, error } = await db.rpc("ww_reclaim_effect_card", {
        p_match_id: match.id, p_card_id: cardId,
      });
      if (error) return out({ error: String(error.message || "card_reclaim_failed").split("\n")[0] }, 409);
      return out(data);
    }

    return out({ error: "unsupported_action" }, 400);
  } catch (error) {
    console.error("effect_card_error", error);
    return out({ error: "internal_error" }, 500);
  }
});
