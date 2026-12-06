import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here=dirname(fileURLToPath(import.meta.url));
const source=readFileSync(resolve(here,"index.ts"),"utf8");
const start=source.indexOf('if(action==="submit_fragrance_snipe")');
const end=source.indexOf('\n  }',start);
const block=source.slice(start,end);

test("Ranger active self-elimination does not trigger the holder's passive Hunter action",()=>{
  assert.ok(block.includes('actor.alive=false;actor.lastWords=null;'));
  assert.ok(!block.includes('e.pendingHunters.push(actor.seat)'));
  assert.ok(block.includes('const targetHunterSkill=resolveHunterSkillSources(e,target)'));
});

test("Ranger attack target passes through the standard Flame Rebirth elimination check",()=>{
  assert.ok(source.includes('import { resolveFlameRebirthElimination, recordFragranceRebirthElimination } from "../acho-werewolf-host/runtime.js";'));
  assert.ok(block.includes('resolveFlameRebirthElimination(e.fixedAwakeningRuntime,String(target.id),Number(e.round||1))'));
  assert.ok(block.includes('if(targetRebirth.survives)'));
  assert.ok(block.includes('target.alive=false;target.lastWords=null;'));
});

test("a target saved by Flame Rebirth is not persisted as eliminated or queued for Hunter retaliation",()=>{
  assert.ok(block.includes('p_player_updates:targetRebirth.survives?[{player_id:actor.id,is_alive:false}]:[{player_id:actor.id,is_alive:false},{player_id:target.id,is_alive:false}]'));
  const savedBranch=block.slice(block.indexOf('if(targetRebirth.survives)'),block.indexOf('}else{',block.indexOf('if(targetRebirth.survives)')));
  assert.ok(!savedBranch.includes('e.pendingHunters.push'));
});

test("an actually eliminated Fragrance target records the one-time revival lifecycle",()=>{
  assert.ok(block.includes('recordFragranceRebirthElimination(e.fixedAwakeningRuntime,String(target.id),Number(e.round||1))'));
});

test("active attack response reports only players actually eliminated",()=>{
  assert.ok(block.includes('eliminatedPlayerIds:targetRebirth.survives?[actor.id]:[actor.id,target.id]'));
  assert.ok(block.includes('target:{id:target.id,seat:target.seat,survivedByFlameRebirth:targetRebirth.survives}'));
});

test("active attack persists the target alive when Flame Rebirth protects them",()=>{
  assert.ok(block.includes('p_player_updates:targetRebirth.survives?[{player_id:actor.id,is_alive:false}]:[{player_id:actor.id,is_alive:false},{player_id:target.id,is_alive:false}]'));
  assert.ok(block.includes('alive:alive(p)&&p.is_alive!==false'));
});
