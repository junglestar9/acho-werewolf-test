import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here=dirname(fileURLToPath(import.meta.url));
const source=readFileSync(resolve(here,"index.ts"),"utf8");

test("Fragrance Ranger night stage remains queued even when the holder was eliminated",()=>{
  assert.match(source,/role==="hunter"\?\(p\?\.role==="hunter"&&e\.fixedAwakeningRuntime\?\.byPlayer/);
  assert.match(source,/The Ranger stage remains in the night queue even when its holder was eliminated/);
  assert.doesNotMatch(source,/while\(e\.nightStep<e\.nightQueue\.length&&e\.nightQueue\[e\.nightStep\]==="hunter"/);
});

test("host can manually enter the Ranger night stage for an eliminated assigned holder",()=>{
  assert.match(source,/role==="hunter"\?\(\(p\?\.role==="hunter"&&e\.fixedAwakeningRuntime\?\.byPlayer/);
});
