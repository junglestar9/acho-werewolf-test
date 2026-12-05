import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const state=readFileSync(new URL("./index.ts",import.meta.url),"utf8");
const html=readFileSync(new URL("../../crossborder-v1/index.html",import.meta.url),"utf8");
const player=readFileSync(new URL("../acho-werewolf-player/index.ts",import.meta.url),"utf8");

test("state endpoint returns only the authenticated player's own active-match awakening requests",()=>{
  const query=state.indexOf('from("ww_awakening_use_requests")');
  assert.ok(query>0);
  const block=state.slice(query,query+900);
  assert.match(block,/\.eq\("room_id",r\.id\)/);
  assert.match(block,/\.eq\("player_id",me\.id\)/);
  assert.match(block,/\.eq\("match_id",activeAwakeningMatch\.id\)/);
  assert.match(block,/\.limit\(30\)/);
  assert.match(state,/myAwakenings,myAwakeningUseRequests/);
});
test("player interface only offers own active grants and displays request state",()=>{
  assert.match(html,/id="playerCustomAwakenings"/);
  assert.match(html,/data-aw-use-submit/);
  assert.match(html,/申请已提交，等待主持人审核/);
  assert.match(html,/remainingUses/);
  assert.match(html,/myAwakeningUseRequests/);
});
test("player request action binds authenticated actor and uses atomic queue RPC",()=>{
  const action=player.indexOf('if(action==="request_custom_awakening_use")');
  assert.ok(action>0);
  const block=player.slice(action,action+2800);
  assert.match(block,/p_player_id:actorRow\.id/);
  assert.match(block,/ww_submit_awakening_use_request_atomic/);
  assert.match(block,/usesConsumed:false,effectApplied:false/);
});

test("player request retries reuse a session-persisted idempotency key until confirmed",()=>{
  assert.match(html,/acho_aw_use_request_v1:/);
  assert.match(html,/sessionStorage\.getItem\(retryKey\)/);
  assert.match(html,/sessionStorage\.setItem\(retryKey,JSON\.stringify\(retryRecord\)\)/);
  assert.match(html,/sessionStorage\.removeItem\(retryKey\)/);
});

test("player state refresh exposes settlement status and refreshed remaining uses without leaking other players",()=>{
  const query=state.indexOf('from("ww_awakening_use_requests")');
  const block=state.slice(query,query+900);
  assert.match(block,/status,created_at,host_decision,decided_by,decided_at/);
  assert.match(block,/\.order\("created_at",\{ascending:false\}\)/);
  assert.match(state,/remaining_uses,status,visibility/);
  assert.match(html,/approved:"主持人已批准，等待效果结算"/);
  assert.match(html,/applied:/);
  assert.match(html,/latest\.status/);
  assert.match(html,/remainingUses/);
  assert.match(html,/setInterval\(\(\)=>\{pollTick\+\+;[\s\S]*refresh\(\)\},250\)/);
});


test("player state retains exhausted, revoked, and expired awakening grants for display",()=>{
  assert.match(state,/\.in\("status",\["pending","active","depleted","revoked","expired"\]\)/);
  assert.match(html,/depleted:"次数已耗尽"/);
  assert.match(html,/revoked:"已撤销"/);
  assert.match(html,/expired:"已过期"/);
  assert.match(html,/你已出局，不能再提交觉醒申请/);
});


test("player awakening retry key is cleared only after a matching terminal decision",()=>{
  const start=html.indexOf("// A confirmed terminal result closes the ambiguous retry window.");
  const end=html.indexOf("const requestByGrant=",start);
  const block=html.slice(start,end);
  assert.match(block,/\["rejected","applied","cancelled"\]/);
  assert.match(block,/savedId===String\(x\.request_id\|\|""\)/);
  assert.match(block,/sessionStorage\.removeItem\(retryKey\)/);
});

test("player awakening history keeps the newest request per grant and refreshes it from server state",()=>{
  const query=state.slice(state.indexOf('from("ww_awakening_use_requests")'),state.indexOf('const playerRoster=',state.indexOf('from("ww_awakening_use_requests")')));
  assert.match(query,/\.order\("created_at",\{ascending:false\}\)/);
  assert.match(query,/\.limit\(30\)/);
  const statusStart=html.indexOf("const requestStatusLabel=");
  const mapStart=html.indexOf("const requestByGrant=new Map()",statusStart);
  const mapEnd=html.indexOf("const visibleGrants=",mapStart);
  const mapBlock=html.slice(mapStart,mapEnd);
  assert.match(mapBlock,/requests\.forEach\(x=>\{if\(!requestByGrant\.has\(String\(x\.awakening_id\)\)\)requestByGrant\.set\(String\(x\.awakening_id\),x\)\}\)/);
  assert.match(html,/setInterval\(\(\)=>\{pollTick\+\+;if\(document\.visibilityState==='visible'&&\(window\.__hostSpeechFastPoll\|\|pollTick%4===0\)\)refresh\(\)\},250\)/);
  assert.match(html,/if\(refreshQueued\)[\s\S]*refresh\(\)\}\}\}/);
});
