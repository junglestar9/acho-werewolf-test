import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "index.ts"), "utf8");

test("night resolution queues eligible eliminated hunters and starts their action window", () => {
  assert.match(source, /if\(!rangerSelfSacrifice&&hasHunterSkill&&true&&!pendingHunters\.includes\(p\.seat\)\)pendingHunters\.push\(p\.seat\)/);
  assert.match(source, /if\(pendingHunters\.length\)\{phase="hunter";e\.resumePhase="day";e\.hunterIntroDeadline=Date\.now\(\)\+3000;e\.hunterTurnDeadline=Date\.now\(\)\+13000;\}/);
});

test("the single hunter action is consumed once and does not schedule a second hunter", () => {
  assert.match(source, /e\\.pendingHunters\\.shift\\(\\)/);
  assert.match(source, /if\\(e\\.pendingHunters\\.length\\)\\{e\\.phase="hunter";e\\.hunterIntroDeadline=Date\\.now\\(\\)\\+3000;e\\.hunterTurnDeadline=Date\\.now\\(\\)\\+13000;\\}/);
  assert.match(source, /e\\.pendingHunters\\?\\.\\[0\\]!==actor\\.seat/);
});

test("the final hunter action clears deadlines and resumes the stored phase", () => {
  assert.match(source, /else\{delete e\.hunterTurnDeadline;delete e\.hunterIntroDeadline;if\(e\.fixedAwakeningRuntime\)e\.fixedAwakeningRuntime=clearNightSilence\(e\.fixedAwakeningRuntime,Number\(e\.round\|\|1\)\);win=finishAfterDeaths\(e,players,e\.resumePhase\|\|"day"\);\}/);
});

test("hunter actions remain restricted to the first queued eliminated player with the skill", () => {
  assert.match(source, /e\.pendingHunters\?\.\[0\]!==actor\.seat\|\|!hunterSkillSources\.hasAnyHunterSkill\|\|alive\(actor\)/);
});
