import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFragranceSnipeArbitrationCase,
  buildReusableFragranceSnipeOutcome,
  validateReusableFragranceSnipeOutcome,
} from "./fragrance-snipe-arbitration-runtime.js";

const holder = { id: "ranger-id", seat: 1 };
const target = { id: "target-id", seat: 2 };
const deaths = [
  { id: holder.id, reason: "寻香魅影游侠主动攻击，双方出局" },
  { id: target.id, reason: "被寻香魅影游侠攻击带走" },
];
const interception = { required: true, pending: { guardianId: "guardian-id", targetId: target.id } };

test("opens a host ruling only for a guardian interception involving the snipe pair", () => {
  const result = buildFragranceSnipeArbitrationCase({
    round: 1, snipeHolder: holder, snipeTarget: target, deaths, interception,
    players: [holder, target, { id: "guardian-id", seat: 3 }],
  });
  assert.equal(result.required, true);
  assert.deepEqual(result.event.affectedScopes, ["night_resolution", "awakening", "hunter_actions"]);
  assert.equal(result.context.guardianTargetId, target.id);
});

test("does not open arbitration for an unrelated interception", () => {
  const result = buildFragranceSnipeArbitrationCase({
    snipeHolder: holder, snipeTarget: target, deaths,
    interception: { required: true, pending: { guardianId: "guardian-id", targetId: "other-id" } },
  });
  assert.equal(result.required, false);
});

test("only a complete, applied host ruling can be reused", () => {
  const ruling = { status: "applied", resolution_payload: {
    kind: "fragrance_snipe_resolution",
    result: {
      eliminatedPlayerIds: [holder.id, target.id],
      pendingHunterPlayerIds: [],
      survivingPlayerIds: ["guardian-id"],
    },
  }};
  const reusable = buildReusableFragranceSnipeOutcome(ruling);
  assert.equal(reusable.eligible, true);
  assert.deepEqual(validateReusableFragranceSnipeOutcome(reusable.outcome,
    new Set([holder.id, target.id, "guardian-id"])), { valid: true });
});

test("rejects overlapping player outcome sets and stale player references", () => {
  const overlap = buildReusableFragranceSnipeOutcome({ status: "applied", resolution_payload: {
    kind: "fragrance_snipe_resolution",
    result: { eliminatedPlayerIds: [holder.id], pendingHunterPlayerIds: [holder.id], survivingPlayerIds: [] },
  }});
  assert.equal(overlap.eligible, false);
  const stale = buildReusableFragranceSnipeOutcome({ status: "applied", resolution_payload: {
    kind: "fragrance_snipe_resolution",
    result: { eliminatedPlayerIds: [holder.id], pendingHunterPlayerIds: [], survivingPlayerIds: ["gone-id"] },
  }});
  assert.equal(validateReusableFragranceSnipeOutcome(stale.outcome, new Set([holder.id])).valid, false);
});
