import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here=dirname(fileURLToPath(import.meta.url));
const source=readFileSync(resolve(here,"index.ts"),"utf8");

test("day handler imports fixed awakening helpers from the shared host runtime",()=>{
  const runtimePath=resolve(here,"../acho-werewolf-host/runtime.js");
  assert.equal(existsSync(runtimePath),true);
  assert.match(source,/import \{ isSilencedForNight, clearNightSilence, resolveFlameRebirthElimination \} from "\.\.\/acho-werewolf-host\/runtime\.js"/);
  assert.doesNotMatch(source,/from "\.\/awakening-runtime\.js"/);
});
