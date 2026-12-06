import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const endpoint = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../migrations/20261206_divine_punishment_terminal_decision_atomic_v108.sql", import.meta.url), "utf8");

test("神罚终局裁定入口仅允许主持人调用", () => {
  const hostList = endpoint.indexOf('"host_confirm_divine_terminal_decision"');
  const branchStart = endpoint.indexOf('if (action === "host_confirm_divine_terminal_decision")');
  const branchEnd = endpoint.indexOf('if (action === "execute_opening_card")', branchStart);
  assert.ok(hostList >= 0 && branchStart > hostList && branchEnd > branchStart);
  assert.match(endpoint.slice(hostList - 500, hostList + 100), /isHostAction/);
  assert.match(endpoint.slice(branchStart, branchEnd), /ww_divine_punishment_terminal_decision_atomic/);
});

test("终局裁定不接受客户端指定守护者身份", () => {
  const start = endpoint.indexOf('if (action === "host_confirm_divine_terminal_decision")');
  const end = endpoint.indexOf('if (action === "execute_opening_card")', start);
  const branch = endpoint.slice(start, end);
  assert.match(branch, /guardian_id_must_be_derived_from_room_state/);
  assert.doesNotMatch(branch, /p_guardian_id/);
});

test("终局裁定RPC按房间、对局、链、玩家顺序加锁", () => {
  const roomLock = migration.indexOf("from public.ww_rooms where id=v_hint.room_id for update");
  const matchLock = migration.indexOf("where id=v_hint.match_id and room_id=r.id for update");
  const chainLock = migration.indexOf("where id=p_chain_id and room_id=r.id and match_id=m.id for update");
  const playerLock = migration.indexOf("order by p.id for update of p");
  assert.ok(roomLock >= 0 && matchLock > roomLock && chainLock > matchLock && playerLock > chainLock);
});

test("终局裁定从房间快照读取唯一有效守护关系", () => {
  assert.match(migration, /jsonb_array_elements\(coalesce\(r\.engine_state->'guardianRelations'/);
  assert.match(migration, /rel->>'targetId'=ch\.current_target_player_id::text/);
  assert.match(migration, /rel->>'status'='active'/);
  assert.match(migration, /coalesce\(\(rel->>'used'\)::boolean,false\)=false/);
  assert.match(migration, /duplicate_active_guardian_relations/);
  assert.match(migration, /guardian_relation_invalid/);
});

test("没有不信卡时仍检查当前目标的有效守护关系", () => {
  const start = migration.indexOf("if ch.pending_action='apply_attack' then");
  const end = migration.indexOf("elsif ch.pending_action='defense_selected'", start);
  const branch = migration.slice(start, end);
  assert.match(branch, /guardianRelations/);
  assert.match(branch, /guardian_outcome_required/);
  assert.match(branch, /guardian_blocked/);
  assert.match(branch, /guardian_sacrifice/);
  assert.match(branch, /guardian_outcome_not_applicable/);
});

test("守护关系快照必须是数组，避免损坏状态被当作无守护者", () => {
  assert.match(migration, /jsonb_typeof\(coalesce\(r\.engine_state->'guardianRelations','\[\]'::jsonb\)\) <> 'array'/);
  assert.match(migration, /guardian_relations_invalid/);
});

test("不信终局裁定固定具体卡片，最终结算不得改用另一张卡", () => {
  assert.match(migration, /v_unbelief_card public\.ww_effect_cards%rowtype/);
  assert.match(migration, /card_name='不信' and status='available'/);
  assert.match(migration, /order by grant_sequence asc,granted_at asc,id asc/);
  assert.match(migration, /unbeliefCardId/);
  assert.match(migration, /unbelief_card_no_longer_available/);
});

test("不信与守护结果必须符合当前防御状态", () => {
  assert.match(migration, /unbelief_outcome_required/);
  assert.match(migration, /guardian_outcome_required/);
  assert.match(migration, /guardian_outcome_not_applicable/);
  assert.match(migration, /p_unbelief_outcome not in \('success','failed'\)/);
  assert.match(migration, /p_guardian_outcome not in \('success','failure'\)/);
});

test("反弹命中已出局目标可转入统一终局裁定，不重复执行防御", () => {
  assert.match(migration, /termination_reason='reflected_target_already_eliminated'/);
  assert.match(migration, /terminalKind','target_already_eliminated'/);
  assert.match(migration, /pending_action is null/);
  assert.match(migration, /guardianStatus','not_checked'/);
});

test("终局裁定只建立待最终结算状态，不提前标记 completed", () => {
  assert.match(migration, /status='awaiting_terminal_settlement'/);
  assert.match(migration, /pending_action='terminal_decision_ready'/);
  assert.match(migration, /completed_at=null/);
  assert.doesNotMatch(migration, /status='completed'/);
  assert.match(migration, /unique|request_id/);
});

test("终局裁定RPC只授权service_role", () => {
  assert.match(migration, /revoke all on function public\.ww_divine_punishment_terminal_decision_atomic/);
  assert.match(migration, /grant execute on function public\.ww_divine_punishment_terminal_decision_atomic[\s\S]*to service_role/);
});

test("终局裁定持久化反弹链标记，供最终结算正确应用烈焰重生优先级", () => {
  assert.match(migration, /cardinality\(ch\.used_reflection_card_ids\) > 0/);
  assert.match(migration, /'isReflectedTarget',true/);
  assert.match(migration, /'isReflectedTarget', cardinality\(ch\.used_reflection_card_ids\) > 0/);
});
