import test from "node:test";
import assert from "node:assert/strict";
import {
  createAwakeningRuntime,
  triggerFlameRebirth,
  completeFlameRebirthRound,
  createGuardianRelation,
  invalidateGuardianRelation,
  resolveGuardianElimination,
  settleGuardianInterceptionQueueStep,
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


test("Guardian continuation processes earlier unprotected eliminations before the next guardian pause", () => {
  const players = [
    { id: "guardian1", seat: 1, alive: true },
    { id: "protected1", seat: 2, alive: true },
    { id: "flame", seat: 3, alive: true },
    { id: "protected2", seat: 4, alive: true },
    { id: "guardian2", seat: 5, alive: true },
  ];
  const runtime = createAwakeningRuntime([
    { playerId: "guardian1", awakeningId: "awakening_05" },
    { playerId: "flame", awakeningId: "awakening_04" },
    { playerId: "guardian2", awakeningId: "awakening_05" },
  ], players, 1);
  const firstRelation = createGuardianRelation("guardian1", "protected1");
  const secondRelation = createGuardianRelation("guardian2", "protected2");
  const pending = {
    status: "awaiting_host_rolls",
    guardianId: "guardian1",
    targetId: "protected1",
    reason: "day_vote",
    round: 2,
    relationSnapshot: firstRelation,
  };
  const result = settleGuardianInterceptionQueueStep({
    runtime,
    relations: [firstRelation, secondRelation],
    players,
    pending,
    deferredEliminations: [
      { player: players[1], reason: "vote" },
      { player: players[2], reason: "vote" },
      { player: players[3], reason: "vote" },
    ],
    guardianRoll: 6,
    hostRoll: 2,
  });
  assert.equal(result.complete, false);
  assert.equal(result.pending.targetId, "protected2");
  assert.equal(result.players.find((p) => p.id === "protected1").alive, true);
  assert.equal(result.players.find((p) => p.id === "flame").alive, true);
  assert.equal(result.runtime.byPlayer.flame.state.extraRoundActive, true);
  assert.equal(result.deferredEliminations.length, 1);
  assert.equal(result.deferredEliminations[0].player.id, "protected2");
});
