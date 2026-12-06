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

test("Guardian chooses exactly one other player during the opening window", () => {
  const state = createOpeningOperationState({
    players,
    awakeningAssignments: [
      { playerId: "p1", awakeningId: "awakening_05" },
    ],
    startedAt: 1000,
  });
  const task = state.tasks.find((item) => item.kind === "guardian_target");
  assert.deepEqual(task.legalChoices, ["p2", "p3", "p4"]);
  assert.equal(state.tasks.filter((item) => item.kind === "guardian_target").length, 1);
  assert.throws(
    () => submitOpeningChoice(state, "p1", "guardian:p1", "p1", 2000),
    /opening_choice_not_legal/,
  );
  const selected = submitOpeningChoice(state, "p1", "guardian:p1", "p3", 2000);
  assert.equal(selected.tasks[0].choice, "p3");
  assert.equal(selected.tasks[0].status, "selected");
});

test("timeout cannot run early", () => {
  const state = createOpeningOperationState({ players, awakeningAssignments: assignments, startedAt: 1000 });
  assert.throws(() => resolveOpeningChoices(state, { now: 60000 }), /opening_operations_not_expired/);
});

test("resolved opening operations expose only safe final result fields", async () => {
  const { publicOpeningOperation } = await import("./opening-operations-runtime.js");
  const resolved = publicOpeningOperation({
    id:"guardian:p1",playerId:"p1",kind:"guardian_target",status:"selected",
    choice:"p2",legalChoices:["p2","p3"],effectApplied:true,
    privateInternalSecret:"must_not_leak",
  },players);
  assert.equal(resolved.choiceLabel,"2号 · B");
  assert.equal(resolved.effectApplied,true);
  assert.equal(resolved.privateInternalSecret,undefined);
  assert.equal(resolved.grantPending,false);
});

test("resolved slash result distinguishes pending grant from confirmed grant", async () => {
  const { publicOpeningOperation } = await import("./opening-operations-runtime.js");
  const pending = publicOpeningOperation({
    id:"slash:p2",playerId:"p2",kind:"slash_card",status:"selected",
    choice:"反弹",legalChoices:["反弹"],grantPending:true,grantConfirmed:false,
  },players);
  assert.equal(pending.choiceLabel,"反弹");
  assert.equal(pending.grantPending,true);
  const granted = publicOpeningOperation({
    id:"slash:p2",playerId:"p2",kind:"slash_card",status:"selected",
    choice:"反弹",legalChoices:["反弹"],grantConfirmed:true,
  },players);
  assert.equal(granted.grantConfirmed,true);
  assert.equal(granted.grantPending,false);
});
