import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const player = readFileSync(new URL("./index.ts", import.meta.url), "utf8");

test("custom awakening requests are blocked while related host arbitration is pending", () => {
  const start = player.indexOf('if(action==="request_custom_awakening_use")');
  const end = player.indexOf('const actorIsWolf=', start);
  assert.ok(start >= 0 && end > start);
  const block = player.slice(start, end);
  assert.match(block, /ww_host_arbitrations/);
  assert.match(block, /\.in\("status",\["pending","confirmed"\]\)/);
  assert.match(block, /\.overlaps\("affected_scopes",\["awakening","identity_changes","victory_checks"\]\)/);
  assert.match(block, /error:"arbitration_pending"/);
  assert.ok(block.indexOf("arbitration_pending") < block.indexOf("ww_submit_awakening_use_request_atomic"));
});

test("awakening request submission remains host-mediated and does not consume uses immediately", () => {
  const start = player.indexOf('if(action==="request_custom_awakening_use")');
  const end = player.indexOf('const actorIsWolf=', start);
  const block = player.slice(start, end);
  assert.match(block, /ww_submit_awakening_use_request_atomic/);
  assert.match(block, /awaitingHost:true,usesConsumed:false,effectApplied:false/);
});

test("request identity is derived from the authenticated player token, never a client-supplied player ID",()=>{
  const auth=player.indexOf('const th=await hash(token),actorRow=');
  const action=player.indexOf('if(action==="request_custom_awakening_use")');
  const rpc=player.indexOf("ww_submit_awakening_use_request_atomic",action);
  assert.ok(auth>=0&&action>auth&&rpc>action);
  const block=player.slice(auth,rpc+220);
  assert.match(block,/eq\(p\.token_hash,th\)/);
  assert.match(block,/(dbps||[]).find\\(\\(p:any\\)=>eq\\(p\\.token_hash,th\\)\\)/);
  assert.match(block,/p_player_id:actorRow\.id/);
  assert.doesNotMatch(block,/p_player_id:b\./);
  assert.match(block,/players\.find\(\(p:any\)=>p\.id===actorRow\.id\)/);
});

test("new awakening requests are rejected for eliminated players, while retries remain tied to the original player record",()=>{
  const migration=readFileSync(new URL("../migrations/20261206_atomic_awakening_request_retry.sql",import.meta.url),"utf8");
  const existing=migration.indexOf("select * into v_existing");
  const duplicate=migration.indexOf("return jsonb_build_object('request',to_jsonb(v_existing),'duplicateRequest',true)",existing);
  const alive=migration.indexOf("if v_player.is_alive is false",duplicate);
  assert.ok(existing>=0&&duplicate>existing&&alive>duplicate);
  assert.match(migration,/where id=p_player_id and room_id=p_room_id for update/);
  assert.match(migration,/v_existing\.awakening_id <> p_awakening_id or v_existing\.match_id <> v_match\.id/);
  assert.match(migration,/AWAKENING_REQUEST_ID_CONFLICT/);
});
