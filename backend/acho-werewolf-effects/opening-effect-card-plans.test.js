import test from "node:test";
import assert from "node:assert/strict";
import { planSwapProfessionIdentity, planPointStoneToVillager } from "./opening-effect-card-plans.js";

const engine = () => ({
  players: [
    { id: "a", role: "seer", alive: true },
    { id: "b", role: "witch", alive: true },
    { id: "c", role: "villager", alive: true },
    { id: "d", role: "hunter", alive: false },
  ],
  fixedAwakeningRuntime: {
    byPlayer: {
      a: { playerId: "a", awakeningId: "awakening_01", status: "active", branch: null, used: false, disabled: false },
    },
  },
});

test("swap changes profession identity only and preserves player-owned awakening record", () => {
  const before = engine();
  const result = planSwapProfessionIdentity({ engineState: before, playerAId: "a", playerBId: "b" });
  assert.equal(result.status, "planned");
  assert.equal(result.engineState.players[0].role, "witch");
  assert.equal(result.engineState.players[1].role, "seer");
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.awakeningId, "awakening_01");
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.branch, "掌药者");
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.status, "active");
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.used, false);
  assert.equal(before.players[0].role, "seer");
  assert.equal(result.recheckVictory, true);
});

test("swap to a non-profession identity makes Fragrance dormant without moving ownership", () => {
  const result = planSwapProfessionIdentity({ engineState: engine(), playerAId: "a", playerBId: "c" });
  assert.equal(result.status, "planned");
  assert.equal(result.engineState.players[0].role, "villager");
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.branch, null);
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.status, "dormant");
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.awakeningId, "awakening_01");
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.used, false);
});

test("swap rejects eliminated player", () => {
  const result = planSwapProfessionIdentity({ engineState: engine(), playerAId: "a", playerBId: "d" });
  assert.equal(result.status, "invalid");
});

test("point stone converts a living deity to villager and disables awakening", () => {
  const result = planPointStoneToVillager({ engineState: engine(), targetPlayerId: "a" });
  assert.equal(result.status, "planned");
  assert.equal(result.engineState.players[0].role, "villager");
  assert.equal(result.engineState.players[0].faction, "good");
  assert.equal(result.engineState.players[0].privateState.faction, "good");
  assert.equal(result.engineState.professionSkillState.a.nativeSkillDisabled, true);
  assert.equal(result.engineState.professionSkillState.a.nativeSkillDisabledReason, "point_stone");
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.disabled, true);
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.status, "disabled");
  assert.equal(result.playerRoleUpdates[0].role, "villager");
  assert.equal(result.recheckVictory, true);
});

test("point stone on villager consumes card without changing state", () => {
  const result = planPointStoneToVillager({ engineState: engine(), targetPlayerId: "c" });
  assert.equal(result.status, "planned");
  assert.equal(result.effect, "no_effect");
  assert.equal(result.consumesCard, true);
  assert.equal(result.engineState, undefined);
});

test("point stone on eliminated target is invalid and does not consume", () => {
  const result = planPointStoneToVillager({ engineState: engine(), targetPlayerId: "d" });
  assert.equal(result.status, "invalid");
  assert.equal(result.consumesCard, false);
});

test("unknown role is routed to host arbitration", () => {
  const state = engine();
  state.players[0].role = "unknown_profession";
  const result = planPointStoneToVillager({ engineState: state, targetPlayerId: "a" });
  assert.equal(result.status, "awaiting_host_arbitration");
});

test("point stone disables native profession and awakening but preserves a separately copied skill", () => {
  const state = engine();
  state.fixedAwakeningRuntime.copiedProfessionSkills = {
    a: { skill: { skillId: "seer_check" }, status: "active", remainingUses: 1 },
  };
  state.professionSkillState = { a: { remainingUses: 2, cooldownUntil: 4 } };
  const result = planPointStoneToVillager({ engineState: state, targetPlayerId: "a" });
  assert.equal(result.status, "planned");
  assert.equal(result.engineState.players[0].role, "villager");
  assert.equal(result.engineState.players[0].faction, "good");
  assert.equal(result.engineState.players[0].privateState.faction, "good");
  assert.equal(result.engineState.professionSkillState.a.nativeSkillDisabled, true);
  assert.equal(result.engineState.professionSkillState.a.nativeSkillDisabledReason, "point_stone");
  assert.equal(result.engineState.professionSkillState.a.remainingUses, 2);
  assert.equal(result.engineState.professionSkillState.a.cooldownUntil, 4);
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.disabled, true);
  assert.deepEqual(result.engineState.fixedAwakeningRuntime.copiedProfessionSkills.a, {
    skill: { skillId: "seer_check" }, status: "active", remainingUses: 1,
  });
  assert.equal(result.playerRoleUpdates[0].role, "villager");
  assert.equal(result.consumesCard, true);
  assert.equal(state.players[0].role, "seer");
});
