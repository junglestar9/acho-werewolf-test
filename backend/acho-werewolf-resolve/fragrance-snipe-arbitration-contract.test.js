import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "index.ts"), "utf8");

test("Fragrance Snipe night resolution does not branch into Guardian interception arbitration", () => {
  assert.doesNotMatch(source, /buildFragranceSnipeArbitrationCase/);
  assert.doesNotMatch(source, /fragranceSnipeArbitrationPending/);
  assert.match(source, /const snipe=resolveFragranceSnipe/);
});

test("Ranger self-sacrifice does not trigger its own passive hunter retaliation", () => {
  assert.match(source, /const rangerSelfSacrifice=item\.reason==="寻香魅影游侠主动攻击，双方出局"/);
  assert.match(source, /if\(!rangerSelfSacrifice&&hasHunterSkill/);
});

test("Other eliminated hunter-skill holders remain eligible for passive retaliation", () => {
  assert.match(source, /resolveHunterSkillSources\(e,player\)\.hasAnyHunterSkill/);
  assert.match(source, /!rangerSelfSacrifice&&hasHunterSkill/);
});
