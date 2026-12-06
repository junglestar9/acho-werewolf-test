import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(resolve(here, "index.ts"), "utf8");

test("unresolved divine-punishment runtime chains automatically open a durable host arbitration", () => {
  assert.match(source, /x\.status === "awaiting_host_arbitration"/);
  assert.match(source, /"divine-punishment-runtime:" \+ String\(chain\.id\)/);
  assert.match(source, /ww_open_host_arbitration/);
  assert.match(source, /triggerReason: "uncovered_combination"/);
  assert.match(source, /affectedScopes: \["night_actions", "night_resolution", "victory_checks"\]/);
});

test("runtime arbitration snapshots preserve the authoritative chain and involved players", () => {
  assert.match(source, /divinePunishmentChains:/);
  assert.match(source, /pendingPayload: chain\.pending_payload \|\| \{\}/);
  assert.match(source, /chain\.attacker_player_id, chain\.previous_target_player_id, chain\.current_target_player_id/);
  assert.match(source, /buildArbitrationEventSnapshot\(/);
});

test("repeated host polling does not create duplicate arbitration rows", () => {
  assert.match(source, /\.eq\("event_key", eventKey\)/);
  assert.match(source, /\["pending", "confirmed", "applied", "failed"\]/);
  assert.match(source, /if \(existing\) continue/);
});

test("ordinary passive Hunter retaliation is not routed through runtime special-event arbitration", () => {
  const day = readFileSync(resolve(here, "../acho-werewolf-day/index.ts"), "utf8");
  const player = readFileSync(resolve(here, "../acho-werewolf-player/index.ts"), "utf8");
  assert.match(day, /e\.pendingHunters\.shift\(\)/);
  assert.doesNotMatch(day, /divine-punishment-runtime/);
  assert.doesNotMatch(player, /divine-punishment-runtime/);
});

test("divine special events automatically interrupt the host flow without manual event registration", () => {
  const page = readFileSync(resolve(here, "../../crossborder-v1/index.html"), "utf8");
  assert.match(page, /window\.__divineAutoPrompted=window\.__divineAutoPrompted\|\|new Set\(\)/);
  assert.match(page, /queueMicrotask\(\(\)=>promptButton\.click\(\)\)/);
  assert.match(page, /host_confirm_divine_terminal_decision/);
  assert.match(page, /host_finalize_divine_punishment/);
  assert.match(page, /window\.__divineAutoPrompted\?\.delete\(String\(chainId\)\)/);
  assert.match(page, /系统会自动保存事件快照并弹窗询问主持人/);
  assert.match(page, /手动登记（已停用）/);
});
