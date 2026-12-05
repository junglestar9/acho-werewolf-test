import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(
  resolve(here, "../migrations/20261205_host_arbitration_confirm_apply_atomic_v107.sql"),
  "utf8",
);

test("atomic arbitration RPC confirms and applies inside one PostgreSQL function call", () => {
  assert.match(migration, /create or replace function public\.ww_confirm_and_apply_host_arbitration_atomic/i);
  assert.match(migration, /public\.ww_confirm_host_arbitration\(/);
  assert.match(migration, /public\.ww_apply_host_arbitration_atomic\(/);
  assert.ok(
    migration.indexOf("public.ww_confirm_host_arbitration(") <
    migration.indexOf("public.ww_apply_host_arbitration_atomic("),
    "confirmation must precede application in the same function transaction",
  );
});

test("atomic arbitration RPC returns the execution values expected by the host edge function", () => {
  assert.match(migration, /'execution',case[\s\S]*'applied_no_state_change'[\s\S]*'applied'/);
  assert.match(migration, /'resolution_payload',coalesce\(v_confirmation->'resolution_payload'/);
  assert.match(migration, /'confirmation_existing'/);
});

test("atomic arbitration RPC grants execution only to service_role", () => {
  assert.match(migration, /revoke all on function public\.ww_confirm_and_apply_host_arbitration_atomic\([\s\S]*?\) from public,anon,authenticated;/);
  assert.match(migration, /grant execute on function public\.ww_confirm_and_apply_host_arbitration_atomic\([\s\S]*?\) to service_role;/);
});
