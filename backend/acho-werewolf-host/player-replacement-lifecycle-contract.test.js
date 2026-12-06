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
