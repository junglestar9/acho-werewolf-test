import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const host = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../migrations/20261205_atomic_swap_and_state_commit.sql", import.meta.url), "utf8");

test("seat swap branch stages the new seats without writing players early", () => {
  const start = host.indexOf('}else if(action==="swap_player_seats"){');
  const end = host.indexOf('}else if(action==="kick_player"){', start);
  assert.ok(start >= 0 && end > start);
  const branch = host.slice(start, end);
  assert.match(branch, /seatSwap=\{/);
  assert.doesNotMatch(branch, /ww_swap_player_seats|\.from\("ww_players"\)\.update/);
});

test("seat swap commits through the atomic RPC with versioned room state", () => {
  assert.match(host, /ww_swap_and_commit_game_state/);
  assert.match(host, /seatSwap\s*\?\s*await db\.rpc\("ww_swap_and_commit_game_state"/);
});

test("atomic seat swap validates the room version before changing seats", () => {
  const versionCheck = migration.indexOf("where id=p_room_id and version=p_expected_version");
  const seatUpdate = migration.indexOf("set constraints ww_players_room_id_seat_key deferred");
  assert.ok(versionCheck >= 0 && seatUpdate > versionCheck);
  assert.match(migration, /if affected<>2 then raise exception 'PLAYER_NOT_FOUND'/);
  assert.match(migration, /ROOM_VERSION_CONFLICT/);
  assert.match(migration, /insert into public\.ww_events/);
});

test("occupied-seat swap and empty-seat move are both supported", () => {
  assert.match(migration, /if p_player_b is null then/);
  assert.match(migration, /when id=p_player_b then p_to_b/);
});
