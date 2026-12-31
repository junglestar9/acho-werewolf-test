import test from "node:test";
import assert from "node:assert/strict";
import { buildArbitrationEventSnapshot } from "./arbitration-snapshot.js";

test("captures authoritative room, event, player, and engine state", () => {
  const snapshot = buildArbitrationEventSnapshot({
    room: { id: "room-1", version: 9 },
    status: "in_game",
    phase: "night",
    engineState: {
      round: 3,
      actions: [{ type: "wolf_vote", playerId: "p1", targetPlayerId: "p2" }],
      players: [
        { id: "p1", seat: 1, name: "A", role: "wolf", faction: "wolf", alive: true, privateState: { skill: "x" } },
        { id: "p2", seat: 2, name: "B", role: "seer", faction: "good", alive: true },
      ],
    },
    hostState: { screenScene: "night" },
    publicState: { phase: "night" },
    specialSystems: { cards: [{ cardName: "不信", status: "available" }] },
    event: {
      eventKey: "round-3-night-01",
      phase: "night",
      triggerReason: "uncovered_combination",
      issue: "Unresolved interaction",
      affectedScopes: ["night_resolution", "night_resolution"],
      involvedPlayerIds: ["p1", "p2", "p1"],
    },
  });

  assert.equal(snapshot.source, "server");
  assert.equal(snapshot.room.version, 9);
  assert.equal(snapshot.room.round, 3);
  assert.deepEqual(snapshot.event.affectedScopes, ["night_resolution"]);
  assert.deepEqual(snapshot.event.involvedPlayerIds, ["p1", "p2"]);
  assert.equal(snapshot.players[0].privateState.skill, "x");
  assert.equal(snapshot.engineState.actions[0].type, "wolf_vote");
  assert.equal(snapshot.specialSystems.cards[0].cardName, "不信");
});

test("snapshot data is copied and cannot mutate the caller's state", () => {
  const engineState = { round: 1, players: [{ id: "p1", seat: 1, name: "A" }] };
  const hostState = { marker: "before" };
  const snapshot = buildArbitrationEventSnapshot({
    room: { id: "room-1", version: 1 },
    status: "waiting",
    phase: "lobby",
    engineState,
    hostState,
    publicState: {},
    event: { eventKey: "event-1", issue: "Unknown rule", affectedScopes: [], involvedPlayerIds: [] },
  });

  snapshot.engineState.players[0].name = "changed";
  snapshot.hostState.marker = "changed";
  assert.equal(engineState.players[0].name, "A");
  assert.equal(hostState.marker, "before");
});

test("rejects incomplete event context", () => {
  assert.throws(() => buildArbitrationEventSnapshot({
    room: { id: "room-1" }, status: "waiting", phase: "lobby",
    engineState: {}, hostState: {}, publicState: {},
    event: { eventKey: "", issue: "" },
  }), /arbitration_snapshot_context_incomplete/);
});
