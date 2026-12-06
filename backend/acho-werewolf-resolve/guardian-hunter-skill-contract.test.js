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


test("day endpoint uses the player_id key required by atomic player updates",()=>{
  const daySource=readFileSync(resolve(here,"../acho-werewolf-day/index.ts"),"utf8");
  assert.ok(daySource.includes('updates.push({player_id:p.id,is_alive:false})'));
  assert.ok(daySource.includes('updates.push({player_id:target.id,is_alive:false})'));
  assert.ok(daySource.includes('updates.push({player_id:actor.id,private_state:'));
  assert.ok(!daySource.includes('updates.push({id:p.id,is_alive:false})'));
  assert.ok(!daySource.includes('updates.push({id:target.id,is_alive:false})'));
  assert.ok(!daySource.includes('updates.push({id:actor.id,private_state:'));
});

test("Fragrance Ranger active shot is cancelled when the holder is already in the night death batch, preserving passive hunter retaliation",()=>{
  assert.match(source,/holderAlreadyEliminated=deaths\.some\(\(item:any\)=>String\(item\.id\)===String\(playerId\)\)/);
  assert.match(source,/snipeStatus:"holder_eliminated"/);
  assert.match(source,/snipeTargetPlayerId:null,snipeSubmitted:false/);
  assert.match(source,/return !!holder&&!holderAlreadyEliminated&&alive\(holder\)/);
  assert.match(source,/resolveHunterSkillSources\(e,p\)\.hasAnyHunterSkill/);
});


test("Fragrance Ranger active attack eliminates both holder and target without a second passive shot",()=>{
  assert.match(source,/deaths\.push\(\{id:holderId,reason:"寻香魅影游侠主动攻击，双方出局"\}\)/);
  assert.match(source,/deaths\.push\(\{id:snipe\.targetPlayerId,reason:"被寻香魅影游侠攻击带走"\}\)/);
  assert.match(source,/rangerSelfSacrifice=item\.reason==="寻香魅影游侠主动攻击，双方出局"/);
  assert.match(source,/rangerSelfSacrifice=d\.reason==="寻香魅影游侠主动攻击，双方出局"/);
});
