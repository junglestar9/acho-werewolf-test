const clone = (value) => structuredClone(value ?? {});

/**
 * Detect the narrow, unresolved interaction between Fragrance Snipe and
 * another awakening interception during night settlement. This deliberately
 * does not decide eliminations or passive retaliation.
 */
export function buildFragranceSnipeArbitrationCase({
  round,
  snipeHolder,
  snipeTarget,
  deaths = [],
  interception = null,
  players = [],
}) {
  if (!snipeHolder?.id || !snipeTarget?.id || !interception?.required) {
    return { required: false, reason: "no_interception_collision" };
  }

  const deathById = new Map(deaths.map((item) => [String(item.id), item]));
  const targetDeath = deathById.get(String(snipeTarget.id));
  const holderDeath = deathById.get(String(snipeHolder.id));
  if (!targetDeath || !holderDeath ||
      targetDeath.reason !== "被寻香魅影游侠攻击带走" ||
      holderDeath.reason !== "寻香魅影游侠主动攻击，双方出局") {
    return { required: false, reason: "not_a_fragrance_snipe_pair" };
  }

  const guardianTargetId = String(interception.pending?.targetId || "");
  const guardianId = String(interception.pending?.guardianId || "");
  if (!guardianTargetId || !guardianId ||
      ![String(snipeHolder.id), String(snipeTarget.id)].includes(guardianTargetId)) {
    return { required: false, reason: "interception_not_involved_in_snipe_pair" };
  }

  const involvedPlayerIds = [String(snipeHolder.id), String(snipeTarget.id), guardianId];
  const involved = [...new Set(involvedPlayerIds)].map((id) => {
    const player = players.find((item) => String(item.id) === id);
    return player ? { id, seat: Number(player.seat), alive: player.alive !== false } : { id };
  });

  return {
    required: true,
    event: {
      eventKey: `fragrance_snipe_interception:${guardianTargetId === String(snipeHolder.id) ? "holder" : "target"}`,
      phase: "night",
      triggerReason: "uncovered_combination",
      issue: "寻香魅影游侠主动攻击造成双方出局时，其中一方同时触发其他觉醒拦截。需要主持人裁定出局状态与被动反击如何衔接。",
      affectedScopes: ["night_resolution", "awakening", "hunter_actions"],
      involvedPlayerIds: [...new Set(involvedPlayerIds)],
    },
    context: {
      round: Number(round || 1),
      snipeHolderId: String(snipeHolder.id),
      snipeTargetId: String(snipeTarget.id),
      guardianId,
      guardianTargetId,
      deaths: clone(deaths),
      interception: clone(interception),
      involved,
    },
  };
}

/**
 * Only an explicit, complete host ruling is eligible for reuse. The ruling is
 * data, not an instruction: callers must validate its player/state references
 * against the current authoritative room snapshot before applying it.
 */
export function buildReusableFragranceSnipeOutcome(arbitration) {
  if (arbitration?.status !== "applied" ||
      arbitration?.resolution_payload?.kind !== "fragrance_snipe_resolution") {
    return { eligible: false, reason: "fragrance_snipe_ruling_not_applied" };
  }
  const result = arbitration.resolution_payload.result;
  if (!result || !Array.isArray(result.eliminatedPlayerIds) ||
      !Array.isArray(result.pendingHunterPlayerIds) ||
      !Array.isArray(result.survivingPlayerIds)) {
    return { eligible: false, reason: "fragrance_snipe_ruling_incomplete" };
  }
  const all = [...result.eliminatedPlayerIds, ...result.pendingHunterPlayerIds, ...result.survivingPlayerIds];
  if (all.some((id) => typeof id !== "string" || !id) || new Set(all).size !== all.length) {
    return { eligible: false, reason: "fragrance_snipe_ruling_player_sets_overlap" };
  }
  return {
    eligible: true,
    outcome: {
      kind: "fragrance_snipe_resolution",
      result: {
        eliminatedPlayerIds: [...result.eliminatedPlayerIds].sort(),
        pendingHunterPlayerIds: [...result.pendingHunterPlayerIds].sort(),
        survivingPlayerIds: [...result.survivingPlayerIds].sort(),
      },
    },
  };
}

export function validateReusableFragranceSnipeOutcome(outcome, currentPlayerIds) {
  if (outcome?.kind !== "fragrance_snipe_resolution") {
    return { valid: false, reason: "unsupported_fragrance_snipe_outcome" };
  }
  const sets = outcome.result;
  if (!sets || !Array.isArray(sets.eliminatedPlayerIds) ||
      !Array.isArray(sets.pendingHunterPlayerIds) ||
      !Array.isArray(sets.survivingPlayerIds)) {
    return { valid: false, reason: "fragrance_snipe_outcome_incomplete" };
  }
  const all = [...sets.eliminatedPlayerIds, ...sets.pendingHunterPlayerIds, ...sets.survivingPlayerIds];
  if (new Set(all).size !== all.length ||
      all.some((id) => !currentPlayerIds.has(String(id)))) {
    return { valid: false, reason: "fragrance_snipe_outcome_state_mismatch" };
  }
  return { valid: true };
}
