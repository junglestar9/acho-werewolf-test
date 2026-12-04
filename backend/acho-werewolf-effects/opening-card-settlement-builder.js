import { planSwapProfessionIdentity, planPointStoneToVillager } from "./opening-effect-card-plans.js";
import { planRebellion, planStealProfessionSkill } from "./faction-and-theft-effect-plans.js";
import { evaluateFactionVictory } from "./faction-runtime.js";


export const evaluateOpeningVictory = (players, rules = {}) =>
  evaluateFactionVictory(players, rules);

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

/** Merge partial private-state updates into the latest durable player rows. */
export function mergeDurablePlayerUpdates(updates = [], durablePlayers = []) {
  const byId = new Map((durablePlayers || []).map((player) => [String(player.id), player]));
  return (updates || []).map((update) => {
    const player = byId.get(String(update.player_id));
    if (!player || !update.private_state) return { ...update };
    return {
      ...update,
      private_state: { ...(player.private_state || {}), ...update.private_state },
    };
  });
}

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
  const control = hostState?.rebellionControl || {};
  if (control.opened !== true || String(control.targetPlayerId || "") !== String(submission.player_id)) {
    return { status: "invalid", reason: "rebellion_not_open_for_player", consumesCard: false };
  }
  const plan = planRebellion({
    engineState,
    playerId: submission.player_id,
    newFaction: control.targetFaction,
    hostOpened: control.opened === true,
    professionSkillSnapshot: engineState?.professionSkillState?.[String(submission.player_id)],
  });
  if (plan.status !== "planned") return plan;

  const nextHost = clone(hostState || {});
  nextHost.players = (nextHost.players || []).map((p) => String(p.id) === String(submission.player_id)
    ? { ...p, faction: plan.event.payload.newFaction }
    : p);
  nextHost.rebellionControl = { ...(nextHost.rebellionControl || {}), opened: false, completedAt: new Date().toISOString() };
  const victory = withVictoryCandidate(nextHost, plan.engineState, "反水");
  return {
    status: "planned",
    cardName: "反水",
    expectedRoomVersion: Number(room.version),
    engineState: plan.engineState,
    hostState: victory.hostState,
    publicState: clone(publicState || {}),
    playerUpdates: plan.playerRoleUpdates || [],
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
 * Builds an atomic, server-derived settlement for 移花接木.
 * Only the three currently-defined profession skills have a server mapping.
 * Any new/unmapped profession or missing host whitelist fails closed.
 */
export function buildStealProfessionSkillSettlement({
  room, submission, card, engineState, hostState, publicState,
}) {
  if (!room?.id || !Number.isInteger(Number(room.version))) {
    return { status: "invalid", reason: "room_snapshot_incomplete", consumesCard: false };
  }
  if (room.status !== "waiting" ||
      !["awaiting_confirmation", "processing"].includes(submission?.status) ||
      card?.status !== (submission?.status === "awaiting_confirmation" ? "available" : "processing") ||
      card?.card_name !== "移花接木" ||
      String(submission.card_id) !== String(card.id) ||
      String(submission.room_id) !== String(room.id) ||
      String(card.player_id) !== String(submission.player_id)) {
    return { status: "invalid", reason: "opening_submission_state_mismatch", consumesCard: false };
  }

  const payload = submission.request_payload || {};
  const sourcePlayerId = String(payload.targetPlayerId || "");
  const thiefPlayerId = String(submission.player_id);
  const source = (engineState?.players || []).find((p) => String(p.id) === sourcePlayerId);
  if (!source) return { status: "invalid", reason: "target_not_found", consumesCard: false };

  const skillByRole = {
    seer: { kind: "profession_skill", role: "seer", skillId: "seer_check", initialResourceState: {} },
    witch: { kind: "profession_skill", role: "witch", skillId: "witch_potions", initialResourceState: { used: { save: false, poison: false } } },
    hunter: { kind: "profession_skill", role: "hunter", skillId: "hunter_shot", initialResourceState: {} },
  };
  const sourceRole = String(source.role || "");
  const sourceSkillState = engineState?.professionSkillState?.[sourcePlayerId] || {};
  const sourceProfessionSkill = skillByRole[sourceRole] || null;
  if (!["villager", "wolf"].includes(sourceRole) && !sourceProfessionSkill) {
    return {
      status: "invalid",
      reason: "unsupported_profession_skill_mapping",
      consumesCard: false,
    };
  }
  if (sourceProfessionSkill && sourceSkillState.nativeSkillDisabled === true) {
    return { status: "invalid", reason: "source_native_profession_skill_disabled", consumesCard: false };
  }
  const settings = engineState?.effectCardSettings || {};
  const plan = planStealProfessionSkill({
    engineState,
    thiefPlayerId,
    sourcePlayerId,
    sourceProfessionSkill,
    hostSettings: settings,
  });
  if (plan.status !== "planned") return plan;

  const nextHost = clone(hostState || {});
  const victory = withVictoryCandidate(nextHost, plan.engineState, "移花接木");
  return {
    status: "planned",
    cardName: "移花接木",
    expectedRoomVersion: Number(room.version),
    success: plan.effect !== "no_stealable_profession_skill" && plan.effect !== "profession_not_stealable",
    engineState: plan.engineState,
    hostState: victory.hostState,
    publicState: clone(publicState || {}),
    playerUpdates: [],
    events: plan.event ? [plan.event] : [{
      audience: "host",
      event_type: "effect_card_profession_skill_not_stolen",
      payload: {
        thiefPlayerId,
        sourcePlayerId,
        sourceRole,
        reason: plan.effect || "profession_not_stealable",
      },
    }],
    resultPayload: {
      effect: plan.effect || "steal_profession_skill",
      thiefPlayerId,
      sourcePlayerId,
      sourceRole,
      usesPerMatch: plan.effect ? 0 : 1,
      sourceSkillFrozenUntilRoundEnd: !plan.effect,
    },
    consumesCard: true,
    consumeOnFailure: !!plan.effect,
    recheckVictory: false,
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
      return updated ? {
        ...p,
        role: updated.role,
        roleName: ROLE_NAMES[updated.role] || updated.role,
        faction: updated.faction || p.faction,
      } : p;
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
      newFaction: plan.effect !== "no_effect" ? "good" : null,
    },
    consumesCard: true,
    consumeOnFailure: plan.effect === "no_effect",
    recheckVictory: true,
    victoryCandidate: victory.victoryCandidate,
  };
}
