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
  assert.throws(() => copyProfessionSkill(state, "p4", players[2], {kind:"profession_skill"}), /mirror_target_has_no_profession_skill/);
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
