import test from "node:test";
import assert from "node:assert/strict";
import { validateGlobalArbitrationFreshState } from "./global-arbitration-fresh-state.js";

const snapshot = () => ({
  room: { version: 7, status: "waiting", phase: "opening" },
  event: { involvedPlayerIds: ["p1", "p2"] },
  players: [
    { id: "p1", seat: 1, role: "seer", faction: "good", alive: true },
    { id: "p2", seat: 2, role: "wolf", faction: "wolf", alive: true },
  ],
});
const room = () => ({ version: 8, status: "waiting", phase: "opening" });
const players = () => [
  { id: "p1", seat: 1, role: "seer", is_alive: true, private_state: {} },
  { id: "p2", seat: 2, role: "wolf", is_alive: true, private_state: {} },
];

test("global reuse accepts unchanged room and involved player state", () => {
  assert.deepEqual(validateGlobalArbitrationFreshState(snapshot(), room(), players()), { valid: true });
});

test("global reuse rejects room version, status, or phase changes", () => {
  assert.equal(validateGlobalArbitrationFreshState(snapshot(), { ...room(), version: 9 }, players()).reason,
    "global_rule_room_version_changed");
  assert.equal(validateGlobalArbitrationFreshState(snapshot(), { ...room(), status: "in_game" }, players()).reason,
    "global_rule_room_state_changed");
  assert.equal(validateGlobalArbitrationFreshState(snapshot(), { ...room(), phase: "night" }, players()).reason,
    "global_rule_room_state_changed");
});

test("global reuse rejects changed, missing, or moved involved players", () => {
  const changedRole = players();
  changedRole[0] = { ...changedRole[0], role: "villager" };
  assert.equal(validateGlobalArbitrationFreshState(snapshot(), room(), changedRole).reason,
    "global_rule_involved_player_state_changed");
  assert.equal(validateGlobalArbitrationFreshState(snapshot(), room(), players().slice(0, 1)).reason,
    "global_rule_involved_player_missing");
  const moved = players();
  moved[1] = { ...moved[1], seat: 9 };
  assert.equal(validateGlobalArbitrationFreshState(snapshot(), room(), moved).reason,
    "global_rule_involved_player_state_changed");
});

test("global reuse rejects changed faction or alive status", () => {
  const faction = players();
  faction[1] = { ...faction[1], private_state: { faction: "good" } };
  assert.equal(validateGlobalArbitrationFreshState(snapshot(), room(), faction).reason,
    "global_rule_involved_player_state_changed");
  const eliminated = players();
  eliminated[0] = { ...eliminated[0], is_alive: false };
  assert.equal(validateGlobalArbitrationFreshState(snapshot(), room(), eliminated).reason,
    "global_rule_involved_player_state_changed");
});


test("global reuse accepts only the single version increment caused by opening its arbitration", () => {
  assert.deepEqual(validateGlobalArbitrationFreshState(snapshot(), room(), players()), { valid: true });
  assert.equal(validateGlobalArbitrationFreshState(snapshot(), { ...room(), version: 7 }, players()).reason,
    "global_rule_room_version_changed");
  assert.equal(validateGlobalArbitrationFreshState(snapshot(), { ...room(), version: 9 }, players()).reason,
    "global_rule_room_version_changed");
});


test("global reuse rejects changed private awakening abilities and card usage state", () => {
  const changedAbility = players();
  changedAbility[0] = { ...changedAbility[0], private_state: { awakening_01: { ability: "守护" } } };
  assert.equal(validateGlobalArbitrationFreshState(snapshot(), room(), changedAbility).reason,
    "global_rule_involved_player_state_changed");
  const changedUsage = players();
  changedUsage[1] = { ...changedUsage[1], private_state: { used: { poison: true } } };
  assert.equal(validateGlobalArbitrationFreshState(snapshot(), room(), changedUsage).reason,
    "global_rule_involved_player_state_changed");
});
