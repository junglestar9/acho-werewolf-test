import test from "node:test";
import assert from "node:assert/strict";
import {
  createAwakeningRuntime,
  triggerFlameRebirth,
  completeFlameRebirthRound,
  createGuardianRelation,
  invalidateGuardianRelation,
  resolveGuardianElimination,
} from "./runtime.js";

const player = (id, awakeningId) => ({ id, seat: Number(id), alive: true, role: "villager" });
const runtimeFor = (awakeningId, id = "p1") =>
  createAwakeningRuntime([{ playerId: id, awakeningId }], [player(id, awakeningId)], 1);

test("Flame Rebirth grants exactly one extra round and marks it complete only at its final round", () => {
  const initial = runtimeFor("awakening_04");
  const triggered = triggerFlameRebirth(initial, "p1", 3);
  const entry = triggered.byPlayer.p1;
  assert.equal(entry.used, true);
  assert.equal(entry.state.extraRoundActive, true);
  assert.equal(entry.state.triggerRound, 3);
  assert.equal(entry.state.finalRound, 4);

  const beforeFinal = completeFlameRebirthRound(triggered, "p1", 3);
  assert.equal(beforeFinal.eliminate, false);
  assert.equal(beforeFinal.runtime.byPlayer.p1.state.extraRoundActive, true);

  const atFinal = completeFlameRebirthRound(triggered, "p1", 4);
  assert.equal(atFinal.eliminate, true);
  assert.equal(atFinal.runtime.byPlayer.p1.state.extraRoundActive, false);
  assert.equal(atFinal.runtime.byPlayer.p1.state.completed, true);
  assert.equal(atFinal.runtime.byPlayer.p1.status, "completed");
});

test("Flame Rebirth runtime helper rejects a second activation", () => {
  const triggered = triggerFlameRebirth(runtimeFor("awakening_04"), "p1", 1);
  assert.throws(() => triggerFlameRebirth(triggered, "p1", 2), /flame_rebirth_unavailable/);
});

test("Guardian relationship is single-use and can be invalidated without reassignment", () => {
  const relation = createGuardianRelation("guardian", "target");
  assert.equal(relation.status, "active");
  assert.equal(relation.canReassign, false);
  const invalidated = invalidateGuardianRelation(relation, "guardian_unavailable");
  assert.equal(invalidated.status, "invalidated");
  assert.equal(invalidated.invalidReason, "guardian_unavailable");
  assert.equal(invalidated.canReassign, false);
});

test("Guardian success preserves the guardian and does not label it as Flame Rebirth", () => {
  const runtime = runtimeFor("awakening_05", "guardian");
  const relation = createGuardianRelation("guardian", "target");
  const resolved = resolveGuardianElimination(runtime, relation, 5, 3, 2);
  assert.equal(resolved.blocksThisOccurrence, true);
  assert.equal(resolved.guardianSacrifices, false);
  assert.equal(resolved.guardianSurvives, true);
  assert.equal(resolved.guardianProtectionOutcome, "guardian_survives");
});

test("Guardian failure sacrifices the guardian without activating another awakening", () => {
  const runtime = runtimeFor("awakening_05", "guardian");
  const relation = createGuardianRelation("guardian", "target");
  const resolved = resolveGuardianElimination(runtime, relation, 2, 5, 2);
  assert.equal(resolved.blocksThisOccurrence, true);
  assert.equal(resolved.protectedPlayerSurvives, true);
  assert.equal(resolved.guardianSacrifices, true);
  assert.equal(resolved.guardianSurvives, false);
  assert.equal(resolved.guardianProtectionOutcome, "guardian_sacrificed");
});
