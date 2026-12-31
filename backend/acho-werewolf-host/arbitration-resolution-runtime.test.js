import test from "node:test";
import assert from "node:assert/strict";
import { resolveArbitrationExecution, NO_STATE_CHANGE_CANDIDATE_ID } from "./arbitration-resolution-runtime.js";

test("only the explicit no-state-change candidate has an executable resolver", () => {
  assert.deepEqual(
    resolveArbitrationExecution({ kind: "candidate", candidate: { id: NO_STATE_CHANGE_CANDIDATE_ID } }),
    { supported: true, type: "no_state_change" },
  );
});

test("custom free text is never interpreted as an executable command", () => {
  assert.deepEqual(
    resolveArbitrationExecution({ kind: "custom", description: "change player faction" }),
    { supported: false, reason: "custom_result_requires_manual_execution" },
  );
});

test("ordinary text candidates remain unapplied until a typed resolver exists", () => {
  assert.deepEqual(
    resolveArbitrationExecution({ kind: "candidate", candidate: { id: "A", label: "change role" } }),
    { supported: false, reason: "candidate_execution_not_implemented" },
  );
});

test("swap roles requires a pre-game snapshot and exactly two involved players", async () => {
  const { resolveArbitrationExecution, SWAP_ROLES_CANDIDATE_ID } = await import("./arbitration-resolution-runtime.js");
  const candidate = { kind: "candidate", candidate: { id: SWAP_ROLES_CANDIDATE_ID } };
  const snapshot = {
    room: { status: "waiting" },
    event: { involvedPlayerIds: ["a", "b"] },
    players: [
      { id: "a", role: "seer", faction: "good", privateState: { awakening: "守护" } },
      { id: "b", role: "wolf", faction: "wolf", privateState: { card: "反弹" } },
    ],
  };
  const resolved = resolveArbitrationExecution(candidate, snapshot);
  assert.equal(resolved.supported, true);
  assert.equal(resolved.type, "swap_roles");
  assert.equal(resolved.players[0].role, "wolf");
  assert.equal(resolved.players[1].role, "seer");
  assert.deepEqual(resolved.players[0].privateState, { awakening: "守护", faction: "wolf" });
  assert.deepEqual(resolved.players[1].privateState, { card: "反弹", faction: "good" });
  assert.equal(resolveArbitrationExecution(candidate, { ...snapshot, room: { status: "in_game" } }).reason, "swap_roles_window_closed");
  assert.equal(resolveArbitrationExecution(candidate, { ...snapshot, event: { involvedPlayerIds: ["a"] } }).reason, "swap_roles_requires_exactly_two_players");
});
