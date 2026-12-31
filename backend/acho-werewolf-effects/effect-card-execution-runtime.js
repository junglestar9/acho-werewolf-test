/**
 * Safe execution boundary for the ten independent effect cards (v102).
 *
 * This module intentionally contains no invented card effects. A card can run
 * only when a separately reviewed handler is registered. Missing or ambiguous
 * rules are returned for host arbitration and never consume the card.
 */
export const EFFECT_CARD_EXECUTION_ORDER = Object.freeze([
  "换帅", "不信", "复活", "遗志", "反水",
  "视奸", "点石成渣", "移花接木", "神罚", "反弹",
]);

const clone = (value) => structuredClone(value);
const fail = (code) => {
  const error = new Error(code);
  error.code = code;
  throw error;
};

export function createEffectCardExecutionState(matchId) {
  if (!String(matchId || "").trim()) fail("match_id_required");
  return { version: 1, matchId: String(matchId), executions: [] };
}

/**
 * Pure planning step. The caller supplies submissions already sorted by their
 * persisted successful-submission sequence, not by card source or card name.
 */
export function planEffectCardExecution(submissions) {
  return [...submissions]
    .filter((item) => item.status === "processing")
    .sort((a, b) => Number(a.submissionSequence) - Number(b.submissionSequence))
    .map((item) => ({
      submissionId: String(item.submissionId),
      cardId: String(item.cardId),
      playerId: String(item.playerId),
      cardName: String(item.cardName),
      round: Number(item.round),
      submissionSequence: Number(item.submissionSequence),
    }));
}

/**
 * Execute one already-confirmed submission. The handler must perform its own
 * last-moment identity/target/condition checks and return {status:"success"}
 * or {status:"invalid"}; "arbitration" pauses without consuming the card.
 */
export async function executeConfirmedEffectCard({
  state, submission, handlers, context,
}) {
  if (!submission?.submissionId || !submission?.cardId) fail("invalid_submission");
  const prior = state.executions.find((x) => x.submissionId === String(submission.submissionId));
  if (prior) return { state: clone(state), result: { ...prior, replayed: true } };

  if (submission.status !== "processing") fail("submission_not_processing");
  const handler = handlers?.[submission.cardName];
  if (typeof handler !== "function") {
    const result = {
      submissionId: String(submission.submissionId),
      cardId: String(submission.cardId),
      cardName: String(submission.cardName),
      status: "awaiting_host_arbitration",
      reason: "effect_handler_or_rule_not_confirmed",
      consumesCard: false,
    };
    const next = clone(state);
    next.executions.push(result);
    return { state: next, result };
  }

  const outcome = await handler({
    submission: clone(submission),
    context: clone(context),
  });

  if (!outcome || !["success", "invalid", "arbitration"].includes(outcome.status)) {
    fail("invalid_effect_handler_result");
  }

  const result = {
    submissionId: String(submission.submissionId),
    cardId: String(submission.cardId),
    cardName: String(submission.cardName),
    status: outcome.status === "success" ? "executed" :
      outcome.status === "invalid" ? "failed_without_consumption" : "awaiting_host_arbitration",
    reason: outcome.reason || null,
    payload: outcome.payload || {},
    consumesCard: outcome.status === "success",
  };
  const next = clone(state);
  next.executions.push(result);
  return { state: next, result };
}
