import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here=dirname(fileURLToPath(import.meta.url));
const resolveSource=readFileSync(resolve(here,"index.ts"),"utf8");
const playerSource=readFileSync(resolve(here,"../acho-werewolf-player/index.ts"),"utf8");
const stateSource=readFileSync(resolve(here,"../acho-werewolf-state/index.ts"),"utf8");
const hostPage=readFileSync(resolve(here,"../../crossborder-v1/index.html"),"utf8");

test("Ranger active attack queues the Ranger passive action and any eligible target retaliation",()=>{
  const start=playerSource.indexOf('if(action==="submit_fragrance_snipe")');
  const end=playerSource.indexOf('\n  }',start);
  const block=playerSource.slice(start,end);
  assert.ok(block.includes('e.nightComplete=true'));
  assert.ok(block.includes('if(!e.pendingHunters.includes(actor.seat))e.pendingHunters.push(actor.seat)'));
  assert.ok(block.includes('const targetHunterSkill=resolveHunterSkillSources(e,target)'));
  assert.ok(block.includes('if(targetHunterSkill.hasAnyHunterSkill&&!e.pendingHunters.includes(target.seat))e.pendingHunters.push(target.seat)'));
});

test("night resolution preserves the queued Hunter and enters the passive retaliation phase",()=>{
  assert.ok(resolveSource.includes('const pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];'));
  assert.ok(resolveSource.includes('e.pendingHunters=pendingHunters;'));
  assert.ok(resolveSource.includes('if(pendingHunters.length){phase="hunter";e.resumePhase="day";'));
  assert.ok(resolveSource.includes('pendingHunterSeat:pendingHunters[0]||null'));
});

test("queued eliminated Hunter is granted the private action and player UI renders it",()=>{
  assert.ok(stateSource.includes('me.is_alive===false&&r.phase==="hunter"&&(e.pendingHunters||[])[0]===me.seat'));
  assert.ok(hostPage.includes("if(p.phase==='hunter'&&d.canHunterShot)"));
  assert.ok(hostPage.includes("action:'hunter_shot'"));
  assert.ok(hostPage.includes("action:'hunter_pass'"));
});
