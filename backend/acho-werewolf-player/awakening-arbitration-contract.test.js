import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const player = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
test("deprecated player custom awakening request endpoint is absent", () => {
  assert.doesNotMatch(player, /request_custom_awakening_use|ww_submit_awakening_use_request_atomic/);
});
test("fixed awakening lookup remains available to the authenticated player", () => {
  assert.match(player, /get_fixed_awakening/);
  assert.match(player, /invalid_player_token/);
});
