/**
 * Fixed six-awakening runtime primitives for Acho Werewolf.
 *
 * This module intentionally contains only confirmed rules from the v102 rules
 * document. It is pure (no database or network access) so game handlers can
 * call it while persisting the returned state through ww_commit_game_state.
 */

export const AWAKENING_IDS = Object.freeze({
  fragrance: "awakening_01",
  mirror: "awakening_02",
  slash: "awakening_03",
  flameRebirth: "awakening_04",
  guardian: "awakening_05",
  silence: "awakening_06",
});

export const AWAKENING_NAMES = Object.freeze({
  awakening_01: "寻香魅影",
  awakening_02: "万镜",
  awakening_03: "斩击",
  awakening_04: "烈焰重生",
  awakening_05: "守护",
  awakening_06: "沉默",
});

const VALID_IDS = new Set(Object.values(AWAKENING_IDS));
const FRAGRANCE_BRANCH_BY_ROLE = Object.freeze({
  seer: "言灵师",
  witch: "掌药者",
  hunter: "游侠",
});

const clone = (value) => structuredClone(value);

function assert(condition, code) {
  if (!condition) {
    const error = new Error(code);
    error.code = code;
    throw error;
  }
}

/**
 * Validate host assignments using stable player IDs and fixed awakening IDs.
 * A player may receive at most one awakening; each awakening may be assigned
 * to at most one player. Partial assignment is allowed.
 */
export function validateAssignments(assignments, players) {
  assert(Array.isArray(assignments), "invalid_awakening_assignments");
  assert(Array.isArray(players), "invalid_player_list");

  const playerIds = new Set(players.map((player) => String(player.id)));
  const assignedPlayers = new Set();
  const assignedSkills = new Set();
  const normalized = [];

  for (const item of assignments) {
    const playerId = String(item?.playerId ?? "");
    const awakeningId = String(item?.awakeningId ?? "");
    assert(playerIds.has(playerId), "awakening_player_not_in_room");
    assert(VALID_IDS.has(awakeningId), "invalid_awakening_id");
    assert(!assignedPlayers.has(playerId), "player_has_multiple_awakenings");
    assert(!assignedSkills.has(awakeningId), "awakening_already_assigned");
    assignedPlayers.add(playerId);
    assignedSkills.add(awakeningId);
    normalized.push({ playerId, awakeningId });
  }

  return normalized;
}

export function resolveFragranceBranch(role) {
  return FRAGRANCE_BRANCH_BY_ROLE[role] ?? null;
}

export function createAwakeningRuntime(assignments, players, matchNumber) {
  const normalized = validateAssignments(assignments, players);
  const playerById = new Map(players.map((player) => [String(player.id), player]));
  const byPlayer = {};

  for (const item of normalized) {
    const player = playerById.get(item.playerId);
    const isFragrance = item.awakeningId === AWAKENING_IDS.fragrance;
    const branch = isFragrance ? resolveFragranceBranch(player.role) : "default";
    byPlayer[item.playerId] = {
      playerId: item.playerId,
      awakeningId: item.awakeningId,
      name: AWAKENING_NAMES[item.awakeningId],
      status: isFragrance && !branch ? "dormant" : "active",
      branch,
      used: false,
      disabled: false,
      disabledReason: null,
      assignedAtMatch: Number(matchNumber) || 1,
      state: {},
    };
  }

  return {
    version: 1,
    matchNumber: Number(matchNumber) || 1,
    byPlayer,
    silence: {
      lastTargetPlayerId: null,
      currentTargetPlayerId: null,
      currentRound: null,
      history: [],
    },
    copiedProfessionSkills: {},
  };
}

/**
 * Fragrance follows its holder's final profession identity. Point-stone and
 * permanent loss of the original profession skill are irreversible this game.
 */
export function syncFragranceBranch(runtime, playerId, role) {
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(playerId)];
  if (!entry || entry.awakeningId !== AWAKENING_IDS.fragrance || entry.disabled) {
    return next;
  }
  entry.branch = resolveFragranceBranch(role);
  entry.status = entry.branch ? "active" : "dormant";
  return next;
}

export function permanentlyDisableAwakening(runtime, playerId, reason = "point_stone") {
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(playerId)];
  if (!entry) return next;
  entry.disabled = true;
  entry.disabledReason = reason;
  entry.status = "disabled";
  entry.branch = null;
  return next;
}

export function canUseAwakening(runtime, playerId, { isSilenced = false } = {}) {
  const entry = runtime.byPlayer?.[String(playerId)];
  if (!entry || entry.disabled || entry.status === "disabled" || entry.used) return false;
  if (entry.awakeningId === AWAKENING_IDS.fragrance && isSilenced) return false;
  return entry.status === "active";
}

export function consumeAwakening(runtime, playerId) {
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(playerId)];
  assert(entry, "awakening_not_assigned");
  assert(!entry.disabled && entry.status === "active", "awakening_not_active");
  assert(!entry.used, "awakening_already_used");
  entry.used = true;
  return next;
}

/**
 * Pick one other living player with an actual profession skill. The previous
 * night's target is excluded when another eligible target exists; repetition
 * is allowed when only one eligible target remains.
 */
export function chooseSilenceTarget(runtime, holderId, candidates, round, random = Math.random) {
  const holder = String(holderId);
  const eligible = candidates.filter((player) =>
    String(player.id) !== holder &&
    player.alive !== false &&
    player.hasProfessionSkill === true
  );
  if (!eligible.length) return { runtime: clone(runtime), target: null };

  const previous = runtime.silence?.lastTargetPlayerId;
  const alternatives = eligible.filter((player) => String(player.id) !== String(previous));
  const pool = alternatives.length ? alternatives : eligible;
  const index = Math.min(pool.length - 1, Math.max(0, Math.floor(random() * pool.length)));
  const target = pool[index];
  const next = clone(runtime);
  next.silence = next.silence || { history: [] };
  next.silence.lastTargetPlayerId = String(target.id);
  next.silence.currentTargetPlayerId = String(target.id);
  next.silence.currentRound = Number(round);
  next.silence.history = [
    ...(next.silence.history || []),
    { round: Number(round), targetPlayerId: String(target.id) },
  ];
  return { runtime: next, target };
}

export function isSilencedForNight(runtime, playerId, round) {
  return String(runtime.silence?.currentTargetPlayerId || "") === String(playerId) &&
    Number(runtime.silence?.currentRound) === Number(round);
}

export function clearNightSilence(runtime, round) {
  const next = clone(runtime);
  if (Number(next.silence?.currentRound) === Number(round)) {
    next.silence.currentTargetPlayerId = null;
    next.silence.currentRound = null;
  }
  return next;
}

/**
 * Mirror may copy only an explicitly supplied, real profession-skill snapshot.
 * Caller must not pass awakening or effect-card records here.
 */
export function copyProfessionSkill(runtime, copierId, target, professionSkill) {
  assert(target && String(target.id || ""), "mirror_target_required");
  assert(String(target.id) !== String(copierId), "mirror_cannot_target_self");
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(copierId)];
  assert(entry?.awakeningId === AWAKENING_IDS.mirror, "mirror_not_assigned");
  assert(!entry.disabled && !entry.used, "mirror_already_used_or_disabled");

  // The v102 rule explicitly consumes Mirror when the selected other player
  // has no copyable profession skill. Do not turn this into a free retry.
  entry.used = true;
  const hasCopyableSkill =
    !["villager", "wolf"].includes(String(target.role)) &&
    professionSkill && professionSkill.kind === "profession_skill";

  next.mirrorCopyResults = next.mirrorCopyResults || {};
  if (!hasCopyableSkill) {
    next.mirrorCopyResults[String(copierId)] = {
      success: false,
      sourcePlayerId: String(target.id),
      reason: "mirror_target_has_no_profession_skill",
    };
    return next;
  }

  next.copiedProfessionSkills[String(copierId)] = {
    sourcePlayerId: String(target.id),
    sourceRole: String(target.role),
    skill: clone(professionSkill),
    // The copy owns its resources; later source-player changes do not mutate it.
    resourceState: clone(professionSkill.initialResourceState ?? {}),
    activeUntilMatchEnd: true,
  };
  next.mirrorCopyResults[String(copierId)] = {
    success: true,
    sourcePlayerId: String(target.id),
  };
  return next;
}

/** Guardian succeeds when guardian roll >= host roll. */
export function resolveGuardianRoll(guardianRoll, hostRoll) {
  assert(Number.isInteger(guardianRoll) && guardianRoll >= 1 && guardianRoll <= 6, "invalid_guardian_roll");
  assert(Number.isInteger(hostRoll) && hostRoll >= 1 && hostRoll <= 6, "invalid_host_roll");
  return {
    success: guardianRoll >= hostRoll,
    guardianRoll,
    hostRoll,
    outcome: guardianRoll >= hostRoll ? "protected_target_survives" : "guardian_sacrifices",
  };
}

export function validateGuardianPair(guardianId, targetId, existingProtectedIds = [], existingGuardianIds = []) {
  assert(String(guardianId) !== String(targetId), "guardian_cannot_protect_self");
  assert(!existingProtectedIds.map(String).includes(String(targetId)), "target_already_has_guardian");
  assert(!existingGuardianIds.map(String).includes(String(guardianId)), "guardian_already_has_target");
  return { guardianId: String(guardianId), targetId: String(targetId) };
}

/**
 * Called only after the rules engine has determined that this player would be
 * eliminated. It grants exactly one additional full round.
 */
export function triggerFlameRebirth(runtime, playerId, currentRound) {
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(playerId)];
  assert(entry?.awakeningId === AWAKENING_IDS.flameRebirth, "flame_rebirth_not_assigned");
  assert(!entry.disabled && !entry.used, "flame_rebirth_unavailable");
  entry.used = true;
  entry.state = {
    extraRoundActive: true,
    triggerRound: Number(currentRound),
    finalRound: Number(currentRound) + 1,
  };
  return next;
}

export function checkFlameRebirthElimination(runtime, playerId) {
  const entry = runtime.byPlayer?.[String(playerId)];
  return !!entry?.state?.extraRoundActive;
}

export function completeFlameRebirthRound(runtime, playerId, completedRound) {
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(playerId)];
  if (!entry?.state?.extraRoundActive || Number(completedRound) < Number(entry.state.finalRound)) {
    return { runtime: next, eliminate: false };
  }
  entry.state.extraRoundActive = false;
  entry.state.completed = true;
  entry.status = "completed";
  return { runtime: next, eliminate: true };
}

/**
 * Slash's wording "第一张效果卡" is intentionally not interpreted here.
 * The UI/runtime must retain the exact wording until the selection semantics
 * are clarified; this helper only records a host-confirmed card grant.
 */
export function confirmSlashCard(runtime, playerId, cardId, grantCard) {
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(playerId)];
  assert(entry?.awakeningId === AWAKENING_IDS.slash, "slash_not_assigned");
  assert(!entry.disabled && !entry.used, "slash_already_used_or_disabled");
  assert(typeof cardId === "string" && cardId.length > 0, "invalid_slash_card");
  assert(typeof grantCard === "function", "slash_grant_handler_required");
  const result = grantCard(cardId);
  entry.used = true;
  entry.state = { grantedCardId: cardId, grantResult: clone(result) };
  return { runtime: next, result };
}


/**
 * Resolve the confirmed Fragrance / Seer branch result. Alignment must be
 * supplied by the caller from the current server-side faction state.
 */
export function resolveFragranceSeerCheck(runtime, holderId, checkedPlayers, designatedNightOwlId, round) {
  assert(Array.isArray(checkedPlayers) && checkedPlayers.length === 2, "seer_check_requires_two_targets");
  assert(Number.isInteger(Number(round)) && Number(round) > 0, "fragrance_round_required");
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(holderId)];
  assert(entry?.awakeningId === AWAKENING_IDS.fragrance && entry.branch === "言灵师", "fragrance_seer_branch_not_active");
  assert(!entry.disabled, "fragrance_disabled");
  const roundNumber = Number(round);
  const history = Array.isArray(entry.state?.seerCheckHistory) ? entry.state.seerCheckHistory : [];
  assert(!history.some((item) => Number(item.round) === roundNumber), "fragrance_seer_already_used_this_round");
  const targetIds = checkedPlayers.map((player) => String(player?.id ?? ""));
  assert(targetIds.every(Boolean) && new Set(targetIds).size === 2, "fragrance_targets_must_be_distinct");
  assert(!targetIds.includes(String(holderId)), "fragrance_cannot_target_self");
  const previouslyChecked = new Set(history.flatMap((item) => item.targetPlayerIds || []).map(String));
  assert(!targetIds.some((id) => previouslyChecked.has(id)), "fragrance_seer_target_already_checked");
  assert(checkedPlayers.every((player) => player.alive !== false), "fragrance_target_not_alive");

  const wolves = checkedPlayers.filter((player) => player.alignment === "wolf");
  let result;
  let eliminatedPlayerIds = [];
  let cannotSpeak = false;
  let settleAtNight = false;
  let designated = null;
  if (wolves.length === 0) {
    result = "好人";
  } else if (wolves.length === 1) {
    result = "单爪狼";
  } else {
    const chosen = String(designatedNightOwlId ?? "");
    designated = checkedPlayers.find((player) => String(player.id) === chosen && player.alignment === "wolf" && player.alive !== false);
    assert(designated, "designated_target_must_be_living_night_owl");
    result = "双夜枭";
    eliminatedPlayerIds = [String(holderId), chosen];
    cannotSpeak = true;
    settleAtNight = true;
  }
  entry.used = false;
  entry.state = {
    ...(entry.state || {}),
    result,
    lastSeerCheckRound: roundNumber,
    seerCheckHistory: [...history, { round: roundNumber, targetPlayerIds: targetIds }],
    ...(designated ? { designatedNightOwlId: String(designated.id), cannotSpeak: true, settleAtNight: true } : {}),
  };
  return { runtime: next, result, eliminatedPlayerIds, cannotSpeak, settleAtNight };
}

/**
 * Record a fixed-Fragrance action request against the authoritative room snapshot.
 * This is an idempotent preparation step only: it does not consume the awakening,
 * choose a phase, or apply deaths. The caller must persist the returned runtime
 * atomically and route the pending request through the confirmed settlement flow.
 */
export function recordFragranceActionRequest(runtime, holderId, request, engineState) {
  assert(request && /^[0-9a-f-]{36}$/i.test(String(request.requestId || "")), "invalid_fragrance_request_id");
  assert(Array.isArray(engineState?.players), "fragrance_authoritative_room_snapshot_required");
  const players = engineState.players;
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(holderId)];
  assert(entry?.awakeningId === AWAKENING_IDS.fragrance && ["言灵师", "游侠"].includes(entry.branch), "fragrance_branch_not_active");
  assert(!entry.disabled && !entry.used, "fragrance_already_used");

  const expectedCount = entry.branch === "言灵师" ? 2 : 1;
  assert(Array.isArray(request.targetPlayerIds) && request.targetPlayerIds.length === expectedCount, "fragrance_invalid_target_count");
  const targetIds = request.targetPlayerIds.map((id) => String(id ?? "").trim());
  assert(targetIds.every(Boolean), "fragrance_target_required");
  assert(!targetIds.includes(String(holderId)), "fragrance_cannot_target_self");
  assert(new Set(targetIds).size === targetIds.length, "fragrance_targets_must_be_distinct");

  const snapshot = targetIds.map((id) => {
    const player = players.find((candidate) => String(candidate?.id ?? "") === id);
    assert(player && player.alive !== false && player.is_alive !== false, "fragrance_target_not_alive");

    // Only the server-owned room snapshot is accepted. Never trust alignment,
    // request payload fields, or infer faction from profession: Rebellion can
    // intentionally separate a player's faction from their profession.
    const storedFactions = [
      player.faction,
      player.privateState?.faction,
      player.private_state?.faction,
    ].filter((value) => value !== undefined && value !== null && String(value).trim() !== "")
      .map((value) => String(value));
    const faction = storedFactions.length > 0 &&
      storedFactions.every((value) => value === "good" || value === "wolf") &&
      new Set(storedFactions).size === 1
        ? storedFactions[0]
        : null;
    assert(faction, "fragrance_target_faction_unresolved");
    return { playerId: id, faction };
  });

  const requestId = String(request.requestId);
  const payload = { requestId, branch: entry.branch, targetPlayerIds: targetIds };
  const existing = entry.state?.actionRequest;
  if (existing) {
    const same = existing.requestId === requestId &&
      existing.branch === payload.branch &&
      JSON.stringify(existing.targetPlayerIds) === JSON.stringify(targetIds);
    if (same) return { runtime, duplicate: true, request: structuredClone(existing) };
    assert(existing.requestId !== requestId, "fragrance_request_id_conflict");
    assert(existing.status !== "pending", "fragrance_action_already_pending");
    assert(false, "fragrance_already_used");
  }

  entry.state = {
    ...(entry.state || {}),
    actionRequest: { ...payload, targetSnapshot: snapshot, status: "pending" },
  };
  return { runtime: next, duplicate: false, request: structuredClone(entry.state.actionRequest) };
}

/**
 * Fragrance / Ranger active shot. Submission records a pending target but does
 * not consume the once-per-game chance. A replacement is allowed only after
 * the previously selected target has become unavailable before settlement.
 */
export function submitFragranceSnipe(runtime, holderId, target) {
  assert(target && target.alive !== false && target.is_alive !== false, "snipe_target_not_alive");
  const targetId = String(target.id ?? "").trim();
  assert(targetId.length > 0, "snipe_target_required");
  assert(targetId !== String(holderId), "snipe_cannot_target_self");
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(holderId)];
  assert(entry?.awakeningId === AWAKENING_IDS.fragrance && entry.branch === "游侠", "fragrance_ranger_branch_not_active");
  assert(!entry.disabled && !entry.used, "fragrance_already_used");
  const prior = entry.state?.snipeTargetPlayerId;
  assert(!prior || entry.state?.snipeNeedsReselection === true, "snipe_target_already_locked");
  entry.state = {
    ...(entry.state || {}),
    snipeTargetPlayerId: targetId,
    snipeSubmitted: true,
    snipeNeedsReselection: false,
    snipeStatus: "pending_settlement",
  };
  return next;
}

/** Mark the locked target invalid when they are out before unified settlement. */
export function refreshFragranceSnipeTarget(runtime, holderId, players) {
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(holderId)];
  assert(entry?.awakeningId === AWAKENING_IDS.fragrance && entry.branch === "游侠", "fragrance_ranger_branch_not_active");
  const targetId = String(entry.state?.snipeTargetPlayerId || "");
  if (!targetId || entry.used) return next;
  const target = (Array.isArray(players) ? players : []).find((p) => String(p?.id ?? "") === targetId);
  if (!target || target.alive === false || target.is_alive === false) {
    entry.state = {
      ...(entry.state || {}),
      snipeTargetPlayerId: null,
      snipeSubmitted: false,
      snipeNeedsReselection: true,
      snipeStatus: "target_invalidated",
    };
  }
  return next;
}

/** Consume the shot only when the locked living target enters settlement. */
export function resolveFragranceSnipe(runtime, holderId, players) {
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(holderId)];
  assert(entry?.awakeningId === AWAKENING_IDS.fragrance && entry.branch === "游侠", "fragrance_ranger_branch_not_active");
  assert(!entry.disabled && !entry.used, "fragrance_already_used");
  const targetId = String(entry.state?.snipeTargetPlayerId || "");
  assert(targetId && entry.state?.snipeSubmitted === true, "snipe_target_not_submitted");
  const target = (Array.isArray(players) ? players : []).find((p) => String(p?.id ?? "") === targetId);
  if (!target || target.alive === false || target.is_alive === false) {
    entry.state = {
      ...(entry.state || {}),
      snipeTargetPlayerId: null,
      snipeSubmitted: false,
      snipeNeedsReselection: true,
      snipeStatus: "target_invalidated",
    };
    return { runtime: next, settled: false, needsReselection: true, targetPlayerId: null };
  }
  entry.used = true;
  entry.state = {
    ...(entry.state || {}),
    snipeSubmitted: false,
    snipeNeedsReselection: false,
    snipeStatus: "settled",
    settledTargetPlayerId: targetId,
  };
  return { runtime: next, settled: true, needsReselection: false, targetPlayerId: targetId };
}

/** Consume a Ranger's locked shot when guardian protection blocks that attack. */
export function consumeFragranceSnipeOnGuardianBlock(runtime, holderId, targetId) {
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(holderId)];
  assert(entry?.awakeningId === AWAKENING_IDS.fragrance && entry.branch === "游侠", "fragrance_ranger_branch_not_active");
  assert(!entry.disabled && !entry.used, "fragrance_already_used");
  assert(String(entry.state?.snipeTargetPlayerId || "") === String(targetId), "snipe_guardian_target_mismatch");
  assert(entry.state?.snipeSubmitted === true, "snipe_target_not_submitted");
  entry.used = true;
  entry.state = {
    ...(entry.state || {}),
    snipeSubmitted: false,
    snipeNeedsReselection: false,
    snipeStatus: "guardian_blocked",
    settledTargetPlayerId: String(targetId),
    settlementReason: "guardian_intercepted",
  };
  return next;
}

/** Create the pre-game one-guardian-per-target relationship. */
export function createGuardianRelation(guardianId, targetId, existingProtectedIds = [], existingGuardianIds = []) {
  const pair = validateGuardianPair(guardianId, targetId, existingProtectedIds, existingGuardianIds);
  return {
    ...pair,
    status: "active",
    used: false,
    canReassign: false,
  };
}

export function resolveGuardianRelation(relation, guardianRoll, hostRoll) {
  assert(relation?.status === "active" && relation.used !== true, "guardian_relation_unavailable");
  const roll = resolveGuardianRoll(guardianRoll, hostRoll);
  const next = { ...clone(relation), used: true, status: "consumed" };
  return {
    relation: next,
    ...roll,
    protectedPlayerSurvives: true,
    guardianSacrifices: !roll.success,
    // Protection always blocks this occurrence; the roll only decides whether the guardian sacrifices themselves.
    blocksThisOccurrence: true,
  };
}

/** Guardian leaving or being formally removed ends the relation without transfer. */
export function invalidateGuardianRelation(relation, reason) {
  if (!relation || relation.status !== "active") return clone(relation);
  return {
    ...clone(relation),
    status: "invalidated",
    invalidReason: String(reason || "guardian_unavailable"),
    canReassign: false,
  };
}

/**
 * Intercept an elimination: first trigger grants one full extra round;
 * another elimination during that extra round is immediate.
 */
export function resolveFlameRebirthElimination(runtime, playerId, currentRound) {
  const entry = runtime.byPlayer?.[String(playerId)];
  if (entry?.state?.extraRoundActive) {
    if (Number(currentRound) < Number(entry.state.finalRound)) {
      return { runtime: clone(runtime), outcome: "extra_round_still_protected", survives: true };
    }
    const next = clone(runtime);
    const activeEntry = next.byPlayer[String(playerId)];
    activeEntry.state.extraRoundActive = false;
    activeEntry.state.eliminatedDuringExtraRound = true;
    activeEntry.status = "completed";
    return { runtime: next, outcome: "eliminated_immediately", survives: false };
  }
  if (entry?.awakeningId === AWAKENING_IDS.flameRebirth && !entry.disabled && !entry.used) {
    return {
      runtime: triggerFlameRebirth(runtime, playerId, currentRound),
      outcome: "extra_round_granted",
      survives: true,
    };
  }
  return { runtime: clone(runtime), outcome: "eliminated", survives: false };
}

export function expireFlameRebirthAtGameEnd(runtime, playerId) {
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(playerId)];
  if (entry?.state?.extraRoundActive) {
    entry.state.extraRoundActive = false;
    entry.state.expiredAtGameEnd = true;
    entry.status = "expired";
  }
  return next;
}
