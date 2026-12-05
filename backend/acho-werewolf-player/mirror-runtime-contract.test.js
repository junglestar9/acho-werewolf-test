import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./awakening-runtime.js", import.meta.url), "utf8");
const start = source.indexOf("export function copyProfessionSkill(");
const end = source.indexOf("\n}\n", start);
assert.ok(start >= 0 && end > start, "Mirror runtime function must exist");
const mirror = source.slice(start, end + 3);

test("Mirror rejects eliminated targets before consuming the awakening", () => {
  assert.match(mirror, /target\.alive !== false/);
  assert.ok(mirror.indexOf("target.alive !== false") < mirror.indexOf("entry.used = true"));
});

test("Mirror accepts only the same profession-skill fields as the host runtime", () => {
  assert.match(mirror, /new Set\(\["kind", "role", "skillId", "initialResourceState"\]\)/);
  assert.match(mirror, /professionSkill\.kind === "profession_skill"/);
  assert.match(mirror, /hasOnlyProfessionSkillFields/);
  assert.ok(mirror.indexOf("mirror_rejects_non_profession_skill_payload") < mirror.indexOf("entry.used = true"));
});


test("Player Guardian runtime enforces one protected player per guardian per game", () => {
  const start = source.indexOf("export function createGuardianRelation(");
  const end = source.indexOf("\n}\n", start);
  assert.ok(start >= 0 && end > start, "Guardian relation function must exist");
  const guardian = source.slice(start, end + 3);
  assert.match(guardian, /existingGuardianIds = \[\]/);
  assert.match(guardian, /existingGuardianIds\.map\(String\)\.includes\(String\(guardianId\)\)/);
  assert.match(guardian, /guardian_already_protecting_one_player_this_game/);
  assert.ok(guardian.indexOf("guardian_already_protecting_one_player_this_game") < guardian.indexOf('status: "active"'));
});
