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


import { advanceDivinePunishmentChain, selectOldestAvailableReflectionCard } from "./divine-punishment-runtime.js";

const chain = (overrides = {}) => ({
  attackerId: "attacker", currentTargetId: "target",
  originalAttackerRevived: false, ...overrides,
});

test("神罚命中已出局目标时立即终止", () => {
  assert.equal(advanceDivinePunishmentChain(chain(), {
    currentTargetAlive: false,
  }).reason, "target_already_eliminated");
});

test("反弹转移回原攻击者并消耗一张反弹卡", () => {
  const result = advanceDivinePunishmentChain(chain(), {
    defense: "反弹", availableReflectionCards: [{ playerId: "target", cardId: "reflection-1", cardName: "反弹", sequence: 1, status: "available" }],
  });
  assert.equal(result.status, "redirected");
  assert.equal(result.nextTargetId, "attacker");
  assert.equal(result.consumesReflectionCard, true);
  assert.equal(result.reflectionCardId, "reflection-1");
  assert.equal(result.originalAttackConsumed, true);
});

test("原攻击者在神罚返回前已复活则攻击终止", () => {
  const result = advanceDivinePunishmentChain(chain({
    currentTargetId: "attacker", originalAttackerRevived: true,
  }), { currentTargetAlive: true });
  assert.equal(result.reason, "original_attacker_revived");
});

test("不信成功抵挡后结束整条神罚链并消耗神罚卡", () => {
  const result = advanceDivinePunishmentChain(chain(), {
    defense: "不信", unbeliefOutcome: "success",
  });
  assert.equal(result.status, "terminated");
  assert.equal(result.consumesDivineCard, true);
  assert.equal(result.consumesUnbelief, true);
});

test("不信未抵挡后继续检查守护", () => {
  const result = advanceDivinePunishmentChain(chain(), {
    defense: "不信", unbeliefOutcome: "failed",
    guardianStatus: "active", guardianOutcome: "failure",
  });
  assert.equal(result.reason, "guardian_sacrificed_for_target");
  assert.equal(result.guardianSacrifices, true);
  assert.equal(result.protectedTargetSurvives, true);
});

test("守护成功终止神罚链", () => {
  assert.equal(advanceDivinePunishmentChain(chain(), {
    guardianStatus: "active", guardianOutcome: "success",
  }).reason, "guardian_blocked");
});

test("守护者已出局时不进行守护判定，正常应用攻击", () => {
  const result = advanceDivinePunishmentChain(chain(), {
    guardianStatus: "inactive",
  });
  assert.equal(result.status, "apply_attack");
});

test("缺少不信或守护的裁定结果时暂停，不擅自结算", () => {
  assert.equal(advanceDivinePunishmentChain(chain(), {
    defense: "不信",
  }).status, "awaiting_resolution");
  assert.equal(advanceDivinePunishmentChain(chain(), {
    guardianStatus: "active",
  }).reason, "guardian_roll_required");
});


test("连续反弹时每次只选当前持有的最早可用反弹卡", () => {
  const cards = [
    { playerId: "target", cardId: "later", cardName: "反弹", sequence: 8, status: "available" },
    { playerId: "target", cardId: "used", cardName: "反弹", sequence: 2, status: "used" },
    { playerId: "target", cardId: "first", cardName: "反弹", sequence: 3, status: "available" },
    { playerId: "target", cardId: "frozen", cardName: "反弹", sequence: 1, status: "frozen" },
  ];
  assert.deepEqual(selectOldestAvailableReflectionCard(cards, "target"), {
    cardId: "first", sequence: 3,
  });
});

test("神罚反弹返回原攻击者时明确记录消耗的最早反弹卡", () => {
  const result = advanceDivinePunishmentChain(chain(), {
    defense: "反弹",
    availableReflectionCards: [
      { playerId: "target", cardId: "second", cardName: "反弹", sequence: 2, status: "available" },
      { playerId: "target", cardId: "first", cardName: "反弹", sequence: 1, status: "available" },
    ],
  });
  assert.equal(result.reflectionCardId, "first");
  assert.equal(result.nextTargetId, "attacker");
});

test("没有可用反弹卡时不能反弹", () => {
  assert.throws(() => advanceDivinePunishmentChain(chain(), {
    defense: "反弹",
    availableReflectionCards: [
      { playerId: "target", cardId: "used", cardName: "反弹", sequence: 1, status: "used" },
    ],
  }), /reflection_card_unavailable/);
});


test("不能使用其他玩家持有的反弹卡", () => {
  assert.equal(selectOldestAvailableReflectionCard([
    { playerId: "another-player", cardId: "foreign", cardName: "反弹", sequence: 1, status: "available" },
  ], "target"), null);
  assert.throws(() => selectOldestAvailableReflectionCard([], null), /reflection_card_owner_required/);
});


test("同一条神罚链允许双方连续反弹，并在每次反弹时消耗当前目标最早可用卡", () => {
  const first = advanceDivinePunishmentChain(chain(), {
    defense: "反弹",
    availableReflectionCards: [
      { playerId: "target", cardId: "target-oldest", cardName: "反弹", sequence: 1, status: "available" },
      { playerId: "target", cardId: "target-next", cardName: "反弹", sequence: 2, status: "available" },
    ],
  });
  assert.equal(first.nextTargetId, "attacker");
  assert.equal(first.nextPreviousTargetId, "target");
  assert.equal(first.reflectionCardId, "target-oldest");

  const second = advanceDivinePunishmentChain({
    attackerId: "attacker",
    currentTargetId: first.nextTargetId,
    originalTargetId: first.nextPreviousTargetId,
    originalAttackerRevived: false,
  }, {
    defense: "反弹",
    availableReflectionCards: [
      { playerId: "attacker", cardId: "attacker-reflection", cardName: "反弹", sequence: 4, status: "available" },
    ],
  });
  assert.equal(second.nextTargetId, "target");
  assert.equal(second.nextPreviousTargetId, "attacker");
  assert.equal(second.reflectionCardId, "attacker-reflection");

  const third = advanceDivinePunishmentChain({
    attackerId: "attacker",
    currentTargetId: second.nextTargetId,
    originalTargetId: second.nextPreviousTargetId,
    originalAttackerRevived: false,
  }, {
    defense: "反弹",
    availableReflectionCards: [
      { playerId: "target", cardId: "target-next", cardName: "反弹", sequence: 2, status: "available" },
    ],
  });
  assert.equal(third.nextTargetId, "attacker");
  assert.equal(third.reflectionCardId, "target-next");
});
