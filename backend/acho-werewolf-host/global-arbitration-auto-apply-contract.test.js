import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");

test("global auto role swap uses persisted arbitration targets, not request targets", () => {
  const start = source.indexOf('if(!row.existing&&globalReusePlan.action==="auto_apply_candidate")');
  const end = source.indexOf('if(action==="cancel_arbitration")', start);
  assert.ok(start >= 0 && end > start, "global auto-apply block must exist");
  const block = source.slice(start, end);
  assert.match(block, /const involved=\(openedArbitration\.event_snapshot\?\.event\?\.involvedPlayerIds\|\|\[\]\)\.map\(String\)/);
  assert.doesNotMatch(block, /const involved=playerIds\.map\(String\)/);
  assert.match(block, /swap_roles_snapshot_targets_invalid/);
});

test("automatic arbitration state changes go through the atomic apply RPC", () => {
  const start = source.indexOf('if(!row.existing&&globalReusePlan.action==="auto_apply_candidate")');
  const end = source.indexOf('if(action==="cancel_arbitration")', start);
  const block = source.slice(start, end);
  assert.match(block, /ww_confirm_and_apply_host_arbitration_atomic/);
  assert.match(block, /autoResolution\?\.execution==="applied"\|\|autoResolution\?\.execution==="applied_no_state_change"/);
  assert.match(block, /autoApplied:false/);
});
