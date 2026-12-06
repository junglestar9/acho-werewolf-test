import test from "node:test";
import assert from "node:assert/strict";
import { validateGlobalArbitrationSpecialState } from "./global-arbitration-special-state.js";

const baseline = () => ({
  match: { id: "match-1", matchNumber: 1, status: "active", gameStarted: true },
  cards: [{ id: "card-1", player_id: "p1", status: "available", metadata: { quota: 1 } }],
  submissions: [{ id: "submission-1", card_id: "card-1", status: "completed", result_payload: { ok: true } }],
  cardLogs: [{ id: "log-1", action: "used", details: { result: "success" } }],
  awakenings: [{ id: "awakening-1", player_id: "p1", remaining_uses: 2, effect_state: { active: true } }],
  awakeningEvents: [{ id: "event-1", event_type: "activated", payload: { target: "p2" } }],
});

test("special-system freshness accepts unchanged card and awakening snapshots", () => {
  assert.deepEqual(validateGlobalArbitrationSpecialState(baseline(), baseline()), { valid: true });
});

test("special-system freshness rejects changed card status, quota metadata, or submissions", () => {
  const cards = baseline();
  cards.cards[0].status = "used";
  assert.equal(validateGlobalArbitrationSpecialState(baseline(), cards).system, "cards");
  const submissions = baseline();
  submissions.submissions[0].result_payload = { ok: false };
  assert.equal(validateGlobalArbitrationSpecialState(baseline(), submissions).system, "submissions");
});

test("special-system freshness rejects changed awakening uses, effect state, or event history", () => {
  const awakenings = baseline();
  awakenings.awakenings[0].remaining_uses = 1;
  assert.equal(validateGlobalArbitrationSpecialState(baseline(), awakenings).system, "awakenings");
  const events = baseline();
  events.awakeningEvents[0].payload.target = "p3";
  assert.equal(validateGlobalArbitrationSpecialState(baseline(), events).system, "awakeningEvents");
});

test("special-system freshness rejects a changed active match", () => {
  const current = baseline();
  current.match.status = "finished";
  assert.equal(validateGlobalArbitrationSpecialState(baseline(), current).system, "match");
});
