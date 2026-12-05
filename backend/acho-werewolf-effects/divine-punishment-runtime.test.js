import test from "node:test";
import assert from "node:assert/strict";
import { chooseDivinePunishmentDefense } from "./divine-punishment-runtime.js";

test("神罚目标同时持有不信与反弹时开启十秒选择", () => {
  assert.deepEqual(chooseDivinePunishmentDefense({
    hasUnbelief: true, hasReflection: true,
  }), {
    status: "awaiting_player_choice",
    choices: ["不信", "反弹"],
    choiceWindowSeconds: 10,
    timeoutDefault: "不信",
    requiresChoice: true,
  });
});

test("神罚双防御超时默认选择不信", () => {
  const result = chooseDivinePunishmentDefense({
    hasUnbelief: true, hasReflection: true, timedOut: true,
  });
  assert.equal(result.defense, "不信");
  assert.equal(result.reason, "timeout_default");
});

test("神罚双防御允许玩家选择反弹", () => {
  const result = chooseDivinePunishmentDefense({
    hasUnbelief: true, hasReflection: true, choice: "反弹",
  });
  assert.equal(result.defense, "反弹");
  assert.equal(result.reason, "player_choice");
});

test("神罚目标只有一种可用防御时自动选择", () => {
  assert.equal(chooseDivinePunishmentDefense({
    hasUnbelief: true, hasReflection: false,
  }).defense, "不信");
  assert.equal(chooseDivinePunishmentDefense({
    hasUnbelief: false, hasReflection: true,
  }).defense, "反弹");
});

test("神罚目标没有防御卡时进入正常攻击结算", () => {
  assert.deepEqual(chooseDivinePunishmentDefense({}), {
    status: "no_defense", defense: null, requiresChoice: false,
  });
});

test("拒绝选择目标没有的防御卡", () => {
  assert.throws(() => chooseDivinePunishmentDefense({
    hasUnbelief: true, hasReflection: false, choice: "反弹",
  }), /selected_defense_unavailable/);
  assert.throws(() => chooseDivinePunishmentDefense({
    hasUnbelief: true, hasReflection: true, choice: "未知",
  }), /invalid_divine_defense_choice/);
});
