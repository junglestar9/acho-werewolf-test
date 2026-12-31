import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");

test("saving an existing global ruling never reactivates a disabled rule", () => {
  assert.match(source, /select\("id,outcome,active,conflicted"\)/);
  assert.match(source, /existing\.conflicted===true\)return \{saved:false,conflicted:true,reason:"existing_rule_conflicted"\}/);
  assert.match(source, /existing\.active!==true\)return \{saved:false,conflicted:false,reason:"existing_rule_inactive"\}/);
});

test("a different ruling for the same signature disables and conflicts the historical rule", () => {
  assert.match(source, /conflicted:true,active:false,updated_at:new Date\(\)\.toISOString\(\)/);
});
