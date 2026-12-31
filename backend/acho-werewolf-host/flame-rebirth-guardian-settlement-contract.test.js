import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const host = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const resolveNight = readFileSync(new URL("../acho-werewolf-resolve/index.ts", import.meta.url), "utf8");
const day = readFileSync(new URL("../acho-werewolf-day/index.ts", import.meta.url), "utf8");
const runtime = readFileSync(new URL("./runtime.js", import.meta.url), "utf8");

function branch(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `missing branch: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `missing branch end: ${end}`);
  return source.slice(from, to);
}

test("night guardian pause snapshots earlier Flame Rebirth triggers and already-applied deaths", () => {
  const flow = resolveNight.slice(resolveNight.indexOf("if(Array.isArray(e.guardianRelations)&&e.fixedAwakeningRuntime)"));
  assert.match(flow, /resolveFlameRebirthElimination\(e\.fixedAwakeningRuntime/);
  assert.match(flow, /priorTriggers\.push\(/);
  assert.match(flow, /priorEliminations\.push\(/);
  assert.match(flow, /engineState:e/);
  assert.match(flow, /snapshot\.appliedEliminations=priorEliminations/);
  assert.match(flow, /snapshot\.awakeningTriggers=priorTriggers/);
});

test("guardian continuation carries the exact awakening runtime and accumulates Flame Rebirth outcomes", () => {
  const resume = branch(host, 'if(action==="submit_guardian_rolls"){', '}else if(action==="list_arbitrations"){');
  const queue = branch(runtime, "export function settleGuardianInterceptionQueueStep(", "export function applyGuardianInterceptionToPlayers(");
  assert.match(resume, /e\.fixedAwakeningRuntime=resumed\.snapshot\.engineState\.fixedAwakeningRuntime/);
  assert.match(queue, /resolveFlameRebirthElimination\(/);
  assert.match(queue, /awakeningTriggers\.push\(/);
  assert.match(runtime, /awakeningTriggers:\s*\[\s*\.\.\.clone\(snapshot\.awakeningTriggers\s*\|\|\s*\[\]\)/);
});

test("day guardian vote resume restores the settled snapshot without re-running elimination effects", () => {
  const resume = branch(day, 'if(action==="resume_guardian_vote"){', '}else if(action==="speech_timeout"){');
  assert.match(resume, /snapshot\.engineState\.fixedAwakeningRuntime/);
  assert.match(resume, /snapshot\.appliedEliminations/);
  assert.match(resume, /snapshot\.awakeningTriggers/);
  assert.doesNotMatch(resume, /resolveFlameRebirthElimination\(/);
  assert.match(resume, /finishAfterDeaths\(e,e\.players,"day"\)/);
});

test("Flame Rebirth extra-round expiry routes through the normal death and guardian settlement gates", () => {
  const finish = branch(day, "function finishAfterDeaths(", "Deno.serve(async req=>");
  assert.match(finish, /completeFlameRebirthRound\(/);
  assert.match(finish, /die\(e,player,"烈焰重生额外回合结束，玩家出局"\)/);
  assert.match(finish, /pendingPlayerUpdates\.push\(\{player_id:player\.id,is_alive:false\}\)/);
  assert.match(finish, /expireFlameRebirthAtGameEnd\(/);
});
