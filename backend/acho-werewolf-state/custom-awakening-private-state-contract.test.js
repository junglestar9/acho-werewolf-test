import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const state=readFileSync(new URL("./index.ts",import.meta.url),"utf8");
const html=readFileSync(new URL("../../crossborder-v1/index.html",import.meta.url),"utf8");
const player=readFileSync(new URL("../acho-werewolf-player/index.ts",import.meta.url),"utf8");
test("player state returns only the authenticated player's own active-match awakening snapshots",()=>{
  assert.match(state,/ww_awakening_matches[\s\S]*?eq\("status","active"\)/);
  assert.match(state,/ww_player_awakenings[\s\S]*?eq\("room_id",r\.id\)\.eq\("player_id",me\.id\)\.eq\("match_id",activeAwakeningMatch\.id\)/);
  assert.match(state,/const myAwakenings/);
  assert.match(state,/privateState,myAwakenings/);
  assert.doesNotMatch(state,/ww_awakening_use_requests|myAwakeningUseRequests/);
});
test("player page keeps fixed awakening display and opening operations without custom requests",()=>{
  assert.match(html,/id="playerAwakeningCard"/);
  assert.match(html,/playerAwakeningName/);
  assert.match(html,/get_fixed_awakening/);
  assert.match(html,/get_opening_operations/);
  assert.match(html,/submit_opening_operation/);
  assert.doesNotMatch(html,/playerCustomAwakenings|playerCustomAwakeningList|request_custom_awakening_use|myAwakeningUseRequests|acho_aw_use_request_v1:/);
  assert.match(html,/refreshMyEffectCards/);
});
test("player awakening grants are queried by authenticated player and active match only",()=>{
  const grantQuery=state.slice(state.indexOf('from("ww_player_awakenings")'),state.indexOf("const myAwakenings"));
  assert.match(grantQuery,/\.eq\("room_id",r\.id\)\.eq\("player_id",me\.id\)\.eq\("match_id",activeAwakeningMatch\.id\)/);
  assert.doesNotMatch(player,/request_custom_awakening_use|ww_submit_awakening_use_request_atomic/);
});
