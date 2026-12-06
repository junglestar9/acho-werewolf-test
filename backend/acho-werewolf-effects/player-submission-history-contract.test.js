import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const endpoint = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const playerUi = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");

test("my_submissions is a player-authenticated action, not a host action", () => {
  const hostActions = endpoint.slice(endpoint.indexOf("const isHostAction"), endpoint.indexOf("let actorPlayerId"));
  assert.doesNotMatch(hostActions, /"my_submissions"/);
  const playerAuth = endpoint.indexOf('const playerToken = String(b.playerToken || "");');
  const lookup = endpoint.indexOf("if (action === \"my_submissions\")");
  assert.ok(playerAuth >= 0 && lookup > playerAuth);
});

test("my_submissions scopes every row to the authenticated player and active match", () => {
  const start = endpoint.indexOf('if (action === "my_submissions")');
  const end = endpoint.indexOf("\n    if (action ===", start + 10);
  assert.ok(start >= 0 && end > start);
  const block = endpoint.slice(start, end);
  assert.match(block, /from\("ww_effect_card_submissions"\)/);
  assert.match(block, /\.eq\("match_id", match\.id\)/);
  assert.match(block, /\.eq\("room_id", room\.id\)/);
  assert.match(block, /\.eq\("player_id", actorPlayerId\)/);
  assert.match(block, /\.order\("submission_sequence", \{ ascending: false \}\)/);
  assert.match(block, /\.limit\(30\)/);
});

test("player submission history exposes only the fields needed for the player's own status display", () => {
  const start = endpoint.indexOf('if (action === "my_submissions")');
  const end = endpoint.indexOf("\n    if (action ===", start + 10);
  const block = endpoint.slice(start, end);
  assert.match(block, /select\("id,card_id,status,round_number,submitted_at,confirmed_at,completed_at,error_code,submission_sequence,result_payload"\)/);
  assert.doesNotMatch(block, /select\([^\n]*player_id|request_payload/);
});

test("player UI reads card inventory and own submission history together", () => {
  const start = playerUi.indexOf('const [d,submissionData]=await Promise.all([');
  assert.ok(start >= 0);
  const block = playerUi.slice(start, start + 650);
  assert.match(block, /action:"my_cards"/);
  assert.match(block, /action:"my_submissions"/);
  assert.match(block, /submissionData\.submissions/);
});

test("my_cards returns only cards owned by the authenticated player in the active match", () => {
  const start = endpoint.indexOf('if (action === "my_cards")');
  const end = endpoint.indexOf('\n    if (action ===', start + 10);
  assert.ok(start >= 0 && end > start);
  const block = endpoint.slice(start, end);
  assert.match(block, /from\("ww_effect_cards"\)/);
  assert.match(block, /\.eq\("match_id", match\.id\)/);
  assert.match(block, /\.eq\("player_id", actorPlayerId\)/);
  assert.doesNotMatch(block, /select\("\*"\)/);
});

test("effect-card submission verifies ownership and validates targets before queuing", () => {
  const start = endpoint.indexOf('if (action === "submit_card")');
  const end = endpoint.indexOf('\n    if (action ===', start + 10);
  assert.ok(start >= 0 && end > start);
  const block = endpoint.slice(start, end);
  assert.match(block, /\.eq\("player_id", actorPlayerId\)\.maybeSingle\(\)/);
  assert.match(block, /if \(!ownedCard\) return out\(\{ error: "card_not_owned" \}, 403\)/);
  assert.match(block, /opening\?\.status !== "collecting"/);
  assert.match(block, /target_must_be_alive_and_assigned/);
  assert.match(block, /ww_submit_effect_card/);
});
