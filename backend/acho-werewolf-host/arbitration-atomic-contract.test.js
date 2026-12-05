import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(resolve(here, "20261205_atomic_swap_roles_arbitration.sql"), "utf8");

test("atomic arbitration RPC confirms and applies within one locked room transaction", () => {
  assert.match(sql, /create or replace function public\.ww_confirm_and_apply_host_arbitration_atomic/i);
  assert.match(sql, /from public\.ww_rooms[\s\S]*for update/i);
  assert.match(sql, /public\.ww_confirm_host_arbitration\(/);
  assert.match(sql, /public\.ww_apply_host_arbitration_atomic\(/);
  assert.ok(sql.indexOf("public.ww_confirm_host_arbitration(") < sql.indexOf("public.ww_apply_host_arbitration_atomic("));
});

test("atomic arbitration RPC preserves idempotency and explicit retry limits", () => {
  assert.match(sql, /if a\.status='applied' then[\s\S]*'existing',true/i);
  assert.match(sql, /ARBITRATION_FAILURE_NOT_RETRYABLE/);
  assert.match(sql, /v_retryable:=v_error_state='40001'[\s\S]*'no_state_change'/);
});

test("atomic arbitration RPC returns execution and resolution values expected by the host", () => {
  assert.match(sql, /'execution',case when v_resolution->'candidate'->>'id'='swap_roles'/);
  assert.match(sql, /'resolution_payload',v_resolution/);
  assert.match(sql, /'confirmed_not_yet_applied'/);
});

test("atomic arbitration RPC grants execution only to service_role", () => {
  assert.match(sql, /revoke all on function public\.ww_confirm_and_apply_host_arbitration_atomic\([\s\S]*?\) from public,anon,authenticated;/);
  assert.match(sql, /grant execute on function public\.ww_confirm_and_apply_host_arbitration_atomic\([\s\S]*?\) to service_role;/);
});
