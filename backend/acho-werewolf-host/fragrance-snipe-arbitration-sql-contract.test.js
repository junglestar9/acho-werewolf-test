import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(join(here, "20261206_fragrance_snipe_atomic_arbitration.sql"), "utf8");

test("Fragrance Snipe has a dedicated service-role-only atomic executor", () => {
  assert.match(sql, /ww_confirm_and_apply_fragrance_snipe_arbitration_atomic/i);
  assert.match(sql, /from public\.ww_rooms[\s\S]*for update/i);
  assert.match(sql, /from public\.ww_host_arbitrations[\s\S]*for update/i);
  assert.match(sql, /ww_confirm_host_arbitration\(/i);
  assert.match(sql, /ww_apply_host_arbitration_atomic\(/i);
  assert.match(sql, /grant execute[\s\S]*to service_role/i);
  assert.match(sql, /from public,anon,authenticated/i);
});

test("typed result requires complete continuation data and exact semantic signature", () => {
  assert.match(sql, /fragrance_snipe_resolution/);
  assert.match(sql, /eliminatedPlayerIds/);
  assert.match(sql, /pendingHunterPlayerIds/);
  assert.match(sql, /survivingPlayerIds/);
  assert.match(sql, /remainingEliminations/);
  assert.match(sql, /awakeningTriggers/);
  assert.match(sql, /continuation/);
  assert.match(sql, /FRAGRANCE_SNIPE_SIGNATURE_MISMATCH/);
  assert.match(sql, /OVERLAPPING_FRAGRANCE_SNIPE_PLAYER_SETS/);
  assert.match(sql, /INCOMPLETE_FRAGRANCE_SNIPE_PLAYER_CLASSIFICATION/);
  assert.match(sql, /FRAGRANCE_SNIPE_PLAYER_OUTSIDE_ARBITRATION/);
});

test("executor commits the room state and arbitration in the same transaction", () => {
  const confirmAt = sql.indexOf("ww_confirm_host_arbitration(");
  const applyAt = sql.indexOf("ww_apply_host_arbitration_atomic(");
  assert.ok(confirmAt >= 0 && applyAt > confirmAt);
  assert.match(sql, /resolution_payload=p_resolution_payload/);
  assert.match(sql, /execution','applied'/);
});
