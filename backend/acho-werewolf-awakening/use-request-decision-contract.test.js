import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const migration=readFileSync(new URL("../migrations/20261205_atomic_awakening_use_request_decision.sql",import.meta.url),"utf8");
const host=readFileSync(new URL("./index.ts",import.meta.url),"utf8");
const ui=readFileSync(new URL("../../crossborder-v1/awakening-host.js",import.meta.url),"utf8");
const html=readFileSync(new URL("../../crossborder-v1/index.html",import.meta.url),"utf8");

test("host decision RPC locks room and request, supports idempotent same-decision retry",()=>{
  assert.match(migration,/ww_rooms[\s\S]*for update/i);
  assert.match(migration,/ww_awakening_use_requests[\s\S]*for update/i);
  assert.match(migration,/duplicateDecision',true/);
  assert.match(migration,/AWAKENING_USE_REQUEST_ALREADY_DECIDED/);
  assert.ok(migration.includes("if p_decision = 'approve' then"));
  assert.ok(migration.includes("where id=v_request.match_id and room_id=p_room_id and status='active' for update"));
  assert.ok(migration.includes("where id=v_request.player_id and room_id=p_room_id for update"));
  assert.ok(migration.includes("where id=v_request.awakening_id and room_id=p_room_id"));
  assert.ok(migration.includes("AWAKENING_USES_DEPLETED"));
});
test("approval and rejection never consume uses or claim effect execution",()=>{
  assert.match(migration,/effectApplied',false/);
  assert.match(migration,/usesConsumed',false/);
  assert.doesNotMatch(migration,/update public\.ww_player_awakenings/i);
});
test("host endpoint authenticates first and invokes the atomic decision RPC",()=>{
  const auth=host.indexOf("if(!hostAuth)return out({error:\"invalid_host_token\"},403)");
  const action=host.indexOf('if(action==="decide_use_request")');
  const rpc=host.indexOf('ww_decide_awakening_use_request_atomic',action);
  assert.ok(auth>=0&&action>auth&&rpc>action);
  assert.ok(host.includes('"decide_use_request"'));
  assert.ok(host.includes('message.includes(code)'));
});
test("host UI lists requests, offers approve/reject and explains approval is not execution",()=>{
  assert.match(ui,/list_use_requests/);
  assert.match(ui,/data-aw-use-approve/);
  assert.match(ui,/data-aw-use-reject/);
  assert.match(html,/批准仅代表主持确认申请可进入后续结算/);
  assert.match(ui,/申请已批准，但尚未执行效果或扣除次数/);
});

test("host queue annotates each request with the explicit effect registry capability",()=>{
  assert.match(host,/inspectAwakeningEffect/);
  assert.match(host,/effectCapability:inspectAwakeningEffect/);
  assert.match(ui,/未注册执行器，禁止自动执行/);
  assert.match(ui,/效果执行状态/);
});

test("host must explicitly confirm approval when an effect type has no registered executor",()=>{
  assert.match(ui,/该觉醒效果尚未注册执行器/);
  assert.match(ui,/批准只代表主持认可申请进入后续处理/);
  assert.match(ui,/不会执行效果，也不会扣除次数/);
  assert.match(ui,/if\(decision==="approve"&&!capability\.registered&&!confirm/);
});

test("host decisions append usage and event audit records in the same atomic RPC",()=>{
  const audit=readFileSync(new URL("../migrations/20261205_awakening_use_decision_audit_ledger.sql",import.meta.url),"utf8");
  assert.match(audit,/insert into public\.ww_awakening_usage_logs/i);
  assert.match(audit,/insert into public\.ww_awakening_event_logs/i);
  assert.match(audit,/use_approved/);
  assert.match(audit,/use_rejected/);
  assert.match(audit,/requestRecordId/);
  assert.match(audit,/effectApplied',false/);
  assert.match(audit,/usesConsumed',false/);
  assert.match(audit,/duplicateDecision',true/);
  assert.match(audit,/if v_request\.status in \('approved','rejected'\) then[\s\S]*?return jsonb_build_object/);
  assert.doesNotMatch(audit,/update public\.ww_player_awakenings/i);
});

test("host request history includes decision actor, timestamp and stable request reference",()=>{
  assert.match(host,/decided_by,decided_at/);
  assert.match(ui,/裁定记录：/);
  assert.match(ui,/r\.decided_by/);
  assert.match(ui,/r\.decided_at/);
  assert.match(ui,/r\.request_id/);
});


test("awakening grant endpoint does not bind an assigned skill to the player's profession",()=>{
  const grant=host.slice(host.indexOf('if (action === "grant_awakening")'),host.indexOf('if (action === "revoke_awakening")'));
  assert.doesNotMatch(grant,/ability_not_allowed_for_player_role|allowed_roles\.includes\(String\(player\.role/);
  assert.match(host,/allowed_roles: \[\]/);
});


test("manual awakening settlement consumes one use atomically and is idempotent",()=>{
  const settlement=readFileSync(new URL("../migrations/20261206_atomic_awakening_use_request_settlement.sql",import.meta.url),"utf8");
  assert.match(settlement,/ww_rooms[\s\S]*for update/i);
  assert.match(settlement,/ww_awakening_use_requests[\s\S]*for update/i);
  assert.match(settlement,/v_request\.status='applied'[\s\S]*duplicateSettlement',true/);
  assert.match(settlement,/v_request\.status <> 'approved'/);
  assert.match(settlement,/ww_awakening_matches[\s\S]*status='active' for update/);
  assert.match(settlement,/ww_players[\s\S]*for update/);
  assert.match(settlement,/ww_player_awakenings[\s\S]*for update/);
  assert.match(settlement,/remaining_uses=v_remaining/);
  assert.match(settlement,/status=v_grant_status/);
  assert.match(settlement,/set status='applied'/);
  assert.match(settlement,/resolutionMode','host_confirmed_manual/);
  assert.match(settlement,/usesConsumed',v_uses_consumed/);
  assert.match(settlement,/effectApplied',false/);
  assert.match(settlement,/revoke all on function public\.ww_settle_awakening_use_request_atomic/);
  assert.match(settlement,/grant execute on function public\.ww_settle_awakening_use_request_atomic.*service_role/);
});


test("host endpoint exposes authenticated manual settlement and the UI requires explicit confirmation",()=>{
  assert.match(host,/if\(action==="settle_use_request"\)/);
  assert.match(host,/ww_settle_awakening_use_request_atomic/);
  assert.match(host,/action:"awakening_use_settled"/);
  assert.match(ui,/data-aw-use-settle/);
  assert.match(ui,/确认已处理效果并结算次数/);
  assert.match(ui,/主持人确认手动效果已处理/);
  assert.match(ui,/statuses:\["pending","approved","rejected","applied"\]/);
});

test("unlimited awakening settlement does not claim that a use was consumed",()=>{
  const settlement=readFileSync(new URL("../migrations/20261206_atomic_awakening_use_request_settlement.sql",import.meta.url),"utf8");
  assert.match(settlement,/v_uses_consumed := v_grant\.remaining_uses is not null/);
  assert.match(settlement,/usesConsumed',v_uses_consumed/);
  assert.match(settlement,/host_decision->>'usesConsumed'/);
  assert.doesNotMatch(settlement,/effectApplied',false,'usesConsumed',true/);
});
