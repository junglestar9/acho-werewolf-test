import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here=dirname(fileURLToPath(import.meta.url));
const source=readFileSync(resolve(here,"index.ts"),"utf8");

test("player state hides native hunter action when native skill is disabled or frozen",()=>{
  assert.ok(source.includes('const nativeHunterSkillAvailable=role==="hunter"&&nativeSkillState.nativeSkillDisabled!==true&&nativeSkillState.frozenUntilRoundEnd!==true;'));
  assert.ok(source.includes('(nativeHunterSkillAvailable||copiedRole==="hunter"||(stolenActive&&stolenRole==="hunter"))'));
});
