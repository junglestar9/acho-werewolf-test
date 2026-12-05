import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const endpoint=readFileSync(new URL("./index.ts",import.meta.url),"utf8");

test("effect-card submission checks pending related arbitration before queue RPC",()=>{
  const action=endpoint.indexOf('if (action === "submit_card")');
  const lock=endpoint.indexOf('from("ww_host_arbitrations")',action);
  const rpc=endpoint.indexOf('ww_submit_effect_card',action);
  assert.ok(action>=0 && lock>action && rpc>lock);
  const block=endpoint.slice(action,rpc);
  assert.match(block,/affected_scopes/);
  assert.match(block,/identity_changes/);
  assert.match(block,/awakening/);
  assert.match(block,/involved_player_ids/);
  assert.match(block,/actorPlayerId/);
  assert.match(block,/arbitration_pending/);
});

test("effect-card arbitration lock is scoped to involved players or room-wide events",()=>{
  const action=endpoint.indexOf('if (action === "submit_card")');
  const rpc=endpoint.indexOf('ww_submit_effect_card',action);
  const block=endpoint.slice(action,rpc);
  assert.match(block,/!pendingIds\.length/);
  assert.match(block,/pendingIds\.some/);
  assert.match(block,/involvedNow\.has/);
});
