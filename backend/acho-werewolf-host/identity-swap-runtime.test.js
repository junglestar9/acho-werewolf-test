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

test("keeps awakening ownership and usage with the player while syncing Fragrance to the new profession", () => {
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
  assert.equal(result.awakeningRuntime.byPlayer.a.status, "active");
  assert.equal(result.awakeningRuntime.byPlayer.b.awakeningId, "awakening_05");
  assert.deepEqual(result.awakeningRuntime.copiedProfessionSkills, awakeningRuntime.copiedProfessionSkills);
  assert.notDeepEqual(result.awakeningRuntime, awakeningRuntime);
  assert.equal(awakeningRuntime.byPlayer.a.branch, "言灵师", "source snapshot is not mutated");
});

test("rejects invalid targets without mutating input", () => {
  const players = [{ id: "a", role: "seer", faction: "good" }];
  assert.throws(() => swapProfessionIdentities(players, "a", "missing"), /swap_player_not_found/);
  assert.throws(() => swapProfessionIdentities(players, "a", "a"), /swap_same_player_not_allowed/);
  assert.equal(players[0].role, "seer");
});


test("profession swap keeps player identity, card ownership, and awakening ownership attached to player IDs", () => {
  const players = [
    {
      id: "player-a", seat: 3, name: "甲",
      role: "seer", faction: "good",
      privateState: {
        faction: "good",
        used: { save: true, poison: false },
        awakening_01: { branch: "言灵师", status: "active", used: true },
        effectCardInventory: [{ cardId: "card-a", ownerPlayerId: "player-a" }],
        privateResult: { target: "player-b" },
        lastWords: "保留我的记录",
      },
    },
    {
      id: "player-b", seat: 8, name: "乙",
      role: "wolf", faction: "wolf",
      privateState: {
        faction: "wolf",
        used: { save: false, poison: true },
        awakening_05: { remainingUses: 2 },
        effectCardInventory: [{ cardId: "card-b", ownerPlayerId: "player-b" }],
        privateResult: { target: "player-a" },
        lastWords: "另一份记录",
      },
    },
  ];
  const awakeningRuntime = {
    byPlayer: {
      "player-a": { playerId: "player-a", awakeningId: "awakening_01", branch: "言灵师", status: "active", used: true },
      "player-b": { playerId: "player-b", awakeningId: "awakening_05", status: "active", used: false },
    },
  };
  const result = swapProfessionIdentities(players, "player-a", "player-b", awakeningRuntime);
  const a = result.players.find((player) => player.id === "player-a");
  const b = result.players.find((player) => player.id === "player-b");

  assert.deepEqual(
    { id: a.id, seat: a.seat, name: a.name, role: a.role, faction: a.faction },
    { id: "player-a", seat: 3, name: "甲", role: "wolf", faction: "wolf" },
  );
  assert.deepEqual(
    { id: b.id, seat: b.seat, name: b.name, role: b.role, faction: b.faction },
    { id: "player-b", seat: 8, name: "乙", role: "seer", faction: "good" },
  );
  assert.deepEqual(a.privateState.effectCardInventory, [{ cardId: "card-a", ownerPlayerId: "player-a" }]);
  assert.deepEqual(b.privateState.effectCardInventory, [{ cardId: "card-b", ownerPlayerId: "player-b" }]);
  assert.deepEqual(a.privateState.used, { save: true, poison: false });
  assert.deepEqual(b.privateState.used, { save: false, poison: true });
  assert.equal(result.awakeningRuntime.byPlayer["player-a"].awakeningId, "awakening_01");
  assert.equal(result.awakeningRuntime.byPlayer["player-b"].awakeningId, "awakening_05");
  assert.equal(players[0].role, "seer", "source player records are not mutated");
});
