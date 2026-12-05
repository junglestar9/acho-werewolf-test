const clone = (value) => structuredClone(value ?? {});

const normalizeText = (value) => String(value ?? "").trim().replace(/\s+/g, " ");
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
// Normalize only a UUID occupying a complete event-key segment. UUID-looking
// values embedded in issue text or meaningful event-key parameters stay exact.
const normalizeEventKey = (value) => normalizeText(value)
  .replace(new RegExp(`(^|[:/])(${UUID})(?=$|[:/])`, "gi"), "$1{id}");

const sortUnique = (values) => [...new Set((values || []).map(String))].sort();
const stableStringify = (value) => {
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((key) =>
      JSON.stringify(key) + ":" + stableStringify(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value);
};

/**
 * Build a cross-room rule signature from the semantic shape of an arbitration.
 * Room/player identifiers and timestamps are deliberately excluded. The
 * exact issue text, phase, trigger, scope and normalized event key remain part
 * of the signature so merely similar incidents do not inherit a ruling.
 */
export function buildGlobalArbitrationRuleDescriptor(eventSnapshot) {
  const event = eventSnapshot?.event || {};
  const room = eventSnapshot?.room || {};
  const phase = normalizeText(event.phase || room.phase);
  const triggerReason = normalizeText(event.triggerReason);
  const issue = normalizeText(event.issue);
  const affectedScopes = sortUnique(event.affectedScopes);
  const eventKey = normalizeEventKey(event.eventKey);

  if (!phase || !triggerReason || !issue || !affectedScopes.length || !eventKey) {
    return { eligible: false, reason: "global_rule_signature_incomplete" };
  }

  const condition = {
    schemaVersion: 1,
    phase,
    triggerReason,
    issue,
    affectedScopes,
    eventKey,
  };
  const canonical = stableStringify(condition);
  return { eligible: true, condition, ruleKey: canonical };
}

/**
 * Only a previously confirmed, successfully applied, typed candidate can be
 * reused. Free-text rulings are intentionally excluded from automatic reuse.
 */
export function buildReusableArbitrationOutcome(arbitration) {
  if (arbitration?.status !== "applied" || !arbitration?.resolution_payload) {
    return { eligible: false, reason: "arbitration_not_successfully_applied" };
  }
  const payload = arbitration.resolution_payload;
  if (payload.kind !== "candidate" || !payload.candidate?.id) {
    return { eligible: false, reason: "custom_or_untyped_ruling_not_reusable" };
  }
  const candidateId = String(payload.candidate.id);
  if (!["no_state_change", "swap_roles"].includes(candidateId)) {
    return { eligible: false, reason: "candidate_has_no_safe_automatic_executor" };
  }
  return {
    eligible: true,
    outcome: {
      kind: "candidate",
      candidate: {
        id: candidateId,
        label: normalizeText(payload.candidate.label),
      },
    },
  };
}

export function matchGlobalArbitrationRule(rule, descriptor) {
  if (!descriptor?.eligible || !rule?.active || rule?.conflicted || !rule?.condition || !rule?.outcome) {
    return { matched: false, reason: "rule_or_descriptor_unavailable" };
  }
  if (stableStringify(rule.condition) !== stableStringify(descriptor.condition)) {
    return { matched: false, reason: "global_rule_condition_mismatch" };
  }
  if (rule.outcome.kind !== "candidate" ||
      !["no_state_change", "swap_roles"].includes(String(rule.outcome.candidate?.id || ""))) {
    return { matched: false, reason: "global_rule_outcome_not_executable" };
  }
  return { matched: true, outcome: clone(rule.outcome) };
}


/**
 * Decide whether a new arbitration may bypass the host UI. This is a pure
 * policy gate; callers must still reload the current room/player state and
 * apply through the atomic room-version RPC before reporting success.
 */
export function planGlobalArbitrationReuse(rules, descriptor) {
  if (!descriptor?.eligible) {
    return { action: "host_review", reason: descriptor?.reason || "global_rule_signature_incomplete" };
  }
  const matches = (Array.isArray(rules) ? rules : [])
    .map((rule) => ({ rule, match: matchGlobalArbitrationRule(rule, descriptor) }))
    .filter((entry) => entry.match.matched);

  if (matches.length > 1) {
    return { action: "host_review", reason: "multiple_global_rules_matched" };
  }
  if (matches.length === 0) {
    const conflicted = (Array.isArray(rules) ? rules : []).some((rule) =>
      rule?.conflicted === true && stableStringify(rule.condition) === stableStringify(descriptor.condition)
    );
    return {
      action: "host_review",
      reason: conflicted ? "global_rule_conflicted" : "no_reusable_global_rule",
    };
  }

  const { rule, match } = matches[0];
  // Reuse only an exact, previously applied, typed outcome with a safe executor.
  // The caller must reload current state and revalidate live preconditions.
  return {
    action: "auto_apply_candidate",
    ruleId: rule.id || null,
    outcome: clone(match.outcome),
    previousRuling: {
      ruleId: rule.id || null,
      outcome: clone(match.outcome),
    },
  };
}
