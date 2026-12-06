import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const host = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const player = readFileSync(new URL("../acho-werewolf-player/index.ts", import.meta.url), "utf8");

function branch(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `missing branch: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `missing branch end: ${end}`);
  return source.slice(from, to);
}

test("opening flow initializes awakening runtime before choices and carries it into game start", () => {
  const begin = branch(host, 'else if(action==="begin_opening_operations"){', '}else if(action==="complete_random_card_draw"){');
  const start = branch(host, '}else if(action==="start_game"){', '}else if(action==="next_night_role"){');

  assert.match(begin, /e\.fixedAwakeningRuntime=createAwakeningRuntime\(/);
  assert.match(begin, /e\.openingOperations=createOpeningOperationState\(/);
  assert.match(start, /ep=Array\.isArray\(e\.players\)\?e\.players:\[\]/);
  assert.doesNotMatch(start, /createAwakeningRuntime\(/);
  assert.match(start, /e\.openingOperations=\{\.\.\.\(e\.openingOperations\|\|\{\}\),status:"closed"/);
  assert.match(start, /e\.status="in_game"/);
});

test("opening settlement applies mirror, guardian and silence to the same runtime preserved at game start", () => {
  const resolve = branch(host, '}else if(action==="resolve_opening_operations"){', '}else if(action==="start_game"){');
  const start = branch(host, '}else if(action==="start_game"){', '}else if(action==="next_night_role"){');

  assert.match(resolve, /e\.fixedAwakeningRuntime=copyProfessionSkill\(/);
  assert.match(resolve, /e\.guardianRelations\.push\(relation\)/);
  assert.match(resolve, /entry\.state=\{\.\.\.\(entry\.state\|\|\{\}\),preGameActivated:true\}/);
  assert.match(start, /ep=Array\.isArray\(e\.players\)\?e\.players:\[\]/);
  assert.match(start, /e\.players=ep/);
});

test("player awakening status is read from the authenticated player's live runtime entry", () => {
  const read = branch(player, 'if(action==="get_fixed_awakening"){', 'if(!alive(actor))');
  assert.match(read, /e\.fixedAwakeningRuntime\?\.byPlayer\?\.\[String\(actor\.id\)\]/);
  assert.match(read, /used:used,disabled,disabledReason/);
  assert.match(read, /guardianRelation/);
});
