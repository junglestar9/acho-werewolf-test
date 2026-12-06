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

/**
 * Record the Witch branch's delayed self-revival once, at the moment the
 * Fragrance holder is actually eliminated. The fourth subsequent round is
 * the first eligible round (elimination in round 2 => revival at round 6).
 */
export function recordFragranceRebirthElimination(runtime, playerId, eliminatedRound) {
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(playerId)];
  if (
    !entry ||
    entry.awakeningId !== AWAKENING_IDS.fragrance ||
    entry.disabled ||
    entry.status === "disabled" ||
    entry.branch !== "掌药者"
  ) {
    return next;
  }
  // Fragrance is a one-time revival for this holder in the current match.
  // Keep the record even when another effect revives the player first, so the
  // same holder can never schedule a second Fragrance revival.
  const existing = entry.state?.fragranceRebirth;
  if (existing) {
    return next;
  }
  const round = Number(eliminatedRound);
  assert(Number.isInteger(round) && round >= 1, "invalid_fragrance_elimination_round");
  entry.state = entry.state || {};
  entry.state.fragranceRebirth = {
    status: "pending",
    eliminatedRound: round,
    reviveAtRound: round + 4,
  };
  return next;
}

/**
 * Execute due Fragrance revivals at the beginning of a round. The awakening
 * remains assigned and its use counters are deliberately left untouched.
 */
export function resolveFragranceRebirthAtRoundStart(runtime, players, currentRound) {
  assert(Array.isArray(players), "invalid_player_list");
  const round = Number(currentRound);
  assert(Number.isInteger(round) && round >= 1, "invalid_fragrance_revival_round");
  const nextRuntime = clone(runtime);
  const nextPlayers = clone(players);
  const revivedPlayerIds = [];

  for (const [playerId, entry] of Object.entries(nextRuntime.byPlayer || {})) {
    const pending = entry?.state?.fragranceRebirth;
    if (pending?.status !== "pending" || round < Number(pending.reviveAtRound)) continue;
    const player = nextPlayers.find((candidate) => String(candidate.id) === String(playerId));
    if (!player) continue;
    if (player.alive !== false) {
      entry.state.fragranceRebirth = { ...pending, status: "cancelled", cancelledAtRound: round };
      continue;
    }
    player.alive = true;
    player.lastWords = null;
    entry.state.fragranceRebirth = { ...pending, status: "revived", revivedAtRound: round };
    revivedPlayerIds.push(String(playerId));
  }

  return { runtime: nextRuntime, players: nextPlayers, revivedPlayerIds };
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
 * Silence only targets profession skills that can actually be used at night.
 * Hunter shots are death-triggered, so a living hunter (or copied/stolen
 * hunter shot) is not a valid night-silence target.
 */
export function hasUsableNightProfessionSkill(player, engineState = {}) {
  const playerId = String(player?.id ?? "");
  if (!playerId) return false;
  const native = engineState.professionSkillState?.[playerId] || {};
  const copiedSkillId = engineState.fixedAwakeningRuntime?.copiedProfessionSkills?.[playerId]?.skill?.skillId;
  const stolen = engineState.effectCardRuntime?.stolenProfessionSkills?.[playerId];
  const nativeAvailable =
    ["seer", "witch"].includes(String(player?.role)) &&
    native.nativeSkillDisabled !== true &&
    native.frozenUntilRoundEnd !== true;
  const copiedAvailable = ["seer_check", "witch_potions"].includes(String(copiedSkillId));
  const stolenAvailable =
    stolen?.status === "active" &&
    stolen?.used !== true &&
    ["seer_check", "witch_potions"].includes(String(stolen?.skill?.skillId));
  return nativeAvailable || copiedAvailable || stolenAvailable;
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
  assert(target && target.alive !== false && String(target.id || ""), "mirror_target_required");
  assert(String(target.id) !== String(copierId), "mirror_cannot_target_self");
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(copierId)];
  assert(entry?.awakeningId === AWAKENING_IDS.mirror, "mirror_not_assigned");
  assert(!entry.disabled && !entry.used, "mirror_already_used_or_disabled");

  const allowedSkillKeys = new Set(["kind", "role", "skillId", "initialResourceState"]);
  const hasOnlyProfessionSkillFields =
    professionSkill &&
    typeof professionSkill === "object" &&
    !Array.isArray(professionSkill) &&
    Object.keys(professionSkill).every((key) => allowedSkillKeys.has(key));
  if (professionSkill != null &&
      (typeof professionSkill !== "object" || Array.isArray(professionSkill) ||
       professionSkill.kind !== "profession_skill" || !hasOnlyProfessionSkillFields)) {
    assert(false, "mirror_rejects_non_profession_skill_payload");
  }

  const hasCopyableSkill =
    !["villager", "wolf"].includes(String(target.role)) &&
    professionSkill &&
    professionSkill.kind === "profession_skill" &&
    hasOnlyProfessionSkillFields;

  // A valid selection consumes Mirror even when the target has no profession skill.
  entry.used = true;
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

export function validateGuardianPair(guardianId, targetId, existingProtectedIds = []) {
  assert(String(guardianId) !== String(targetId), "guardian_cannot_protect_self");
  assert(!existingProtectedIds.map(String).includes(String(targetId)), "target_already_has_guardian");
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
export function resolveFragranceSeerCheck(runtime, holderId, checkedPlayers, designatedNightOwlId) {
  assert(Array.isArray(checkedPlayers) && checkedPlayers.length === 2, "seer_check_requires_two_targets");
  const targetIds = checkedPlayers.map((player) => String(player?.id ?? ""));
  assert(targetIds.every((id) => id && id !== String(holderId)), "seer_check_targets_must_be_other_players");
  assert(new Set(targetIds).size === 2, "seer_check_targets_must_be_distinct");
  assert(checkedPlayers.every((player) => player?.alive !== false), "seer_check_targets_must_be_alive");
  assert(checkedPlayers.every((player) => ["good", "wolf"].includes(String(player?.alignment))), "seer_check_target_alignment_invalid");
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(holderId)];
  assert(entry?.awakeningId === AWAKENING_IDS.fragrance && entry.branch === "言灵师", "fragrance_seer_branch_not_active");
  assert(!entry.disabled && !entry.used, "fragrance_already_used");
  const wolves = checkedPlayers.filter((player) => player.alignment === "wolf");
  entry.used = true;

  if (wolves.length === 0) {
    entry.state = { result: "好人" };
    return { runtime: next, result: "好人", eliminatedPlayerIds: [], cannotSpeak: false, settleAtNight: false };
  }
  if (wolves.length === 1) {
    entry.state = { result: "单爪狼" };
    return { runtime: next, result: "单爪狼", eliminatedPlayerIds: [], cannotSpeak: false, settleAtNight: false };
  }

  const chosen = String(designatedNightOwlId ?? "");
  const designated = checkedPlayers.find((player) => String(player.id) === chosen && player.alignment === "wolf" && player.alive !== false);
  assert(designated, "designated_target_must_be_living_night_owl");
  entry.state = { result: "双夜枭", designatedNightOwlId: chosen, cannotSpeak: true, settleAtNight: true };
  return {
    runtime: next,
    result: "双夜枭",
    eliminatedPlayerIds: [String(holderId), chosen],
    cannotSpeak: true,
    settleAtNight: true,
  };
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
 * Select a living target for Fragrance / Ranger. Selection is provisional:
 * the once-per-match use is not consumed until the action is confirmed.
 * A selected target may only be replaced when that target has since been
 * eliminated; this is the only pre-confirmation reselection case.
 */
export function prepareFragranceSnipe(runtime, holderId, target, players) {
  assert(target && target.alive !== false && target.is_alive !== false, "snipe_target_not_alive");
  const targetId = String(target.id ?? "").trim();
  assert(targetId.length > 0, "snipe_target_required");
  assert(targetId !== String(holderId), "snipe_cannot_target_self");
  assert(Array.isArray(players), "snipe_authoritative_player_list_required");
  const authoritativeTarget = players.find((player) => String(player.id) === targetId);
  assert(authoritativeTarget && authoritativeTarget.alive !== false && authoritativeTarget.is_alive !== false, "snipe_target_not_alive");
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(holderId)];
  assert(entry?.awakeningId === AWAKENING_IDS.fragrance && entry.branch === "游侠", "fragrance_ranger_branch_not_active");
  assert(!entry.disabled && !entry.used, "fragrance_already_used");
  const existingId = String(entry.state?.pendingSnipeTargetPlayerId ?? "");
  if (existingId) {
    const existingTarget = players.find((player) => String(player.id) === existingId);
    assert(!existingTarget || existingTarget.alive === false || existingTarget.is_alive === false, "snipe_target_reselection_not_allowed");
  }
  entry.state = {
    ...(entry.state || {}),
    pendingSnipeTargetPlayerId: targetId,
    snipeSelectionStatus: "awaiting_confirmation",
  };
  return next;
}

/**
 * Confirm the selected Fragrance / Ranger shot. If the target was eliminated
 * before confirmation, clear the provisional selection without consuming the
 * awakening so the player can choose another living target.
 */
export function confirmFragranceSnipe(runtime, holderId, players) {
  assert(Array.isArray(players), "snipe_authoritative_player_list_required");
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(holderId)];
  assert(entry?.awakeningId === AWAKENING_IDS.fragrance && entry.branch === "游侠", "fragrance_ranger_branch_not_active");
  assert(!entry.disabled && !entry.used, "fragrance_already_used");
  const targetId = String(entry.state?.pendingSnipeTargetPlayerId ?? "");
  assert(targetId, "snipe_target_not_selected");
  const target = players.find((player) => String(player.id) === targetId);
  if (!target || target.alive === false || target.is_alive === false) {
    delete entry.state.pendingSnipeTargetPlayerId;
    entry.state.snipeSelectionStatus = "target_eliminated_reselect";
    return { runtime: next, confirmed: false, targetUnavailable: true, targetPlayerId: targetId };
  }
  entry.used = true;
  entry.state = {
    ...entry.state,
    snipeTargetPlayerId: targetId,
    pendingSnipeTargetPlayerId: null,
    snipeSelectionStatus: "confirmed",
    submitted: true,
  };
  return { runtime: next, confirmed: true, target: structuredClone(target), targetPlayerId: targetId };
}

/**
 * Backwards-compatible one-step submission for callers that already perform
 * target selection and confirmation in the same server-authoritative action.
 */
export function submitFragranceSnipe(runtime, holderId, target) {
  const players = [target];
  const prepared = prepareFragranceSnipe(runtime, holderId, target, players);
  return confirmFragranceSnipe(prepared, holderId, players).runtime;
}

/** Create the pre-game one-guardian-per-target relationship. */
export function createGuardianRelation(
  guardianId,
  targetId,
  existingProtectedIds = [],
  existingGuardianIds = [],
) {
  const pair = validateGuardianPair(guardianId, targetId, existingProtectedIds);
  assert(
    !existingGuardianIds.map(String).includes(String(guardianId)),
    "guardian_already_protecting_one_player_this_game",
  );
  return {
    ...pair,
    status: "active",
    used: false,
    canReassign: false,
  };
}

/** Find the single active guardian protecting a player before an elimination is settled. */
export function findActiveGuardianRelationForTarget(relations, targetId) {
  assert(Array.isArray(relations), "invalid_guardian_relations");
  const matches = relations.filter((relation) =>
    relation?.status === "active" &&
    relation.used !== true &&
    String(relation.targetId) === String(targetId)
  );
  assert(matches.length <= 1, "duplicate_active_guardian_relations");
  return matches[0] ? clone(matches[0]) : null;
}

/**
 * Build a deterministic host-review record before an elimination is applied.
 * No dice are generated and no player/runtime state is mutated here.
 */
export function prepareGuardianInterception(relations, target, reason, round) {
  assert(target && target.id !== undefined && target.id !== null, "guardian_target_required");
  assert(typeof reason === "string" && reason.trim().length > 0, "guardian_elimination_reason_required");
  const relation = findActiveGuardianRelationForTarget(relations, target.id);
  if (!relation) return { required: false, pending: null };
  return {
    required: true,
    pending: {
      status: "awaiting_host_rolls",
      guardianId: String(relation.guardianId),
      targetId: String(target.id),
      reason: reason.trim(),
      round: Number(round) || 1,
      relationSnapshot: relation,
    },
  };
}

/**
 * Apply a host-confirmed guardian interception against the current relation list.
 * The pending record is only a request snapshot; current server state remains authoritative.
 */
/**
 * Inspect an ordered batch of pending eliminations and return the first one
 * that must pause for guardian dice. Non-protected eliminations remain untouched.
 */
export function prepareNextGuardianInterception(relations, eliminations, round) {
  assert(Array.isArray(eliminations), "invalid_elimination_batch");
  for (const item of eliminations) {
    assert(item && item.player && item.player.id !== undefined, "invalid_elimination_candidate");
    const prepared = prepareGuardianInterception(
      relations,
      item.player,
      item.reason,
      round,
    );
    if (prepared.required) {
      return {
        required: true,
        pending: prepared.pending,
        deferredEliminations: clone(eliminations),
        nextIndex: eliminations.indexOf(item),
      };
    }
  }
  return { required: false, pending: null, deferredEliminations: [], nextIndex: -1 };
}

export function settleGuardianInterception(runtime, relations, pending, guardianRoll, hostRoll) {
  assert(pending?.status === "awaiting_host_rolls", "guardian_interception_not_pending");
  const current = findActiveGuardianRelationForTarget(relations, pending.targetId);
  assert(current, "guardian_relation_unavailable");
  assert(String(current.guardianId) === String(pending.guardianId), "guardian_relation_changed");
  assert(String(pending.relationSnapshot?.guardianId) === String(current.guardianId) &&
    String(pending.relationSnapshot?.targetId) === String(current.targetId), "guardian_pending_snapshot_mismatch");
  const resolution = resolveGuardianElimination(
    runtime,
    current,
    guardianRoll,
    hostRoll,
    pending.round,
  );
  const nextRelations = relations.map((relation) =>
    relation?.status === "active" &&
    relation.used !== true &&
    String(relation.guardianId) === String(current.guardianId) &&
    String(relation.targetId) === String(current.targetId)
      ? clone(resolution.relation)
      : relation
  );
  return {
    runtime: resolution.runtime,
    relations: nextRelations,
    pending: { ...clone(pending), status: "resolved", resolvedAtRound: Number(pending.round) },
    resolution,
  };
}

/**
 * Apply the already-resolved guardian outcome to an in-memory player list.
 * The protected target is spared; a failed guardian roll eliminates the guardian.
 */
/**
 * Resolve one queued guardian interception and identify the next protected
 * elimination without applying any later elimination prematurely.
 */
/**
 * Build a durable continuation snapshot before a host dice interruption.
 * The snapshot is data-only and deliberately does not mutate game state.
 */
export function createGuardianContinuationSnapshot({
  source,
  round,
  phase,
  engineState,
  playerUpdates = [],
  events = [],
  eliminations,
  pending,
}) {
  assert(["day_vote", "night_resolve", "hunter_shot"].includes(source), "invalid_guardian_source");
  assert(Number.isInteger(Number(round)) && Number(round) >= 1, "invalid_guardian_round");
  assert(typeof phase === "string" && phase.length > 0, "invalid_guardian_phase");
  assert(engineState && typeof engineState === "object" && !Array.isArray(engineState), "invalid_guardian_engine_snapshot");
  assert(Array.isArray(playerUpdates), "invalid_guardian_player_updates");
  assert(Array.isArray(events), "invalid_guardian_events");
  assert(Array.isArray(eliminations) && eliminations.length > 0, "invalid_guardian_eliminations");
  assert(pending?.status === "awaiting_host_rolls", "guardian_interception_not_pending");
  return {
    schemaVersion: 1,
    source,
    round: Number(round),
    phase,
    engineState: clone(engineState),
    playerUpdates: clone(playerUpdates),
    events: clone(events),
    eliminations: clone(eliminations),
    pending: clone(pending),
    status: "awaiting_host_rolls",
  };
}

/**
 * Persist the complete vote-resolution decision alongside a guardian pause.
 * The caller supplies the already-computed ballot and outcome so resumption
 * never has to recount votes or reroll a random tie-break.
 */
export function createDayVoteGuardianContinuation({
  engineState,
  round,
  phase,
  playerUpdates = [],
  events = [],
  eliminations,
  pending,
  voteResolution,
}) {
  assert(voteResolution && typeof voteResolution === "object" && !Array.isArray(voteResolution), "invalid_guardian_vote_resolution");
  assert(Array.isArray(voteResolution.submissions), "invalid_guardian_vote_submissions");
  assert(voteResolution.result && typeof voteResolution.result === "object", "invalid_guardian_vote_result");
  const snapshot = createGuardianContinuationSnapshot({
    source: "day_vote",
    round,
    phase,
    engineState,
    playerUpdates,
    events,
    eliminations,
    pending,
  });
  snapshot.continuation = {
    kind: "day_vote",
    voteResolution: clone(voteResolution),
  };
  return snapshot;
}

export function validateGuardianContinuationSnapshot(snapshot, currentRound) {
  assert(snapshot?.schemaVersion === 1, "guardian_continuation_version_unsupported");
  assert(snapshot.status === "awaiting_host_rolls", "guardian_continuation_not_pending");
  assert(Number.isInteger(Number(snapshot.round)) && Number(snapshot.round) >= 1, "invalid_guardian_round");
  assert(Number(snapshot.round) === Number(currentRound), "guardian_continuation_round_stale");
  assert(["day_vote", "night_resolve", "hunter_shot"].includes(snapshot.source), "invalid_guardian_source");
  const expectedPhase = { day_vote: ["voting", "runoff"], night_resolve: ["night"], hunter_shot: ["hunter"] };
  assert(expectedPhase[snapshot.source].includes(snapshot.phase), "guardian_continuation_phase_mismatch");
  assert(snapshot.engineState && typeof snapshot.engineState === "object" && !Array.isArray(snapshot.engineState), "invalid_guardian_engine_snapshot");
  assert(Array.isArray(snapshot.playerUpdates), "invalid_guardian_player_updates");
  assert(Array.isArray(snapshot.events), "invalid_guardian_events");
  assert(Array.isArray(snapshot.eliminations) && snapshot.eliminations.length > 0, "invalid_guardian_eliminations");
  assert(snapshot.pending?.status === "awaiting_host_rolls", "guardian_interception_not_pending");
  assert(Number(snapshot.pending.round) === Number(snapshot.round), "guardian_pending_round_mismatch");
  const pendingTarget = String(snapshot.pending.targetId ?? "");
  const pendingGuardian = String(snapshot.pending.guardianId ?? "");
  assert(pendingTarget && pendingGuardian && pendingTarget !== pendingGuardian, "guardian_pending_players_invalid");
  const matching = snapshot.eliminations.filter((item) => String(item?.player?.id ?? "") === pendingTarget);
  assert(matching.length === 1, "guardian_pending_target_not_unique_in_batch");
  assert(String(matching[0].reason ?? "").trim() === String(snapshot.pending.reason ?? "").trim(), "guardian_pending_reason_mismatch");
  if (snapshot.source === "hunter_shot") {
    const continuation = snapshot.continuation;
    const context = continuation?.context;
    assert(continuation?.kind === "hunter_shot", "guardian_hunter_continuation_missing");
    assert(context && typeof context === "object", "guardian_hunter_context_missing");
    const hunterId = String(context.hunterId ?? "");
    const targetId = String(context.targetId ?? "");
    const hunterSeat = Number(context.hunterSeat);
    const targetSeat = Number(context.targetSeat);
    assert(hunterId && targetId && hunterId !== targetId, "guardian_hunter_players_invalid");
    assert(Number.isInteger(hunterSeat) && hunterSeat > 0 && Number.isInteger(targetSeat) && targetSeat > 0, "guardian_hunter_seats_invalid");
    assert(targetId === pendingTarget, "guardian_hunter_target_mismatch");
    const hunter = snapshot.engineState.players.find((player) => String(player.id) === hunterId);
    const target = snapshot.engineState.players.find((player) => String(player.id) === targetId);
    assert(hunter && target, "guardian_hunter_player_missing");
    assert(Number(hunter.seat) === hunterSeat && Number(target.seat) === targetSeat, "guardian_hunter_seat_mismatch");
    assert(hunter.alive === false && target.alive !== false, "guardian_hunter_player_state_invalid");
    assert(Array.isArray(snapshot.engineState.pendingHunters) && Number(snapshot.engineState.pendingHunters[0]) === hunterSeat, "guardian_hunter_turn_snapshot_mismatch");
    assert(snapshot.eliminations.length === 1 && String(snapshot.eliminations[0]?.player?.id) === targetId, "guardian_hunter_elimination_batch_invalid");
  }
  if (snapshot.source === "day_vote" && snapshot.continuation !== undefined) {
    const continuation = snapshot.continuation;
    assert(continuation?.kind === "day_vote", "guardian_day_vote_continuation_missing");
    const vote = continuation.voteResolution;
    assert(vote && typeof vote === "object" && !Array.isArray(vote), "invalid_guardian_vote_resolution");
    assert(Array.isArray(vote.submissions) && vote.submissions.length > 0, "invalid_guardian_vote_submissions");
    assert(vote.counts && typeof vote.counts === "object" && !Array.isArray(vote.counts), "invalid_guardian_vote_counts");
    assert(Array.isArray(vote.tiedSeats), "invalid_guardian_vote_ties");
    assert(vote.result && typeof vote.result === "object" && !Array.isArray(vote.result), "invalid_guardian_vote_result");
    const target = snapshot.engineState.players.find((player) => String(player.id) === pendingTarget);
    assert(target && Number(vote.eliminatedSeat) === Number(target.seat), "guardian_vote_target_mismatch");
    assert(Number(vote.result.eliminatedSeat) === Number(target.seat), "guardian_vote_result_target_mismatch");
    assert(vote.submissions.every((item) =>
      item && typeof item.playerId === "string" && item.playerId.length > 0 &&
      (item.abstain === true || Number.isInteger(Number(item.target)))
    ), "invalid_guardian_vote_submission");
  }
  return true;
}

/**
 * Resume one durable guardian interruption using only the persisted snapshot.
 * Returns a new snapshot; callers persist it atomically with the updated room.
 */
export function resumeGuardianContinuationSnapshot(snapshot, {
  guardianRoll,
  hostRoll,
  requestId,
}, currentRound) {
  validateGuardianContinuationSnapshot(snapshot, currentRound);
  assert(typeof requestId === "string" && /^[a-zA-Z0-9_-]{8,120}$/.test(requestId), "invalid_guardian_request_id");
  const pending = snapshot.pending;
  const prior = snapshot.lastResolutionRequestId;
  assert(!prior || prior !== requestId, "guardian_request_already_applied");
  const state = snapshot.engineState;
  assert(Array.isArray(state.players), "guardian_continuation_players_missing");
  assert(Array.isArray(state.guardianRelations), "guardian_continuation_relations_missing");
  assert(state.fixedAwakeningRuntime && typeof state.fixedAwakeningRuntime === "object", "guardian_continuation_awakening_missing");
  const settled = settleGuardianInterceptionQueueStep({
    runtime: state.fixedAwakeningRuntime,
    relations: state.guardianRelations,
    players: state.players,
    pending,
    deferredEliminations: snapshot.eliminations,
    guardianRoll,
    hostRoll,
  });
  const nextEngineState = {
    ...clone(state),
    players: settled.players,
    guardianRelations: settled.relations,
    fixedAwakeningRuntime: settled.runtime,
  };
  const nextPending = settled.pending;
  const next = {
    ...clone(snapshot),
    engineState: nextEngineState,
    pending: nextPending,
    eliminations: settled.deferredEliminations,
    lastResolutionRequestId: requestId,
    status: settled.complete ? "ready_to_resume" : "awaiting_host_rolls",
    lastResolution: clone(settled.resolution),
    appliedEliminations: [
      ...clone(snapshot.appliedEliminations || []),
      ...clone(settled.appliedEliminations || []),
    ],
    awakeningTriggers: [
      ...clone(snapshot.awakeningTriggers || []),
      ...clone(settled.awakeningTriggers || []),
    ],
  };
  return {
    snapshot: next,
    complete: settled.complete,
    nextPending,
    resolution: settled.resolution,
  };
}

export function settleGuardianInterceptionQueueStep({
  runtime,
  relations,
  players,
  pending,
  deferredEliminations,
  guardianRoll,
  hostRoll,
}) {
  assert(Array.isArray(deferredEliminations), "invalid_deferred_eliminations");
  const settled = settleGuardianInterception(
    runtime,
    relations,
    pending,
    guardianRoll,
    hostRoll,
  );
  const nextPlayers = applyGuardianInterceptionToPlayers(
    players,
    settled.pending,
    settled.resolution,
  );
  const remaining = deferredEliminations.filter((item) =>
    String(item?.player?.id) !== String(pending.targetId)
  );
  const eligibleRemaining = remaining.filter((item) => {
    const player = nextPlayers.find((candidate) =>
      String(candidate.id) === String(item?.player?.id)
    );
    return player?.alive !== false;
  });
  const next = prepareNextGuardianInterception(
    settled.relations,
    eligibleRemaining,
    pending.round,
  );

  // Resolve every unprotected candidate that precedes the next protected
  // candidate. Keep later candidates deferred so their order is preserved.
  let nextRuntime = settled.runtime;
  const appliedEliminations = [];
  const awakeningTriggers = [];
  if (settled.resolution.guardianSacrifices) {
    appliedEliminations.push({
      id: String(pending.guardianId),
      reason: "守护骰点失败，守护者牺牲",
    });
  }
  if (settled.resolution.guardianSurvives) {
    awakeningTriggers.push({
      playerId: String(pending.guardianId),
      round: Number(pending.round),
      outcome: settled.resolution.guardianProtectionOutcome || "guardian_survives",
      text: "守护发动成功，守护者存活",
    });
  }
  const processCount = next.required ? next.nextIndex : eligibleRemaining.length;
  for (const item of eligibleRemaining.slice(0, processCount)) {
    const player = nextPlayers.find((candidate) =>
      String(candidate.id) === String(item?.player?.id)
    );
    if (!player || player.alive === false) continue;
    const rebirth = resolveFlameRebirthElimination(
      nextRuntime,
      String(player.id),
      Number(pending.round),
    );
    nextRuntime = rebirth.runtime;
    if (rebirth.survives) {
      awakeningTriggers.push({
        playerId: player.id,
        seat: player.seat ?? null,
        name: player.name ?? null,
        round: Number(pending.round),
        outcome: rebirth.outcome,
        text: "烈焰重生触发，获得额外一整轮",
      });
      continue;
    }
    player.alive = false;
    nextRuntime = recordFragranceRebirthElimination(
      nextRuntime,
      String(player.id),
      Number(pending.round),
    );
    appliedEliminations.push({ id: String(player.id), reason: item.reason });
  }
  const stillDeferred = next.required ? eligibleRemaining.slice(processCount) : [];
  return {
    runtime: nextRuntime,
    relations: settled.relations,
    players: nextPlayers,
    pending: next.pending,
    deferredEliminations: stillDeferred,
    nextIndex: next.required ? 0 : -1,
    complete: !next.required,
    appliedEliminations,
    awakeningTriggers,
    resolution: settled.resolution,
  };
}

export function applyGuardianInterceptionToPlayers(players, pending, resolution) {
  assert(Array.isArray(players), "invalid_player_list");
  assert(pending?.status === "resolved", "guardian_interception_not_resolved");
  assert(resolution?.blocksThisOccurrence === true, "guardian_interception_resolution_required");
  const guardianId = String(pending.guardianId ?? "");
  const targetId = String(pending.targetId ?? "");
  assert(guardianId && targetId && guardianId !== targetId, "guardian_pending_players_invalid");
  const guardian = players.find((player) => String(player.id) === guardianId);
  const target = players.find((player) => String(player.id) === targetId);
  assert(guardian && target, "guardian_player_missing");
  const next = clone(players);
  for (const player of next) {
    if (String(player.id) === targetId) player.alive = true;
    if (String(player.id) === guardianId && resolution.guardianSacrifices) {
      player.alive = false;
    } else if (String(player.id) === guardianId && resolution.guardianSurvives) {
      player.alive = true;
    }
  }
  return next;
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
    // The protected player survives either result; the roll decides whether
    // the guardian must sacrifice themselves, not whether protection applies.
    blocksThisOccurrence: true,
  };
}

/**
 * Resolve one protected player's elimination occurrence.
 * Guardian protection and Flame Rebirth are separate awakening effects.
 */
export function resolveGuardianElimination(runtime, relation, guardianRoll, hostRoll, currentRound) {
  const guardianResult = resolveGuardianRelation(relation, guardianRoll, hostRoll);
  return {
    runtime: clone(runtime),
    relation: guardianResult.relation,
    protectedPlayerSurvives: true,
    guardianSacrifices: guardianResult.guardianSacrifices,
    guardianSurvives: !guardianResult.guardianSacrifices,
    blocksThisOccurrence: guardianResult.blocksThisOccurrence,
    guardianProtectionOutcome: guardianResult.success ? "guardian_survives" : "guardian_sacrificed",
    guardianRoll: guardianResult.guardianRoll,
    hostRoll: guardianResult.hostRoll,
    success: guardianResult.success,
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
