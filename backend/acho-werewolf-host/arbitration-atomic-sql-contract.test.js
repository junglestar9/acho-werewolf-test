import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(join(here, "20261205_atomic_swap_roles_arbitration.sql"), "utf8");
const recovery = readFileSync(join(here, "20261205_arbitration_failure_recovery.sql"), "utf8");
const lifecycle = readFileSync(join(here, "20261205_arbitration_event_key_lifecycle.sql"), "utf8");
const globalAutoFallback = readFileSync(join(here, "20261205_global_auto_apply_host_fallback.sql"), "utf8");
const host = readFileSync(join(here, "index.ts"), "utf8");
const html = readFileSync(join(here, "../../crossborder-v1/index.html"), "utf8");

test("atomic arbitration SQL holds the room lock across confirmation and application", () => {
  assert.match(sql, /from public\.ww_rooms[\s\S]*for update/i);
  assert.match(sql, /ww_confirm_host_arbitration\([\s\S]*\)/i);
  assert.match(sql, /ww_apply_host_arbitration_atomic\([\s\S]*\)/i);
  assert.ok(sql.indexOf("ww_confirm_host_arbitration(") < sql.indexOf("ww_apply_host_arbitration_atomic("));
});

test("only no-state-change and validated swap_roles candidates are auto-applied", () => {
  assert.match(sql, /v_resolution->>'kind'\s*=\s*'candidate'/i);
  assert.match(sql, /'no_state_change','swap_roles'/i);
  assert.match(sql, /INVALID_SWAP_ROLES_TARGETS/);
  assert.match(sql, /SWAP_ROLES_STATE_MISMATCH/);
  assert.match(sql, /SWAP_ROLES_ENGINE_STATE_MISMATCH/);
  assert.match(sql, /SWAP_ROLES_WINDOW_CLOSED/);
  assert.match(sql, /execution',\s*case when v_resolution->'candidate'->>'id'='swap_roles'/i);
});

test("already-applied arbitration returns an idempotent acknowledgement", () => {
  assert.match(sql, /if a\.status='applied' then[\s\S]*'existing',true/i);
});

test("host endpoint uses the atomic wrapper instead of separate confirm/apply RPCs", () => {
  const start = host.indexOf('if(action==="confirm_arbitration"){');
  const end = host.indexOf('if(action==="set_screen_presentation"){', start);
  assert.ok(start >= 0 && end > start);
  const block = host.slice(start, end);
  assert.match(block, /ww_confirm_and_apply_host_arbitration_atomic/);
  assert.match(block, /ww_confirm_host_arbitration/);
  assert.doesNotMatch(block, /ww_apply_host_arbitration_atomic/);
  assert.ok(
    block.indexOf("ww_confirm_host_arbitration") < block.indexOf("let engineForApply"),
    "direct confirmation is reserved for unsupported outcomes and returns before application",
  );
});

test("arbitration confirmation commits server-hydrated engine and host state", () => {
  const start = host.indexOf('if(action==="confirm_arbitration"){');
  const end = host.indexOf('if(action==="set_screen_presentation"){', start);
  assert.ok(start >= 0 && end > start);
  const block = host.slice(start, end);
  assert.match(block, /p_engine_state:engineForApply,/);
  assert.match(block, /p_host_state:hostForApply,/);
  assert.match(block, /candidateId===SWAP_ROLES_CANDIDATE_ID/);
  assert.match(block, /profession_identities_swapped/);
  assert.match(block, /opening_victory_confirmation_required/);
  assert.doesNotMatch(block, /p_engine_state:r\.engine_state/);
  assert.doesNotMatch(block, /p_host_state:r\.host_state/);
});

test("an event key cannot be reopened after confirmation or execution", () => {
  assert.match(lifecycle, /status in \('pending','confirmed','applied','failed'\)/i);
  assert.match(lifecycle, /status in \('pending','confirmed','applied','failed'\)[\s\S]*return query select v_id,v_event_number,true/i);
  assert.match(lifecycle, /cancelled entries may be intentionally reopened/i);
});

test("arbitration history exposes cancellation and execution failure distinctly", () => {
  assert.match(host, /applied_at,cancelled_at,resolved_by,execution_error/);
  assert.match(html, /裁定窗口已取消/);
  assert.match(html, /执行失败：/);
});

test("arbitration history includes cancelled records for the host UI", () => {
  const start = host.indexOf('if(action==="list_arbitrations"){');
  const end = host.indexOf('if(action==="open_arbitration"){', start);
  assert.ok(start >= 0 && end > start);
  assert.match(host.slice(start, end), /\.in\("status",\["pending","confirmed","applied","failed","cancelled"\]\)/);
});

test("execution failures persist outside the apply subtransaction", () => {
  assert.match(recovery, /exception when others then[\s\S]*get stacked diagnostics/i);
  assert.match(recovery, /set status='failed'[\s\S]*execution_error=jsonb_build_object/i);
  assert.match(recovery, /'apply_failed'/);
});

test("only room-version conflicts can be retried, and only for no-state-change", () => {
  assert.match(recovery, /v_retryable:=v_error_state='40001'/);
  assert.match(recovery, /a\.resolution_payload->'candidate'->>'id' is distinct from 'no_state_change'/);
  assert.match(recovery, /ARBITRATION_FAILURE_NOT_RETRYABLE/);
});

test("host API exposes parsed retryability and durable execution error details", () => {
  const listStart = host.indexOf('if(action==="list_arbitrations"){');
  const listEnd = host.indexOf('if(action==="open_arbitration"){', listStart);
  const listBlock = host.slice(listStart, listEnd);
  assert.match(listBlock, /execution_retryable:failure\.retryable===true/);
  assert.match(listBlock, /execution_error_message:failure\.message/);
  const confirmStart = host.indexOf('if(action==="confirm_arbitration"){');
  const confirmEnd = host.indexOf('if(action==="set_screen_presentation"){', confirmStart);
  assert.match(host.slice(confirmStart, confirmEnd), /resolution\.execution==="failed"/);
});

test("host UI offers retry only for retryable failed arbitrations", () => {
  assert.match(html, /x\.status==='failed'&&x\.execution_retryable/);
  assert.match(html, /上次失败原因为房间版本冲突/);
  assert.match(html, /execution_error_message/);
});

test("durable execution failure is returned as a refreshable business result", () => {
  const start = host.indexOf('if(action==="confirm_arbitration"){');
  const end = host.indexOf('if(action==="set_screen_presentation"){', start);
  const block = host.slice(start, end);
  assert.match(block, /execution:"failed"/);
  assert.match(block, /retryable:resolution\.retryable===true/);
  assert.doesNotMatch(block, /arbitration_execution_failed/);
  assert.match(html, /裁定执行失败：/);
  assert.match(html, /可安全重试/);
});


test("global swap auto-application uses the same victory source as manual swap", () => {
  const globalStart = host.indexOf('if(!row.existing&&globalReusePlan.action==="auto_apply_candidate"){');
  const manualStart = host.indexOf('if(candidateId===SWAP_ROLES_CANDIDATE_ID){', host.indexOf('if(action==="confirm_arbitration"){'));
  const manualEnd = host.indexOf('const {data:resolution,error:resolutionError}', manualStart);
  assert.ok(globalStart >= 0 && manualStart >= 0 && manualEnd > manualStart);
  const globalBlock = host.slice(globalStart, manualStart);
  const manualBlock = host.slice(manualStart, manualEnd);
  assert.match(globalBlock, /candidateId===SWAP_ROLES_CANDIDATE_ID/);
  assert.match(globalBlock, /sourceCard:"换帅"/);
  assert.match(globalBlock, /opening_victory_confirmation_required/);
  assert.match(manualBlock, /sourceCard:"换帅"/);
  assert.match(manualBlock, /opening_victory_confirmation_required/);
  assert.doesNotMatch(globalBlock, /sourceCard:"全局裁定"/);
});

test("failed global-rule auto-application returns the arbitration to host review", () => {
  assert.ok(globalAutoFallback.includes("coalesce(p_execution_summary->>'source','')='global_rule_reuse'"));
  assert.match(globalAutoFallback, /set status='pending'[\s\S]*resolution_payload=null[\s\S]*resolved_by=null/i);
  assert.match(globalAutoFallback, /global_rule_auto_apply_returned_to_host/);
  assert.match(globalAutoFallback, /'execution','requires_host_review'/);
  assert.match(globalAutoFallback, /set status='failed'/);
});

test("global-rule swap victory checks use the same source label as host-confirmed swaps", () => {
  const globalStart = host.indexOf('if(!row.existing&&globalReusePlan.action==="auto_apply_candidate"){');
  const globalEnd = host.indexOf('if(action==="cancel_arbitration"){', globalStart);
  assert.ok(globalStart >= 0 && globalEnd > globalStart);
  const globalBlock = host.slice(globalStart, globalEnd);
  const confirmStart = host.indexOf('if(action==="confirm_arbitration"){');
  const confirmEnd = host.indexOf('if(action==="set_screen_presentation"){', confirmStart);
  const confirmBlock = host.slice(confirmStart, confirmEnd);
  assert.match(globalBlock, /sourceCard:"换帅"/);
  assert.match(confirmBlock, /sourceCard:"换帅"/);
  assert.doesNotMatch(globalBlock, /sourceCard:"全局裁定"/);
});


test("swap persistence never transfers effect-card or awakening ownership between players", () => {
  assert.doesNotMatch(sql, /update\\s+public\\.(ww_effect_cards|ww_player_awakenings)/i);
  assert.match(sql, /upd\\.value->>'player_id'=target_id::text/i);
  assert.match(sql, /upd\\.value->'private_state'-'faction'[\\s\\S]*current_player\\.private_state-'faction'/i);
});
