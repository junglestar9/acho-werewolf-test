import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");

test("host wolf chat resolves sender faction from the persisted room engine snapshot", () => {
  assert.match(source, /const sender=\(r\.engine_state\?\.players\|\|\[\]\)\.find\(\(p:any\)=>String\(p\.id\)===String\(m\.player_id\)\)/);
  assert.doesNotMatch(source, /const sender=\(e\.players\|\|\[\]\)\.find/);
});
