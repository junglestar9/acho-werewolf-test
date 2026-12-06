import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync("backend/acho-werewolf-effects/index.ts", "utf8");
const start = source.indexOf('if (action === "execute_opening_card")');
const end = source.indexOf('if (action === "validate_opening_card")', start);
assert.notEqual(start, -1, "opening-card executor route must exist");
assert.notEqual(end, -1, "opening-card validation route must follow executor route");
const executor = source.slice(start, end);

test("opening cards settle only after the shared 60-second window resolves", () => {
  assert.match(executor, /openingOperations\?\.status !== "resolved"/);
  assert.match(executor, /room\.status !== "waiting"/);
  assert.match(executor, /match\.game_started === true/);
  assert.doesNotMatch(executor, /openingOperations\?\.status !== "collecting"/);
  assert.doesNotMatch(executor, /openingOperations\?\.deadline/);
});

test("executor returns a clear response while opening operations are unresolved", () => {
  assert.match(executor, /opening_operations_not_resolved/);
  assert.match(executor, /请先结束统一60秒操作窗口并完成开局操作结算/);
});

test("host UI keeps opening-card execution disabled until operations resolve", () => {
  const hostUi = readFileSync("crossborder-v1/index.html", "utf8");
  assert.match(hostUi, /const openingReady=state\.engineState\?\.openingOperations\?\.status==="resolved"/);
  assert.match(hostUi, /等待统一60秒开局操作结束并完成结算/);
});

test("atomic SQL allows only defined opening-card no-effect consumption exceptions", () => {
  const migration = readFileSync(
    "backend/migrations/20261205_opening_card_failure_consumption_v103.sql",
    "utf8",
  );
  assert.match(migration, /c\.card_name not in \('点石成渣','移花接木'\)/);
  assert.match(migration, /unconfirmed_failure_only_allowed_for_defined_no_effect_cards/);
});

test("host cannot start the game while any submitted opening effect card remains pending", () => {
  const hostUi = readFileSync("crossborder-v1/index.html", "utf8");
  const start = hostUi.indexOf("const [openingCardRows,openingSubmissionRows]=await Promise.all([");
  const end = hostUi.indexOf("await host('start_game');", start);
  assert.notEqual(start, -1, "start flow must inspect pending opening-card submissions");
  assert.notEqual(end, -1, "pending-card guard must run before start_game");
  const guard = hostUi.slice(start, end);
  assert.match(guard, /host_list_cards/);
  assert.match(guard, /host_list_submissions/);
  assert.match(guard, /awaiting_confirmation/);
  assert.match(guard, /processing/);
  for (const name of ["换帅", "点石成渣", "反水", "移花接木"]) assert.ok(guard.includes(name));
  assert.match(guard, /if\(pendingOpeningCards\.length\)/);
  assert.match(guard, /return;/);
});
