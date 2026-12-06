import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const host = readFileSync(new URL("./index.ts", import.meta.url), "utf8");

test("Slash awakening is consumed only after the effect-card grant succeeds", () => {
  const start = host.indexOf('else if(action==="confirm_opening_slash_grants")');
  const end = host.indexOf('else if(action==="resolve_opening_operations")', start);
  assert.ok(start >= 0 && end > start);
  const block = host.slice(start, end);
  const grant = block.indexOf('if(grantError)return out({error:"slash_grant_failed"');
  const consume = block.indexOf('slashAwakening.used=true');
  const confirmed = block.indexOf('task.grantConfirmed=true');
  assert.ok(grant >= 0 && consume > grant && confirmed > consume);
  assert.match(block, /slashAwakening\?\.awakeningId==="awakening_03"/);
  assert.match(block, /grantRequestId:String\(task\.grantRequestId\)/);
});

test("Slash grant retry path preserves the same idempotent request before consuming the awakening", () => {
  const start = host.indexOf('else if(action==="confirm_opening_slash_grants")');
  const end = host.indexOf('else if(action==="resolve_opening_operations")', start);
  const block = host.slice(start, end);
  assert.match(block, /grant_request_id/);
  assert.match(block, /p_grant_request_id:task\.grantRequestId/);
  assert.match(block, /task\.grantConfirmed\)continue/);
});
