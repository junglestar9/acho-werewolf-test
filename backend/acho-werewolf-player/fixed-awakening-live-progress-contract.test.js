import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const player = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const html = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");

const start = player.indexOf('if(action==="get_fixed_awakening"){');
const end = player.indexOf('if(!alive(actor))', start);
const branch = player.slice(start, end);

test("fixed awakening progress is derived from the authenticated player's own runtime entry", () => {
  assert.ok(start >= 0 && end > start);
  assert.match(branch, /byPlayer\?\.\[String\(actor\.id\)\]/);
  assert.match(branch, /copiedProfessionSkills\?\.\[String\(actor\.id\)\]/);
  assert.match(branch, /mirrorCopyResults\?\.\[String\(actor\.id\)\]/);
  assert.match(branch, /guardianId\)===String\(actor\.id\)/);
});

test("six fixed awakenings expose player-readable progress without returning other players' silence history", () => {
  for (const id of ["awakening_01", "awakening_02", "awakening_03", "awakening_04", "awakening_05", "awakening_06"]) {
    assert.ok(branch.includes(id), `missing progress mapping for ${id}`);
  }
  for (const field of ["actionRequest", "copiedProfessionSkills", "mirrorCopyResults", "grantConfirmed", "extraRoundActive", "guardianConsumed", "preGameActivated", "currentRound"]) {
    assert.ok(branch.includes(field), `missing live progress field ${field}`);
  }
  assert.match(branch, /targetSeat/);
  assert.doesNotMatch(branch, /history:silence\.history|silence\.history\s*[,}]/);
  assert.match(branch, /detail,snipe:/);
  assert.match(branch, /activeRole:e\.activeRole\|\|null/);
});

test("player card displays the server-provided skill-specific progress beside the general status", () => {
  assert.match(html, /entry\.detail\?" · "\+entry\.detail:""/);
  assert.match(html, /entry\.disabled\?/);
  assert.match(html, /entry\.used\?/);
  assert.match(html, /stale_player_session/);
});

test("player awakening card displays the server-provided invalidation reason", () => {
  assert.match(html, /失效原因：.*entry\.disabledReason/);
});

test("player can still read their own final awakening state after the match ends", () => {
  assert.match(branch, /r\.status!==\"in_game\"&&r\.status!==\"ended\"/);
  assert.match(html, /p\.status===\"in_game\"\|\|p\.status===\"ended\"/);
  assert.match(html, /p\.status!==\"in_game\"&&p\.status!==\"ended\"/);
  assert.match(branch, /expiredAtGameEnd/);
});

test("Slash pending grant is displayed in player-facing Chinese, not an internal field token", () => {
  assert.match(branch, /效果卡发放处理中/);
  assert.doesNotMatch(branch, /\?"grantPending"/);
});
