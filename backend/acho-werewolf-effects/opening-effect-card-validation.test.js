import test from "node:test";
import assert from "node:assert/strict";
import { validateOpeningEffectCard } from "./opening-effect-card-validation.js";

const room = { status: "waiting", gameStarted: false };
const players = [
  { id: "a", role: "seer", is_alive: true },
  { id: "b", role: "witch", is_alive: true },
  { id: "c", role: "villager", is_alive: true },
  { id: "d", role: "wolf", is_alive: true },
  { id: "e", role: "seer", is_alive: false },
];

test("opening cards close after game start", () => {
  assert.equal(validateOpeningEffectCard({
    cardName: "反水", actorId: "a", room: { status: "in_game", gameStarted: true }, players,
    hostSettings: { 反水开放: true },
  }).reason, "opening_window_closed");
});

test("rebellion requires host to open it and preserves awakening and stolen skill", () => {
  assert.equal(validateOpeningEffectCard({
    cardName: "反水", actorId: "a", room, players, hostSettings: {},
  }).status, "invalid");
  const r = validateOpeningEffectCard({
    cardName: "反水", actorId: "a", room, players, hostSettings: { 反水开放: true },
  });
  assert.equal(r.effect, "change_actor_faction");
  assert.equal(r.preserveAwakening, true);
  assert.equal(r.preserveStolenProfessionSkill, true);
});

test("swap exchanges profession identity and faction only", () => {
  const r = validateOpeningEffectCard({
    cardName: "换帅", actorId: "a", payload: { playerAId: "a", playerBId: "b" }, room, players,
  });
  assert.equal(r.effect, "swap_profession_identity_only");
  assert.equal(r.preserveAwakening, true);
  assert.equal(r.preserveEffectCards, true);
});

test("stone-to-dust on villager consumes card but has no effect", () => {
  const r = validateOpeningEffectCard({
    cardName: "点石成渣", actorId: "a", payload: { targetPlayerId: "c" }, room, players,
  });
  assert.equal(r.effect, "no_effect");
  assert.equal(r.consumesCard, true);
});

test("stone-to-dust cannot target eliminated player", () => {
  const r = validateOpeningEffectCard({
    cardName: "点石成渣", actorId: "a", payload: { targetPlayerId: "e" }, room, players,
  });
  assert.equal(r.reason, "target_not_alive");
});

test("stone-to-dust does not assume an unknown role is a profession", () => {
  const r = validateOpeningEffectCard({
    cardName: "点石成渣", actorId: "a", payload: { targetPlayerId: "a" }, room,
    players: [{ id: "a", role: "new_role", is_alive: true }],
  });
  assert.equal(r.status, "awaiting_host_arbitration");
});

test("move skill excludes wolf and villager, and requires explicit profession permission", () => {
  const noSkill = validateOpeningEffectCard({
    cardName: "移花接木", actorId: "a", payload: { targetPlayerId: "c" }, room, players,
  });
  assert.equal(noSkill.status, "validated");
  assert.equal(noSkill.effect, "no_stealable_profession_skill");
  assert.equal(noSkill.consumesCard, true);
  assert.equal(validateOpeningEffectCard({
    cardName: "移花接木", actorId: "a", payload: { targetPlayerId: "a" }, room, players,
  }).status, "awaiting_host_arbitration");
  const r = validateOpeningEffectCard({
    cardName: "移花接木", actorId: "a", payload: { targetPlayerId: "a" }, room, players,
    hostSettings: { stealableProfessions: { seer: true } },
  });
  assert.equal(r.effect, "steal_profession_skill");
  assert.equal(r.skillUseLimitPerGame, 1);
});

test("move skill does not accept inherited whitelist properties as host permission", () => {
  const inheritedWhitelist = Object.create({ seer: true });
  const r = validateOpeningEffectCard({
    cardName: "移花接木", actorId: "a", payload: { targetPlayerId: "a" }, room, players,
    hostSettings: { stealableProfessions: inheritedWhitelist },
  });
  assert.equal(r.status, "awaiting_host_arbitration");
  assert.equal(r.reason, "profession_steal_permission_not_configured");
});

test("swap cannot target same player", () => {
  assert.equal(validateOpeningEffectCard({
    cardName: "换帅", actorId: "a", payload: { playerAId: "a", playerBId: "a" }, room, players,
  }).status, "awaiting_host_arbitration");
});

test("opening cards close when match is marked started even if room status is stale", () => {
  assert.equal(validateOpeningEffectCard({
    cardName: "反水", actorId: "a",
    room: { status: "waiting", gameStarted: true }, players,
    hostSettings: { 反水开放: true },
  }).reason, "opening_window_closed");
});
