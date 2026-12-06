import test from "node:test";
import assert from "node:assert/strict";
import { chooseDivinePunishmentDefense, settleDivinePunishmentTerminalCheckpoint } from "./divine-punishment-runtime.js";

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


const fragranceRuntime = () => ({
  byPlayer: {
    target: { awakeningId: "awakening_01", branch: "掌药者", disabled: false, used: false, state: {} },
    guardian: { awakeningId: "awakening_05", disabled: false, used: false, state: {} },
  },
});

test("神罚最终淘汰后才记录余香，第四个后续回合才具备复活资格", () => {
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { guardianStatus: "inactive" },
    awakeningRuntime: fragranceRuntime(),
    players: [{ id: "target", alive: true, lastWords: "遗言" }],
    round: 2,
  });
  assert.deepEqual(result.eliminations, [{ playerId: "target", reason: "神罚成功淘汰" }]);
  assert.equal(result.players[0].alive, false);
  assert.equal(result.players[0].lastWords, null);
  assert.deepEqual(result.awakeningRuntime.byPlayer.target.state.fragranceRebirth, {
    status: "pending", eliminatedRound: 2, reviveAtRound: 6,
  });
});

test("神罚被不信成功抵挡时不淘汰目标，也不启动余香计时", () => {
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { defense: "不信", unbeliefOutcome: "success" },
    awakeningRuntime: fragranceRuntime(),
    players: [{ id: "target", alive: true }],
    round: 2,
  });
  assert.equal(result.chain.reason, "unbelief_blocked");
  assert.deepEqual(result.eliminations, []);
  assert.equal(result.players[0].alive, true);
  assert.equal(result.awakeningRuntime.byPlayer.target.state.fragranceRebirth, undefined);
});

test("神罚被反弹时只转移目标，不提前淘汰或记录余香", () => {
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: {
      defense: "反弹",
      availableReflectionCards: [{ playerId: "target", cardId: "r1", cardName: "反弹", sequence: 1, status: "available" }],
    },
    awakeningRuntime: fragranceRuntime(),
    players: [{ id: "target", alive: true }],
    round: 2,
  });
  assert.equal(result.chain.status, "redirected");
  assert.deepEqual(result.eliminations, []);
  assert.equal(result.awakeningRuntime.byPlayer.target.state.fragranceRebirth, undefined);
});

test("神罚目标的烈焰重生优先触发，不提前记录余香", () => {
  const runtime = fragranceRuntime();
  runtime.byPlayer.target.awakeningId = "awakening_04";
  runtime.byPlayer.target.state = {};
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { guardianStatus: "inactive" },
    awakeningRuntime: runtime,
    players: [{ id: "target", alive: true }],
    round: 2,
  });
  assert.equal(result.players[0].alive, true);
  assert.deepEqual(result.eliminations, []);
  assert.equal(result.awakeningRuntime.byPlayer.target.state.extraRoundActive, true);
  assert.equal(result.awakeningRuntime.byPlayer.target.state.fragranceRebirth, undefined);
});

test("神罚守护失败时只处理守护者牺牲，受保护目标存活", () => {
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { guardianStatus: "active", guardianOutcome: "failure", guardianId: "guardian" },
    awakeningRuntime: fragranceRuntime(),
    players: [
      { id: "target", alive: true },
      { id: "guardian", alive: true },
    ],
    round: 2,
  });
  assert.equal(result.protectedTargetSurvives, true);
  assert.equal(result.players.find((p) => p.id === "target").alive, true);
  assert.equal(result.players.find((p) => p.id === "guardian").alive, false);
  assert.equal(result.awakeningRuntime.byPlayer.guardian.state.fragranceRebirth, undefined);
  assert.deepEqual(result.eliminations, [{ playerId: "guardian", reason: "神罚守护失败，守护者牺牲" }]);
});

test("守护觉醒持有者牺牲时正常淘汰，不进入不可能的烈焰重生冲突裁定", () => {
  const runtime = fragranceRuntime();
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { guardianStatus: "active", guardianOutcome: "failure", guardianId: "guardian" },
    awakeningRuntime: runtime,
    players: [
      { id: "target", alive: true },
      { id: "guardian", alive: true },
    ],
    round: 2,
  });
  assert.equal(result.finalized, true);
  assert.equal(result.chain.status, "completed");
  assert.equal(result.chain.terminationReason, "guardian_sacrifice");
  assert.equal(result.protectedTargetSurvives, true);
  assert.equal(result.players.find((p) => p.id === "target").alive, true);
  assert.equal(result.players.find((p) => p.id === "guardian").alive, false);
  assert.deepEqual(result.eliminations, [
    { playerId: "guardian", reason: "神罚守护失败，守护者牺牲" },
  ]);
});

test("神罚终端检查点只有真正结束时才标记 completed", () => {
  const applied = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { guardianStatus: "inactive" },
    awakeningRuntime: fragranceRuntime(),
    players: [{ id: "target", alive: true }],
    round: 2,
  });
  assert.equal(applied.finalized, true);
  assert.equal(applied.chain.status, "completed");
  assert.equal(applied.chain.terminationReason, "attack_applied");

  const blocked = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { defense: "不信", unbeliefOutcome: "success" },
    awakeningRuntime: fragranceRuntime(),
    players: [{ id: "target", alive: true }],
    round: 2,
  });
  assert.equal(blocked.finalized, true);
  assert.equal(blocked.chain.status, "completed");
  assert.equal(blocked.chain.terminationReason, "unbelief_blocked");

  const redirected = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: {
      defense: "反弹",
      availableReflectionCards: [{ playerId: "target", cardId: "r1", cardName: "反弹", sequence: 1, status: "available" }],
    },
    awakeningRuntime: fragranceRuntime(),
    players: [{ id: "target", alive: true }],
    round: 2,
  });
  assert.equal(redirected.finalized, false);
  assert.equal(redirected.chain.status, "redirected");
});

test("反弹链转移到已出局目标时终止，不重复淘汰或启动余香", () => {
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { currentTargetAlive: false },
    awakeningRuntime: fragranceRuntime(),
    players: [{ id: "target", alive: false }],
    round: 6,
  });
  assert.equal(result.finalized, true);
  assert.equal(result.chain.status, "completed");
  assert.equal(result.chain.terminationReason, "target_already_eliminated");
  assert.deepEqual(result.eliminations, []);
  assert.equal(result.awakeningRuntime.byPlayer.target.state.fragranceRebirth, undefined);
});

test("原攻击者在神罚返回前已经复活时，反弹链终止且不重复处理", () => {
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: { ...chain(), currentTargetId: "attacker", originalTargetId: "target", originalAttackerRevived: true },
    input: { currentTargetAlive: true },
    awakeningRuntime: fragranceRuntime(),
    players: [
      { id: "attacker", alive: true },
      { id: "target", alive: true },
    ],
    round: 6,
  });
  assert.equal(result.finalized, true);
  assert.equal(result.chain.status, "completed");
  assert.equal(result.chain.terminationReason, "original_attacker_revived");
  assert.deepEqual(result.eliminations, []);
});

test("不信失败后仍必须经过守护判定，守护成功则不启动余香", () => {
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { defense: "不信", unbeliefOutcome: "failed", guardianStatus: "active", guardianOutcome: "success" },
    awakeningRuntime: fragranceRuntime(),
    players: [{ id: "target", alive: true }],
    round: 2,
  });
  assert.equal(result.finalized, true);
  assert.equal(result.chain.terminationReason, "guardian_blocked");
  assert.equal(result.players[0].alive, true);
  assert.deepEqual(result.eliminations, []);
  assert.equal(result.awakeningRuntime.byPlayer.target.state.fragranceRebirth, undefined);
});

test("不信失败且守护者已出局时，神罚按正常攻击结算", () => {
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { defense: "不信", unbeliefOutcome: "failed", guardianStatus: "inactive" },
    awakeningRuntime: fragranceRuntime(),
    players: [{ id: "target", alive: true }],
    round: 2,
  });
  assert.equal(result.finalized, true);
  assert.equal(result.chain.terminationReason, "attack_applied");
  assert.equal(result.players[0].alive, false);
  assert.deepEqual(result.awakeningRuntime.byPlayer.target.state.fragranceRebirth, {
    status: "pending", eliminatedRound: 2, reviveAtRound: 6,
  });
});


test("神罚反弹到已出局玩家时先终止，不触发烈焰重生", () => {
  const runtime = {
    byPlayer: {
      target: {
        awakeningId: "awakening_04", disabled: false, used: false, state: {},
      },
    },
  };
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { isReflectedTarget: true, currentTargetAlive: false },
    awakeningRuntime: runtime,
    players: [{ id: "target", alive: false }],
    round: 2,
  });
  assert.equal(result.finalized, true);
  assert.equal(result.chain.terminationReason, "target_already_eliminated");
  assert.equal(result.awakeningRuntime.byPlayer.target.used, false);
  assert.deepEqual(result.eliminations, []);
});

test("神罚反弹命中烈焰重生持有者时先触发觉醒，不允许反弹再次转移", () => {
  const runtime = {
    byPlayer: {
      target: {
        awakeningId: "awakening_04", disabled: false, used: false, state: {},
      },
    },
  };
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: {
      isReflectedTarget: true,
      defense: "反弹",
      availableReflectionCards: [
        { playerId: "target", cardId: "reflection-1", cardName: "反弹", sequence: 1, status: "available" },
      ],
    },
    awakeningRuntime: runtime,
    players: [{ id: "target", alive: true }],
    round: 3,
  });
  assert.equal(result.finalized, true);
  assert.equal(result.chain.terminationReason, "flame_rebirth_triggered");
  assert.equal(result.players[0].alive, true);
  assert.equal(result.awakeningRuntime.byPlayer.target.used, true);
  assert.equal(result.awakeningRuntime.byPlayer.target.state.extraRoundActive, true);
  assert.deepEqual(result.eliminations, []);
});

test("烈焰重生额外存活轮次中再次被反弹神罚命中时立即淘汰", () => {
  const runtime = {
    byPlayer: {
      target: {
        awakeningId: "awakening_04", disabled: false, used: true,
        state: { extraRoundActive: true, finalRound: 4 },
      },
    },
  };
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { isReflectedTarget: true, defense: "反弹" },
    awakeningRuntime: runtime,
    players: [{ id: "target", alive: true }],
    round: 4,
  });
  assert.equal(result.finalized, true);
  assert.equal(result.chain.terminationReason, "flame_rebirth_extra_round_ended");
  assert.equal(result.players[0].alive, false);
  assert.equal(result.awakeningRuntime.byPlayer.target.state.eliminatedDuringExtraRound, true);
  assert.equal(result.eliminations.length, 1);
});

test("烈焰重生额外存活轮次之后再次被反弹神罚命中时正常淘汰", () => {
  const runtime = {
    byPlayer: {
      target: {
        awakeningId: "awakening_04", disabled: false, used: true,
        state: { extraRoundActive: false, finalRound: 4 },
      },
    },
  };
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { isReflectedTarget: true, defense: "反弹" },
    awakeningRuntime: runtime,
    players: [{ id: "target", alive: true }],
    round: 5,
  });
  assert.equal(result.finalized, true);
  assert.equal(result.chain.terminationReason, "attack_applied");
  assert.equal(result.players[0].alive, false);
  assert.equal(result.eliminations.length, 1);
});

test("神罚守护牺牲者与守护觉醒记录不一致时拒绝结算且不修改输入", () => {
  const runtime = fragranceRuntime();
  runtime.byPlayer.guardian.awakeningId = "awakening_04";
  const players = [
    { id: "target", alive: true },
    { id: "guardian", alive: true },
  ];
  const runtimeBefore = structuredClone(runtime);
  const playersBefore = structuredClone(players);
  assert.throws(() => settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { guardianStatus: "active", guardianOutcome: "failure", guardianId: "guardian" },
    awakeningRuntime: runtime,
    players,
    round: 2,
  }), /divine_guardian_awakening_mismatch/);
  assert.deepEqual(runtime, runtimeBefore);
  assert.deepEqual(players, playersBefore);
});

test("神罚反弹实际淘汰余香持有者时启动延迟复活计时", () => {
  const runtime = fragranceRuntime();
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: chain(),
    input: { isReflectedTarget: true },
    awakeningRuntime: runtime,
    players: [{ id: "target", alive: true, lastWords: "遗言" }],
    round: 2,
  });
  assert.equal(result.finalized, true);
  assert.equal(result.players[0].alive, false);
  assert.equal(result.players[0].lastWords, null);
  assert.deepEqual(result.awakeningRuntime.byPlayer.target.state.fragranceRebirth, {
    status: "pending", eliminatedRound: 2, reviveAtRound: 6,
  });
});

test("神罚反弹返回已复活的原攻击者时终止，不重复淘汰", () => {
  const runtime = fragranceRuntime();
  const players = [{ id: "attacker", alive: true, lastWords: null }];
  const result = settleDivinePunishmentTerminalCheckpoint({
    state: { attackerId: "attacker", currentTargetId: "attacker", originalTargetId: "target" },
    input: { isReflectedTarget: true, originalAttackerRevived: true },
    awakeningRuntime: runtime,
    players,
    round: 6,
  });
  assert.equal(result.finalized, true);
  assert.equal(result.chain.terminationReason, "original_attacker_revived");
  assert.deepEqual(result.eliminations, []);
  assert.equal(result.players[0].alive, true);
  assert.equal(result.awakeningRuntime.byPlayer.target.state.fragranceRebirth.status, undefined);
});

