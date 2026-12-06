import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");
const host = readFileSync(new URL("../acho-werewolf-host/index.ts", import.meta.url), "utf8");
const effects = readFileSync(new URL("../acho-werewolf-effects/index.ts", import.meta.url), "utf8");

test("confirmed Slash awakening grant is persisted before it is reported as granted", () => {
  assert.match(host, /ww_grant_effect_card/);
  assert.match(host, /task\.grantConfirmed=true/);
  assert.match(host, /grantConfirmed:true/);
});

test("player card inventory remains private to the authenticated player", () => {
  assert.match(effects, /action === "my_cards"/);
  assert.match(effects, /\.eq\("player_id", actorPlayerId\)/);
});

test("player refreshes their effect-card inventory after Slash grant confirmation", () => {
  assert.match(page, /tasks\.some\(task=>task\.kind==="slash_card"&&task\.grantConfirmed\)\)refreshMyEffectCards\(false\)/);
  assert.match(page, /if\(task\.grantPending\)/);
  assert.match(page, /task\.grantConfirmed\?"效果卡已确认发放"/);
});
