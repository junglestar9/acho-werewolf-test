import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const endpoint = await readFile(new URL("./index.ts", import.meta.url), "utf8");
const playerUi = await readFile(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");

test("divine reflection endpoint is player-authenticated, not host-authenticated", () => {
  assert.match(endpoint, /if \(action === "reflect_divine_punishment"\)/);
  assert.match(endpoint, /const playerToken = String\(b\.playerToken \|\| ""\)/);
  assert.match(endpoint, /p_actor_player_id: actorPlayerId/);
  assert.doesNotMatch(
    endpoint.slice(endpoint.indexOf('if (action === "reflect_divine_punishment")'),
      endpoint.indexOf('if (action === "grant_card")')),
    /hostToken/,
  );
});

test("divine reflection endpoint validates UUID inputs and rejects eliminated actors", () => {
  const start = endpoint.indexOf('if (action === "reflect_divine_punishment")');
  const end = endpoint.indexOf('if (action === "grant_card")', start);
  const block = endpoint.slice(start, end);
  assert.match(block, /invalid_divine_reflection_input/);
  assert.match(block, /actor\.is_alive !== true/);
  assert.match(block, /ww_divine_punishment_reflect_atomic/);
  assert.match(block, /p_reflection_card_id: reflectionCardId/);
});

test("player defense choice and host timeout call the durable atomic checkpoint", () => {
  assert.match(endpoint, /action === "divine_defense_choice"/);
  assert.match(endpoint, /action === "host_prepare_divine_defense" \|\| action === "host_resolve_divine_defense_timeout"/);
  assert.match(endpoint, /ww_divine_punishment_defense_choice_atomic/);
  assert.match(endpoint, /p_actor_player_id: actorPlayerId/);
  assert.match(endpoint, /p_timed_out: action === "host_resolve_divine_defense_timeout"/);
  assert.match(endpoint, /"host_resolve_divine_defense_timeout"/);
});

test("host can start a divine chain only through the host-authenticated atomic start RPC", () => {
  assert.match(endpoint, /"host_start_divine_punishment"/);
  const start = endpoint.indexOf('if (action === "host_start_divine_punishment")');
  const end = endpoint.indexOf('if (action === "divine_defense_choice")', start);
  const block = endpoint.slice(start, end);
  assert.match(block, /invalid_divine_punishment_start_input/);
  assert.match(block, /ww_divine_punishment_start_atomic/);
  assert.match(block, /p_submission_id: submissionId/);
  assert.match(block, /p_request_id: requestId/);
  assert.match(block, /p_target_player_id: targetPlayerId/);
  assert.match(endpoint.slice(endpoint.indexOf("const isHostAction"), endpoint.indexOf("let actorPlayerId")), /"host_start_divine_punishment"/);
});

test("player divine-chain read is restricted to the authenticated current target", () => {
  const start = endpoint.indexOf('if (action === "my_divine_punishment")');
  const end = endpoint.indexOf('if (action === "divine_defense_choice")', start);
  const block = endpoint.slice(start, end);
  assert.match(block, /current_target_player_id", actorPlayerId/);
  assert.match(block, /awaiting_player_choice/);
  assert.match(block, /pending_payload/);
});

test("host endpoint lists active divine chains and host UI submits expired default choice", () => {
  const start = endpoint.indexOf('if (action === "host_list_divine_chains")');
  const end = endpoint.indexOf('if (action === "host_prepare_divine_defense")', start);
  const block = endpoint.slice(start, end);
  assert.match(block, /current_target_player_id/);
  assert.match(block, /pending_payload/);
  assert.match(block, /awaiting_player_choice/);
  assert.match(playerUi, /action:"host_list_divine_chains"/);
  assert.match(playerUi, /host_resolve_divine_defense_timeout/);
  assert.match(playerUi, /Date\.now\(\)>=deadline/);
});


test("host list exposes terminal chains awaiting settlement without treating them as completed", () => {
  const start = endpoint.indexOf('if (action === "host_list_divine_chains")');
  const end = endpoint.indexOf('if (action === "host_prepare_divine_defense")', start);
  const block = endpoint.slice(start, end);
  assert.match(block, /"awaiting_terminal_settlement"/);
  assert.match(block, /"terminated", "completed"/);
  assert.match(block, /completedAt: x\.completed_at \|\| null/);
});

test("神罚最终结算入口仅允许主持人调用并使用原子RPC", () => {
  const hostList = endpoint.indexOf('"host_finalize_divine_punishment"');
  const start = endpoint.indexOf('if (action === "host_finalize_divine_punishment")');
  const end = endpoint.indexOf('if (action === "execute_opening_card")', start);
  const block = endpoint.slice(start, end);
  assert.ok(hostList >= 0 && start > hostList && end > start);
  assert.match(endpoint.slice(endpoint.indexOf("const isHostAction"), endpoint.indexOf("let actorPlayerId")), /"host_finalize_divine_punishment"/);
  assert.match(block, /invalid_divine_finalization_input/);
  assert.match(block, /ww_divine_punishment_finalize_atomic/);
  assert.match(block, /p_chain_id: chainId/);
  assert.match(block, /p_request_id: requestId/);
  assert.doesNotMatch(block, /guardianId|unbeliefOutcome|guardianOutcome/);
});

test("神罚最终结算入口仅允许主持人调用并使用原子RPC", () => {
  const hostList = endpoint.indexOf('"host_finalize_divine_punishment"');
  const start = endpoint.indexOf('if (action === "host_finalize_divine_punishment")');
  const end = endpoint.indexOf('if (action === "execute_opening_card")', start);
  const block = endpoint.slice(start, end);
  assert.ok(hostList >= 0 && start > hostList && end > start);
  assert.match(endpoint.slice(endpoint.indexOf("const isHostAction"), endpoint.indexOf("let actorPlayerId")), /"host_finalize_divine_punishment"/);
  assert.match(block, /invalid_divine_finalization_input/);
  assert.match(block, /ww_divine_punishment_finalize_atomic/);
  assert.match(block, /p_chain_id: chainId/);
  assert.match(block, /p_request_id: requestId/);
  assert.doesNotMatch(block, /guardianId|unbeliefOutcome|guardianOutcome/);
});

test("玩家选择反弹后自动执行当前持有的最早可用反弹卡", () => {
  assert.match(playerUi, /action:"divine_defense_choice"/);
  assert.match(playerUi, /action:"my_cards"/);
  assert.match(playerUi, /card\.card_name==="反弹"&&card\.status==="available"/);
  assert.match(playerUi, /action:"reflect_divine_punishment"/);
  assert.match(playerUi, /reflectionCardId:reflection\.id/);
});

test("主持人界面提供神罚终局裁定和最终结算入口", () => {
  assert.match(playerUi, /effectHostDivineChains/);
  assert.match(playerUi, /host_confirm_divine_terminal_decision/);
  assert.match(playerUi, /host_finalize_divine_punishment/);
  assert.match(playerUi, /host_prepare_divine_defense/);
});

