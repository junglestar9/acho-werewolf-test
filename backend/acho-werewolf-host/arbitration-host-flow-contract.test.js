import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const host = readFileSync(resolve(here, "index.ts"), "utf8");
const confirmStart = host.indexOf('if(action==="confirm_arbitration")');
const confirmEnd = host.indexOf('if(action==="set_screen_presentation")', confirmStart);
const confirmFlow = host.slice(confirmStart, confirmEnd);

test("unsupported and custom host rulings are confirmed without applying a no-op state", () => {
  assert.match(confirmFlow, /execution:"requires_manual_review"/);
  assert.match(confirmFlow, /ww_confirm_host_arbitration/);
  assert.match(confirmFlow, /game state was not changed|游戏状态未改变/);
  assert.ok(
    confirmFlow.indexOf("ww_confirm_host_arbitration") <
    confirmFlow.indexOf("let engineForApply"),
    "host-only outcomes must return before building an apply payload",
  );
});

test("only explicit executable candidates enter the atomic apply path", () => {
  assert.match(confirmFlow, /NO_STATE_CHANGE_CANDIDATE_ID,SWAP_ROLES_CANDIDATE_ID/);
  assert.match(confirmFlow, /ww_confirm_and_apply_host_arbitration_atomic/);
});

test("confirmed custom or unsupported outcomes cannot be retried as no-state-change", () => {
  assert.match(confirmFlow, /saved\?\.kind!=="candidate"/);
  assert.match(confirmFlow, /requires_manual_review/);
});
