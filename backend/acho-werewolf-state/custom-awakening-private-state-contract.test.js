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
test("player page keeps fixed awakening, custom request and opening operation panels separate",()=>{
  assert.match(html,/id="playerAwakeningCard"/);
  assert.match(html,/playerAwakeningName/);
  assert.match(html,/id="playerCustomAwakening"/);
  assert.match(html,/id="playerCustomAwakeningList"/);
  assert.match(html,/submit_awakening_use_request/);
  assert.match(html,/get_fixed_awakening/);
  assert.match(html,/get_opening_operations/);
  assert.match(html,/submit_opening_operation/);
  assert.doesNotMatch(html,/acho_aw_use_request_v1:/);
  assert.match(html,/refreshMyEffectCards/);
 });
test("player awakening grants are queried by authenticated player and active match only",()=>{
  const grantQuery=state.slice(state.indexOf('from("ww_player_awakenings")'),state.indexOf("const myAwakenings"));
  assert.match(grantQuery,/\.eq\("room_id",r\.id\)\.eq\("player_id",me\.id\)\.eq\("match_id",activeAwakeningMatch\.id\)/);
  assert.match(player,/action==="submit_awakening_use_request"/);
  assert.match(player,/ww_submit_awakening_use_request_atomic/);
});

test("player state authenticates by the submitted token and reads only that player's database row",()=>{
  assert.match(state,/\.eq\("room_id",r\.id\)\.eq\("token_hash",th\)\.maybeSingle\(\)/);
  assert.match(state,/me:\{id:me\.id,seat:me\.seat,name:me\.display_name,alive:me\.is_alive,online:me\.is_online,avatar:me\.private_state\?\.avatar/);
});

test("public player roster contains no roles, factions, or private state",()=>{
  assert.match(state,/const playerRoster=\(e\.players\|\|\[\]\)\.map\(\(p:any\)=>\(\{id:p\.id,seat:p\.seat,name:p\.name,alive:p\.alive!==false\}\)\)/);
  const rosterStart=state.indexOf("const playerRoster=");
  const rosterEnd=state.indexOf("return out(",rosterStart);
  const rosterBlock=state.slice(rosterStart,rosterEnd);
  assert.doesNotMatch(rosterBlock,/role:|faction:|privateState|token_hash/);
});

test("wolf chat and team voting details are restricted to living wolf-faction members",()=>{
  assert.match(state,/const canWolfChat=r\.status==="in_game"&&meIsWolf&&me\.is_alive!==false/);
  assert.match(state,/if\(canWolfChat\)\{[\s\S]*?from\("ww_wolf_chat"\)/);
  assert.match(state,/const wolfTeamVotes=meIsWolf&&me\.is_alive!==false/);
});

test("seer and witch histories are filtered to actions performed by the authenticated player",()=>{
  assert.match(state,/allSeerActions\.filter\(\(a:any\)=>a\.playerId===me\.id\)/);
  assert.match(state,/allWitchActions\.filter\(\(a:any\)=>a\.playerId===me\.id\)/);
});
