import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here=dirname(fileURLToPath(import.meta.url));
const runtime=readFileSync(resolve(here,"runtime.js"),"utf8");
const host=readFileSync(resolve(here,"../acho-werewolf-host/index.ts"),"utf8");
const player=readFileSync(resolve(here,"../acho-werewolf-player/index.ts"),"utf8");
const ui=readFileSync(resolve(here,"../../crossborder-v1/index.html"),"utf8");

test("awakening assignments are validated and created from host-provided fixed assignments",()=>{
  assert.match(runtime,/Validate host assignments/);
  assert.match(runtime,/invalid_awakening_assignments/);
  assert.match(runtime,/player_has_multiple_awakenings/);
  assert.match(runtime,/awakening_already_assigned/);
  assert.match(host,/createAwakeningRuntime\(Array\.isArray\(e\.fixedAwakeningAssignments\)/);
});

test("player awakening actions are resolved from the player's assigned awakening entry",()=>{
  assert.match(player,/fixedAwakeningRuntime\?\.byPlayer\?\.\[String\(actor\.id\)\]/);
  assert.match(player,/entry\.awakeningId/);
  assert.match(ui,/fixedAwakeningRuntime\?\.byPlayer/);
});

test("player custom awakening applications and host request-approval workflow are absent",()=>{
  for(const source of [host,player,ui]){
    assert.doesNotMatch(source,/submit_use_request|list_use_requests|decide_use_request|settle_use_request/);
    assert.doesNotMatch(source,/玩家自定义觉醒申请|玩家申请新增觉醒/);
  }
});
