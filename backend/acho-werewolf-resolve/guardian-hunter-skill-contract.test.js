import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here=dirname(fileURLToPath(import.meta.url));
const source=readFileSync(resolve(here,"index.ts"),"utf8");

test("guardian night continuation uses the shared hunter-skill source resolver",()=>{
  assert.ok(source.includes('const hasHunterSkill=resolveHunterSkillSources(e,player).hasAnyHunterSkill;'));
  assert.ok(source.includes('!pendingHunters.includes(player.seat)'));
  assert.ok(source.includes('item.reason!=="昨夜中毒出局"'));
});

test("normal night resolution also queues stolen hunter skill and avoids duplicate seats",()=>{
  assert.ok(source.includes('const hasHunterSkill=resolveHunterSkillSources(e,p).hasAnyHunterSkill;'));
  assert.ok(source.includes('!pendingHunters.includes(p.seat)'));
});
