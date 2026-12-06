import test from "node:test";
import assert from "node:assert/strict";
import { resolveFlameRebirthElimination as resolvePlayerFlameRebirthElimination } from "../acho-werewolf-player/awakening-runtime.js";
import {
  AWAKENING_IDS,
  recordFragranceRebirthElimination,
  resolveFragranceRebirthAtRoundStart,
  createAwakeningRuntime,
  copyProfessionSkill,
  hasUsableNightProfessionSkill,
  resolveFlameRebirthElimination,
  syncFragranceBranch,
  resolveFragranceSeerCheck,
  recordFragranceActionRequest,
  submitFragranceSnipe,
  prepareFragranceSnipe,
  confirmFragranceSnipe,
  createGuardianRelation,
  resolveGuardianRelation,
  findActiveGuardianRelationForTarget,
  prepareGuardianInterception,
  prepareNextGuardianInterception,
  settleGuardianInterception,
  applyGuardianInterceptionToPlayers,
  settleGuardianInterceptionQueueStep,
  createGuardianContinuationSnapshot,
  createDayVoteGuardianContinuation,
  validateGuardianContinuationSnapshot,
  resumeGuardianContinuationSnapshot,
  resolveGuardianElimination,
  invalidateGuardianRelation,
  confirmSlashCard,
} from "./runtime.js";

const players = [
  { id: "mirror", role: "villager", alive: true },
  { id: "villager", role: "villager", alive: true },
  { id: "seer", role: "seer", alive: true },
  { id: "dead-seer", role: "seer", alive: false },
];

function runtime() {
  return createAwakeningRuntime(
    [{ playerId: "mirror", awakeningId: AWAKENING_IDS.mirror }],
    players,
    1,
  );
}

test("Silence only targets players with an available night profession skill", () => {
  assert.equal(hasUsableNightProfessionSkill({ id: "s", role: "seer" }, {}), true);
  assert.equal(hasUsableNightProfessionSkill({ id: "w", role: "witch" }, {}), true);
  assert.equal(hasUsableNightProfessionSkill({ id: "h", role: "hunter" }, {}), false);
  assert.equal(hasUsableNightProfessionSkill({ id: "s", role: "seer" }, {
    professionSkillState: { s: { nativeSkillDisabled: true } },
  }), false);
  assert.equal(hasUsableNightProfessionSkill({ id: "s", role: "seer" }, {
    professionSkillState: { s: { frozenUntilRoundEnd: true } },
  }), false);
  assert.equal(hasUsableNightProfessionSkill({ id: "v", role: "villager" }, {
    fixedAwakeningRuntime: { copiedProfessionSkills: { v: { skill: { skillId: "seer_check" } } } },
  }), true);
  assert.equal(hasUsableNightProfessionSkill({ id: "v", role: "villager" }, {
    fixedAwakeningRuntime: { copiedProfessionSkills: { v: { skill: { skillId: "hunter_shot" } } } },
  }), false);
  assert.equal(hasUsableNightProfessionSkill({ id: "v", role: "villager" }, {
    effectCardRuntime: { stolenProfessionSkills: { v: { status: "active", used: false, skill: { skillId: "witch_potions" } } } },
  }), true);
  assert.equal(hasUsableNightProfessionSkill({ id: "v", role: "villager" }, {
    effectCardRuntime: { stolenProfessionSkills: { v: { status: "active", used: true, skill: { skillId: "seer_check" } } } },
  }), false);
});

test("Mirror is consumed when the selected living target has no profession skill", () => {
  const next = copyProfessionSkill(runtime(), "mirror", players[1], null);
  assert.equal(next.byPlayer.mirror.used, true);
  assert.equal(next.copiedProfessionSkills.mirror, undefined);
  assert.deepEqual(next.mirrorCopyResults.mirror, {
    success: false,
    sourcePlayerId: "villager",
    reason: "mirror_target_has_no_profession_skill",
  });
});

test("Mirror copies an actual profession skill with independent resources", () => {
  const skill = {
    kind: "profession_skill",
    role: "seer",
    skillId: "seer_check",
    initialResourceState: { usesRemaining: 1 },
  };
  const next = copyProfessionSkill(runtime(), "mirror", players[2], skill);
  assert.equal(next.byPlayer.mirror.used, true);
  assert.equal(next.copiedProfessionSkills.mirror.sourcePlayerId, "seer");
  assert.deepEqual(next.copiedProfessionSkills.mirror.resourceState, { usesRemaining: 1 });
  assert.deepEqual(next.mirrorCopyResults.mirror, {
    success: true,
    sourcePlayerId: "seer",
  });
});

test("Mirror rejects a dead target", () => {
  assert.throws(
    () => copyProfessionSkill(runtime(), "mirror", players[3], null),
    /mirror_target_required/,
  );
});

test("Mirror rejects its own holder as target", () => {
  assert.throws(
    () => copyProfessionSkill(runtime(), "mirror", players[0], null),
    /mirror_cannot_target_self/,
  );
});

test("Flame Rebirth grants one extra round on first elimination and eliminates on the next", () => {
 const initial=createAwakeningRuntime([{playerId:"phoenix",awakeningId:AWAKENING_IDS.flameRebirth}],[{id:"phoenix",role:"villager",alive:true}],1);
 const first=resolveFlameRebirthElimination(initial,"phoenix",2);
 assert.equal(first.survives,true);assert.equal(first.outcome,"extra_round_granted");assert.equal(first.runtime.byPlayer.phoenix.used,true);assert.equal(first.runtime.byPlayer.phoenix.state.finalRound,3);
 const sameRound=resolveFlameRebirthElimination(first.runtime,"phoenix",2);
 assert.equal(sameRound.survives,true);assert.equal(sameRound.outcome,"extra_round_still_protected");assert.equal(sameRound.runtime.byPlayer.phoenix.state.extraRoundActive,true);
 const second=resolveFlameRebirthElimination(first.runtime,"phoenix",3);
 assert.equal(second.survives,false);assert.equal(second.outcome,"eliminated_immediately");assert.equal(second.runtime.byPlayer.phoenix.state.extraRoundActive,false);
});


test("Fragrance branch follows the holder's current profession identity", () => {
  const initial = createAwakeningRuntime(
    [{ playerId: "scent", awakeningId: AWAKENING_IDS.fragrance }],
    [{ id: "scent", role: "seer", alive: true }],
    1,
  );
  const seer = syncFragranceBranch(initial, "scent", "seer");
  assert.equal(seer.byPlayer.scent.branch, "言灵师");
  const ranger = syncFragranceBranch(seer, "scent", "hunter");
  assert.equal(ranger.byPlayer.scent.branch, "游侠");
  const dormant = syncFragranceBranch(ranger, "scent", "villager");
  assert.equal(dormant.byPlayer.scent.status, "dormant");
});

test("Fragrance Witch branch schedules self-revival for the fourth subsequent round", () => {
  const initial = createAwakeningRuntime(
    [{ playerId: "scent", awakeningId: AWAKENING_IDS.fragrance }],
    [{ id: "scent", role: "witch", alive: true }],
    1,
  );
  const pending = recordFragranceRebirthElimination(initial, "scent", 2);
  assert.deepEqual(pending.byPlayer.scent.state.fragranceRebirth, {
    status: "pending",
    eliminatedRound: 2,
    reviveAtRound: 6,
  });
  const player = { id: "scent", role: "witch", alive: false, lastWords: "last words" };
  for (const round of [3, 4, 5]) {
    const waiting = resolveFragranceRebirthAtRoundStart(pending, [player], round);
    assert.deepEqual(waiting.revivedPlayerIds, []);
    assert.equal(waiting.players[0].alive, false);
  }
  const revived = resolveFragranceRebirthAtRoundStart(pending, [player], 6);
  assert.deepEqual(revived.revivedPlayerIds, ["scent"]);
  assert.equal(revived.players[0].alive, true);
  assert.equal(revived.players[0].lastWords, null);
  assert.equal(revived.runtime.byPlayer.scent.state.fragranceRebirth.status, "revived");
  assert.equal(revived.runtime.byPlayer.scent.used, false);
  assert.equal(revived.runtime.byPlayer.scent.branch, "掌药者");
});

test("Fragrance Witch self-revival is recorded once and cancelled if another effect revived the player first", () => {
  const initial = createAwakeningRuntime(
    [{ playerId: "scent", awakeningId: AWAKENING_IDS.fragrance }],
    [{ id: "scent", role: "witch", alive: true }],
    1,
  );
  const pending = recordFragranceRebirthElimination(initial, "scent", 1);
  const duplicate = recordFragranceRebirthElimination(pending, "scent", 2);
  assert.deepEqual(
    duplicate.byPlayer.scent.state.fragranceRebirth,
    pending.byPlayer.scent.state.fragranceRebirth,
  );
  const alreadyRevived = resolveFragranceRebirthAtRoundStart(
    pending,
    [{ id: "scent", role: "witch", alive: true }],
    5,
  );
  assert.deepEqual(alreadyRevived.revivedPlayerIds, []);
  assert.equal(alreadyRevived.runtime.byPlayer.scent.state.fragranceRebirth.status, "cancelled");

  // A cancelled Fragrance trigger still consumes the holder's one-time chance.
  const cannotScheduleAgain = recordFragranceRebirthElimination(
    alreadyRevived.runtime,
    "scent",
    6,
  );
  assert.deepEqual(
    cannotScheduleAgain.byPlayer.scent.state.fragranceRebirth,
    alreadyRevived.runtime.byPlayer.scent.state.fragranceRebirth,
  );
});

test("Fragrance Seer branch consumes once and resolves two targets", () => {
  const initial = createAwakeningRuntime(
    [{ playerId: "scent", awakeningId: AWAKENING_IDS.fragrance }],
    [{ id: "scent", role: "seer", alive: true }],
    1,
  );
  const active = syncFragranceBranch(initial, "scent", "seer");
  const result = resolveFragranceSeerCheck(
    active,
    "scent",
    [
      { id: "good", alignment: "good", alive: true },
      { id: "wolf-a", alignment: "wolf", alive: true },
    ],
    null,
  );
  assert.equal(result.result, "单爪狼");
  assert.equal(result.runtime.byPlayer.scent.used, true);
  assert.throws(() => resolveFragranceSeerCheck(active, "scent", [], null), /seer_check_requires_two_targets/);
  assert.throws(() => resolveFragranceSeerCheck(active, "scent", [
    { id: "same", alignment: "good", alive: true },
    { id: "same", alignment: "wolf", alive: true },
  ], null), /seer_check_targets_must_be_distinct/);
  assert.throws(() => resolveFragranceSeerCheck(active, "scent", [
    { id: "scent", alignment: "good", alive: true },
    { id: "wolf-a", alignment: "wolf", alive: true },
  ], null), /seer_check_targets_must_be_other_players/);
  assert.throws(() => resolveFragranceSeerCheck(active, "scent", [
    { id: "dead", alignment: "good", alive: false },
    { id: "wolf-a", alignment: "wolf", alive: true },
  ], null), /seer_check_targets_must_be_alive/);
  assert.throws(() => resolveFragranceSeerCheck(active, "scent", [
    { id: "good", alignment: "good", alive: true },
    { id: "unknown", alignment: "unknown", alive: true },
  ], null), /seer_check_target_alignment_invalid/);
  assert.throws(() => resolveFragranceSeerCheck(result.runtime, "scent", [
    { id: "good", alignment: "good", alive: true },
    { id: "wolf-a", alignment: "wolf", alive: true },
  ], null), /fragrance_already_used/);
});


test("Fragrance action request uses only authoritative room factions and is idempotent", () => {
  const initial = createAwakeningRuntime(
    [{ playerId: "scent", awakeningId: AWAKENING_IDS.fragrance }],
    [{ id: "scent", role: "seer", alive: true }],
    1,
  );
  const active = syncFragranceBranch(initial, "scent", "seer");
  const engineState = {
    players: [
      { id: "scent", role: "seer", faction: "good", alive: true },
      { id: "good", role: "villager", faction: "good", alive: true },
      // Rebellion can change faction without changing profession. The stored
      // faction wins; the stale/client-like alignment field is ignored.
      { id: "wolf", role: "villager", faction: "wolf", alignment: "good", alive: true },
      { id: "rebel", role: "wolf", privateState: { faction: "good" }, alive: true },
      { id: "dead", role: "wolf", faction: "wolf", alive: false },
      { id: "unknown", role: "wolf", alignment: "wolf", alive: true },
      { id: "conflict", role: "villager", faction: "good", privateState: { faction: "wolf" }, alive: true },
    ],
  };
  const request = {
    requestId: "123e4567-e89b-12d3-a456-426614174000",
    targetPlayerIds: ["good", "wolf"],
    // Deliberately forged client claims must never affect server-side results.
    faction: "wolf",
    alignment: "wolf",
    targetFactions: { good: "wolf", wolf: "good" },
  };
  const submitted = recordFragranceActionRequest(active, "scent", request, engineState);
  assert.equal(submitted.duplicate, false);
  assert.deepEqual(submitted.request.targetSnapshot, [
    { playerId: "good", faction: "good" },
    { playerId: "wolf", faction: "wolf" },
  ]);
  const repeated = recordFragranceActionRequest(submitted.runtime, "scent", request, engineState);
  assert.equal(repeated.duplicate, true);
  assert.deepEqual(repeated.runtime, submitted.runtime);
  assert.throws(() => recordFragranceActionRequest(submitted.runtime, "scent", {
    ...request, targetPlayerIds: ["wolf", "good"],
  }, engineState), /fragrance_request_id_conflict/);
  assert.throws(() => recordFragranceActionRequest(active, "scent", {
    ...request, targetPlayerIds: ["good", "dead"],
  }, engineState), /fragrance_target_not_alive/);
  assert.throws(() => recordFragranceActionRequest(active, "scent", {
    ...request, targetPlayerIds: ["good", "unknown"],
  }, engineState), /fragrance_target_faction_unresolved/);
  assert.throws(() => recordFragranceActionRequest(active, "scent", {
    ...request, targetPlayerIds: ["good", "conflict"],
  }, engineState), /fragrance_target_faction_unresolved/);
  assert.deepEqual(
    recordFragranceActionRequest(active, "scent", {
      ...request, targetPlayerIds: ["good", "rebel"],
    }, engineState).request.targetSnapshot[1],
    { playerId: "rebel", faction: "good" },
  );
  assert.throws(() => recordFragranceActionRequest(active, "scent", request, {
    targetPlayerIds: ["good", "wolf"],
  }), /fragrance_authoritative_room_snapshot_required/);
});

test("Fragrance Ranger target selection is provisional and can be replaced only after target elimination", () => {
  const initial = createAwakeningRuntime(
    [{ playerId: "scent", awakeningId: AWAKENING_IDS.fragrance }],
    [{ id: "scent", role: "hunter", alive: true }],
    1,
  );
  const active = syncFragranceBranch(initial, "scent", "hunter");
  const players = [
    { id: "scent", role: "hunter", alive: true },
    { id: "target-a", role: "villager", alive: true },
    { id: "target-b", role: "villager", alive: true },
  ];
  const selected = prepareFragranceSnipe(active, "scent", players[1], players);
  assert.equal(selected.byPlayer.scent.used, false);
  assert.equal(selected.byPlayer.scent.state.pendingSnipeTargetPlayerId, "target-a");
  assert.throws(
    () => prepareFragranceSnipe(selected, "scent", players[2], players),
    /snipe_target_reselection_not_allowed/,
  );

  const targetEliminated = players.map((player) =>
    player.id === "target-a" ? { ...player, alive: false } : player
  );
  const replacement = prepareFragranceSnipe(selected, "scent", targetEliminated[2], targetEliminated);
  assert.equal(replacement.byPlayer.scent.used, false);
  assert.equal(replacement.byPlayer.scent.state.pendingSnipeTargetPlayerId, "target-b");
});

test("Fragrance Ranger confirmation does not consume the shot if the selected target was eliminated", () => {
  const initial = createAwakeningRuntime(
    [{ playerId: "scent", awakeningId: AWAKENING_IDS.fragrance }],
    [{ id: "scent", role: "hunter", alive: true }],
    1,
  );
  const active = syncFragranceBranch(initial, "scent", "hunter");
  const players = [
    { id: "scent", role: "hunter", alive: true },
    { id: "target-a", role: "villager", alive: true },
  ];
  const selected = prepareFragranceSnipe(active, "scent", players[1], players);
  const result = confirmFragranceSnipe(selected, "scent", [
    players[0],
    { ...players[1], alive: false },
  ]);
  assert.equal(result.confirmed, false);
  assert.equal(result.targetUnavailable, true);
  assert.equal(result.runtime.byPlayer.scent.used, false);
  assert.equal(result.runtime.byPlayer.scent.state.snipeSelectionStatus, "target_eliminated_reselect");
});

test("Fragrance Ranger confirmation locks the target and consumes exactly once", () => {
  const initial = createAwakeningRuntime(
    [{ playerId: "scent", awakeningId: AWAKENING_IDS.fragrance }],
    [{ id: "scent", role: "hunter", alive: true }],
    1,
  );
  const active = syncFragranceBranch(initial, "scent", "hunter");
  const players = [
    { id: "scent", role: "hunter", alive: true },
    { id: "target-a", role: "villager", alive: true },
  ];
  const selected = prepareFragranceSnipe(active, "scent", players[1], players);
  const confirmed = confirmFragranceSnipe(selected, "scent", players);
  assert.equal(confirmed.confirmed, true);
  assert.equal(confirmed.targetPlayerId, "target-a");
  assert.equal(confirmed.runtime.byPlayer.scent.used, true);
  assert.equal(confirmed.runtime.byPlayer.scent.state.snipeTargetPlayerId, "target-a");
  assert.throws(
    () => prepareFragranceSnipe(confirmed.runtime, "scent", players[1], players),
    /fragrance_already_used/,
  );
});

test("Fragrance Ranger branch validates target and consumes on submission", () => {
  const initial = createAwakeningRuntime(
    [{ playerId: "scent", awakeningId: AWAKENING_IDS.fragrance }],
    [{ id: "scent", role: "hunter", alive: true }],
    1,
  );
  const active = syncFragranceBranch(initial, "scent", "hunter");
  const submitted = submitFragranceSnipe(active, "scent", { id: "target", alive: true });
  assert.equal(submitted.byPlayer.scent.used, true);
  assert.equal(submitted.byPlayer.scent.state.snipeTargetPlayerId, "target");
  assert.throws(() => submitFragranceSnipe(active, "scent", { id: "scent", alive: true }), /snipe_cannot_target_self/);
  assert.throws(() => submitFragranceSnipe(active, "scent", { alive: true }), /snipe_target_required/);
  assert.throws(() => submitFragranceSnipe(active, "scent", { id: "   ", alive: true }), /snipe_target_required/);
});

test("Guardian lookup returns only an active relation for the exact protected player", () => {
  const active = createGuardianRelation("guardian-a", "target-a", []);
  const consumed = { ...createGuardianRelation("guardian-b", "target-a", []), status: "consumed", used: true };
  const invalidated = { ...createGuardianRelation("guardian-c", "target-a", []), status: "invalidated" };
  assert.deepEqual(findActiveGuardianRelationForTarget([consumed, invalidated, active], "target-a"), active);
  assert.equal(findActiveGuardianRelationForTarget([active], "other-target"), null);
  assert.equal(findActiveGuardianRelationForTarget([consumed, invalidated], "target-a"), null);
});

test("Guardian lookup rejects corrupted state with multiple active guardians", () => {
  const first = createGuardianRelation("guardian-a", "target-a", []);
  const second = createGuardianRelation("guardian-b", "target-a", []);
  assert.throws(
    () => findActiveGuardianRelationForTarget([first, second], "target-a"),
    /duplicate_active_guardian_relations/,
  );
});

test("Guardian interception creates a host-review record without mutating the relation", () => {
  const relation = createGuardianRelation("guardian-a", "target-a", []);
  const pending = prepareGuardianInterception([relation], { id: "target-a" }, "被投票放逐", 3);
  assert.equal(pending.required, true);
  assert.deepEqual(pending.pending, {
    status: "awaiting_host_rolls",
    guardianId: "guardian-a",
    targetId: "target-a",
    reason: "被投票放逐",
    round: 3,
    relationSnapshot: relation,
  });
  assert.equal(relation.status, "active");
  assert.equal(relation.used, false);
});

test("Guardian interception does not create a review when no active relation exists", () => {
  const relation = { ...createGuardianRelation("guardian-a", "target-a", []), status: "consumed", used: true };
  assert.deepEqual(
    prepareGuardianInterception([relation], { id: "target-a" }, "昨夜出局", 1),
    { required: false, pending: null },
  );
});

test("Guardian interception rejects incomplete elimination context", () => {
  assert.throws(() => prepareGuardianInterception([], null, "出局", 1), /guardian_target_required/);
  assert.throws(() => prepareGuardianInterception([], { id: "target" }, " ", 1), /guardian_elimination_reason_required/);
});

test("Guardian batch preflight pauses at the first protected elimination", () => {
  const first = createGuardianRelation("guardian-a", "target-a", []);
  const second = createGuardianRelation("guardian-b", "target-b", []);
  const batch = [
    { player: { id: "unprotected" }, reason: "被投票放逐" },
    { player: { id: "target-a" }, reason: "夜枭袭击" },
    { player: { id: "target-b" }, reason: "掌药者毒杀" },
  ];
  const result = prepareNextGuardianInterception([first, second], batch, 4);
  assert.equal(result.required, true);
  assert.equal(result.pending.targetId, "target-a");
  assert.equal(result.nextIndex, 1);
  assert.deepEqual(result.deferredEliminations, batch);
  assert.equal(first.status, "active");
  assert.equal(second.status, "active");
});

test("Guardian batch preflight passes through when no candidate is protected", () => {
  const result = prepareNextGuardianInterception([], [
    { player: { id: "target-a" }, reason: "被投票放逐" },
  ], 1);
  assert.deepEqual(result, {
    required: false,
    pending: null,
    deferredEliminations: [],
    nextIndex: -1,
  });
});

test("Guardian batch preflight rejects malformed candidates", () => {
  assert.throws(() => prepareNextGuardianInterception([], [{}], 1), /invalid_elimination_candidate/);
});

test("Guardian settlement consumes only the current matching relation after host dice", () => {
  const relation = createGuardianRelation("guardian-a", "target-a", []);
  const pending = prepareGuardianInterception([relation], { id: "target-a" }, "投票出局", 2).pending;
  const result = settleGuardianInterception(runtime(), [relation], pending, 6, 2);
  assert.equal(result.pending.status, "resolved");
  assert.equal(result.relations[0].status, "consumed");
  assert.equal(result.resolution.protectedPlayerSurvives, true);
  assert.equal(result.resolution.success, true);
});

test("Guardian interception keeps the target alive and applies guardian sacrifice or rebirth", () => {
  const players = [
    { id: "guardian-a", alive: true },
    { id: "target-a", alive: false },
    { id: "other", alive: true },
  ];
  const pending = {
    status: "resolved",
    guardianId: "guardian-a",
    targetId: "target-a",
  };
  const sacrifice = applyGuardianInterceptionToPlayers(players, pending, {
    blocksThisOccurrence: true,
    guardianSacrifices: true,
    guardianSurvives: false,
  });
  assert.equal(sacrifice.find((p) => p.id === "target-a").alive, true);
  assert.equal(sacrifice.find((p) => p.id === "guardian-a").alive, false);
  assert.equal(sacrifice.find((p) => p.id === "other").alive, true);
  const rebirth = applyGuardianInterceptionToPlayers(players, pending, {
    blocksThisOccurrence: true,
    guardianSacrifices: false,
    guardianSurvives: true,
  });
  assert.equal(rebirth.find((p) => p.id === "guardian-a").alive, true);
  assert.equal(rebirth.find((p) => p.id === "target-a").alive, true);
});

test("Guardian continuation snapshot preserves source context without mutating inputs", () => {
  const relation = createGuardianRelation("guardian-a", "target-a", []);
  const elimination = [{ player: { id: "target-a" }, reason: "被投票放逐" }];
  const pending = prepareGuardianInterception([relation], elimination[0].player, elimination[0].reason, 2).pending;
  const engineState = { phase: "voting", actions: [{ kind: "vote" }], marker: { value: 1 } };
  const snapshot = createGuardianContinuationSnapshot({
    source: "day_vote",
    round: 2,
    phase: "voting",
    engineState,
    playerUpdates: [{ id: "target-a", is_alive: false }],
    events: [{ audience: "host", event_type: "vote_resolved" }],
    eliminations: elimination,
    pending,
  });
  engineState.marker.value = 9;
  elimination[0].reason = "changed";
  assert.equal(snapshot.engineState.marker.value, 1);
  assert.equal(snapshot.eliminations[0].reason, "被投票放逐");
  assert.equal(validateGuardianContinuationSnapshot(snapshot, 2), true);
  assert.throws(() => validateGuardianContinuationSnapshot(snapshot, 3), /guardian_continuation_round_stale/);
});

test("Guardian continuation snapshot rejects incomplete or unsupported transactions", () => {
  assert.throws(() => createGuardianContinuationSnapshot({ source: "unknown" }), /invalid_guardian_source/);
});

test("Guardian continuation validation rejects phase, round, and candidate tampering", () => {
  const relation = createGuardianRelation("guardian-a", "target-a", []);
  const elimination = [{ player: { id: "target-a" }, reason: "被投票放逐" }];
  const pending = prepareGuardianInterception([relation], elimination[0].player, elimination[0].reason, 2).pending;
  const base = createGuardianContinuationSnapshot({
    source: "day_vote", round: 2, phase: "voting",
    engineState: { phase: "voting" }, playerUpdates: [], events: [],
    eliminations: elimination, pending,
  });
  assert.throws(() => validateGuardianContinuationSnapshot({ ...base, phase: "night" }, 2), /guardian_continuation_phase_mismatch/);
  assert.throws(() => validateGuardianContinuationSnapshot({ ...base, pending: { ...pending, round: 1 } }, 2), /guardian_pending_round_mismatch/);
  assert.throws(() => validateGuardianContinuationSnapshot({ ...base, eliminations: [...elimination, ...elimination] }, 2), /guardian_pending_target_not_unique_in_batch/);
  assert.throws(() => validateGuardianContinuationSnapshot({ ...base, pending: { ...pending, reason: "不同原因" } }, 2), /guardian_pending_reason_mismatch/);
});

test("Day vote guardian continuation rejects a tampered target or ballot", () => {
  const relation = createGuardianRelation("guardian", "target", []);
  const target = { id: "target", seat: 2, role: "villager", alive: true };
  const pending = prepareGuardianInterception([relation], target, "被投票放逐", 4).pending;
  const makeSnapshot = () => createDayVoteGuardianContinuation({
    engineState: {
      players: [{ id: "guardian", seat: 1, alive: true }, target],
      guardianRelations: [relation],
      fixedAwakeningRuntime: runtime(),
      actions: [],
    },
    round: 4,
    phase: "voting",
    eliminations: [{ player: target, reason: "被投票放逐" }],
    pending,
    voteResolution: {
      submissions: [{ kind: "vote", playerId: "voter-a", target: 2, abstain: false }],
      counts: { "2": 1 },
      tiedSeats: [],
      result: { phase: "voting", eliminatedSeat: 2 },
      eliminatedSeat: 2,
    },
  });
  const valid = makeSnapshot();
  assert.equal(validateGuardianContinuationSnapshot(valid, 4), true);
  const tampered = structuredClone(valid);
  tampered.continuation.voteResolution.eliminatedSeat = 3;
  assert.throws(() => validateGuardianContinuationSnapshot(tampered, 4), /guardian_vote_target_mismatch/);
  const invalidBallot = makeSnapshot();
  invalidBallot.continuation.voteResolution.submissions[0].playerId = "";
  assert.throws(() => validateGuardianContinuationSnapshot(invalidBallot, 4), /invalid_guardian_vote_submission/);
});

test("Day vote guardian continuation preserves the exact ballot and precomputed result", () => {
  const relation = createGuardianRelation("guardian", "target", []);
  const target = { id: "target", role: "villager", alive: true };
  const pending = prepareGuardianInterception([relation], target, "被投票放逐", 4).pending;
  const engineState = {
    players: [{ id: "guardian", alive: true }, target],
    guardianRelations: [relation],
    fixedAwakeningRuntime: runtime(),
    actions: [],
  };
  const submissions = [
    { kind: "vote", playerId: "voter-a", target: 2, abstain: false },
    { kind: "vote", playerId: "voter-b", target: 2, abstain: false },
  ];
  const result = { phase: "voting", eliminatedSeat: 2, winner: null };
  const snapshot = createDayVoteGuardianContinuation({
    engineState,
    round: 4,
    phase: "voting",
    eliminations: [{ player: target, reason: "被投票放逐" }],
    pending,
    voteResolution: {
      submissions,
      counts: { "2": 2 },
      tiedSeats: [],
      result,
      eliminatedSeat: 2,
    },
  });
  assert.equal(snapshot.source, "day_vote");
  assert.deepEqual(snapshot.continuation.voteResolution.submissions, submissions);
  assert.deepEqual(snapshot.continuation.voteResolution.result, result);
  assert.equal(engineState.players[1].alive, true);
});

test("Guardian queue applies intervening unprotected eliminations before pausing at the next protected target", () => {
  const first = createGuardianRelation("guardian-a", "target-a", []);
  const second = createGuardianRelation("guardian-b", "target-b", ["target-a"]);
  const players = [
    { id: "guardian-a", alive: true },
    { id: "target-a", alive: true },
    { id: "plain-target", alive: true },
    { id: "guardian-b", alive: true },
    { id: "target-b", alive: true },
  ];
  const batch = [
    { player: { id: "target-a" }, reason: "夜枭袭击" },
    { player: { id: "plain-target" }, reason: "掌药者毒杀" },
    { player: { id: "target-b" }, reason: "游侠开枪" },
  ];
  const pending = prepareGuardianInterception([first, second], players[1], "夜枭袭击", 3).pending;
  const result = settleGuardianInterceptionQueueStep({
    runtime: runtime(),
    relations: [first, second],
    players,
    pending,
    deferredEliminations: batch,
    guardianRoll: 6,
    hostRoll: 2,
  });
  assert.equal(result.players.find((p) => p.id === "target-a").alive, true);
  assert.equal(result.players.find((p) => p.id === "plain-target").alive, false);
  assert.deepEqual(result.appliedEliminations, [{ id: "plain-target", reason: "掌药者毒杀" }]);
  assert.equal(result.pending.targetId, "target-b");
  assert.deepEqual(result.deferredEliminations.map((item) => item.player.id), ["target-b"]);
  assert.equal(result.complete, false);
});

test("Guardian queue settles one protected target and advances to the next", () => {
  const first = createGuardianRelation("guardian-a", "target-a", []);
  const second = createGuardianRelation("guardian-b", "target-b", ["target-a"]);
  const players = [
    { id: "guardian-a", alive: true },
    { id: "target-a", alive: true },
    { id: "guardian-b", alive: true },
    { id: "target-b", alive: true },
  ];
  const batch = [
    { player: { id: "target-a" }, reason: "夜枭袭击" },
    { player: { id: "target-b" }, reason: "掌药者毒杀" },
  ];
  const pending = prepareGuardianInterception([first, second], batch[0].player, batch[0].reason, 3).pending;
  const result = settleGuardianInterceptionQueueStep({
    runtime: runtime(),
    relations: [first, second],
    players,
    pending,
    deferredEliminations: batch,
    guardianRoll: 5,
    hostRoll: 2,
  });
  assert.equal(result.players.find((p) => p.id === "target-a").alive, true);
  assert.equal(result.pending.targetId, "target-b");
  assert.equal(result.complete, false);
  assert.equal(result.relations.find((r) => r.guardianId === "guardian-a").status, "consumed");
});

test("Durable guardian continuation resumes from its snapshot and preserves the next pending target", () => {
  const first = createGuardianRelation("guardian-a", "target-a", []);
  const second = createGuardianRelation("guardian-b", "target-b", ["target-a"]);
  const players = [
    { id: "guardian-a", alive: true },
    { id: "target-a", alive: true },
    { id: "guardian-b", alive: true },
    { id: "target-b", alive: true },
  ];
  const eliminations = [
    { player: { id: "target-a" }, reason: "夜枭袭击" },
    { player: { id: "target-b" }, reason: "掌药者毒杀" },
  ];
  const pending = prepareGuardianInterception([first, second], players[1], "夜枭袭击", 3).pending;
  const snapshot = createGuardianContinuationSnapshot({
    source: "night_resolve",
    round: 3,
    phase: "night",
    engineState: {
      players,
      guardianRelations: [first, second],
      fixedAwakeningRuntime: runtime(),
    },
    playerUpdates: [],
    events: [],
    eliminations,
    pending,
  });
  const resumed = resumeGuardianContinuationSnapshot(snapshot, {
    guardianRoll: 6, hostRoll: 2, requestId: "guardian-roll-0001",
  }, 3);
  assert.equal(resumed.complete, false);
  assert.equal(resumed.nextPending.targetId, "target-b");
  assert.equal(resumed.snapshot.engineState.players.find((p) => p.id === "target-a").alive, true);
  assert.equal(snapshot.engineState.guardianRelations[0].status, "active");
  assert.equal(resumed.snapshot.status, "awaiting_host_rolls");
  assert.throws(() => resumeGuardianContinuationSnapshot(resumed.snapshot, {
    guardianRoll: 6, hostRoll: 2, requestId: "guardian-roll-0001",
  }, 3), /guardian_request_already_applied/);
});

test("Guardian continuation accumulates all eliminations across multiple dice interruptions", () => {
  const first = createGuardianRelation("guardian-a", "target-a", []);
  const second = createGuardianRelation("guardian-b", "target-b", ["target-a"]);
  const players = [
    { id: "guardian-a", alive: true },
    { id: "target-a", alive: true },
    { id: "guardian-b", alive: true },
    { id: "target-b", alive: true },
  ];
  const eliminations = [
    { player: { id: "target-a" }, reason: "被投票放逐" },
    { player: { id: "target-b" }, reason: "被投票放逐" },
  ];
  const pending = prepareGuardianInterception([first, second], eliminations[0].player, eliminations[0].reason, 1).pending;
  const snapshot = createGuardianContinuationSnapshot({
    source: "day_vote", round: 1, phase: "voting",
    engineState: { players, guardianRelations: [first, second], fixedAwakeningRuntime: runtime() },
    eliminations, pending,
  });
  const firstRoll = resumeGuardianContinuationSnapshot(snapshot, {
    guardianRoll: 1, hostRoll: 6, requestId: "guardian-first-roll",
  }, 1);
  assert.equal(firstRoll.complete, false);
  assert.deepEqual(firstRoll.snapshot.appliedEliminations.map((item) => item.id), ["guardian-a"]);
  const secondRoll = resumeGuardianContinuationSnapshot(firstRoll.snapshot, {
    guardianRoll: 6, hostRoll: 1, requestId: "guardian-second-roll",
  }, 1);
  assert.equal(secondRoll.complete, true);
  assert.deepEqual(secondRoll.snapshot.appliedEliminations.map((item) => item.id), ["guardian-a"]);
  assert.equal(secondRoll.snapshot.engineState.players.find((player) => player.id === "target-a").alive, true);
  assert.equal(secondRoll.snapshot.engineState.players.find((player) => player.id === "target-b").alive, true);
});

test("Durable guardian continuation rejects malformed request IDs before settlement", () => {
  const relation = createGuardianRelation("guardian-a", "target-a", []);
  const elimination = [{ player: { id: "target-a" }, reason: "被投票放逐" }];
  const pending = prepareGuardianInterception([relation], elimination[0].player, elimination[0].reason, 1).pending;
  const snapshot = createGuardianContinuationSnapshot({
    source: "day_vote", round: 1, phase: "voting",
    engineState: { players: [{ id: "guardian-a", alive: true }, { id: "target-a", alive: true }],
      guardianRelations: [relation], fixedAwakeningRuntime: runtime() },
    playerUpdates: [], events: [], eliminations: elimination, pending,
  });
  assert.throws(() => resumeGuardianContinuationSnapshot(snapshot, {
    guardianRoll: 6, hostRoll: 1, requestId: "bad",
  }, 1), /invalid_guardian_request_id/);
});

test("Guardian queue completes when no protected eliminations remain", () => {
  const relation = createGuardianRelation("guardian-a", "target-a", []);
  const players = [{ id: "guardian-a", alive: true }, { id: "target-a", alive: true }];
  const batch = [{ player: { id: "target-a" }, reason: "被投票放逐" }];
  const pending = prepareGuardianInterception([relation], batch[0].player, batch[0].reason, 1).pending;
  const result = settleGuardianInterceptionQueueStep({
    runtime: runtime(),
    relations: [relation],
    players,
    pending,
    deferredEliminations: batch,
    guardianRoll: 6,
    hostRoll: 1,
  });
  assert.equal(result.complete, true);
  assert.equal(result.pending, null);
  assert.deepEqual(result.deferredEliminations, []);
});

test("Guardian player application rejects unresolved or incomplete outcomes", () => {
  assert.throws(() => applyGuardianInterceptionToPlayers([], { status: "awaiting_host_rolls" }, {}), /guardian_interception_not_resolved/);
});

test("Guardian settlement rejects stale or already-consumed relations", () => {
  const relation = createGuardianRelation("guardian-a", "target-a", []);
  const pending = prepareGuardianInterception([relation], { id: "target-a" }, "夜晚出局", 2).pending;
  const consumed = { ...relation, status: "consumed", used: true };
  assert.throws(() => settleGuardianInterception(runtime(), [consumed], pending, 6, 2), /guardian_relation_unavailable/);
});

test("Guardian settlement validates host dice before consuming relation", () => {
  const relation = createGuardianRelation("guardian-a", "target-a", []);
  const pending = prepareGuardianInterception([relation], { id: "target-a" }, "夜晚出局", 2).pending;
  assert.throws(() => settleGuardianInterception(runtime(), [relation], pending, 9, 2), /invalid_guardian_roll/);
  assert.equal(relation.status, "active");
  assert.equal(relation.used, false);
});

test("Guardian relation resolves success and sacrifice from host dice", () => {
  const relation = createGuardianRelation("guardian", "target", []);
  const success = resolveGuardianRelation(relation, 5, 4);
  assert.equal(success.blocksThisOccurrence, true);
  assert.equal(success.protectedPlayerSurvives, true);
  assert.equal(success.guardianSacrifices, false);
  const failure = resolveGuardianRelation(relation, 2, 6);
  assert.equal(failure.blocksThisOccurrence, true);
  assert.equal(failure.protectedPlayerSurvives, true);
  assert.equal(failure.guardianSacrifices, true);
});

test("Slash awakening records one host-confirmed card grant only once", () => {
  const initial = createAwakeningRuntime(
    [{ playerId: "slasher", awakeningId: AWAKENING_IDS.slash }],
    [{ id: "slasher", role: "villager", alive: true }],
    1,
  );
  const granted = confirmSlashCard(initial, "slasher", "card-1", (id) => ({ granted: id }));
  assert.equal(granted.runtime.byPlayer.slasher.used, true);
  assert.equal(granted.runtime.byPlayer.slasher.state.grantedCardId, "card-1");
  assert.throws(() => confirmSlashCard(granted.runtime, "slasher", "card-2", () => ({})), /slash_already_used_or_disabled/);
});


test("Guardian sacrifice never invokes a second awakening on the same player", () => {
  const assigned = createAwakeningRuntime(
    [{ playerId: "guardian", awakeningId: AWAKENING_IDS.guardian }],
    [{ id: "guardian", role: "villager", alive: true }],
    1,
  );
  const relation = createGuardianRelation("guardian", "target", []);
  const result = resolveGuardianElimination(assigned, relation, 2, 6, 1);
  assert.equal(result.protectedPlayerSurvives, true);
  assert.equal(result.guardianSacrifices, true);
  assert.equal(result.guardianSurvives, false);
  assert.equal(result.guardianProtectionOutcome, "guardian_sacrificed");
  assert.equal(result.runtime.byPlayer.guardian.awakeningId, AWAKENING_IDS.guardian);
  assert.equal(result.runtime.byPlayer.guardian.used, false);
  assert.equal(result.relation.status, "consumed");
});

test("Guardian success protects the target without changing the Guardian assignment", () => {
  const assigned = createAwakeningRuntime(
    [{ playerId: "guardian", awakeningId: AWAKENING_IDS.guardian }],
    [{ id: "guardian", role: "villager", alive: true }],
    1,
  );
  const relation = createGuardianRelation("guardian", "target", []);
  const result = resolveGuardianElimination(assigned, relation, 6, 2, 1);
  assert.equal(result.blocksThisOccurrence, true);
  assert.equal(result.guardianSurvives, true);
  assert.equal(result.guardianProtectionOutcome, "guardian_survives");
  assert.equal(result.runtime.byPlayer.guardian.awakeningId, AWAKENING_IDS.guardian);
  assert.equal(result.runtime.byPlayer.guardian.used, false);
});

test("Guardian relation cannot be reused after its single resolution", () => {
  const relation = createGuardianRelation("guardian", "target", []);
  const result = resolveGuardianRelation(relation, 6, 1);
  assert.equal(result.relation.status, "consumed");
  assert.equal(result.relation.used, true);
  assert.throws(() => resolveGuardianRelation(result.relation, 6, 1), /guardian_relation_unavailable/);
});

test("Guardian relation invalidation never permits reassignment", () => {
  const relation = createGuardianRelation("guardian", "target", []);
  const invalidated = invalidateGuardianRelation(relation, "guardian_kicked");
  assert.equal(invalidated.status, "invalidated");
  assert.equal(invalidated.canReassign, false);
  assert.equal(invalidated.invalidReason, "guardian_kicked");
  assert.equal(invalidateGuardianRelation(invalidated, "later_reason").invalidReason, "guardian_kicked");
});


test("A guardian can protect only one player for the entire game, even after invalidation or consumption", () => {
  const first = createGuardianRelation("guardian-a", "target-a", []);
  assert.throws(
    () => createGuardianRelation("guardian-a", "target-b", ["target-a"], ["guardian-a"]),
    /guardian_already_protecting_one_player_this_game/,
  );
  const invalidated = invalidateGuardianRelation(first, "target_left");
  assert.throws(
    () => createGuardianRelation("guardian-a", "target-b", ["target-a"], [invalidated.guardianId]),
    /guardian_already_protecting_one_player_this_game/,
  );
  const consumed = { ...first, status: "consumed", used: true };
  assert.throws(
    () => createGuardianRelation("guardian-a", "target-b", ["target-a"], [consumed.guardianId]),
    /guardian_already_protecting_one_player_this_game/,
  );
  assert.equal(first.targetId, "target-a");
});


test("Guardian queue preserves multiple protected targets and a separate player's Flame Rebirth outcome in order",()=>{
 const roster=[
  {id:"guardian-a",role:"villager",alive:true},
  {id:"target-a",role:"villager",alive:true},
  {id:"guardian-b",role:"villager",alive:true},
  {id:"target-b",role:"villager",alive:true},
  {id:"ordinary",role:"villager",alive:true},
 ];
 const awakening=createAwakeningRuntime([{playerId:"ordinary",awakeningId:AWAKENING_IDS.flameRebirth}],roster,1);
 const relations=[
  createGuardianRelation("guardian-a","target-a",[]),
  createGuardianRelation("guardian-b","target-b",[],["guardian-a"]),
 ];
 const batch=[
  {player:roster[1],reason:"夜枭袭击"},
  {player:roster[3],reason:"掌药者毒杀"},
  {player:roster[4],reason:"其他出局"},
 ];
 const firstPending=prepareNextGuardianInterception(relations,batch,4).pending;
 const first=settleGuardianInterceptionQueueStep({
  runtime:awakening,relations,players:roster,pending:firstPending,
  deferredEliminations:batch,guardianRoll:1,hostRoll:6,
 });
 assert.equal(first.complete,false);
 assert.equal(first.pending.targetId,"target-b");
 assert.equal(first.players.find(p=>p.id==="guardian-a").alive,false);
 assert.equal(first.players.find(p=>p.id==="target-a").alive,true);
 assert.equal(first.runtime.byPlayer.ordinary.used,false);
 assert.deepEqual(first.appliedEliminations.map(x=>x.id),["guardian-a"]);
 const second=settleGuardianInterceptionQueueStep({
  runtime:first.runtime,relations:first.relations,players:first.players,pending:first.pending,
  deferredEliminations:first.deferredEliminations,guardianRoll:1,hostRoll:6,
 });
 assert.equal(second.complete,true);
 assert.equal(second.players.find(p=>p.id==="guardian-b").alive,false);
 assert.equal(second.players.find(p=>p.id==="target-b").alive,true);
 assert.equal(second.players.find(p=>p.id==="ordinary").alive,true);
 assert.equal(second.runtime.byPlayer.ordinary.state.extraRoundActive,true);
 assert.deepEqual(second.appliedEliminations.map(x=>x.id),["guardian-b"]);
 assert.deepEqual(second.awakeningTriggers.map(x=>x.playerId),["ordinary"]);
 assert.equal(second.relations.every(x=>x.status==="consumed"),true);
});

test("Guardian queue does not process later candidates before the next protected target",()=>{
 const roster=[
  {id:"guardian-a",alive:true},{id:"target-a",alive:true},
  {id:"ordinary",alive:true},{id:"guardian-b",alive:true},{id:"target-b",alive:true},
 ];
 const relations=[
  createGuardianRelation("guardian-a","target-a",[]),
  createGuardianRelation("guardian-b","target-b",[],["guardian-a"]),
 ];
 const batch=[
  {player:roster[1],reason:"先处理守护目标"},
  {player:roster[2],reason:"普通出局"},
  {player:roster[4],reason:"后续守护目标"},
 ];
 const pending=prepareNextGuardianInterception(relations,batch,2).pending;
 const first=settleGuardianInterceptionQueueStep({
  runtime:runtime(),relations,players:roster,pending,deferredEliminations:batch,
  guardianRoll:6,hostRoll:1,
 });
 assert.equal(first.pending.targetId,"target-b");
 assert.equal(first.players.find(p=>p.id==="ordinary").alive,false);
 assert.deepEqual(first.appliedEliminations.map(x=>x.id),["ordinary"]);
 assert.deepEqual(first.deferredEliminations.map(x=>x.player.id),["target-b"]);
});


test("player and shared Flame Rebirth runtimes agree on repeated attacks during the protected round",()=>{
 const assigned=createAwakeningRuntime(
  [{playerId:"phoenix",awakeningId:AWAKENING_IDS.flameRebirth}],
  [{id:"phoenix",role:"villager",alive:true}],1,
 );
 const firstShared=resolveFlameRebirthElimination(assigned,"phoenix",2);
 const firstPlayer=resolvePlayerFlameRebirthElimination(assigned,"phoenix",2);
 assert.equal(firstShared.survives,true);
 assert.equal(firstPlayer.survives,true);
 assert.equal(firstShared.runtime.byPlayer.phoenix.state.finalRound,3);
 assert.equal(firstPlayer.runtime.byPlayer.phoenix.state.finalRound,3);
 const repeatedShared=resolveFlameRebirthElimination(firstShared.runtime,"phoenix",2);
 const repeatedPlayer=resolvePlayerFlameRebirthElimination(firstPlayer.runtime,"phoenix",2);
 assert.equal(repeatedShared.survives,true);
 assert.equal(repeatedPlayer.survives,true);
 assert.equal(repeatedShared.outcome,"extra_round_still_protected");
 assert.equal(repeatedPlayer.outcome,"extra_round_still_protected");
 const nextShared=resolveFlameRebirthElimination(firstShared.runtime,"phoenix",3);
 const nextPlayer=resolvePlayerFlameRebirthElimination(firstPlayer.runtime,"phoenix",3);
 assert.equal(nextShared.survives,false);
 assert.equal(nextPlayer.survives,false);
 assert.equal(nextShared.runtime.byPlayer.phoenix.state.eliminatedDuringExtraRound,true);
 assert.equal(nextPlayer.runtime.byPlayer.phoenix.state.eliminatedDuringExtraRound,true);
 assert.equal(nextShared.runtime.byPlayer.phoenix.used,true);
 assert.equal(nextPlayer.runtime.byPlayer.phoenix.used,true);
});



test("Guardian interception takes priority over the protected target's Flame Rebirth without stacking awakenings",()=>{
 const assigned=createAwakeningRuntime(
  [
   {playerId:"target",awakeningId:AWAKENING_IDS.flameRebirth},
   {playerId:"guardian",awakeningId:AWAKENING_IDS.guardian},
  ],
  [{id:"guardian",role:"villager",alive:true},{id:"target",role:"villager",alive:true}],
  1,
 );
 const relation=createGuardianRelation("guardian","target",[]);
 const pending=prepareGuardianInterception([relation],{id:"target"},"夜枭袭击",2).pending;
 const settled=settleGuardianInterception(assigned,[relation],pending,6,2);
 assert.equal(settled.resolution.blocksThisOccurrence,true);
 assert.equal(settled.resolution.protectedPlayerSurvives,true);
 assert.equal(settled.runtime.byPlayer.target.used,false);
 assert.equal(settled.runtime.byPlayer.guardian.awakeningId,AWAKENING_IDS.guardian);
 assert.deepEqual(prepareGuardianInterception(
  settled.relations,{id:"target"},"同轮再次攻击",2,
 ),{required:false,pending:null});
});

test("A player assigned Guardian cannot also receive Flame Rebirth",()=>{
 const players=[
  {id:"guardian",role:"villager",alive:true},
  {id:"target",role:"villager",alive:true},
 ];
 assert.throws(
  ()=>createAwakeningRuntime([
   {playerId:"guardian",awakeningId:AWAKENING_IDS.guardian},
   {playerId:"guardian",awakeningId:AWAKENING_IDS.flameRebirth},
  ],players,1),
  /player_has_multiple_awakenings/,
 );
});

test("A consumed Guardian relation cannot record a second interception for the same target",()=>{
 const relation=createGuardianRelation("guardian","target",[]);
 const pending=prepareGuardianInterception([relation],{id:"target"},"夜枭袭击",2).pending;
 const settled=settleGuardianInterception(runtime(),[relation],pending,6,2);
 assert.equal(settled.relations[0].status,"consumed");
 assert.deepEqual(prepareGuardianInterception(
  settled.relations,{id:"target"},"同轮再次攻击",2,
 ),{required:false,pending:null});
});


test("Guardian dice success still blocks the protected elimination without sacrificing the Guardian",()=>{
 const assigned=createAwakeningRuntime(
  [{playerId:"guardian",awakeningId:AWAKENING_IDS.guardian}],
  [{id:"guardian",role:"villager",alive:true},{id:"target",role:"villager",alive:true}],
  1,
 );
 const relation=createGuardianRelation("guardian","target",[]);
 const result=resolveGuardianElimination(assigned,relation,1,6,1);
 assert.equal(result.blocksThisOccurrence,true);
 assert.equal(result.protectedPlayerSurvives,true);
 assert.equal(result.guardianSacrifices,false);
 assert.equal(result.guardianSurvives,true);
});

test("Guardian dice failure eliminates the Guardian holder while the protected player survives",()=>{
 const assigned=createAwakeningRuntime(
  [{playerId:"guardian",awakeningId:AWAKENING_IDS.guardian}],
  [{id:"guardian",role:"villager",alive:true},{id:"target",role:"villager",alive:true}],
  1,
 );
 const relation=createGuardianRelation("guardian","target",[]);
 const result=resolveGuardianElimination(assigned,relation,1,6,2);
 assert.equal(result.blocksThisOccurrence,true);
 assert.equal(result.protectedPlayerSurvives,true);
 assert.equal(result.guardianSacrifices,true);
 assert.equal(result.guardianSurvives,false);
 assert.equal(result.runtime.byPlayer.guardian.awakeningId,AWAKENING_IDS.guardian);
 assert.equal(result.runtime.byPlayer.guardian.used,false);
});


test("Mirror rejects awakening payloads even when mislabeled as profession skills", () => {
  const invalidPayloads = [
    { kind: "profession_skill", skillId: "fake", awakeningId: "awakening_04" },
    { kind: "profession_skill", skillId: "fake", effectCardId: "card-1" },
    { kind: "awakening_skill", skillId: "awakening_02" },
    { kind: "effect_card", cardId: "card-1" },
  ];
  for (const payload of invalidPayloads) {
    assert.throws(
      () => copyProfessionSkill(runtime(), "mirror", players[2], payload),
      /mirror_rejects_non_profession_skill_payload|mirror_target_has_no_profession_skill/,
    );
  }
});

test("Mirror copies only the whitelisted profession skill snapshot fields", () => {
  const skill = {
    kind: "profession_skill",
    role: "seer",
    skillId: "seer_check",
    initialResourceState: { usesRemaining: 1 },
  };
  const next = copyProfessionSkill(runtime(), "mirror", players[2], skill);
  assert.deepEqual(next.copiedProfessionSkills.mirror.skill, skill);
  assert.equal("awakeningId" in next.copiedProfessionSkills.mirror.skill, false);
  assert.equal("effectCardId" in next.copiedProfessionSkills.mirror.skill, false);
});


test("creating a new match resets all six awakening uses, disabled flags, and private skill state",()=>{
 const assignments=[
  {playerId:"p1",awakeningId:AWAKENING_IDS.fragrance},
  {playerId:"p2",awakeningId:AWAKENING_IDS.mirror},
  {playerId:"p3",awakeningId:AWAKENING_IDS.slash},
  {playerId:"p4",awakeningId:AWAKENING_IDS.flameRebirth},
  {playerId:"p5",awakeningId:AWAKENING_IDS.guardian},
  {playerId:"p6",awakeningId:AWAKENING_IDS.silence},
 ];
 const roster=assignments.map((x)=>({id:x.playerId,role:"seer",alive:true}));
 const previous=createAwakeningRuntime(assignments,roster,8);
 for(const entry of Object.values(previous.byPlayer)){
  entry.used=true;entry.disabled=true;entry.disabledReason="previous_match";entry.state={stale:true};
 }
 previous.silence={lastTargetPlayerId:"old-target",currentTargetPlayerId:"old-target",currentRound:8,history:[{round:8,targetPlayerId:"old-target"}]};
 previous.copiedProfessionSkills={p2:{sourcePlayerId:"old-source",activeUntilMatchEnd:true}};
 const next=createAwakeningRuntime(assignments,roster,9);
 assert.equal(next.matchNumber,9);
 for(const item of assignments){
  const entry=next.byPlayer[item.playerId];
  assert.equal(entry.awakeningId,item.awakeningId);
  assert.equal(entry.assignedAtMatch,9);
  assert.equal(entry.used,false);
  assert.equal(entry.disabled,false);
  assert.equal(entry.disabledReason,null);
  assert.deepEqual(entry.state,{});
 }
 assert.equal(next.silence.lastTargetPlayerId,null);
 assert.equal(next.silence.currentTargetPlayerId,null);
 assert.equal(next.silence.currentRound,null);
 assert.deepEqual(next.silence.history,[]);
 assert.deepEqual(next.copiedProfessionSkills,{});
 assert.deepEqual(next.mirrorCopyResults,undefined);
});
