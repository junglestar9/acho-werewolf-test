import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const player = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
test("player custom awakening requests use authenticated ownership checks and atomic submission", () => {
  assert.match(player,/action==="get_custom_awakening_grants"/);
  assert.match(player,/action==="submit_awakening_use_request"/);
  assert.match(player,/\.eq\("player_id",actor\.id\)/);
  assert.match(player,/ww_submit_awakening_use_request_atomic/);
  assert.match(player,/effectApplied:false,usesConsumed:false/);
 });
test("fixed awakening lookup remains available to the authenticated player", () => {
  assert.match(player, /get_fixed_awakening/);
  assert.match(player, /invalid_player_token/);
});
