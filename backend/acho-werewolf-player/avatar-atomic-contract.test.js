import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const player = readFileSync(new URL("../acho-werewolf-player/index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../migrations/20261205_atomic_player_avatar_update.sql", import.meta.url), "utf8");

test("avatar update uses a token-guarded RPC instead of replacing a stale private_state snapshot", () => {
  const start = player.indexOf('if(action==="update_avatar"){');
  const end = player.indexOf("\n  }", start);
  assert.ok(start >= 0 && end > start);
  const branch = player.slice(start, end);
  assert.match(branch, /ww_update_player_avatar/);
  assert.match(branch, /p_expected_token_hash:actorRow\.token_hash/);
  assert.doesNotMatch(branch, /\.from\("ww_players"\)\.update/);
  assert.doesNotMatch(branch, /nextPrivate/);
});

test("avatar RPC serializes with room commits and merges only the avatar key", () => {
  const roomLock = migration.indexOf("where id=p_room_id and deleted_at is null");
  const playerLock = migration.indexOf("where id=p_player_id and room_id=p_room_id");
  const credentialCheck = migration.indexOf("p.token_hash is distinct from p_expected_token_hash");
  const roomVersion = migration.indexOf("set version=version+1");
  const avatarWrite = migration.indexOf("jsonb_set(coalesce(p.private_state");
  assert.ok(roomLock >= 0 && playerLock > roomLock && credentialCheck > playerLock);
  assert.ok(roomVersion > credentialCheck && avatarWrite > roomVersion);
  assert.match(migration, /PLAYER_CREDENTIAL_CHANGED/);
  assert.match(migration, /'\{avatar\}'/);
});

test("avatar RPC is service-role only", () => {
  assert.match(migration, /revoke all on function public\.ww_update_player_avatar/);
  assert.match(migration, /to service_role/);
});

test("avatar update returns the committed profile only after credential-guarded readback", () => {
  const start = player.indexOf('if(action==="update_avatar"){');
  const end = player.indexOf("const e=structuredClone", start);
  const branch = player.slice(start, end);
  const rpc = branch.indexOf("ww_update_player_avatar");
  const readback = branch.indexOf('from("ww_players").select("id,seat,display_name,is_alive,private_state,token_hash")');
  const response = branch.indexOf("avatar:currentPlayer.private_state?.avatar||null");
  assert.ok(rpc >= 0 && readback > rpc && response > readback);
  assert.match(branch, /eq\("token_hash",actorRow\.token_hash\)/);
  assert.match(branch, /invalid_player_token/);
  assert.match(branch, /version:currentRoom\?\.version/);
});

const playerUi = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");
const stateEndpoint = readFileSync(new URL("../acho-werewolf-state/index.ts", import.meta.url), "utf8");

test("player avatar defaults follow the host scene preset while uploaded custom avatars remain selected", () => {
  assert.match(playerUi, /function sceneDefaultAvatarAsset\(preset\)\s*\{\s*const v=String\(preset\|\|'1'\);\s*return v==='1'\?royalAvatarAsset\('neutral'\):blackDefaultAvatarAsset\(\);/);
  assert.match(playerUi, /syncAvatarPresetOptions\(p\.screenPreset\)/);
  assert.match(playerUi, /if\(d\.me\.avatar&&\!\(Number\(p\.screenPreset\)!==1&&isGoldPlayerAvatar\)\)\{\$\('playerAvatarPreview'\)\.src=d\.me\.avatar/);
  assert.match(playerUi, /\$\('playerAvatarPreview'\)\.src=sceneDefaultAvatarAsset\(p\.screenPreset\)/);
  assert.match(playerUi, /function syncAvatarPresetOptions\(preset\)[\s\S]*?button\.hidden=!isFirstPreset/);
});

test("player state derives the current scene preset from host state, not player input", () => {
  assert.match(stateEndpoint, /screenPreset:\[1,2,3,4\]\.includes\(Number\(r\.host_state\?\.screenPreset\)\)\?Number\(r\.host_state\.screenPreset\):1/);
  assert.match(playerUi, /syncAvatarPresetOptions\(p\.screenPreset\)/);
});
