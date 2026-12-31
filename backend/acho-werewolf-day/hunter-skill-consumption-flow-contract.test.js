import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(resolve(here, "index.ts"), "utf8");

test("stolen hunter skill is consumed after an ordinary shot or pass", () => {
  const actionStart = source.indexOf('}else if(action==="hunter_shot"||action==="hunter_pass"){');
  const actionEnd = source.indexOf('}else if(action==="submit_last_words"){', actionStart);
  assert.ok(actionStart >= 0 && actionEnd > actionStart);
  const flow = source.slice(actionStart, actionEnd);
  assert.ok(flow.includes('if(hunterSkillSources.useStolenHunterSkill)consumeStolenHunterSkill(e,actor.id);'));
  assert.ok(flow.includes('if(!e.guardianContinuation||e.guardianContinuation.status!=="awaiting_host_rolls")'));
});

test("stolen hunter skill is not consumed before Guardian interception resumes", () => {
  const actionStart = source.indexOf('}else if(action==="hunter_shot"||action==="hunter_pass"){');
  const actionEnd = source.indexOf('}else if(action==="submit_last_words"){', actionStart);
  const flow = source.slice(actionStart, actionEnd);
  const intercept = flow.indexOf('if(prepared.required){');
  const consume = flow.indexOf('consumeStolenHunterSkill(e,actor.id)');
  assert.ok(intercept >= 0 && consume > intercept);
  assert.ok(flow.includes('e.guardianContinuation.status!=="awaiting_host_rolls"'));
});

test("Guardian hunter continuation consumes the stolen skill once before advancing the queue", () => {
  const start = source.indexOf('if(action==="resume_guardian_hunter"){');
  const end = source.indexOf('}else if(action==="resume_guardian_vote"){', start);
  assert.ok(start >= 0 && end > start);
  const flow = source.slice(start, end);
  const consume = flow.indexOf('if(hunterSources.useStolenHunterSkill)consumeStolenHunterSkill(e,hunter.id);');
  const shift = flow.indexOf('e.pendingHunters.shift();');
  assert.ok(consume >= 0 && shift > consume);
});
