import test from "node:test";
import assert from "node:assert/strict";
import {
  createOpeningOperationState,
  submitOpeningChoice,
  skipOpeningChoice,
  resolveOpeningChoices,
} from "./opening-operations-runtime.js";

const players = [
  { id: "p1", seat: 1, display_name: "A" },
  { id: "p2", seat: 2, display_name: "B" },
  { id: "p3", seat: 3, display_name: "C" },
  { id: "p4", seat: 4, display_name: "D" },
];
const assignments = [
  { playerId: "p1", awakeningId: "awakening_02" },
  { playerId: "p2", awakeningId: "awakening_03" },
  { playerId: "p3", awakeningId: "awakening_05" },
  { playerId: "p4", awakeningId: "awakening_06" },
];

test("one shared 60-second deadline covers every opening operation", () => {
  const state = createOpeningOperationState({ players, awakeningAssignments: assignments, startedAt: 1000 });
  assert.equal(state.deadline, 61000);
  assert.deepEqual(state.tasks.map((x) => x.kind), [
    "mirror_target", "slash_card", "guardian_target", "silence_activation",
  ]);
});

test("choices can be changed before deadline", () => {
  let state = createOpeningOperationState({ players, awakeningAssignments: assignments, startedAt: 1000 });
  state = submitOpeningChoice(state, "p1", "mirror:p1", "p2", 2000);
  state = submitOpeningChoice(state, "p1", "mirror:p1", "p3", 3000);
  assert.equal(state.tasks[0].choice, "p3");
});

test("no-choice does not end timer or consume the choice", () => {
  let state = createOpeningOperationState({ players, awakeningAssignments: assignments, startedAt: 1000 });
  state = submitOpeningChoice(state, "p1", "mirror:p1", "p2", 2000);
  state = skipOpeningChoice(state, "p1", "mirror:p1", 3000);
  assert.equal(state.status, "collecting");
  assert.equal(state.tasks[0].choice, null);
  assert.equal(state.tasks[0].skipped, true);
});

test("timeout randomly resolves every unfinished task from legal options", () => {
  let state = createOpeningOperationState({ players, awakeningAssignments: assignments, startedAt: 1000 });
  state = skipOpeningChoice(state, "p1", "mirror:p1", 2000);
  const resolved = resolveOpeningChoices(state, { now: 61000, random: () => 0 });
  assert.equal(resolved.status, "resolved");
  assert.equal(resolved.tasks.every((x) => x.status === "auto_selected" || x.status === "selected"), true);
  assert.equal(resolved.tasks[0].choice, "p2");
});

test("a protected target cannot receive two guardian relations", () => {
  let state = createOpeningOperationState({
    players,
    awakeningAssignments: [
      { playerId: "p1", awakeningId: "awakening_05" },
      { playerId: "p2", awakeningId: "awakening_05" },
    ],
    startedAt: 1000,
  });
  state = submitOpeningChoice(state, "p1", "guardian:p1", "p3", 2000);
  assert.throws(() => submitOpeningChoice(state, "p2", "guardian:p2", "p3", 3000), /guardian_target_already_assigned/);
});

test("timeout cannot run early", () => {
  const state = createOpeningOperationState({ players, awakeningAssignments: assignments, startedAt: 1000 });
  assert.throws(() => resolveOpeningChoices(state, { now: 60000 }), /opening_operations_not_expired/);
});
