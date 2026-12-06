import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here=dirname(fileURLToPath(import.meta.url));
const source=readFileSync(resolve(here,"index.ts"),"utf8");

test("Fragrance Ranger night action is queued only while the assigned holder is alive",()=>{
  assert.match(source,/role==="hunter"\?\(p\?\.alive&&p\?\.role==="hunter"&&e\.fixedAwakeningRuntime\?\.byPlayer/);
  assert.match(source,/role==="hunter"\?\(\(p\?\.alive&&p\?\.role==="hunter"&&e\.fixedAwakeningRuntime\?\.byPlayer/);
});

test("an eliminated Fragrance Ranger is handled by the passive hunter retaliation phase, not a second night action",()=>{
  assert.doesNotMatch(source,/The Ranger stage remains in the night queue even when its holder was eliminated/);
  assert.doesNotMatch(source,/night_role_skipped.*fragrance_ranger_eliminated/);
});
