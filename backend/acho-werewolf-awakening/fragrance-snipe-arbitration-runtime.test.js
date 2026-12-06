import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFragranceSnipeArbitrationCase,
  buildReusableFragranceSnipeOutcome,
  validateReusableFragranceSnipeOutcome,
  validateFragranceSnipeHostResolution,
} from "./fragrance-snipe-arbitration-runtime.js";

const holder = { id: "ranger-id", seat: 1, role: "hunter" };
const target = { id: "target-id", seat: 2, role: "villager" };
const guardian = { id: "guardian-id", seat: 3, role: "seer" };
const deaths = [
  { id: holder.id, reason: "寻香魅影游侠主动攻击，双方出局" },
  { id: target.id, reason: "被寻香魅影游侠攻击带走" },
];
const interception = {
  required: true, source: "night_resolve",
  pending: { guardianId: guardian.id, targetId: target.id, reason: "守护拦截" },
};

test("opens a host ruling only for a guardian interception involving the snipe pair", () => {
  const result = buildFragranceSnipeArbitrationCase({
    round: 1, snipeHolder: holder, snipeTarget: target, deaths, interception,
    players: [holder, target, guardian],
  });
  assert.equal(result.required, true);
  assert.deepEqual(result.event.affectedScopes, ["night_resolution", "awakening", "hunter_actions"]);
  assert.equal(result.context.guardianTargetId, target.id);
  assert.match(result.event.eventKey, /target:hunter:villager:seer/);
});

test("does not open arbitration for an unrelated interception", () => {
  const result = buildFragranceSnipeArbitrationCase({
    snipeHolder: holder, snipeTarget: target, deaths,
    interception: { required: true, pending: { guardianId: guardian.id, targetId: "other-id" } },
  });
  assert.equal(result.required, false);
});

test("semantic signature is reusable across rooms but changes when the collision differs", () => {
  const first = buildFragranceSnipeArbitrationCase({
    round: 1, snipeHolder: holder, snipeTarget: target, deaths, interception,
    players: [holder, target, guardian],
  });
  const otherGuardian = { ...guardian, role: "witch" };
  const changed = buildFragranceSnipeArbitrationCase({
    round: 8, snipeHolder: holder, snipeTarget: target, deaths, interception,
    players: [holder, target, otherGuardian],
  });
  assert.equal(first.event.eventKey, first.context.signature);
  assert.notEqual(first.event.eventKey, changed.event.eventKey);
});

const completeResult = {
  signature: "fragrance_snipe_interception:target:hunter:villager:seer:守护拦截:villager:night_resolve",
  eliminatedPlayerIds: [holder.id, target.id],
  pendingHunterPlayerIds: [],
  survivingPlayerIds: [guardian.id],
  remainingEliminations: [],
  awakeningTriggers: [],
  continuation: { kind: "night_resolve", context: { wolfTargetId: null, witchSaved: false } },
};

test("only a complete, applied host ruling can be reused", () => {
  const ruling = { status: "applied", resolution_payload: {
    kind: "fragrance_snipe_resolution", result: completeResult,
  }};
  const reusable = buildReusableFragranceSnipeOutcome(ruling);
  assert.equal(reusable.eligible, true);
  assert.deepEqual(validateReusableFragranceSnipeOutcome(reusable.outcome,
    new Set([holder.id, target.id, guardian.id]), completeResult.signature), { valid: true });
});

test("rejects incomplete, overlapping, stale and semantically mismatched outcomes", () => {
  const incomplete = buildReusableFragranceSnipeOutcome({ status: "applied", resolution_payload: {
    kind: "fragrance_snipe_resolution",
    result: { eliminatedPlayerIds: [holder.id], pendingHunterPlayerIds: [], survivingPlayerIds: [] },
  }});
  assert.equal(incomplete.eligible, false);

  const overlap = validateReusableFragranceSnipeOutcome({ kind: "fragrance_snipe_resolution", result: {
    ...completeResult, pendingHunterPlayerIds: [holder.id],
  }}, new Set([holder.id, target.id, guardian.id]));
  assert.equal(overlap.valid, false);

  const stale = validateReusableFragranceSnipeOutcome({ kind: "fragrance_snipe_resolution", result: {
    ...completeResult, survivingPlayerIds: ["gone-id"],
  }}, new Set([holder.id, target.id]));
  assert.equal(stale.valid, false);

  const mismatch = validateReusableFragranceSnipeOutcome({ kind: "fragrance_snipe_resolution", result: completeResult },
    new Set([holder.id, target.id, guardian.id]), "different-signature");
  assert.deepEqual(mismatch, { valid: false, reason: "fragrance_snipe_signature_mismatch" });
});

test("host resolution must classify every involved participant exactly once", () => {
  const outcome = { kind: "fragrance_snipe_resolution", result: completeResult };
  assert.deepEqual(validateFragranceSnipeHostResolution(
    outcome, [holder.id, target.id, guardian.id], completeResult.signature,
  ), { valid: true });
  assert.equal(validateFragranceSnipeHostResolution(
    outcome, [holder.id, target.id, guardian.id, "fourth-id"], completeResult.signature,
  ).reason, "fragrance_snipe_resolution_classification_incomplete");
  assert.equal(validateFragranceSnipeHostResolution(
    { ...outcome, result: { ...completeResult, survivingPlayerIds: [holder.id] } },
    [holder.id, target.id, guardian.id], completeResult.signature,
  ).reason, "fragrance_snipe_resolution_overlap");
  assert.equal(validateFragranceSnipeHostResolution(
    outcome, [holder.id, target.id, guardian.id], "stale-signature",
  ).reason, "fragrance_snipe_signature_mismatch");
});
