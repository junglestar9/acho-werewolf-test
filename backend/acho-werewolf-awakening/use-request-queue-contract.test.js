import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration=readFileSync(new URL("../migrations/20261205_atomic_awakening_use_request_queue.sql",import.meta.url),"utf8");
const player=readFileSync(new URL("../acho-werewolf-player/index.ts",import.meta.url),"utf8");
const host=readFileSync(new URL("../acho-werewolf-awakening/index.ts",import.meta.url),"utf8");

test("atomic request queue locks room, player, active match and owned grant",()=>{
  for(const token of ["for update","status='active'","player_id=p_player_id","match_id=v_match.id","unique(room_id, player_id, request_id)"])
    assert.ok(migration.toLowerCase().includes(token.toLowerCase()),"missing "+token);
});

test("request submission is idempotent and does not consume a use",()=>{
  assert.match(migration,/if found then\s+if v_existing\.awakening_id <> p_awakening_id then raise exception 'AWAKENING_REQUEST_ID_CONFLICT'; end if;\s+return jsonb_build_object\('request',to_jsonb\(v_existing\),'duplicateRequest',true\)/s);
  assert.match(migration,/values\s*\([\s\S]*?'use_requested'[\s\S]*?'pending'/);
  assert.doesNotMatch(migration,/update public\.ww_player_awakenings[\s\S]*?remaining_uses\s*=\s*remaining_uses\s*-\s*1/i);
});

test("player endpoint exposes authenticated custom awakening request flow without consuming uses",()=>{
  assert.match(player,/action==="get_custom_awakening_grants"/);
  assert.match(player,/action==="submit_awakening_use_request"/);
  assert.match(player,/ww_submit_awakening_use_request_atomic/);
  assert.match(player,/effectApplied:false,usesConsumed:false/);
  assert.match(player,/get_fixed_awakening/);
 });

test("host endpoint lists pending request queue with private player metadata",()=>{
  assert.match(host,/action==="list_use_requests"/);
  assert.match(host,/ww_awakening_use_requests/);
  assert.match(host,/ability_snapshot,request_payload,game_phase,status/);
});


test("awakening request queue does not restrict the player's profession identity",()=>{
  assert.doesNotMatch(migration,/allowed_roles|AWAKENING_ROLE_NOT_ALLOWED|v_player\.role/);
});
