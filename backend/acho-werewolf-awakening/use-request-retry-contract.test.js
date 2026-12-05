import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const retryMigration=readFileSync(new URL("../migrations/20261206_atomic_awakening_request_retry.sql",import.meta.url),"utf8");

test("same request retry is resolved before the grant's depleted or inactive state is checked",()=>{
  const existing=retryMigration.indexOf("select * into v_existing");
  const duplicate=retryMigration.indexOf("if found then",existing);
  const grant=retryMigration.indexOf("select * into v_grant");
  const depleted=retryMigration.indexOf("AWAKENING_USES_DEPLETED");
  assert.ok(existing>=0&&duplicate>existing&&grant>duplicate&&depleted>grant,
    "durable duplicate lookup must precede current grant eligibility checks");
  assert.match(retryMigration,/v_existing\.awakening_id <> p_awakening_id or v_existing\.match_id <> v_match\.id/);
  assert.match(retryMigration,/duplicateRequest',true/);
});

test("duplicate retry returns the original record without inserting another request or audit entry",()=>{
  const existing=retryMigration.indexOf("if found then");
  const duplicateReturn=retryMigration.indexOf("return jsonb_build_object('request',to_jsonb(v_existing),'duplicateRequest',true);",existing);
  const duplicateBlock=retryMigration.slice(existing,duplicateReturn+"return jsonb_build_object('request',to_jsonb(v_existing),'duplicateRequest',true);".length);
  assert.match(duplicateBlock,/return jsonb_build_object\('request',to_jsonb\(v_existing\),'duplicateRequest',true\)/);
  assert.doesNotMatch(duplicateBlock,/insert into public\.ww_awakening_(use_requests|usage_logs|event_logs)/i);
});

test("request retry migration preserves service-role-only RPC access",()=>{
  assert.match(retryMigration,/revoke all on function public\.ww_submit_awakening_use_request_atomic/);
  assert.match(retryMigration,/grant execute on function public\.ww_submit_awakening_use_request_atomic.*service_role/);
});

test("same-decision and same-settlement retries do not append duplicate host action logs",()=>{
  const host=readFileSync(new URL("./index.ts",import.meta.url),"utf8");
  const decision=host.slice(host.indexOf('if(action==="decide_use_request")'),host.indexOf('if(action==="settle_use_request")'));
  const settlement=host.slice(host.indexOf('if(action==="settle_use_request")'),host.indexOf('if(action==="list_use_requests")'));
  assert.match(decision,/if\(decisionResult\?\.duplicateDecision!==true\)/);
  assert.match(settlement,/if\(settlement\?\.duplicateSettlement!==true\)/);
  assert.match(decision,/ww_host_action_logs/);
  assert.match(settlement,/ww_host_action_logs/);
});

test("player retry preserves the original payload together with its request ID after an ambiguous failure",()=>{
  const playerUi=readFileSync(new URL("../../crossborder-v1/index.html",import.meta.url),"utf8");
  const submit=playerUi.slice(playerUi.indexOf('const retryKey="acho_aw_use_request_v1:"'),playerUi.indexOf('if(d.role!==\'wolf\'||d.roleName!==\'夜枭\')',playerUi.indexOf('const retryKey="acho_aw_use_request_v1:"')));
  assert.match(submit,/JSON\.parse\(saved\)/);
  assert.match(submit,/retryRecord=parsed/);
  assert.match(submit,/description=retryRecord\.description/);
  assert.match(submit,/requestId:retryRecord\.requestId/);
  assert.match(submit,/sessionStorage\.setItem\(retryKey,JSON\.stringify\(retryRecord\)\)/);
  assert.match(submit,/再次重试会沿用原申请内容和编号/);
});

test("confirmed terminal awakening request clears only its matching stale retry key",()=>{
  const playerUi=readFileSync(new URL("../../crossborder-v1/index.html",import.meta.url),"utf8");
  const statusStart=playerUi.indexOf("const requestStatusLabel=");
  const start=playerUi.indexOf("requests.forEach(x=>{",statusStart);
  const end=playerUi.indexOf("const requestByGrant=",start);
  const block=playerUi.slice(start,end);
  assert.match(block,/\["rejected","applied","cancelled"\]/);
  assert.match(block,/savedId===String\(x\.request_id\|\|""\)/);
  assert.match(block,/sessionStorage\.removeItem\(retryKey\)/);
  assert.doesNotMatch(block,/sessionStorage\.clear\(/);
});

test("pending and approved awakening requests remain locked until terminal confirmation",()=>{
  const playerUi=readFileSync(new URL("../../crossborder-v1/index.html",import.meta.url),"utf8");
  assert.match(playerUi,/\["pending","approved"\]/);
  assert.match(playerUi,/\["rejected","applied","cancelled"\]/);
});

test("host serializes approve/reject/settlement actions per request and reconciles uncertain responses",()=>{
  const hostUi=readFileSync(new URL("../../crossborder-v1/awakening-host.js",import.meta.url),"utf8");
  assert.match(hostUi,/const useRequestActionBusy = new Set\(\)/);
  assert.match(hostUi,/useRequestActionBusy\.has\(r\.id\)/);
  assert.match(hostUi,/useRequestActionBusy\.add\(requestId\);renderUseRequests\(\)/);
  assert.match(hostUi,/useRequestActionBusy\.delete\(requestId\);renderUseRequests\(\)/);
  assert.match(hostUi,/await refreshUseRequests\(\);\s*status\("裁定结果未确认，已重新读取申请状态："/);
  assert.match(hostUi,/await refreshUseRequests\(\);\s*status\("结算结果未确认，已重新读取申请状态："/);
  assert.match(hostUi,/result\.duplicateDecision/);
  assert.match(hostUi,/result\.duplicateSettlement/);
});
