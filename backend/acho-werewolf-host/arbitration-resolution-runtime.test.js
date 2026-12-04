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
