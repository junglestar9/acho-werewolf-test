import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here=dirname(fileURLToPath(import.meta.url));
const daySource=readFileSync(resolve(here,"index.ts"),"utf8");
const resolveSource=readFileSync(resolve(here,"../acho-werewolf-resolve/index.ts"),"utf8");
const hostSource=readFileSync(resolve(here,"../acho-werewolf-host/index.ts"),"utf8");
const uiSource=readFileSync(resolve(here,"../../crossborder-v1/index.html"),"utf8");

test("all players with a hunter skill enter the retaliation queue after poison elimination",()=>{
  assert.ok(daySource.includes("if(hunterSkillSources.hasAnyHunterSkill){"));
  assert.ok(daySource.includes("e.pendingHunters.push(p.seat);"));
  assert.ok(resolveSource.includes("if(hasHunterSkill&&true&&!pendingHunters.includes(player.seat))pendingHunters.push(player.seat);"));
  assert.ok(resolveSource.includes("if(!rangerSelfSacrifice&&hasHunterSkill&&true&&!pendingHunters.includes(player.seat))pendingHunters.push(player.seat);"));
  assert.ok(resolveSource.includes("if(!rangerSelfSacrifice&&hasHunterSkill&&true&&!pendingHunters.includes(p.seat))pendingHunters.push(p.seat);"));
});

test("guardian-resumed active Ranger self-sacrifice does not re-enter passive retaliation, while poisoned hunters remain eligible",()=>{
  const start=resolveSource.indexOf('if(action==="resume_guardian_night"){');
  const end=resolveSource.indexOf('if(r.status!=="in_game"||r.phase!=="night")',start);
  assert.ok(start>=0&&end>start);
  const flow=resolveSource.slice(start,end);
  assert.ok(flow.includes('const rangerSelfSacrifice=item.reason==="寻香魅影游侠主动攻击，双方出局";'));
  assert.ok(flow.includes("if(!rangerSelfSacrifice&&hasHunterSkill&&!pendingHunters.includes(player.seat))pendingHunters.push(player.seat);"));
  assert.ok(!flow.includes('item.reason!=="昨夜中毒出局"'));
});

test("obsolete poison-shot toggle is removed from host settings and UI",()=>{
  assert.ok(!hostSource.includes("hunterPoisonShot"));
  assert.ok(!uiSource.includes("hunterPoisonShot"));
  assert.ok(!uiSource.includes("中毒游侠可开枪"));
});
