import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const start = source.indexOf('}else if(action==="replace_player"){');
const end = source.indexOf('}else if(action==="issue_recovery_code"){', start);
assert.ok(start >= 0 && end > start, "replace_player action must exist");
const block = source.slice(start, end);

test("replacing a waiting-room player removes their fixed awakening assignment", () => {
  const removal = block.indexOf("e.fixedAwakeningAssignments=");
  const replacement = block.indexOf('p_display_name:newName');
  assert.ok(removal >= 0, "fixed awakening assignment must be filtered");
  assert.ok(replacement > removal, "assignment cleanup must be persisted with player replacement");
  assert.match(block, /String\(assignment\.playerId\)!==String\(target\.id\)/);
});

test("replacement invalidates guardian links and does not transfer the old awakening", () => {
  assert.match(block, /invalidateGuardianRelationsForPlayer\(String\(target\.id\),"player_replaced"\)/);
  assert.match(block, /fixedAwakeningAssignments=.*filter/);
});
