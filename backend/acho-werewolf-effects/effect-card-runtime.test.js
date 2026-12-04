import test from "node:test";
import assert from "node:assert/strict";
import {
  createEffectCardLedger, grantEffectCard, submitEffectCard,
  confirmEffectCard, completeEffectCard, rejectEffectCard,
  cancelEffectCard, freezePlayerEffectCards, restorePlayerEffectCards,
  invalidatePlayerEffectCards, reclaimEffectCard, canSubmitEffectCard,
} from "./effect-card-runtime.js";

function grant(ledger, playerId, cardName, source = "host") {
  return grantEffectCard(ledger, { playerId, cardName, source }).ledger;
}

test("separate physical cards with duplicate names count toward two-card match cap", () => {
  let ledger = createEffectCardLedger("match-1");
  ledger = grant(ledger, "p1", "反弹", "match_random");
  ledger = grant(ledger, "p1", "反弹", "slash");
  assert.equal(ledger.cards.length, 2);
  assert.throws(() => grant(ledger, "p1", "不信"), /player_effect_card_match_cap_reached/);
});

test("slash card is excluded from round quota but still counts toward match cap", () => {
  let ledger = createEffectCardLedger("match-1");
  ledger = grant(ledger, "p1", "反弹", "slash");
  ledger = grant(ledger, "p1", "不信", "host");
  assert.equal(ledger.cards[0].countsTowardRoundQuota, false);
  assert.equal(ledger.cards[1].countsTowardRoundQuota, true);
});

test("two ordinary cards per round; opening-round use is represented as round one", () => {
  let ledger = createEffectCardLedger("match-1");
  ledger = grant(grant(ledger, "p1", "不信"), "p1", "反弹");
  // Seed a third record directly to test the round-quota guard independently
  // from the separate two-card-per-match acquisition cap.
  ledger.cards.push({ ...ledger.cards[1], cardId: "quota-fixture-card-3", sequence: 3, cardName: "神罚" });
  for (const card of ledger.cards.slice(0, 2)) {
    let result = submitEffectCard(ledger, { playerId: "p1", cardId: card.cardId, round: 1 });
    ledger = confirmEffectCard(result.ledger, result.submission.submissionId).ledger;
    ledger = completeEffectCard(ledger, result.submission.submissionId).ledger;
  }
  assert.equal(canSubmitEffectCard(ledger, {
    playerId: "p1", cardId: ledger.cards[2].cardId, round: 1,
  }).reason, "round_card_quota_reached");
  assert.equal(canSubmitEffectCard(ledger, {
    playerId: "p1", cardId: ledger.cards[2].cardId, round: 2,
  }).ok, true);
});

test("reject and pre-confirm cancel preserve card and do not spend quota", () => {
  let ledger = grant(createEffectCardLedger("m"), "p", "不信");
  let s = submitEffectCard(ledger, { playerId: "p", cardId: ledger.cards[0].cardId, round: 1 });
  ledger = rejectEffectCard(s.ledger, s.submission.submissionId).ledger;
  assert.equal(ledger.cards[0].status, "available");
  s = submitEffectCard(ledger, { playerId: "p", cardId: ledger.cards[0].cardId, round: 1 });
  ledger = cancelEffectCard(s.ledger, s.submission.submissionId).ledger;
  assert.equal(ledger.cards[0].status, "available");
});

test("freeze, revive restore, and leave invalidation preserve acquisition history", () => {
  let ledger = grant(createEffectCardLedger("m"), "p", "复活");
  ledger = freezePlayerEffectCards(ledger, "p");
  assert.equal(ledger.cards[0].status, "frozen");
  ledger = restorePlayerEffectCards(ledger, "p");
  assert.equal(ledger.cards[0].status, "available");
  ledger = invalidatePlayerEffectCards(ledger, "p");
  assert.equal(ledger.cards[0].status, "invalid");
  assert.equal(ledger.cards.length, 1);
});

test("reclaim only before game starts and does not erase acquisition", () => {
  let ledger = grant(createEffectCardLedger("m"), "p", "换帅");
  assert.throws(() => reclaimEffectCard(ledger, ledger.cards[0].cardId, { gameStarted: true }),
    /cards_cannot_be_reclaimed_after_game_start/);
  ledger = reclaimEffectCard(ledger, ledger.cards[0].cardId).ledger;
  assert.equal(ledger.cards[0].status, "reclaimed");
  assert.equal(ledger.cards.length, 1);
});

test("confirmed processing reserves a submission and cannot be player-cancelled", () => {
  let ledger = grant(createEffectCardLedger("m"), "p", "神罚");
  const s = submitEffectCard(ledger, { playerId: "p", cardId: ledger.cards[0].cardId, round: 1 });
  ledger = confirmEffectCard(s.ledger, s.submission.submissionId).ledger;
  assert.throws(() => cancelEffectCard(ledger, s.submission.submissionId), /submission_not_cancellable/);
  ledger = cancelEffectCard(ledger, s.submission.submissionId, { host: true }).ledger;
  assert.equal(ledger.cards[0].status, "available");
});

test("quota is rechecked at final confirmation to prevent concurrent draft overrun", () => {
  let ledger = grant(grant(createEffectCardLedger("m"), "p", "不信"), "p", "反弹");
  // Defensive boundary fixture: the normal grant path caps acquisition at two,
  // so seed a third pending submission to exercise the independent final check.
  ledger.cards.push({ ...ledger.cards[1], cardId: "quota-fixture-card-3", sequence: 3, cardName: "神罚" });
  const first = submitEffectCard(ledger, { playerId: "p", cardId: ledger.cards[0].cardId, round: 1 });
  ledger = first.ledger;
  const second = submitEffectCard(ledger, { playerId: "p", cardId: ledger.cards[1].cardId, round: 1 });
  ledger = second.ledger;
  // Simulate two concurrent drafts that were both accepted from an earlier
  // snapshot. The final-confirmation guard must reject the later one.
  ledger.submissions.push({
    submissionId: "quota-fixture-submission-3",
    sequence: 3,
    cardId: ledger.cards[2].cardId,
    playerId: "p",
    round: 1,
    countsTowardRoundQuota: true,
    status: "awaiting_confirmation",
    submittedAt: new Date().toISOString(),
    confirmedAt: null,
    completedAt: null,
    result: null,
  });
  ledger = confirmEffectCard(ledger, first.submission.submissionId).ledger;
  ledger = confirmEffectCard(ledger, second.submission.submissionId).ledger;
  assert.throws(() => confirmEffectCard(ledger, "quota-fixture-submission-3"),
    /round_card_quota_reached/);
});
