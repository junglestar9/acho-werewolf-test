import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const host = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../migrations/20261205_atomic_kick_and_state_commit.sql", import.meta.url), "utf8");

test("kick does not delete or compact players before the versioned room commit", () => {
  const start = host.indexOf('}else if(action==="kick_player"){');
  const end = host.indexOf('}else if(action==="set_flow_modes"){', start);
  assert.ok(start >= 0 && end > start);
  const branch = host.slice(start, end);
  assert.match(branch, /removedPlayerId=String\(p\.id\)/);
  assert.doesNotMatch(branch, /ww_kick_and_compact_players|\.from\("ww_players"\)\.delete/);
});

test("kick uses the atomic RPC while other host actions retain the regular commit", () => {
  assert.match(host, /ww_kick_and_commit_game_state/);
  assert.match(host, /removedPlayerId\s*\?\s*await db\.rpc\("ww_kick_and_commit_game_state"/);
  assert.match(host, /: await db\.rpc\("ww_commit_game_state"/);
});

test("atomic SQL checks room version before deleting and compacting players", () => {
  const versionCheck = migration.indexOf("where id = p_room_id and version = p_expected_version");
  const deletion = migration.indexOf("delete from public.ww_players");
  const compaction = migration.indexOf("with ranked as");
  assert.ok(versionCheck >= 0 && deletion > versionCheck && compaction > deletion);
  assert.match(migration, /raise exception 'ROOM_VERSION_CONFLICT' using errcode = '40001'/);
  assert.match(migration, /insert into public\.ww_events/);
});
