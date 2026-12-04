import test from "node:test";
import assert from "node:assert/strict";
import { swapProfessionIdentities } from "./identity-swap-runtime.js";

test("swaps only role and faction while preserving player-owned state", () => {
  const players = [
    {
      id: "a", role: "seer", faction: "good", privateState: { awakening: "守护", cards: ["换帅"], stolenSkill: "wolf_attack", uses: 2 },
    },
    {
      id: "b", role: "wolf", faction: "wolf", privateState: { awakening: "烈焰重生", cards: ["反弹"], stolenSkill: null, uses: 1 },
    },
  ];
  const result = swapProfessionIdentities(players, "a", "b");
  assert.equal(result.players[0].role, "wolf");
  assert.equal(result.players[0].faction, "wolf");
  assert.equal(result.players[1].role, "seer");
  assert.equal(result.players[1].faction, "good");
  assert.deepEqual(result.players[0].privateState, { ...players[0].privateState, faction: "wolf" });
  assert.deepEqual(result.players[1].privateState, { ...players[1].privateState, faction: "good" });
  assert.deepEqual(result.swapped, {
    firstPlayerId: "a", secondPlayerId: "b", firstRole: "seer", secondRole: "wolf",
  });
});

test("keeps awakening ownership and adjusts only holder-bound Fragrance branch", () => {
  const awakeningRuntime = {
    byPlayer: {
      a: { playerId: "a", awakeningId: "awakening_01", branch: "言灵师", status: "active", used: true },
      b: { playerId: "b", awakeningId: "awakening_05", status: "active", used: false },
    },
    copiedProfessionSkills: { a: { skill: { skillId: "seer_check" }, sourcePlayerId: "b" } },
  };
  const result = swapProfessionIdentities(
    [{ id: "a", role: "seer", faction: "good" }, { id: "b", role: "hunter", faction: "good" }],
    "a", "b", awakeningRuntime,
  );
  assert.equal(result.awakeningRuntime.byPlayer.a.awakeningId, "awakening_01");
  assert.equal(result.awakeningRuntime.byPlayer.a.branch, "游侠");
  assert.equal(result.awakeningRuntime.byPlayer.a.used, true);
  assert.equal(result.awakeningRuntime.byPlayer.b.awakeningId, "awakening_05");
  assert.deepEqual(result.awakeningRuntime.copiedProfessionSkills, awakeningRuntime.copiedProfessionSkills);
  assert.equal(awakeningRuntime.byPlayer.a.branch, "言灵师");
});

test("rejects invalid targets without mutating input", () => {
  const players = [{ id: "a", role: "seer", faction: "good" }];
  assert.throws(() => swapProfessionIdentities(players, "a", "missing"), /swap_player_not_found/);
  assert.throws(() => swapProfessionIdentities(players, "a", "a"), /swap_same_player_not_allowed/);
  assert.equal(players[0].role, "seer");
});
