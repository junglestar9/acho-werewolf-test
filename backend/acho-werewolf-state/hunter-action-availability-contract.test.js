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


test("player endpoint writes private state with the atomic RPC player_id key",()=>{
  const playerSource=readFileSync(resolve(here,"../acho-werewolf-player/index.ts"),"utf8");
  assert.ok(playerSource.includes('p_player_updates:[{player_id:actor.id,private_state:privateState}]'));
  assert.ok(!playerSource.includes('p_player_updates:[{id:actor.id,private_state:privateState}]'));
});


test("player state hides a stolen hunter action immediately after its one-time skill is consumed",()=>{
  const stolenStart=source.indexOf('const stolenActive=stolenProfession?.status==="active"&&stolenProfession?.used!==true;');
  const actionStart=source.indexOf('const canHunterShot=');
  assert.ok(stolenStart>=0&&actionStart>stolenStart);
  const actionLine=source.slice(actionStart,source.indexOf(";",actionStart)+1);
  assert.ok(actionLine.includes('(stolenActive&&stolenRole==="hunter")'));
  assert.ok(actionLine.includes('(e.pendingHunters||[])[0]===me.seat'));
  assert.ok(!actionLine.includes('stolenRole==="hunter")&&stolenRole'));
});

test("player hunter action availability is recalculated from the latest engine snapshot",()=>{
  assert.ok(source.includes('const e=r.engine_state||{},acts=Array.isArray(e.actions)?e.actions:[];'));
  assert.ok(source.includes('stolenProfession?.status==="active"&&stolenProfession?.used!==true'));
});

test("eliminated hunter receives the passive retaliation action only when their seat is first in the pending queue",()=>{
  const actionStart=source.indexOf('const canHunterShot=');
  const actionEnd=source.indexOf(';',actionStart);
  const actionLine=source.slice(actionStart,actionEnd+1);
  assert.ok(actionLine.includes('me.is_alive===false'));
  assert.ok(actionLine.includes('r.phase==="hunter"'));
  assert.ok(actionLine.includes('(e.pendingHunters||[])[0]===me.seat'));
  const page=readFileSync(resolve(here,"../../crossborder-v1/index.html"),"utf8");
  assert.ok(page.includes("if(p.phase==='hunter'&&d.canHunterShot)"));
});
