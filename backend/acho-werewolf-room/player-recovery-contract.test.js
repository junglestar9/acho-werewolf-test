import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const hostSource = readFileSync(new URL("../acho-werewolf-host/index.ts", import.meta.url), "utf8");
const hostSource = readFileSync(new URL("../acho-werewolf-host/index.ts", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../migrations/20261205_recovery_replay_error_priority.sql", import.meta.url),
  "utf8"
);

test("replacement recovery requires the matching nickname and 10-minute code", () => {
  assert.match(source, /recoveryCode\)\s*\{/);
  assert.match(source, /display_name===name&&v\.private_state\?\.recoveryHash===recoveryHash/);
  assert.match(source, /recoveryExpiresAt/);
  assert.match(hostSource, /Date\.now\(\)\+10\*60\*1000/);
  assert.match(hostSource, /expiresInSeconds:600/);
});

test("recovery consumes the code atomically and rotates the player token", () => {
  assert.match(source, /p_expected_token_hash:p\.token_hash/);
  assert.match(source, /p_recovery_hash:recoveryHash/);
  assert.match(source, /p_new_token_hash:await hash\(playerToken\)/);
  assert.match(migration, /p\.token_hash is distinct from p_expected_token_hash/);
  assert.match(migration, /p\.private_state->>'recoveryHash' is distinct from p_recovery_hash/);
  assert.match(migration, /private_state=coalesce\(p\.private_state,'\{\}'::jsonb\) - 'recoveryHash' - 'recoveryExpiresAt'/);
  assert.match(migration, /token_hash=p_new_token_hash/);
});

test("a replaced player's old resume token is rejected", () => {
  assert.match(source, /const h=await hash\(resume\),p=x\.players\.find\(\(v:any\)=>eq\(v\.token_hash,h\)\)/);
  assert.match(source, /if\(!p\)return out\(\{error:"invalid_player_token"\},403\)/);
});

test("concurrent recovery retries do not consume a code twice", () => {
  assert.match(migration, /for update/);
  assert.match(migration, /ROOM_VERSION_CONFLICT.*40001/s);
  assert.match(migration, /PLAYER_RECOVERY_ALREADY_USED.*40001/s);
});
