import { planSwapProfessionIdentity, planPointStoneToVillager } from "./opening-effect-card-plans.js";
import { planRebellion } from "./faction-and-theft-effect-plans.js";


export const evaluateOpeningVictory = (players, rules = {}) => {
  const living = (players || []).filter(p => p?.alive !== false && p?.is_alive !== false);
  const wolves = living.filter(p => p.role === "wolf").length;
  const good = living.length - wolves;
  const villagers = living.filter(p => p.role === "villager").length;
  const gods = living.filter(p => ["seer", "witch", "hunter"].includes(String(p.role))).length;
  const mode = rules?.victoryMode || "parity";
  if (!wolves) return { winner: "好人阵营", reason: "所有夜枭已出局，好人阵营获胜！" };
  if (mode === "parity" && wolves >= good) return { winner: "狼人阵营", reason: "夜枭数量达到或超过好人，夜枭阵营获胜！" };
  if (mode === "city" && good === 0) return { winner: "狼人阵营", reason: "所有好人均已出局，夜枭阵营获胜！" };
  if (mode === "edge" && villagers === 0) return { winner: "狼人阵营", reason: "所有平民均已出局，夜枭屠边获胜！" };
  if (mode === "edge" && gods === 0) return { winner: "狼人阵营", reason: "所有神职均已出局，夜枭屠边获胜！" };
  return null;
};

const withVictoryCandidate = (hostState, planEngineState, sourceCard) => {
  const candidate = evaluateOpeningVictory(planEngineState.players, planEngineState.rules);
  const next = clone(hostState || {});
  // Candidate only: do not end the room or expose the victory screen until host confirmation.
  next.pendingVictoryCheck = candidate ? {
    status: "awaiting_host_confirmation",
    winner: candidate.winner,
    reason: candidate.reason,
    sourceCard,
  } : null;
  return { hostState: next, victoryCandidate: candidate };
};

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

  const victory = withVictoryCandidate(nextHost, plan.engineState, "换帅");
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
    hostState: victory.hostState,
    publicState: nextPublic,
    playerUpdates: plan.playerRoleUpdates,
    events: [event],
    resultPayload: {
      effect: "swap_profession_identity_only",
      playerAId: plan.event.payload.playerAId,
      playerBId: plan.event.payload.playerBId,
    },
    consumesCard: true,
    recheckVictory: true,
    victoryCandidate: victory.victoryCandidate,
  };
}



/**
 * Rebellion is only executable when the host explicitly opened it and both
 * the faction and native-skill state are present in the authoritative snapshot.
 * The planner deliberately refuses to infer either from a role label.
 */
export function buildRebellionSettlement({
  room, submission, card, engineState, hostState, publicState,
}) {
  if (!room?.id || !Number.isInteger(Number(room.version))) {
    return { status: "invalid", reason: "room_snapshot_incomplete" };
  }
  if (room.status !== "waiting" ||
      !["awaiting_confirmation", "processing"].includes(submission?.status) ||
      card?.status !== (submission?.status === "awaiting_confirmation" ? "available" : "processing") ||
      card?.card_name !== "反水" ||
      String(submission.card_id) !== String(card.id) ||
      String(submission.room_id) !== String(room.id)) {
    return { status: "invalid", reason: "opening_submission_state_mismatch", consumesCard: false };
  }

  const payload = submission.request_payload || {};
  const plan = planRebellion({
    engineState,
    playerId: submission.player_id,
    newFaction: payload.newFaction,
    hostOpened: hostState?.rebellionControl?.opened === true,
    professionSkillSnapshot: engineState?.professionSkillState?.[String(submission.player_id)],
  });
  if (plan.status !== "planned") return plan;

  const nextHost = clone(hostState || {});
  nextHost.rebellionControl = { ...(nextHost.rebellionControl || {}), opened: false, completedAt: new Date().toISOString() };
  const victory = withVictoryCandidate(nextHost, plan.engineState, "反水");
  return {
    status: "planned",
    cardName: "反水",
    expectedRoomVersion: Number(room.version),
    engineState: plan.engineState,
    hostState: victory.hostState,
    publicState: clone(publicState || {}),
    playerUpdates: [],
    events: [plan.event],
    resultPayload: {
      effect: "change_faction_only",
      playerId: String(submission.player_id),
      previousFaction: plan.event.payload.previousFaction,
      newFaction: plan.event.payload.newFaction,
      originalProfessionSkillDisabled: true,
      stolenProfessionSkillPreserved: plan.event.payload.stolenProfessionSkillPreserved,
      awakeningPreserved: true,
    },
    consumesCard: true,
    recheckVictory: true,
    victoryCandidate: victory.victoryCandidate,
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

  const victory = withVictoryCandidate(nextHost, plan.engineState || engineState, "点石成渣");
  return {
    status: "planned",
    cardName: "点石成渣",
    expectedRoomVersion: Number(room.version),
    success: plan.effect !== "no_effect",
    engineState: plan.engineState || clone(engineState),
    hostState: victory.hostState,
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
    recheckVictory: true,
    victoryCandidate: victory.victoryCandidate,
  };
}
