import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const player = readFileSync(new URL("./index.ts", import.meta.url), "utf8");

test("custom awakening requests are blocked while related host arbitration is pending", () => {
  const start = player.indexOf('if(action==="request_custom_awakening_use")');
  const end = player.indexOf('const actorIsWolf=', start);
  assert.ok(start >= 0 && end > start);
  const block = player.slice(start, end);
  assert.match(block, /ww_host_arbitrations/);
  assert.match(block, /\.in\("status",\["pending","confirmed"\]\)/);
  assert.match(block, /\.overlaps\("affected_scopes",\["awakening","identity_changes","victory_checks"\]\)/);
  assert.match(block, /error:"arbitration_pending"/);
  assert.ok(block.indexOf("arbitration_pending") < block.indexOf("ww_submit_awakening_use_request_atomic"));
});

test("awakening request submission remains host-mediated and does not consume uses immediately", () => {
  const start = player.indexOf('if(action==="request_custom_awakening_use")');
  const end = player.indexOf('const actorIsWolf=', start);
  const block = player.slice(start, end);
  assert.match(block, /ww_submit_awakening_use_request_atomic/);
  assert.match(block, /awaitingHost:true,usesConsumed:false,effectApplied:false/);
});
