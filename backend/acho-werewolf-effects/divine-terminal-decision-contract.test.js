import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const endpoint = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../migrations/20261206_divine_punishment_terminal_decision_atomic_v108.sql", import.meta.url), "utf8");
const finalizerMigration = readFileSync(new URL("../migrations/20261206_divine_punishment_finalization_atomic_v109.sql", import.meta.url), "utf8");
const reflectionMigration = readFileSync(new URL("../migrations/20261205_divine_punishment_reflection_atomic_v105.sql", import.meta.url), "utf8");
const dayEndpoint = readFileSync(new URL("../acho-werewolf-day/index.ts", import.meta.url), "utf8");
const runtime = readFileSync(new URL("./divine-punishment-runtime.js", import.meta.url), "utf8");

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
  assert.match(reflectionMigration, /termination_reason=case when not v_previous\.is_alive then 'reflected_target_already_eliminated'/);
  assert.match(migration, /'terminalKind',case when ch\.termination_reason='original_attacker_revived'[\s\S]*?then 'original_attacker_revived' else 'target_already_eliminated' end/);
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


test("寻香魅影在新回合开始复活，并持久化固定觉醒状态", () => {
  const boundary = dayEndpoint.indexOf("e.round=(e.round||1)+1");
  const revival = dayEndpoint.indexOf("resolveFragranceRebirthAtRoundStart", boundary);
  const commit = dayEndpoint.indexOf("ww_commit_game_state", revival);
  assert.ok(boundary >= 0 && revival > boundary && commit > revival);
  assert.match(dayEndpoint.slice(revival, commit), /pendingPlayerUpdates\.push\(\{player_id:player\.id,is_alive:true\}\)/);
  assert.match(dayEndpoint.slice(revival, commit), /e\.fixedAwakeningRuntime=fragrance\.runtime/);
});

test("反弹返回原攻击者时从锁定房间快照识别寻香魅影复活", () => {
  assert.match(reflectionMigration, /ch\.previous_target_player_id=ch\.attacker_player_id/);
  assert.match(reflectionMigration, /fixedAwakeningRuntime','byPlayer'/);
  assert.match(reflectionMigration, /fragranceRebirth','status'\]\s*=\s*'revived'/);
  assert.match(reflectionMigration, /'original_attacker_revived'/);
  assert.match(reflectionMigration, /status=case when not v_previous\.is_alive or v_original_attacker_revived/);
});

test("终局裁定保留原攻击者已复活的终止原因", () => {
  assert.match(migration, /ch\.termination_reason in \('reflected_target_already_eliminated','original_attacker_revived'\)/);
  assert.match(migration, /then 'original_attacker_revived' else 'target_already_eliminated' end/);
  assert.match(runtime, /input\.originalAttackerRevived === true/);
  assert.match(runtime, /terminationReason: "original_attacker_revived"/);
});


test("神罚最终结算按房间、对局、链、玩家、卡牌顺序加锁", () => {
  const roomLock = finalizerMigration.indexOf("from public.ww_rooms where id=v_hint.room_id for update");
  const matchLock = finalizerMigration.indexOf("where id=v_hint.match_id and room_id=r.id for update");
  const chainLock = finalizerMigration.indexOf("where id=p_chain_id and room_id=r.id and match_id=m.id for update");
  const playerLock = finalizerMigration.indexOf("order by p.id");
  const cardLock = finalizerMigration.indexOf("from public.ww_effect_cards");
  assert.ok(roomLock >= 0 && matchLock > roomLock && chainLock > matchLock && playerLock > chainLock && cardLock > playerLock);
});

test("神罚最终结算只消费成功抵挡的不信卡，并验证固定卡片身份", () => {
  assert.match(finalizerMigration, /v_payload->>'unbeliefOutcome'='success'/);
  assert.match(finalizerMigration, /id=v_id and match_id=m.id and room_id=r.id/);
  assert.match(finalizerMigration, /card_name<>'不信' or v_unbelief_card\.status<>'available'/);
  assert.match(finalizerMigration, /set status='used',used_at=v_now/);
});

test("神罚最终结算落实守护关系消费与守护者牺牲", () => {
  assert.match(finalizerMigration, /guardianRelations/);
  assert.match(finalizerMigration, /\"consumed\"/);
  assert.match(finalizerMigration, /'\{used\}','true'::jsonb/);
  assert.match(finalizerMigration, /awakening_05/);
  assert.match(finalizerMigration, /divine_guardian_awakening_mismatch/);
});

test("神罚最终结算落实烈焰重生与寻香魅影延迟复活记录", () => {
  assert.match(finalizerMigration, /extraRoundActive/);
  assert.match(finalizerMigration, /finalRound/);
  assert.match(finalizerMigration, /'extraRoundActive',true/);
  assert.match(finalizerMigration, /'reviveAtRound',v_round\+4/);
  assert.match(finalizerMigration, /'status','pending'/);
  assert.match(finalizerMigration, /eliminatedDuringExtraRound/);
});

test("神罚最终结算更新三端快照、玩家数据与事件，并在同一事务完成链", () => {
  assert.match(finalizerMigration, /jsonb_set\(v_engine,'\{players\}'/);
  assert.match(finalizerMigration, /jsonb_set\(v_public,'\{players\}'/);
  assert.match(finalizerMigration, /jsonb_set\(v_host,'\{players\}'/);
  assert.match(finalizerMigration, /'private_state'/);
  assert.match(finalizerMigration, /ww_commit_game_state_checked\(/);
  assert.match(finalizerMigration, /status='completed'[\s\S]*?completed_at=v_now/);
  assert.match(finalizerMigration, /finalize_terminal_settlement/);
  assert.match(finalizerMigration, /to service_role/);
});
