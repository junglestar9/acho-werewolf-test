import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const startSql = await readFile(
  new URL("../migrations/20261205_divine_punishment_chain_start_atomic_v105.sql", import.meta.url),
  "utf8",
);
const reflectSql = await readFile(
  new URL("../migrations/20261205_divine_punishment_reflection_atomic_v105.sql", import.meta.url),
  "utf8",
);

test("divine chain start is service-role only and consumes the submitted divine card atomically", () => {
  assert.match(startSql, /create or replace function public\.ww_divine_punishment_start_atomic/);
  assert.match(startSql, /where id=p_submission_id and room_id=r\.id and match_id=m\.id for update/);
  assert.match(startSql, /order by p\.id for update of p/);
  assert.match(startSql, /c\.card_name<>'神罚'/);
  assert.match(startSql, /set status='used',used_at=now\(\),used_round=s\.round_number/);
  assert.match(startSql, /set status='executed',completed_at=now\(\)/);
  assert.match(startSql, /grant execute on function public\.ww_divine_punishment_start_atomic\(uuid,uuid,uuid\)\s+to service_role/);
  assert.match(startSql, /revoke all on function public\.ww_divine_punishment_start_atomic\(uuid,uuid,uuid\)\s+from public,anon,authenticated/);
});

test("divine reflection consumes only the current target's oldest available card and journals idempotently", () => {
  assert.match(reflectSql, /create or replace function public\.ww_divine_punishment_reflect_atomic/);
  assert.match(reflectSql, /c\.player_id=ch\.current_target_player_id/);
  assert.match(reflectSql, /order by c\.grant_sequence asc,c\.granted_at asc,c\.id asc/);
  assert.match(reflectSql, /v_oldest_id<>p_reflection_card_id/);
  assert.match(reflectSql, /d\.card_name='不信' and d\.status='available'/);
  assert.match(reflectSql, /divine_defense_choice_required/);
  assert.match(reflectSql, /array_append\(ch\.used_reflection_card_ids,c\.id\)/);
  assert.match(reflectSql, /unique|request_id/);
  assert.match(reflectSql, /grant execute on function public\.ww_divine_punishment_reflect_atomic\(uuid,uuid,uuid,uuid\)\s+to service_role/);
});

test("a persisted player selection of 反弹 is not blocked by the same player's available 不信 card", () => {
  assert.match(reflectSql, /if ch\.pending_action='defense_selected' then[\s\S]*?pending_payload->>'defense' <> '反弹'[\s\S]*?divine_reflection_not_selected/);
  assert.match(reflectSql, /else[\s\S]*?d\.card_name='不信' and d\.status='available'[\s\S]*?divine_defense_choice_required/);
});

test("divine chain SQL leaves unresolved defense decisions pending instead of inventing outcomes", () => {
  assert.match(startSql, /p_target_player_id uuid/);
  assert.doesNotMatch(startSql, /random\(\)|set is_alive=false/i);
  assert.doesNotMatch(reflectSql, /random\(\)|set is_alive=false/i);
});

const defenseChoiceSql = await readFile(
  new URL("../migrations/20261205_divine_punishment_defense_choice_atomic_v106.sql", import.meta.url),
  "utf8",
);
const terminalDecisionSql = await readFile(
  new URL("../migrations/20261206_divine_punishment_terminal_decision_atomic_v108.sql", import.meta.url),
  "utf8",
);

test("divine defense choice persists a server-side ten-second deadline and defaults to 不信", () => {
  for (const fragment of [
    "create or replace function public.ww_divine_punishment_defense_choice_atomic",
    "now()+interval '10 seconds'",
    "v_choice := '不信'",
    "divine_defense_choice_not_expired",
    "divine_defense_choice_expired",
    "unbelief_card_no_longer_available",
    "selected_defense_unavailable",
    "request_id",
    "to service_role",
  ]) assert.ok(defenseChoiceSql.includes(fragment), "missing SQL contract: " + fragment);
  assert.ok(!defenseChoiceSql.includes("random("));
  assert.ok(!defenseChoiceSql.includes("set is_alive=false"));
});


test("a reflection that reaches an eliminated target waits for final settlement instead of claiming completion", () => {
  assert.match(reflectSql, /status=case when not v_previous\.is_alive or v_original_attacker_revived[\s\S]*?then 'awaiting_terminal_settlement' else 'active' end/);
  assert.match(reflectSql, /completed_at=null/);
  assert.match(reflectSql, /'terminal_settlement_required'/);
  assert.doesNotMatch(reflectSql, /else 'terminated' end/);
});


const terminalStateMigration = await readFile(
  new URL("../migrations/20261206_divine_punishment_terminal_settlement_state_v107.sql", import.meta.url),
  "utf8",
);

test("terminal-state migration repairs legacy reflection rows that were prematurely marked completed", () => {
  assert.match(terminalStateMigration, /'awaiting_terminal_settlement'/);
  assert.match(terminalStateMigration, /status='terminated'[\s\S]*?termination_reason='reflected_target_already_eliminated'/);
  assert.match(terminalStateMigration, /completed_at=null/);
  assert.match(terminalStateMigration, /drop constraint if exists ww_divine_punishment_chains_status_check/);
});

test("反弹命中烈焰重生持有者时在防御选择前优先触发觉醒", () => {
  assert.match(defenseChoiceSql, /cardinality\(ch\.used_reflection_card_ids\)>0/);
  assert.match(defenseChoiceSql, /awakeningId/);
  assert.match(defenseChoiceSql, /awakening_04/);
  assert.match(defenseChoiceSql, /extraRoundActive/);
  assert.match(defenseChoiceSql, /pending_action='apply_attack'/);
  assert.match(defenseChoiceSql, /flame_rebirth_preempts_reflection/);
  assert.match(reflectSql, /raise exception 'flame_rebirth_preempts_reflection'/);
});

test("烈焰重生优先时跳过守护判定，不允许守护拦截覆盖觉醒", () => {
  assert.match(terminalDecisionSql, /preemptedDefense'='flame_rebirth'[\s\S]*?guardian_outcome_not_applicable[\s\S]*?'guardianStatus','not_checked'/);
});


const checkedCommitSql = await readFile(
  new URL("../migrations/20261206_divine_punishment_checked_commit_v109.sql", import.meta.url),
  "utf8",
);
const finalizationSql = await readFile(
  new URL("../migrations/20261206_divine_punishment_finalization_atomic_v109.sql", import.meta.url),
  "utf8",
);

test("v109 checked commit rejects missing and duplicate player updates before delegating", () => {
  assert.match(checkedCommitSql, /create or replace function public\\.ww_commit_game_state_checked/);
  assert.match(checkedCommitSql, /CHECKED_COMMIT_PLAYER_ID_INVALID/);
  assert.match(checkedCommitSql, /CHECKED_COMMIT_DUPLICATE_PLAYER_UPDATE/);
  assert.match(checkedCommitSql, /order by p\\.id[\\s\\S]*?for update of p/);
  assert.match(checkedCommitSql, /v_locked_count <> v_expected_count/);
  assert.match(checkedCommitSql, /CHECKED_COMMIT_PLAYER_UPDATE_ROW_COUNT_MISMATCH/);
  assert.match(checkedCommitSql, /public\\.ww_commit_game_state\\(/);
  assert.match(checkedCommitSql, /grant execute on function public\\.ww_commit_game_state_checked[\\s\\S]*?to service_role/);
  assert.match(checkedCommitSql, /revoke all on function public\\.ww_commit_game_state_checked[\\s\\S]*?from public,anon,authenticated/);
  assert.match(finalizationSql, /public\\.ww_commit_game_state_checked\\(/);
});
