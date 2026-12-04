import { planSwapProfessionIdentity, planPointStoneToVillager } from "./opening-effect-card-plans.js";

const ROLE_NAMES = Object.freeze({
  villager: "平民",
  wolf: "夜枭",
  witch: "掌药者",
  hunter: "游侠",
  seer: "言灵师",
});
const clone = (value) => structuredClone(value);

/**
 * Builds a server-side, audience-safe settlement payload for 换帅.
 * Inputs must be freshly loaded by the authenticated Edge Function.
 * The function does not write to the database.
 */
export function buildSwapSettlement({
  room,
  submission,
  card,
  engineState,
  hostState,
  publicState,
}) {
  if (!room?.id || !Number.isInteger(Number(room.version))) {
    return { status: "invalid", reason: "room_snapshot_incomplete" };
  }
  if (room.status !== "waiting" || !["awaiting_confirmation", "processing"].includes(submission?.status) ||
      card?.status !== (submission?.status === "awaiting_confirmation" ? "available" : "processing") || card?.card_name !== "换帅" ||
      String(submission.card_id) !== String(card.id) ||
      String(submission.room_id) !== String(room.id)) {
    return { status: "invalid", reason: "opening_submission_state_mismatch" };
  }

  const payload = submission.request_payload || {};
  const plan = planSwapProfessionIdentity({
    engineState,
    playerAId: payload.playerAId,
    playerBId: payload.playerBId,
  });
  if (plan.status !== "planned") return plan;

  const nextHost = clone(hostState || {});
  nextHost.players = (nextHost.players || []).map((p) => {
    const updated = plan.engineState.players.find((x) => String(x.id) === String(p.id));
    return updated ? { ...p, role: updated.role, roleName: ROLE_NAMES[updated.role] || updated.role } : p;
  });

  // Public projection deliberately retains only public player fields.
  const nextPublic = clone(publicState || {});
  nextPublic.players = (nextPublic.players || []).map((p) => {
    const updated = plan.engineState.players.find((x) => String(x.id) === String(p.id));
    return updated ? {
      id: p.id, seat: p.seat, name: p.name, alive: p.alive,
      online: p.online, isBot: p.isBot,
    } : p;
  });

  const event = {
    audience: "host",
    event_type: "effect_card_identity_swapped",
    payload: {
      playerAId: plan.event.payload.playerAId,
      playerBId: plan.event.payload.playerBId,
      roleA: plan.event.payload.roleA,
      roleB: plan.event.payload.roleB,
    },
  };

  return {
    status: "planned",
    cardName: "换帅",
    expectedRoomVersion: Number(room.version),
    engineState: plan.engineState,
    hostState: nextHost,
    publicState: nextPublic,
    playerUpdates: plan.playerRoleUpdates,
    events: [event],
    resultPayload: {
      effect: "swap_profession_identity_only",
      playerAId: plan.event.payload.playerAId,
      playerBId: plan.event.payload.playerBId,
    },
    consumesCard: true,
    recheckVictory: plan.recheckVictory,
  };
}


/**
 * Builds an atomic, server-derived settlement for 点石成渣.
 * A villager target is the explicitly defined no-effect/consume exception.
 * Unknown interactions fail closed and must be sent to host arbitration.
 */
export function buildPointStoneSettlement({
  room, submission, card, engineState, hostState, publicState,
}) {
  if (!room?.id || !Number.isInteger(Number(room.version))) {
    return { status: "invalid", reason: "room_snapshot_incomplete" };
  }
  if (room.status !== "waiting" || !["awaiting_confirmation", "processing"].includes(submission?.status) ||
      card?.status !== (submission?.status === "awaiting_confirmation" ? "available" : "processing") ||
      card?.card_name !== "点石成渣" || String(submission.card_id) !== String(card.id) ||
      String(submission.room_id) !== String(room.id)) {
    return { status: "invalid", reason: "opening_submission_state_mismatch" };
  }

  const plan = planPointStoneToVillager({
    engineState,
    targetPlayerId: submission.request_payload?.targetPlayerId,
  });
  if (plan.status !== "planned") return plan;

  const nextHost = clone(hostState || {});
  if (plan.engineState) {
    nextHost.players = (nextHost.players || []).map((p) => {
      const updated = plan.engineState.players.find((x) => String(x.id) === String(p.id));
      return updated ? { ...p, role: updated.role, roleName: ROLE_NAMES[updated.role] || updated.role } : p;
    });
  }

  return {
    status: "planned",
    cardName: "点石成渣",
    expectedRoomVersion: Number(room.version),
    success: plan.effect !== "no_effect",
    engineState: plan.engineState || clone(engineState),
    hostState: nextHost,
    publicState: clone(publicState || {}),
    playerUpdates: plan.playerRoleUpdates || [],
    events: plan.event ? [plan.event] : [{
      audience: "host",
      event_type: "effect_card_point_stone_no_effect",
      payload: { targetPlayerId: String(submission.request_payload?.targetPlayerId || ""), reason: "target_is_villager" },
    }],
    resultPayload: {
      effect: plan.effect || "convert_profession_to_villager",
      targetPlayerId: String(submission.request_payload?.targetPlayerId || ""),
      permanentlyDisableProfessionSkill: plan.effect !== "no_effect",
      permanentlyDisableAwakening: plan.effect !== "no_effect",
    },
    consumesCard: true,
    consumeOnFailure: plan.effect === "no_effect",
    recheckVictory: plan.recheckVictory === true,
  };
}
