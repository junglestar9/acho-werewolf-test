import test from "node:test";
import assert from "node:assert/strict";
import {
  AWAKENING_IDS,
  createAwakeningRuntime,
  validateAssignments,
  syncFragranceBranch,
  permanentlyDisableAwakening,
  canUseAwakening,
  consumeAwakening,
  chooseSilenceTarget,
  isSilencedForNight,
  clearNightSilence,
  copyProfessionSkill,
  resolveGuardianRoll,
  validateGuardianPair,
  triggerFlameRebirth,
  checkFlameRebirthElimination,
  completeFlameRebirthRound,
  confirmSlashCard,
  resolveFragranceSeerCheck,
  recordFragranceActionRequest,
  submitFragranceSnipe,
  refreshFragranceSnipeTarget,
  resolveFragranceSnipe,
  consumeFragranceSnipeOnGuardianBlock,
  createGuardianRelation,
  resolveGuardianRelation,
  invalidateGuardianRelation,
  resolveFlameRebirthElimination,
  expireFlameRebirthAtGameEnd,
} from "./runtime.js";

const players = [
  { id: "p1", role: "seer", alive: true, hasProfessionSkill: true },
  { id: "p2", role: "witch", alive: true, hasProfessionSkill: true },
  { id: "p3", role: "villager", alive: true, hasProfessionSkill: false },
  { id: "p4", role: "hunter", alive: true, hasProfessionSkill: true },
];

test("fixed awakening assignment is unique and supports partial distribution", () => {
  assert.equal(validateAssignments([{playerId:"p1",awakeningId:AWAKENING_IDS.fragrance}], players).length, 1);
  assert.throws(() => validateAssignments([
    {playerId:"p1",awakeningId:AWAKENING_IDS.fragrance},
    {playerId:"p2",awakeningId:AWAKENING_IDS.fragrance},
  ], players), /awakening_already_assigned/);
  assert.throws(() => validateAssignments([
    {playerId:"p1",awakeningId:AWAKENING_IDS.fragrance},
    {playerId:"p1",awakeningId:AWAKENING_IDS.mirror},
  ], players), /player_has_multiple_awakenings/);
});

test("fragrance branch follows the holder's role and point-stone is irreversible", () => {
  let state = createAwakeningRuntime([{playerId:"p1",awakeningId:AWAKENING_IDS.fragrance}], players, 1);
  assert.equal(state.byPlayer.p1.branch, "言灵师");
  state = syncFragranceBranch(state, "p1", "hunter");
  assert.equal(state.byPlayer.p1.branch, "游侠");
  state = permanentlyDisableAwakening(state, "p1");
  state = syncFragranceBranch(state, "p1", "witch");
  assert.equal(state.byPlayer.p1.status, "disabled");
  assert.equal(canUseAwakening(state, "p1"), false);
});

test("silence selects another living profession-skill holder and avoids consecutive repeats", () => {
  let state = createAwakeningRuntime([{playerId:"p3",awakeningId:AWAKENING_IDS.silence}], players, 1);
  let pick = chooseSilenceTarget(state, "p3", players, 1, () => 0);
  assert.equal(pick.target.id, "p1");
  assert.equal(isSilencedForNight(pick.runtime, "p1", 1), true);
  pick = chooseSilenceTarget(pick.runtime, "p3", players, 2, () => 0);
  assert.equal(pick.target.id, "p2");
  pick = chooseSilenceTarget(pick.runtime, "p3", [players[0]], 3, () => 0);
  assert.equal(pick.target.id, "p1");
  assert.equal(isSilencedForNight(clearNightSilence(pick.runtime, 3), "p1", 3), false);
});

test("mirror copies only an actual profession skill into independent resources", () => {
  let state = createAwakeningRuntime([{playerId:"p4",awakeningId:AWAKENING_IDS.mirror}], players, 1);
  state = copyProfessionSkill(state, "p4", players[2], {kind:"profession_skill"});
  assert.equal(state.byPlayer.p4.used, true);
  assert.equal(state.mirrorCopyResults.p4.success, false);
  assert.equal(state.copiedProfessionSkills.p4, undefined);
  state = createAwakeningRuntime([{playerId:"p4",awakeningId:AWAKENING_IDS.mirror}], players, 1);
  state = copyProfessionSkill(state, "p4", players[0], {
    kind:"profession_skill", id:"seer_check", initialResourceState:{usesRemaining:1},
  });
  assert.equal(state.byPlayer.p4.used, true);
  assert.deepEqual(state.copiedProfessionSkills.p4.resourceState, {usesRemaining:1});
  assert.notEqual(state.copiedProfessionSkills.p4.skill, players[0]);
});

test("guardian roll succeeds on equality and validates one guardian per target", () => {
  assert.equal(resolveGuardianRoll(4,4).success, true);
  assert.equal(resolveGuardianRoll(3,4).outcome, "guardian_sacrifices");
  assert.throws(() => validateGuardianPair("p1","p1"), /guardian_cannot_protect_self/);
  assert.throws(() => validateGuardianPair("p1","p2",["p2"]), /target_already_has_guardian/);
  assert.throws(() => validateGuardianPair("p1","p3",[],["p1"]), /guardian_already_has_target/);
  assert.throws(() => createGuardianRelation("p1","p3",[],["p1"]), /guardian_already_has_target/);
});

test("flame rebirth grants one full extra round; another elimination is immediate", () => {
  let state = createAwakeningRuntime([{playerId:"p1",awakeningId:AWAKENING_IDS.flameRebirth}], players, 1);
  state = triggerFlameRebirth(state, "p1", 2);
  assert.equal(checkFlameRebirthElimination(state, "p1"), true);
  const early = completeFlameRebirthRound(state, "p1", 2);
  assert.equal(early.eliminate, false);
  const done = completeFlameRebirthRound(early.runtime, "p1", 3);
  assert.equal(done.eliminate, true);
  assert.equal(checkFlameRebirthElimination(done.runtime, "p1"), false);
});

test("slash records only a host-confirmed grant and consumes once", () => {
  let state = createAwakeningRuntime([{playerId:"p4",awakeningId:AWAKENING_IDS.slash}], players, 1);
  const result = confirmSlashCard(state, "p4", "rebounce", (id) => ({granted:id}));
  assert.equal(result.runtime.byPlayer.p4.used, true);
  assert.deepEqual(result.result, {granted:"rebounce"});
  assert.throws(() => confirmSlashCard(result.runtime, "p4", "mirror", () => ({})), /slash_already_used_or_disabled/);
});


test("fragrance seer branch resolves good, single night owl, and double night owl cases", () => {
  let state = createAwakeningRuntime([{playerId:"p1",awakeningId:AWAKENING_IDS.fragrance}], players, 1);
  let result = resolveFragranceSeerCheck(state, "p1", [
    {id:"p2",alignment:"good",alive:true},
    {id:"p4",alignment:"good",alive:true},
  ], undefined, 1);
  assert.equal(result.result, "好人");
  state = createAwakeningRuntime([{playerId:"p1",awakeningId:AWAKENING_IDS.fragrance}], players, 1);
  result = resolveFragranceSeerCheck(state, "p1", [
    {id:"p2",alignment:"wolf",alive:true},
    {id:"p4",alignment:"good",alive:true},
  ], undefined, 1);
  assert.equal(result.result, "单爪狼");
  state = createAwakeningRuntime([{playerId:"p1",awakeningId:AWAKENING_IDS.fragrance}], players, 1);
  result = resolveFragranceSeerCheck(state, "p1", [
    {id:"p2",alignment:"wolf",alive:true},
    {id:"p4",alignment:"wolf",alive:true},
  ], "p4", 1);
  assert.deepEqual(result.eliminatedPlayerIds, ["p1","p4"]);
  assert.equal(result.cannotSpeak, true);
  assert.equal(result.settleAtNight, true);
});


test("Fragrance Seer checks once per round and never repeats a previously checked player", () => {
  let state = createAwakeningRuntime([{playerId:"p1",awakeningId:AWAKENING_IDS.fragrance}], players, 1);
  const first = resolveFragranceSeerCheck(state, "p1", [
    {id:"p2",alignment:"good",alive:true},
    {id:"p4",alignment:"good",alive:true},
  ], undefined, 1);
  assert.equal(first.runtime.byPlayer.p1.used, false);
  assert.equal(first.runtime.byPlayer.p1.state.seerCheckHistory.length, 1);
  assert.throws(() => resolveFragranceSeerCheck(first.runtime, "p1", [
    {id:"p3",alignment:"good",alive:true},
    {id:"p4",alignment:"good",alive:true},
  ], undefined, 1), /fragrance_seer_already_used_this_round/);
  assert.throws(() => resolveFragranceSeerCheck(first.runtime, "p1", [
    {id:"p2",alignment:"good",alive:true},
    {id:"p3",alignment:"good",alive:true},
  ], undefined, 2), /fragrance_seer_target_already_checked/);
  const nextRound = resolveFragranceSeerCheck(first.runtime, "p1", [
    {id:"p3",alignment:"good",alive:true},
    {id:"wolf",alignment:"wolf",alive:true},
  ], undefined, 2);
  assert.equal(nextRound.runtime.byPlayer.p1.state.lastSeerCheckRound, 2);
  assert.equal(nextRound.runtime.byPlayer.p1.state.seerCheckHistory.length, 2);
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

test("Fragrance Ranger shot is active while alive and consumes only at settlement", () => {
  let state = createAwakeningRuntime([{playerId:"p4",awakeningId:AWAKENING_IDS.fragrance}], players, 1);
  state = syncFragranceBranch(state, "p4", "hunter");
  state = submitFragranceSnipe(state, "p4", players[0]);
  assert.equal(state.byPlayer.p4.used, false);
  assert.equal(state.byPlayer.p4.state.snipeTargetPlayerId, "p1");
  assert.equal(state.byPlayer.p4.state.snipeStatus, "pending_settlement");
  assert.equal(canUseAwakening(state, "p4"), true);
  assert.throws(() => submitFragranceSnipe(state, "p4", players[1]), /snipe_target_already_locked/);

  const invalidated = refreshFragranceSnipeTarget(state, "p4", [
    { ...players[0], alive: false }, players[1], players[2], players[3],
  ]);
  assert.equal(invalidated.byPlayer.p4.used, false);
  assert.equal(invalidated.byPlayer.p4.state.snipeNeedsReselection, true);
  state = submitFragranceSnipe(invalidated, "p4", players[1]);
  assert.equal(state.byPlayer.p4.state.snipeTargetPlayerId, "p2");

  const settled = resolveFragranceSnipe(state, "p4", players);
  assert.equal(settled.settled, true);
  assert.equal(settled.targetPlayerId, "p2");
  assert.equal(settled.runtime.byPlayer.p4.used, true);
  assert.equal(settled.runtime.byPlayer.p4.state.snipeStatus, "settled");
  assert.equal(canUseAwakening(settled.runtime, "p4"), false);
  assert.throws(() => submitFragranceSnipe(settled.runtime, "p4", players[0]), /fragrance_already_used/);
});

test("using Fragrance Ranger active shot does not alter the separate native Hunter skill", () => {
  let state = createAwakeningRuntime([{playerId:"p4",awakeningId:AWAKENING_IDS.fragrance}], players, 1);
  state = syncFragranceBranch(state, "p4", "hunter");
  state = submitFragranceSnipe(state, "p4", players[0]);
  const settled = resolveFragranceSnipe(state, "p4", players);
  assert.equal(settled.settled, true);
  assert.equal(settled.runtime.byPlayer.p4.used, true);
  assert.equal(settled.runtime.byPlayer.p4.branch, "游侠");
  assert.equal(settled.runtime.byPlayer.p4.status, "active");
  assert.equal(settled.runtime.byPlayer.p4.state.snipeStatus, "settled");
});

test("Fragrance Ranger shot is consumed when guardian protection blocks the locked attack", () => {
  let state = createAwakeningRuntime([{playerId:"p4",awakeningId:AWAKENING_IDS.fragrance}], players, 1);
  state = syncFragranceBranch(state, "p4", "hunter");
  state = submitFragranceSnipe(state, "p4", players[0]);
  state = consumeFragranceSnipeOnGuardianBlock(state, "p4", "p1");
  assert.equal(state.byPlayer.p4.used, true);
  assert.equal(state.byPlayer.p4.state.snipeStatus, "guardian_blocked");
  assert.equal(state.byPlayer.p4.state.settledTargetPlayerId, "p1");
  assert.equal(canUseAwakening(state, "p4"), false);
  assert.throws(() => submitFragranceSnipe(state, "p4", players[1]), /fragrance_already_used/);
});

test("Fragrance Ranger shot does not consume its chance if target is out at settlement", () => {
  let state = createAwakeningRuntime([{playerId:"p4",awakeningId:AWAKENING_IDS.fragrance}], players, 1);
  state = syncFragranceBranch(state, "p4", "hunter");
  state = submitFragranceSnipe(state, "p4", players[0]);
  const outcome = resolveFragranceSnipe(state, "p4", [
    { ...players[0], alive: false }, players[1], players[2], players[3],
  ]);
  assert.equal(outcome.settled, false);
  assert.equal(outcome.needsReselection, true);
  assert.equal(outcome.runtime.byPlayer.p4.used, false);
  assert.equal(outcome.runtime.byPlayer.p4.state.snipeTargetPlayerId, null);
});

test("guardian relation is single-use and never transfers", () => {
  let relation = createGuardianRelation("p1","p2");
  const outcome = resolveGuardianRelation(relation, 2, 4);
  assert.equal(outcome.guardianSacrifices, true);
  assert.equal(outcome.protectedPlayerSurvives, true);
  assert.equal(outcome.blocksThisOccurrence, true);
  const guardianSurvives = resolveGuardianRelation(createGuardianRelation("p1","p2"), 6, 1);
  assert.equal(guardianSurvives.guardianSacrifices, false);
  assert.equal(guardianSurvives.blocksThisOccurrence, true);
  assert.equal(outcome.relation.status, "consumed");
  assert.equal(outcome.relation.canReassign, false);
  assert.throws(() => resolveGuardianRelation(outcome.relation, 6, 1), /guardian_relation_unavailable/);
  relation = invalidateGuardianRelation(createGuardianRelation("p1","p2"), "guardian_left");
  assert.equal(relation.status, "invalidated");
  assert.equal(relation.canReassign, false);
});

test("flame rebirth triggers once, then an extra-round hit eliminates immediately", () => {
  let state = createAwakeningRuntime([{playerId:"p1",awakeningId:AWAKENING_IDS.flameRebirth}], players, 1);
  const first = resolveFlameRebirthElimination(state, "p1", 2);
  assert.equal(first.outcome, "extra_round_granted");
  const sameRound = resolveFlameRebirthElimination(first.runtime, "p1", 2);
  assert.equal(sameRound.outcome, "extra_round_still_protected");
  assert.equal(sameRound.survives, true);
  assert.equal(sameRound.runtime.byPlayer.p1.state.extraRoundActive, true);
  const second = resolveFlameRebirthElimination(first.runtime, "p1", 3);
  assert.equal(second.outcome, "eliminated_immediately");
  const expired = expireFlameRebirthAtGameEnd(first.runtime, "p1");
  assert.equal(expired.byPlayer.p1.state.extraRoundActive, false);
  assert.equal(expired.byPlayer.p1.state.expiredAtGameEnd, true);
  assert.equal(expired.byPlayer.p1.status, "expired");
  const expiredAgain = expireFlameRebirthAtGameEnd(expired, "p1");
  assert.equal(expiredAgain.byPlayer.p1.state.expiredAtGameEnd, true);
});
