import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGlobalArbitrationRuleDescriptor,
  buildReusableArbitrationOutcome,
  matchGlobalArbitrationRule,
  planGlobalArbitrationReuse,
} from "./arbitration-rule-runtime.js";

const snapshot = (overrides = {}) => ({
  room: { id: "room-one", status: "waiting", phase: "opening", version: 12 },
  event: {
    eventKey: "opening-effect-card:11111111-1111-4111-8111-111111111111",
    phase: "opening",
    triggerReason: "uncovered_combination",
    issue: "换帅：目标职业身份组合未覆盖",
    affectedScopes: ["awakening", "identity_changes"],
    involvedPlayerIds: ["player-one", "player-two"],
    ...overrides,
  },
});

test("global rule descriptor ignores room/player IDs and volatile event UUIDs", () => {
  const first = buildGlobalArbitrationRuleDescriptor(snapshot());
  const second = buildGlobalArbitrationRuleDescriptor(snapshot({
    eventKey: "opening-effect-card:22222222-2222-4222-8222-222222222222",
    involvedPlayerIds: ["player-three", "player-four"],
  }));
  assert.equal(first.eligible, true);
  assert.deepEqual(first.condition, second.condition);
  assert.equal(first.ruleKey, second.ruleKey);
});

test("global rule descriptor does not merge merely similar but different issues", () => {
  const first = buildGlobalArbitrationRuleDescriptor(snapshot());
  const different = buildGlobalArbitrationRuleDescriptor(snapshot({ issue: "反水：目标阵营组合未覆盖" }));
  assert.notEqual(first.ruleKey, different.ruleKey);
});

test("only successfully applied typed candidates can become reusable outcomes", () => {
  assert.equal(buildReusableArbitrationOutcome({
    status: "confirmed",
    resolution_payload: { kind: "candidate", candidate: { id: "swap_roles" } },
  }).eligible, false);
  assert.equal(buildReusableArbitrationOutcome({
    status: "applied",
    resolution_payload: { kind: "custom", description: "特殊处理" },
  }).eligible, false);
  assert.equal(buildReusableArbitrationOutcome({
    status: "applied",
    resolution_payload: { kind: "candidate", candidate: { id: "unknown" } },
  }).eligible, false);
  assert.deepEqual(buildReusableArbitrationOutcome({
    status: "applied",
    resolution_payload: { kind: "candidate", candidate: { id: "swap_roles", label: "交换身份" } },
  }), {
    eligible: true,
    outcome: { kind: "candidate", candidate: { id: "swap_roles", label: "交换身份" } },
  });
});

test("global rule matches only an exact semantic condition and executable outcome", () => {
  const descriptor = buildGlobalArbitrationRuleDescriptor(snapshot());
  const rule = {
    active: true,
    condition: descriptor.condition,
    outcome: { kind: "candidate", candidate: { id: "swap_roles", label: "交换身份" } },
  };
  assert.equal(matchGlobalArbitrationRule(rule, descriptor).matched, true);
  const jsonbReordered = {
    active: true,
    condition: {
      eventKey: rule.condition.eventKey,
      issue: rule.condition.issue,
      affectedScopes: rule.condition.affectedScopes,
      triggerReason: rule.condition.triggerReason,
      phase: rule.condition.phase,
      schemaVersion: rule.condition.schemaVersion,
    },
    outcome: rule.outcome,
  };
  assert.equal(matchGlobalArbitrationRule(jsonbReordered, descriptor).matched, true);
  assert.equal(matchGlobalArbitrationRule({
    ...rule, condition: { ...rule.condition, issue: "another issue" },
  }, descriptor).matched, false);
  assert.equal(matchGlobalArbitrationRule({
    ...rule, outcome: { kind: "custom", description: "do something" },
  }, descriptor).matched, false);
});


test("event key normalization changes only standalone UUID segments", () => {
  const volatileA = buildGlobalArbitrationRuleDescriptor(snapshot({
    eventKey: "opening-effect-card:11111111-1111-4111-8111-111111111111",
    issue: "对象 11111111-1111-4111-8111-111111111111 的职业组合",
  }));
  const volatileB = buildGlobalArbitrationRuleDescriptor(snapshot({
    eventKey: "opening-effect-card:22222222-2222-4222-8222-222222222222",
    issue: "对象 11111111-1111-4111-8111-111111111111 的职业组合",
  }));
  assert.equal(volatileA.ruleKey, volatileB.ruleKey);

  const meaningfulA = buildGlobalArbitrationRuleDescriptor(snapshot({
    eventKey: "effect:card-11111111-1111-4111-8111-111111111111:target-a",
  }));
  const meaningfulB = buildGlobalArbitrationRuleDescriptor(snapshot({
    eventKey: "effect:card-22222222-2222-4222-8222-222222222222:target-a",
  }));
  assert.notEqual(meaningfulA.ruleKey, meaningfulB.ruleKey);
});


test("previous exact global ruling is automatically reused and retained for audit", () => {
  const descriptor = buildGlobalArbitrationRuleDescriptor(snapshot());
  const rule = {
    id: "global-rule-1",
    active: true,
    conflicted: false,
    condition: descriptor.condition,
    outcome: { kind: "candidate", candidate: { id: "swap_roles", label: "交换身份" } },
  };
  const plan = planGlobalArbitrationReuse([rule], descriptor);
  assert.equal(plan.action, "auto_apply_candidate");
  assert.equal(plan.ruleId, "global-rule-1");
  assert.deepEqual(plan.outcome, rule.outcome);
  assert.deepEqual(plan.previousRuling, {
    ruleId: "global-rule-1",
    outcome: rule.outcome,
  });
  assert.equal(planGlobalArbitrationReuse([], descriptor).action, "host_review");
  assert.equal(planGlobalArbitrationReuse([{ ...rule, active: false }], descriptor).action, "host_review");
  assert.equal(planGlobalArbitrationReuse([{ ...rule, conflicted: true, active: false }], descriptor).reason, "global_rule_conflicted");
});

test("global reuse planner refuses multiple matches and incomplete signatures", () => {
  const descriptor = buildGlobalArbitrationRuleDescriptor(snapshot());
  const rule = {
    id: "global-rule",
    active: true,
    conflicted: false,
    condition: descriptor.condition,
    outcome: { kind: "candidate", candidate: { id: "no_state_change", label: "维持当前状态" } },
  };
  const duplicated = [{ ...rule, id: "one" }, { ...rule, id: "two" }];
  assert.equal(planGlobalArbitrationReuse(duplicated, descriptor).reason, "multiple_global_rules_matched");
  assert.equal(planGlobalArbitrationReuse([rule], { eligible: false, reason: "incomplete" }).reason, "incomplete");
});


test("phase, trigger reason, affected scope and event key are independent safety boundaries", () => {
  const base = buildGlobalArbitrationRuleDescriptor(snapshot());
  for (const override of [
    { phase: "night" },
    { triggerReason: "rule_conflict" },
    { affectedScopes: ["awakening"] },
    { eventKey: "opening-effect-card:other-target" },
  ]) {
    const changed = buildGlobalArbitrationRuleDescriptor(snapshot(override));
    assert.equal(changed.eligible, true);
    assert.notEqual(changed.ruleKey, base.ruleKey);
    const rule = {
      active: true,
      conflicted: false,
      condition: base.condition,
      outcome: { kind: "candidate", candidate: { id: "no_state_change" } },
    };
    assert.equal(planGlobalArbitrationReuse([rule], changed).action, "host_review");
  }
});

test("conflicted historical rulings block automatic reuse even when inactive", () => {
  const descriptor = buildGlobalArbitrationRuleDescriptor(snapshot());
  const conflictedRule = {
    id: "conflicted-rule",
    active: false,
    conflicted: true,
    condition: descriptor.condition,
    outcome: { kind: "candidate", candidate: { id: "no_state_change" } },
  };
  const plan = planGlobalArbitrationReuse([conflictedRule], descriptor);
  assert.equal(plan.action, "host_review");
  assert.equal(plan.reason, "global_rule_conflicted");
});

test("duplicate matching rulings never select an arbitrary historical outcome", () => {
  const descriptor = buildGlobalArbitrationRuleDescriptor(snapshot());
  const base = {
    active: true,
    conflicted: false,
    condition: descriptor.condition,
  };
  const plan = planGlobalArbitrationReuse([
    { ...base, id: "rule-a", outcome: { kind: "candidate", candidate: { id: "no_state_change" } } },
    { ...base, id: "rule-b", outcome: { kind: "candidate", candidate: { id: "swap_roles" } } },
  ], descriptor);
  assert.equal(plan.action, "host_review");
  assert.equal(plan.reason, "multiple_global_rules_matched");
});


test("inactive and conflicted exact rules never auto-apply even if their outcome is valid", () => {
  const descriptor = buildGlobalArbitrationRuleDescriptor(snapshot());
  const valid = {
    id: "historical-rule",
    condition: descriptor.condition,
    outcome: { kind: "candidate", candidate: { id: "no_state_change", label: "维持当前状态" } },
  };
  for (const rule of [
    { ...valid, active: false, conflicted: false },
    { ...valid, active: true, conflicted: true },
    { ...valid, active: false, conflicted: true },
  ]) {
    assert.equal(matchGlobalArbitrationRule(rule, descriptor).matched, false);
    assert.equal(planGlobalArbitrationReuse([rule], descriptor).action, "host_review");
  }
});

test("corrupted condition and unsupported stored outcomes are rejected", () => {
  const descriptor = buildGlobalArbitrationRuleDescriptor(snapshot());
  const base = {
    id: "corrupted-rule",
    active: true,
    conflicted: false,
    condition: descriptor.condition,
    outcome: { kind: "candidate", candidate: { id: "no_state_change" } },
  };
  const corruptedCondition = { ...base, condition: { ...base.condition, schemaVersion: 99 } };
  const unsupportedOutcome = { ...base, outcome: { kind: "candidate", candidate: { id: "custom_magic" } } };
  assert.equal(planGlobalArbitrationReuse([corruptedCondition], descriptor).action, "host_review");
  assert.equal(planGlobalArbitrationReuse([unsupportedOutcome], descriptor).action, "host_review");
});
