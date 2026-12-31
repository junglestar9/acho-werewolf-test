import test from "node:test";
import assert from "node:assert/strict";
import {
  createEffectCardExecutionState,
  planEffectCardExecution,
  executeConfirmedEffectCard,
} from "./effect-card-execution-runtime.js";

const submission = (overrides = {}) => ({
  submissionId: "sub-1", cardId: "card-1", playerId: "p1",
  cardName: "换帅", round: 1, submissionSequence: 1,
  status: "processing", ...overrides,
});

test("execution plan follows successful submission sequence, not card source", () => {
  const plan = planEffectCardExecution([
    submission({ submissionId: "b", submissionSequence: 2, cardName: "反弹" }),
    submission({ submissionId: "a", submissionSequence: 1, cardName: "换帅" }),
    submission({ submissionId: "c", submissionSequence: 3, status: "awaiting_confirmation" }),
  ]);
  assert.deepEqual(plan.map((x) => x.submissionId), ["a", "b"]);
});

test("unregistered card pauses for host arbitration without consuming card", async () => {
  const state = createEffectCardExecutionState("match-1");
  const result = await executeConfirmedEffectCard({
    state, submission: submission(), handlers: {}, context: {},
  });
  assert.equal(result.result.status, "awaiting_host_arbitration");
  assert.equal(result.result.consumesCard, false);
});

test("failed condition preserves card; successful execution consumes it", async () => {
  const state = createEffectCardExecutionState("match-1");
  const failed = await executeConfirmedEffectCard({
    state, submission: submission(),
    handlers: { "换帅": async () => ({ status: "invalid", reason: "target_not_eligible" }) },
    context: {},
  });
  assert.equal(failed.result.status, "failed_without_consumption");
  assert.equal(failed.result.consumesCard, false);

  const success = await executeConfirmedEffectCard({
    state, submission: submission({ submissionId: "sub-2" }),
    handlers: { "换帅": async () => ({ status: "success", payload: { applied: true } }) },
    context: {},
  });
  assert.equal(success.result.status, "executed");
  assert.equal(success.result.consumesCard, true);
});

test("same submission id is idempotent in the execution ledger", async () => {
  const state = createEffectCardExecutionState("match-1");
  let calls = 0;
  const handlers = { "换帅": async () => { calls++; return { status: "success" }; } };
  const first = await executeConfirmedEffectCard({ state, submission: submission(), handlers, context: {} });
  const second = await executeConfirmedEffectCard({ state: first.state, submission: submission(), handlers, context: {} });
  assert.equal(calls, 1);
  assert.equal(second.result.replayed, true);
  assert.equal(second.state.executions.length, 1);
});

test("only processing submissions can execute", async () => {
  await assert.rejects(() => executeConfirmedEffectCard({
    state: createEffectCardExecutionState("m"),
    submission: submission({ status: "awaiting_confirmation" }),
    handlers: { "换帅": async () => ({ status: "success" }) }, context: {},
  }), /submission_not_processing/);
});
