/**
 * Independent effect-card ledger for Acho Werewolf v102.
 *
 * This module enforces only the shared card lifecycle and quota rules.
 * It deliberately does not implement card effects or unresolved cross-system
 * priorities. Callers must persist the returned ledger atomically.
 */

export const EFFECT_CARD_NAMES = Object.freeze([
  "换帅", "不信", "复活", "遗志", "反水",
  "视奸", "点石成渣", "移花接木", "神罚", "反弹",
]);

const clone = (value) => structuredClone(value);
const fail = (code) => {
  const error = new Error(code);
  error.code = code;
  throw error;
};
const assert = (condition, code) => { if (!condition) fail(code); };

export function createEffectCardLedger(matchId) {
  assert(String(matchId || "").trim(), "match_id_required");
  return {
    version: 1,
    matchId: String(matchId),
    cards: [],
    submissions: [],
    nextSequence: 1,
  };
}

/**
 * Every physical card is a separate record. Duplicate card names are valid.
 * All acquired cards count toward the per-player, per-match cap of two,
 * including used, frozen, invalidated and reclaimed cards.
 */
export function grantEffectCard(ledger, {
  playerId, cardName, source, grantedAt = new Date().toISOString(),
  countsTowardRoundQuota = true,
}) {
  assert(EFFECT_CARD_NAMES.includes(cardName), "unknown_effect_card");
  assert(String(playerId || "").trim(), "player_id_required");
  assert(["awakening_designated", "match_random", "slash", "host"].includes(source), "invalid_card_source");

  const owned = ledger.cards.filter((card) => card.playerId === String(playerId));
  assert(owned.length < 2, "player_effect_card_match_cap_reached");

  const card = {
    cardId: crypto.randomUUID(),
    playerId: String(playerId),
    cardName,
    source,
    sequence: ledger.nextSequence,
    grantedAt,
    status: "available",
    countsTowardRoundQuota: source === "slash" ? false : countsTowardRoundQuota,
    usedAt: null,
    usedRound: null,
    invalidReason: null,
  };
  const next = clone(ledger);
  next.nextSequence += 1;
  next.cards.push(card);
  return { ledger: next, card };
}

export function getPlayerEffectCards(ledger, playerId) {
  return ledger.cards
    .filter((card) => card.playerId === String(playerId))
    .sort((a, b) => a.sequence - b.sequence)
    .map((card) => ({ ...card }));
}

export function canSubmitEffectCard(ledger, {
  playerId, cardId, round, playerAlive = true, matchActive = true,
}) {
  if (!matchActive || !playerAlive) return { ok: false, reason: "player_cannot_use_cards" };
  const card = ledger.cards.find((item) => item.cardId === String(cardId));
  if (!card || card.playerId !== String(playerId)) return { ok: false, reason: "card_not_owned" };
  if (card.status !== "available") return { ok: false, reason: "card_not_available" };
  if (ledger.submissions.some((item) => item.cardId === card.cardId &&
      ["awaiting_confirmation", "processing", "executed"].includes(item.status))) {
    return { ok: false, reason: "card_already_submitted" };
  }
  const priorUse = ledger.submissions.find((item) => item.cardId === card.cardId && item.status === "executed");
  if (priorUse) return { ok: false, reason: "card_already_used_this_match" };

  if (card.countsTowardRoundQuota) {
    const roundCount = ledger.submissions.filter((item) =>
      item.playerId === String(playerId) &&
      Number(item.round) === Number(round) &&
      item.countsTowardRoundQuota &&
      ["awaiting_confirmation", "processing", "executed"].includes(item.status)
    ).length;
    if (roundCount >= 2) return { ok: false, reason: "round_card_quota_reached" };
  }
  return { ok: true, card: { ...card } };
}

/** Submit is editable and does not consume a card or quota. */
export function submitEffectCard(ledger, input) {
  const check = canSubmitEffectCard(ledger, input);
  assert(check.ok, check.reason);
  const next = clone(ledger);
  const submission = {
    submissionId: crypto.randomUUID(),
    sequence: next.nextSequence++,
    cardId: String(input.cardId),
    playerId: String(input.playerId),
    round: Number(input.round),
    countsTowardRoundQuota: check.card.countsTowardRoundQuota,
    status: "awaiting_confirmation",
    submittedAt: new Date().toISOString(),
    confirmedAt: null,
    completedAt: null,
    result: null,
  };
  next.submissions.push(submission);
  return { ledger: next, submission };
}

/** Final confirmation reserves the card and round quota while processing. */
export function confirmEffectCard(ledger, submissionId) {
  const next = clone(ledger);
  const item = next.submissions.find((entry) => entry.submissionId === String(submissionId));
  assert(item, "submission_not_found");
  assert(item.status === "awaiting_confirmation", "submission_not_confirmable");
  const card = next.cards.find((entry) => entry.cardId === item.cardId);
  assert(card?.status === "available", "card_not_available");
  if (item.countsTowardRoundQuota) {
    const usedInRound = next.submissions.filter((entry) =>
      entry.submissionId !== item.submissionId &&
      entry.playerId === item.playerId &&
      Number(entry.round) === Number(item.round) &&
      entry.countsTowardRoundQuota &&
      ["awaiting_confirmation", "processing", "executed"].includes(entry.status)
    ).length;
    assert(usedInRound < 2, "round_card_quota_reached");
  }
  item.status = "processing";
  item.confirmedAt = new Date().toISOString();
  return { ledger: next, submission: { ...item } };
}

/** Host refusal preserves the card and does not count toward the round quota. */
export function rejectEffectCard(ledger, submissionId, reason = "host_rejected") {
  const next = clone(ledger);
  const item = next.submissions.find((entry) => entry.submissionId === String(submissionId));
  assert(item, "submission_not_found");
  assert(item.status === "awaiting_confirmation", "submission_not_rejectable");
  item.status = "rejected";
  item.result = { reason: String(reason) };
  return { ledger: next, submission: { ...item } };
}

/** Cancellation is allowed before confirmation, or by host while processing. */
export function cancelEffectCard(ledger, submissionId, { host = false } = {}) {
  const next = clone(ledger);
  const item = next.submissions.find((entry) => entry.submissionId === String(submissionId));
  assert(item, "submission_not_found");
  assert(item.status === "awaiting_confirmation" ||
    (host && item.status === "processing"), "submission_not_cancellable");
  item.status = "cancelled";
  item.result = { reason: host ? "host_cancelled" : "player_cancelled" };
  return { ledger: next, submission: { ...item } };
}

/** Only successful execution consumes the card. The effect itself is caller-owned. */
export function completeEffectCard(ledger, submissionId, result = {}) {
  const next = clone(ledger);
  const item = next.submissions.find((entry) => entry.submissionId === String(submissionId));
  assert(item, "submission_not_found");
  assert(item.status === "processing", "submission_not_processing");
  const card = next.cards.find((entry) => entry.cardId === item.cardId);
  assert(card?.status === "available", "card_not_available");
  item.status = "executed";
  item.completedAt = new Date().toISOString();
  item.result = clone(result);
  card.status = "used";
  card.usedAt = item.completedAt;
  card.usedRound = item.round;
  return { ledger: next, submission: { ...item }, card: { ...card } };
}

export function freezePlayerEffectCards(ledger, playerId) {
  const next = clone(ledger);
  for (const card of next.cards) {
    if (card.playerId === String(playerId) && card.status === "available") card.status = "frozen";
  }
  return next;
}

export function restorePlayerEffectCards(ledger, playerId) {
  const next = clone(ledger);
  for (const card of next.cards) {
    if (card.playerId === String(playerId) && card.status === "frozen") card.status = "available";
  }
  return next;
}

export function invalidatePlayerEffectCards(ledger, playerId, reason = "player_left") {
  const next = clone(ledger);
  for (const card of next.cards) {
    if (card.playerId === String(playerId) && ["available", "frozen"].includes(card.status)) {
      card.status = "invalid";
      card.invalidReason = String(reason);
    }
  }
  return next;
}

/** Card recall is pre-game only. Acquired-card cap is not reduced by recall. */
export function reclaimEffectCard(ledger, cardId, { gameStarted = false } = {}) {
  assert(!gameStarted, "cards_cannot_be_reclaimed_after_game_start");
  const next = clone(ledger);
  const card = next.cards.find((entry) => entry.cardId === String(cardId));
  assert(card, "card_not_found");
  assert(card.status === "available", "card_not_reclaimable");
  card.status = "reclaimed";
  return { ledger: next, card: { ...card } };
}
