const clone = (value) => structuredClone(value ?? {});
const roleOf = (player) => String(player?.role || player?.faction || "unknown");

/**
 * Detect only the unresolved collision between the two Fragrance Snipe deaths
 * and an interception aimed at one member of that pair. No game state is
 * changed here.
 */
export function buildFragranceSnipeArbitrationCase({
  round, snipeHolder, snipeTarget, deaths = [], interception = null, players = [],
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

  const byId = new Map(players.map((player) => [String(player.id), player]));
  const guardian = byId.get(guardianId);
  const intercepted = byId.get(guardianTargetId);
  const targetKind = guardianTargetId === String(snipeHolder.id) ? "holder" : "target";
  const semanticContext = {
    targetKind,
    holderRole: roleOf(snipeHolder),
    snipeTargetRole: roleOf(snipeTarget),
    guardianRole: roleOf(guardian),
    interceptionReason: String(interception.pending?.reason || "unknown"),
    interceptedRole: roleOf(intercepted),
    source: String(interception.source || "night_resolve"),
  };
  // Exclude player IDs, seats and round numbers so the exact same rule can
  // apply in another room/round, but distinguish materially different cases.
  const signature = [
    "fragrance_snipe_interception",
    targetKind,
    semanticContext.holderRole,
    semanticContext.snipeTargetRole,
    semanticContext.guardianRole,
    semanticContext.interceptionReason,
    semanticContext.interceptedRole,
    semanticContext.source,
  ].join(":");

  const involvedPlayerIds = [...new Set([
    String(snipeHolder.id), String(snipeTarget.id), guardianId,
  ])];
  const involved = involvedPlayerIds.map((id) => {
    const player = byId.get(id);
    return player
      ? { id, seat: Number(player.seat), role: roleOf(player), alive: player.alive !== false }
      : { id };
  });

  return {
    required: true,
    event: {
      eventKey: signature,
      phase: "night",
      triggerReason: "uncovered_combination",
      issue: "寻香魅影游侠主动攻击造成双方出局时，其中一方同时触发其他觉醒拦截。需要主持人裁定出局状态与被动反击如何衔接。",
      affectedScopes: ["night_resolution", "awakening", "hunter_actions"],
      involvedPlayerIds,
    },
    context: {
      round: Number(round || 1),
      ...semanticContext,
      signature,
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
 * A ruling is reusable only when it contains the complete continuation data,
 * not merely a list of who lives and dies.
 */
export function buildReusableFragranceSnipeOutcome(arbitration) {
  if (arbitration?.status !== "applied" ||
      arbitration?.resolution_payload?.kind !== "fragrance_snipe_resolution") {
    return { eligible: false, reason: "fragrance_snipe_ruling_not_applied" };
  }
  const result = arbitration.resolution_payload.result;
  if (!result || !Array.isArray(result.eliminatedPlayerIds) ||
      !Array.isArray(result.pendingHunterPlayerIds) ||
      !Array.isArray(result.survivingPlayerIds) ||
      !result.continuation || typeof result.continuation !== "object" ||
      !Array.isArray(result.remainingEliminations) ||
      !Array.isArray(result.awakeningTriggers)) {
    return { eligible: false, reason: "fragrance_snipe_ruling_incomplete" };
  }
  const all = [
    ...result.eliminatedPlayerIds,
    ...result.pendingHunterPlayerIds,
    ...result.survivingPlayerIds,
  ];
  if (all.some((id) => typeof id !== "string" || !id) || new Set(all).size !== all.length) {
    return { eligible: false, reason: "fragrance_snipe_ruling_player_sets_overlap" };
  }
  return {
    eligible: true,
    outcome: {
      kind: "fragrance_snipe_resolution",
      result: clone(result),
    },
  };
}

export function validateReusableFragranceSnipeOutcome(outcome, currentPlayerIds, expectedSignature) {
  if (outcome?.kind !== "fragrance_snipe_resolution") {
    return { valid: false, reason: "unsupported_fragrance_snipe_outcome" };
  }
  const result = outcome.result;
  if (!result || !Array.isArray(result.eliminatedPlayerIds) ||
      !Array.isArray(result.pendingHunterPlayerIds) ||
      !Array.isArray(result.survivingPlayerIds) ||
      !result.continuation || typeof result.continuation !== "object" ||
      !Array.isArray(result.remainingEliminations) ||
      !Array.isArray(result.awakeningTriggers)) {
    return { valid: false, reason: "fragrance_snipe_outcome_incomplete" };
  }
  if (expectedSignature && result.signature !== expectedSignature) {
    return { valid: false, reason: "fragrance_snipe_signature_mismatch" };
  }
  const all = [
    ...result.eliminatedPlayerIds,
    ...result.pendingHunterPlayerIds,
    ...result.survivingPlayerIds,
  ];
  if (new Set(all).size !== all.length ||
      all.some((id) => !currentPlayerIds.has(String(id)))) {
    return { valid: false, reason: "fragrance_snipe_outcome_state_mismatch" };
  }
  return { valid: true };
}

/**
 * Validate the exact host decision before the server derives any room state.
 * Every participant in this collision must be classified exactly once.
 */
export function validateFragranceSnipeHostResolution(outcome, involvedPlayerIds, expectedSignature) {
  if (outcome?.kind !== "fragrance_snipe_resolution" || !outcome.result) {
    return { valid: false, reason: "invalid_fragrance_snipe_resolution_kind" };
  }
  const result = outcome.result;
  const requiredArrays = [
    "eliminatedPlayerIds",
    "pendingHunterPlayerIds",
    "survivingPlayerIds",
    "remainingEliminations",
    "awakeningTriggers",
  ];
  if (requiredArrays.some((key) => !Array.isArray(result[key])) ||
      !result.continuation || typeof result.continuation !== "object" ||
      typeof result.signature !== "string" || !result.signature) {
    return { valid: false, reason: "fragrance_snipe_resolution_incomplete" };
  }
  if (result.signature !== expectedSignature) {
    return { valid: false, reason: "fragrance_snipe_signature_mismatch" };
  }
  const classified = [
    ...result.eliminatedPlayerIds,
    ...result.pendingHunterPlayerIds,
    ...result.survivingPlayerIds,
  ];
  if (classified.some((id) => typeof id !== "string" || !id) ||
      new Set(classified).size !== classified.length) {
    return { valid: false, reason: "fragrance_snipe_resolution_overlap" };
  }
  const expected = [...new Set((involvedPlayerIds || []).map(String))].sort();
  const actual = classified.slice().sort();
  if (expected.length !== actual.length ||
      expected.some((id, index) => id !== actual[index])) {
    return { valid: false, reason: "fragrance_snipe_resolution_classification_incomplete" };
  }
  return { valid: true };
}
