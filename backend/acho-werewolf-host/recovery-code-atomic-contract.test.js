import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const host = readFileSync(new URL("../acho-werewolf-host/index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../migrations/20261205_atomic_player_recovery_code_issue.sql", import.meta.url), "utf8");

test("host issues recovery codes through guarded RPC, not a stale private_state overwrite", () => {
  const start = host.indexOf('}else if(action==="issue_recovery_code"){');
  const end = host.indexOf('}else if(action==="start_day_flow"){', start);
  assert.ok(start >= 0 && end > start);
  const branch = host.slice(start, end);
  assert.match(branch, /ww_issue_player_recovery_code/);
  assert.match(branch, /p_expected_token_hash:p\.token_hash/);
  assert.doesNotMatch(branch, /\.from\("ww_players"\)\.update/);
});

test("recovery issuance locks room and player, then checks the original credential", () => {
  const roomLock = migration.indexOf("where id=p_room_id and deleted_at is null");
  const playerLock = migration.indexOf("where id=p_player_id and room_id=p_room_id");
  const credentialCheck = migration.indexOf("p.token_hash is distinct from p_expected_token_hash");
  const update = migration.indexOf("update public.ww_players");
  assert.ok(roomLock >= 0 && playerLock > roomLock && credentialCheck > playerLock && update > credentialCheck);
  assert.match(migration, /PLAYER_CREDENTIAL_CHANGED/);
  assert.match(migration, /coalesce\(p\.private_state,'\{\}'::jsonb\)\s*\|\|\s*jsonb_build_object/);
});

test("recovery issuance function is service-role only", () => {
  assert.match(migration, /revoke all on function public\.ww_issue_player_recovery_code/);
  assert.match(migration, /to service_role/);
});
