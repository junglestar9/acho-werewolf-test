import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const player = readFileSync(new URL("./index.ts", import.meta.url), "utf8");

test("fixed awakening player status reflects guardian relation consumption and invalidation", () => {
  const start = player.indexOf('if(action==="get_fixed_awakening")');
  const end = player.indexOf('if(!alive(actor))', start);
  assert.ok(start >= 0 && end > start);
  const block = player.slice(start, end);
  assert.match(block, /entry\.awakeningId==="awakening_05"/);
  assert.match(block, /guardianRelation\?\.status==="consumed"\|\|guardianRelation\?\.used===true/);
  assert.match(block, /guardianRelation\?\.status==="invalidated"/);
  assert.match(block, /const used=entry\.used===true\|\|guardianConsumed/);
  assert.match(block, /const disabled=entry\.disabled===true\|\|guardianInvalidated/);
});

test("guardian relation lookup is scoped to the authenticated player's guardian id", () => {
  const start = player.indexOf('if(action==="get_fixed_awakening")');
  const end = player.indexOf('if(!alive(actor))', start);
  const block = player.slice(start, end);
  assert.match(block, /String\(relation\.guardianId\)===String\(actor\.id\)/);
});
