import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");

test("player awakening card is cleared before joining a different player session", () => {
  assert.match(html, /function resetPlayerAwakeningView\(\)[\s\S]*?__fixedAwakeningLastKey='';window\.__fixedAwakeningLastFetch=0/);
  const join = html.slice(html.indexOf("$('join').onclick="), html.indexOf("$('join').onclick=") + 1800);
  assert.ok(join.indexOf("resetPlayerAwakeningView()") < join.indexOf("Object.assign(s,{mode:'player'"));
});

test("player awakening card is cleared before restoring a saved player session", () => {
  const restore = html.slice(html.indexOf("else if(restore())"));
  assert.ok(restore.indexOf("resetPlayerAwakeningView()") < restore.indexOf("room('join_room',{roomCode:s.code,resumeToken:s.player})"));
});

test("late awakening responses remain guarded against a switched player identity", () => {
  const refresh = html.slice(html.indexOf('const awakeningSessionKey=String(s.code||"")'));
  assert.match(refresh, /s\.mode!==\"player\"\|\|s\.code!==awakeningRequestCode\|\|s\.player!==awakeningRequestPlayer/);
});


test("awakening UI refresh is limited to the active room and player session and rechecks after three seconds", () => {
  const start = html.indexOf('const awakeningSessionKey=String(s.code||"")+":"+String(s.player||"");');
  const end = html.indexOf("syncAvatarPresetOptions(p.screenPreset)", start);
  assert.ok(start >= 0 && end > start);
  const block = html.slice(start, end);
  assert.match(block, /window\.__fixedAwakeningLastKey!==awakeningSessionKey/);
  assert.match(block, /Date\.now\(\)-window\.__fixedAwakeningLastFetch>3000/);
  assert.match(block, /s\.mode==="player"&&s\.code===awakeningRequestCode&&s\.player===awakeningRequestPlayer/);
  assert.match(block, /window\.__fixedAwakeningRequestSeq===awakeningRequestSeq/);
});

test("failed or missing awakening data never leaves a previous player's card visible", () => {
  const start = html.indexOf('const awakeningSessionKey=String(s.code||"")+":"+String(s.player||"");');
  const end = html.indexOf("syncAvatarPresetOptions(p.screenPreset)", start);
  const block = html.slice(start, end);
  assert.match(block, /resetPlayerAwakeningView\(\)/);
  assert.match(block, /else card\.classList\.add\("hidden"\)/);
  assert.match(block, /\$\("playerAwakeningCard"\)\?\.classList\.add\("hidden"\)/);
  assert.match(block, /window\.__fixedAwakeningLastFetch=0/);
});
