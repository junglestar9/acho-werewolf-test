import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(
  new URL("../migrations/20261206_atomic_player_replacement_lifecycle.sql", import.meta.url),
  "utf8"
);

test("replacement atomically invalidates old occupant's usable effect cards", () => {
  assert.match(sql, /status in \('available','frozen','processing'\)/);
  assert.match(sql, /status='invalid', invalid_reason='player_replaced'/);
  assert.match(sql, /status in \('awaiting_confirmation','processing'\)/);
  assert.match(sql, /status='cancelled'.*error_code='player_replaced'/s);
  assert.match(sql, /invalidated_player_replaced/);
});

test("replacement revokes active and pending awakening grants with audit events", () => {
  assert.match(sql, /status in \('pending','active'\)/);
  assert.match(sql, /status='revoked', remaining_uses=0/);
  assert.match(sql, /event_type,payload\)[\s\S]*'awakening_revoked'/);
  assert.match(sql, /revoke_reason='player_replaced'/);
});

test("replacement preserves player row and history while rotating credentials", () => {
  assert.match(sql, /update public\.ww_players[\s\S]*display_name=p_display_name[\s\S]*token_hash=p_token_hash/);
  assert.match(sql, /is_online=false/);
  assert.doesNotMatch(sql, /delete\s+from\s+public\.ww_players/i);
  assert.match(sql, /r\.status<>'waiting'/);
  assert.match(sql, /ROOM_VERSION_CONFLICT/);
  assert.match(sql, /grant execute on function public\.ww_replace_player[\s\S]*to service_role/i);
});

test("replacement clears private gameplay state from the engine snapshot too", async () => {
  const host = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const start = host.indexOf('action==="replace_player"');
  const end = host.indexOf('action==="issue_recovery_code"', start);
  assert.ok(start >= 0 && end > start, "replace-player action must exist");
  const block = host.slice(start, end);
  assert.match(block, /privateResult:null/);
  assert.match(block, /lastWords:null/);
  assert.match(block, /used:\{save:false,poison:false\}/);
  assert.match(block, /privateState,used:/);
  assert.match(block, /isBot:false/);
});

test("replacement clears stale opening operations and voids the old random draw", async () => {
  const host = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const start = host.indexOf('action==="replace_player"');
  const end = host.indexOf('action==="issue_recovery_code"', start);
  const block = host.slice(start, end);
  assert.match(block, /if\(e\.openingOperations\)\{[\s\S]*e\.openingOperations=null/);
  assert.match(block, /status:"voided"[\s\S]*voidReason:"player_replaced"/);
  assert.match(block, /e\.fixedAwakeningRuntime=null/);
  assert.match(block, /opening_operations_invalidated_player_replaced/);
});
