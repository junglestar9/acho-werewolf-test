import test from "node:test";
import assert from "node:assert/strict";
import { buildSwapSettlement, buildPointStoneSettlement, buildRebellionSettlement, buildStealProfessionSkillSettlement, evaluateOpeningVictory, mergeDurablePlayerUpdates } from "./opening-card-settlement-builder.js";

const room = { id: "room-1", version: 8, status: "waiting" };
const engineState = {
  round: 0,
  players: [
    { id: "a", seat: 1, name: "A", role: "seer", alive: true },
    { id: "b", seat: 2, name: "B", role: "witch", alive: true },
    { id: "c", seat: 3, name: "C", role: "villager", alive: true },
  ],
  fixedAwakeningRuntime: { byPlayer: {
    a: { awakeningId: "awakening_01", branch: "言灵师", used: false },
  } },
};
const hostState = { players: [
  { id: "a", seat: 1, name: "A", role: "seer", roleName: "言灵师", privateState: { secret: true } },
  { id: "b", seat: 2, name: "B", role: "witch", roleName: "掌药者" },
] };
const publicState = { players: [
  { id: "a", seat: 1, name: "A", alive: true, online: true },
  { id: "b", seat: 2, name: "B", alive: true, online: true },
] };
const submission = {
  id: "sub-1", room_id: "room-1", card_id: "card-1", status: "processing",
  request_payload: { playerAId: "a", playerBId: "b" },
};
const card = { id: "card-1", card_name: "换帅", status: "processing" };

test("durable player update merge preserves unrelated private state", () => {
  const updates = [{ player_id: "p1", role: "villager", private_state: { faction: "good" } }];
  const durable = [{ id: "p1", private_state: { token: "keep", secret: { code: 42 }, faction: "wolf" } }];
  const merged = mergeDurablePlayerUpdates(updates, durable);
  assert.deepEqual(merged[0].private_state, {
    token: "keep", secret: { code: 42 }, faction: "good",
  });
  assert.equal(durable[0].private_state.faction, "wolf");
});

test("builds atomic swap payload with host role labels and public-safe players", () => {
  const result = buildSwapSettlement({ room, submission, card, engineState, hostState, publicState });
  assert.equal(result.status, "planned");
  assert.equal(result.expectedRoomVersion, 8);
  assert.equal(result.engineState.players[0].role, "witch");
  assert.equal(result.hostState.players[0].roleName, "掌药者");
  assert.equal(result.hostState.players[0].privateState.secret, true);
  assert.deepEqual(Object.keys(result.publicState.players[0]).sort(),
    ["alive", "id", "isBot", "name", "online", "seat"].sort().filter(k => k in result.publicState.players[0]));
  assert.equal("role" in result.publicState.players[0], false);
  assert.equal(result.playerUpdates.length, 2);
  assert.equal(result.events[0].audience, "host");
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.awakeningId, "awakening_01");
  assert.equal(engineState.players[0].role, "seer");
});

test("refuses stale or mismatched submission/card snapshots", () => {
  assert.equal(buildSwapSettlement({
    room, submission: { ...submission, status: "awaiting_confirmation" }, card, engineState, hostState, publicState,
  }).reason, "opening_submission_state_mismatch");
  assert.equal(buildSwapSettlement({
    room, submission, card: { ...card, card_name: "点石成渣" }, engineState, hostState, publicState,
  }).reason, "opening_submission_state_mismatch");
});

test("does not plan a swap involving an eliminated player", () => {
  const state = structuredClone(engineState);
  state.players[1].alive = false;
  const result = buildSwapSettlement({ room, submission, card, engineState: state, hostState, publicState });
  assert.equal(result.status, "invalid");
  assert.equal(result.reason, "both_swap_players_must_be_alive");
});


test("builds point-stone settlement and permanently disables awakening", () => {
  const state = structuredClone(engineState);
  const hs = structuredClone(hostState);
  const result = buildPointStoneSettlement({
    room,
    submission: { ...submission, request_payload: { targetPlayerId: "a" } },
    card: { ...card, card_name: "点石成渣" },
    engineState: state, hostState: hs, publicState,
  });
  assert.equal(result.status, "planned");
  assert.equal(result.success, true);
  assert.equal(result.engineState.players[0].role, "villager");
  assert.equal(result.engineState.players[0].faction, "good");
  assert.equal(result.engineState.players[0].privateState.faction, "good");
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.disabled, true);
  assert.equal(result.hostState.players[0].roleName, "平民");
  assert.equal(result.hostState.players[0].faction, "good");
  assert.equal(result.playerUpdates[0].role, "villager");
  assert.equal(result.playerUpdates[0].private_state.faction, "good");
  assert.equal(result.recheckVictory, true);
  assert.equal(state.players[0].role, "seer");
});

test("Point Stone settlement preserves the target player's independently copied Mirror skill", () => {
  const state = structuredClone(engineState);
  state.professionSkillState = { a: { remainingUses: 2, cooldownUntil: 4 } };
  state.fixedAwakeningRuntime.copiedProfessionSkills = {
    a: { skill: { skillId: "seer_check" }, status: "active", remainingUses: 1 },
  };
  const result = buildPointStoneSettlement({
    room,
    submission: { ...submission, request_payload: { targetPlayerId: "a" } },
    card: { ...card, card_name: "点石成渣" },
    engineState: state, hostState, publicState,
  });
  assert.equal(result.status, "planned");
  assert.equal(result.engineState.players[0].role, "villager");
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.disabled, true);
  assert.deepEqual(result.engineState.fixedAwakeningRuntime.copiedProfessionSkills.a, {
    skill: { skillId: "seer_check" }, status: "active", remainingUses: 1,
  });
  assert.equal(result.engineState.players[0].faction, "good");
  assert.equal(result.engineState.professionSkillState.a.nativeSkillDisabled, true);
  assert.equal(result.engineState.professionSkillState.a.remainingUses, 2);
  assert.equal(result.engineState.professionSkillState.a.cooldownUntil, 4);
  assert.equal(result.hostState.players[0].faction, "good");
  assert.equal(result.playerUpdates[0].private_state.faction, "good");
  assert.equal(result.playerUpdates[0].role, "villager");
  assert.equal(result.consumesCard, true);
});

test("Move Flower Graft atomically grants a separate one-use skill and freezes source until round end", () => {
  const state = structuredClone(engineState);
  state.professionSkillState = { b: { remainingUses: 2, cooldownUntil: 3 } };
  state.effectCardSettings = { stealableProfessions: { witch: true } };
  state.effectCardRuntime = { stolenProfessionSkills: {} };
  const result = buildStealProfessionSkillSettlement({
    room,
    submission: { ...submission, player_id: "a", request_payload: { targetPlayerId: "b" } },
    card: { ...card, card_name: "移花接木", player_id: "a" },
    engineState: state, hostState, publicState,
  });
  assert.equal(result.status, "planned");
  assert.equal(result.success, true);
  assert.equal(result.consumesCard, true);
  assert.equal(result.engineState.effectCardRuntime.stolenProfessionSkills.a.usesPerMatch, 1);
  assert.equal(result.engineState.effectCardRuntime.stolenProfessionSkills.a.used, false);
  assert.deepEqual(result.engineState.effectCardRuntime.stolenProfessionSkills.a.resourceState, { used: { save: false, poison: false } });
  assert.equal(result.engineState.professionSkillState.b.frozenUntilRoundEnd, true);
  assert.equal(result.engineState.professionSkillState.b.remainingUses, 2);
  assert.equal(result.engineState.professionSkillState.b.cooldownUntil, 3);
  assert.equal(result.resultPayload.sourceSkillFrozenUntilRoundEnd, true);
  assert.deepEqual(state.effectCardRuntime, { stolenProfessionSkills: {} });
});

test("Move Flower Graft against villager consumes card without a stolen skill", () => {
  const result = buildStealProfessionSkillSettlement({
    room,
    submission: { ...submission, player_id: "a", request_payload: { targetPlayerId: "c" } },
    card: { ...card, card_name: "移花接木", player_id: "a" },
    engineState, hostState, publicState,
  });
  assert.equal(result.status, "planned");
  assert.equal(result.success, false);
  assert.equal(result.consumeOnFailure, true);
  assert.equal(result.resultPayload.effect, "no_stealable_profession_skill");
  assert.equal(result.engineState.players[2].role, "villager");
});

test("Move Flower Graft does not infer permissions for unconfigured professions", () => {
  const state = structuredClone(engineState);
  state.players[1].role = "new_profession";
  state.effectCardSettings = { stealableProfessions: { witch: true } };
  const result = buildStealProfessionSkillSettlement({
    room,
    submission: { ...submission, player_id: "a", request_payload: { targetPlayerId: "b" } },
    card: { ...card, card_name: "移花接木", player_id: "a" },
    engineState: state, hostState, publicState,
  });
  assert.equal(result.status, "invalid");
  assert.equal(result.reason, "unsupported_profession_skill_mapping");
  assert.equal(result.consumesCard, false);
});

test("Move Flower Graft consumes without stealing when host explicitly disables that profession", () => {
  const state = structuredClone(engineState);
  state.effectCardSettings = { stealableProfessions: { witch: false } };
  const result = buildStealProfessionSkillSettlement({
    room,
    submission: { ...submission, player_id: "a", request_payload: { targetPlayerId: "b" } },
    card: { ...card, card_name: "移花接木", player_id: "a" },
    engineState: state, hostState, publicState,
  });
  assert.equal(result.status, "planned");
  assert.equal(result.success, false);
  assert.equal(result.consumeOnFailure, true);
  assert.equal(result.engineState.effectCardRuntime, undefined);
});

test("point stone on villager is a consumed no-effect settlement", () => {
  const result = buildPointStoneSettlement({
    room,
    submission: { ...submission, request_payload: { targetPlayerId: "c" } },
    card: { ...card, card_name: "点石成渣" },
    engineState, hostState, publicState,
  });
  assert.equal(result.status, "planned");
  assert.equal(result.success, false);
  assert.equal(result.consumeOnFailure, true);
  assert.equal(result.playerUpdates.length, 0);
});

test("point stone refuses unknown profession interactions for arbitration", () => {
  const state = structuredClone(engineState);
  state.players[0].role = "new_role";
  const result = buildPointStoneSettlement({
    room,
    submission: { ...submission, request_payload: { targetPlayerId: "a" } },
    card: { ...card, card_name: "点石成渣" },
    engineState: state, hostState, publicState,
  });
  assert.equal(result.status, "awaiting_host_arbitration");
});


test("opening settlement records a victory candidate but never ends room before host approval", () => {
  const state = structuredClone(engineState);
  state.players = [
    { id: "a", role: "wolf", alive: true },
    { id: "b", role: "villager", alive: true },
  ];
  const result = buildPointStoneSettlement({
    room,
    submission: { ...submission, request_payload: { targetPlayerId: "b" } },
    card: { ...card, card_name: "点石成渣" },
    engineState: state,
    hostState: { room: { status: "waiting", phase: "waiting" } },
    publicState,
  });
  assert.equal(result.victoryCandidate?.winner, "狼人阵营");
  assert.equal(result.hostState.pendingVictoryCheck.status, "awaiting_host_confirmation");
  assert.equal(result.hostState.room.status, "waiting");
  assert.equal(result.publicState.status, undefined);
  assert.equal(result.recheckVictory, true);
});


test("opening victory evaluator follows all three configured victory modes", () => {
  const parity = [
    { id: "w", role: "wolf", alive: true },
    { id: "v", role: "villager", alive: true },
  ];
  assert.equal(evaluateOpeningVictory(parity, { victoryMode: "parity" }).winner, "狼人阵营");
  assert.equal(evaluateOpeningVictory(parity, { victoryMode: "city" }), null);
  assert.equal(evaluateOpeningVictory(parity, { victoryMode: "edge" }).winner, "狼人阵营");

  const noVillagers = [
    { id: "w", role: "wolf", alive: true },
    { id: "s", role: "seer", alive: true },
  ];
  assert.equal(evaluateOpeningVictory(noVillagers, { victoryMode: "edge" }).winner, "狼人阵营");

  const noGods = [
    { id: "w", role: "wolf", alive: true },
    { id: "v", role: "villager", alive: true },
  ];
  assert.equal(evaluateOpeningVictory(noGods, { victoryMode: "edge" }).winner, "狼人阵营");
});

test("opening victory evaluator does not end a game while both factions remain below threshold", () => {
  const players = [
    { id: "w", role: "wolf", alive: true },
    { id: "v1", role: "villager", alive: true },
    { id: "v2", role: "villager", alive: true },
    { id: "s", role: "seer", alive: true },
  ];
  assert.equal(evaluateOpeningVictory(players, { victoryMode: "parity" }), null);
});


test("rebellion settlement refuses to infer faction or host authorization", () => {
  const result = buildRebellionSettlement({
    room,
    submission: { ...submission, player_id: "a", request_payload: { newFaction: "wolf" } },
    card: { ...card, card_name: "反水" },
    engineState: {
      players: [{ id: "a", role: "seer", alive: true }],
    },
    hostState: { rebellionControl: { opened: true } },
    publicState,
  });
  assert.equal(result.status, "invalid");
  assert.equal(result.reason, "rebellion_not_open_for_player");
});

test("rebellion settlement requires host-selected player and faction, then persists faction", () => {
  const state = {
    players: [{ id: "a", role: "seer", faction: "good", alive: true, privateState: { avatar: "keep-me", secret: true } }],
    professionSkillState: { a: { nativeSkillDisabled: false } },
    rules: { victoryMode: "parity" },
    fixedAwakeningRuntime: { byPlayer: { a: { awakeningId: "awakening_01", used: false } } },
    effectCardRuntime: { stolenProfessionSkills: { a: { status: "active", skill: { skillId: "witch_potions" } } } },
  };
  const result = buildRebellionSettlement({
    room,
    submission: { ...submission, player_id: "a", request_payload: { newFaction: "good" } },
    card: { ...card, card_name: "反水" },
    engineState: state,
    hostState: {
      players: [{ id: "a", role: "seer", faction: "good" }],
      rebellionControl: { opened: true, targetPlayerId: "a", targetFaction: "wolf" },
    },
    publicState,
  });
  assert.equal(result.status, "planned");
  assert.equal(result.engineState.players[0].faction, "wolf");
  assert.equal(result.engineState.professionSkillState.a.nativeSkillDisabled, true);
  assert.equal(result.engineState.fixedAwakeningRuntime.byPlayer.a.awakeningId, "awakening_01");
  assert.equal(result.engineState.effectCardRuntime.stolenProfessionSkills.a.status, "active");
  assert.equal(result.playerUpdates[0].private_state.avatar, "keep-me");
  assert.equal(result.playerUpdates[0].private_state.secret, true);
  assert.equal(result.playerUpdates[0].private_state.faction, "wolf");
  assert.equal(result.playerUpdates[0].private_state.rebelled, true);
  assert.equal(result.engineState.players[0].rebelled, true);
  assert.equal(result.hostState.players[0].faction, "wolf");
  assert.equal(result.hostState.rebellionControl.opened, false);
});
