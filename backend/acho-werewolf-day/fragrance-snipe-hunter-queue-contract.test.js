import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "index.ts"), "utf8");

test("day eliminations add an eligible hunter only once to the pending action list", () => {
  const dieStart = source.indexOf("function die(");
  const dieEnd = source.indexOf("\nfunction pauseVoteForGuardian", dieStart);
  const dieBody = source.slice(dieStart, dieEnd);
  assert.match(dieBody, /resolveHunterSkillSources\(e,p\)/);
  assert.match(dieBody, /e\.pendingHunters=Array\.isArray\(e\.pendingHunters\)\?e\.pendingHunters:\[\]/);
  assert.match(dieBody, /if\(!e\.pendingHunters\.includes\(p\.seat\)\)e\.pendingHunters\.push\(p\.seat\)/);
});

test("the hunter action is restricted to the single queued eliminated player", () => {
  assert.match(source, /e\.pendingHunters\?\.\[0\]!==actor\.seat\|\|!hunterSkillSources\.hasAnyHunterSkill\|\|alive\(actor\)/);
});

test("completing the hunter action removes its queue entry", () => {
  assert.match(source, /e\.pendingHunters\.shift\(\)/);
});

test("after the hunter action, the flow resumes instead of waiting for another player", () => {
  assert.match(source, /win=finishAfterDeaths\(e,players,e\.resumePhase\|\|"day"\)/);
});

test("hunter retaliation rejects targets marked eliminated in either alive field", () => {
  assert.match(source, /players\.find\(\(p:any\)=>alive\(p\)&&p\.is_alive!==false&&p\.seat===seat\)/);
});

test("both Hunter shot and pass share automatic phase resumption after consuming the queue", () => {
  const actionStart = source.indexOf('}else if(action==="hunter_shot"||action==="hunter_pass")');
  const actionEnd = source.indexOf('}else if(action==="submit_last_words")', actionStart);
  const actionBody = source.slice(actionStart, actionEnd);
  const shiftAt = actionBody.indexOf("e.pendingHunters.shift()");
  const resumeAt = actionBody.indexOf('win=finishAfterDeaths(e,players,e.resumePhase||"day")');
  assert.ok(actionStart >= 0 && actionEnd > actionStart);
  assert.ok(shiftAt >= 0 && resumeAt > shiftAt);
  assert.match(actionBody, /if\(action==="hunter_shot"\)/);
  assert.match(actionBody, /else\{/);
  assert.match(actionBody, /action:"pass"/);
  assert.match(actionBody, /action:"shot"/);
});

test("the original phase is retained while the Hunter action is pending", () => {
  const finishStart = source.indexOf("function finishAfterDeaths(");
  const finishEnd = source.indexOf("\n}", finishStart);
  const finishBody = source.slice(finishStart, finishEnd);
  assert.match(finishBody, /if\(e\.pendingHunters\.length\)\{e\.resumePhase=resume;e\.phase="hunter"/);
  assert.match(finishBody, /e\.phase=resume/);
});

test("the player page automatically submits Hunter pass when the action countdown reaches zero", () => {
  const playerPage = readFileSync(join(here, "../../crossborder-v1/index.html"), "utf8");
  const hunterTimerAt = playerPage.indexOf("window.__hunterTimeoutSent");
  const autoPassAt = playerPage.indexOf("action:'hunter_pass'", hunterTimerAt);
  assert.ok(hunterTimerAt >= 0);
  assert.ok(autoPassAt > hunterTimerAt);
  assert.match(playerPage.slice(hunterTimerAt, autoPassAt + 80), /left===0/);
  assert.match(playerPage.slice(hunterTimerAt, autoPassAt + 120), /refresh\(\)/);
});

test("server accepts automatic Hunter pass after the deadline and continues the flow", () => {
  const actionStart = source.indexOf('}else if(action==="hunter_shot"||action==="hunter_pass")');
  const actionEnd = source.indexOf('}else if(action==="submit_last_words")', actionStart);
  const actionBody = source.slice(actionStart, actionEnd);
  assert.match(actionBody, /Date\.now\(\)>=Number\(e\.hunterTurnDeadline\|\|0\)&&action==="hunter_shot"/);
  assert.doesNotMatch(actionBody, /hunter_turn_expired.*hunter_pass/);
  assert.match(actionBody, /action:"pass"/);
  assert.match(actionBody, /win=finishAfterDeaths\(e,players,e\.resumePhase\|\|"day"\)/);
});
