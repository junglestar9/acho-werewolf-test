/**
 * Divine-punishment defense selection policy (v102).
 *
 * This module only resolves the documented 10-second choice between 不信 and
 * 反弹. It does not consume cards, roll Guardian dice, or apply eliminations;
 * those state changes belong to the caller's atomic settlement.
 */

const fail = (code) => {
  const error = new Error(code);
  error.code = code;
  throw error;
};

/**
 * Select the defense for the current target of 神罚.
 * If both defenses are available, the target gets 10 seconds to choose.
 * Timeout defaults to 不信. A supplied choice is validated against current
 * availability so stale UI submissions cannot select an unavailable card.
 */
export function chooseDivinePunishmentDefense({
  hasUnbelief = false,
  hasReflection = false,
  choice = null,
  timedOut = false,
}) {
  const unbelief = hasUnbelief === true;
  const reflection = hasReflection === true;

  if (!unbelief && !reflection) {
    if (choice !== null) fail("divine_defense_not_available");
    return { status: "no_defense", defense: null, requiresChoice: false };
  }

  if (unbelief && reflection) {
    if (timedOut) {
      if (choice !== null && choice !== "不信") fail("invalid_timeout_defense");
      return { status: "selected", defense: "不信", requiresChoice: false, reason: "timeout_default" };
    }
    if (choice === null) {
      return {
        status: "awaiting_player_choice",
        choices: ["不信", "反弹"],
        choiceWindowSeconds: 10,
        timeoutDefault: "不信",
        requiresChoice: true,
      };
    }
    if (choice !== "不信" && choice !== "反弹") fail("invalid_divine_defense_choice");
    return { status: "selected", defense: choice, requiresChoice: false, reason: "player_choice" };
  }

  const onlyDefense = unbelief ? "不信" : "反弹";
  if (choice !== null && choice !== onlyDefense) fail("selected_defense_unavailable");
  return { status: "selected", defense: onlyDefense, requiresChoice: false, reason: "only_available_defense" };
}


/**
 * Resolve one documented 神罚-chain checkpoint. The caller supplies the
 * persisted chain state and externally resolved defense outcomes. This helper
 * never mutates card inventory or player state.
 *
 * Required state: attackerId, currentTargetId, originalTargetId (the player
 * immediately before the current target in the chain), originalAttackerRevived.
 * For the first checkpoint originalTargetId may be omitted and defaults to
 * attackerId. After each reflection, persist nextTargetId as currentTargetId
 * and nextPreviousTargetId as the new originalTargetId.
 * Optional state: currentTargetAlive, defense, unbeliefOutcome,
 * guardianStatus ("active"|"inactive"), guardianOutcome ("success"|"failure").
 */
export function advanceDivinePunishmentChain(state, input = {}) {
  if (!state?.attackerId || !state?.currentTargetId) fail("divine_chain_state_invalid");
  const currentTargetId = String(state.currentTargetId);
  const attackerId = String(state.attackerId);
  const previousTargetId = String(state.originalTargetId ?? attackerId);

  if (input.currentTargetAlive === false) {
    return { status: "terminated", reason: "target_already_eliminated", nextTargetId: null };
  }
  if (currentTargetId === attackerId && state.originalAttackerRevived === true) {
    return { status: "terminated", reason: "original_attacker_revived", nextTargetId: null };
  }
  if (previousTargetId === currentTargetId) fail("divine_chain_previous_target_invalid");

  if (input.defense === "不信") {
    if (input.unbeliefOutcome === "success") {
      return { status: "terminated", reason: "unbelief_blocked", consumesDivineCard: true,
        consumesUnbelief: true, nextTargetId: null };
    }
    if (input.unbeliefOutcome !== "failed") {
      return { status: "awaiting_resolution", reason: "unbelief_outcome_required" };
    }
  } else if (input.defense === "反弹") {
    const selectedCard = selectOldestAvailableReflectionCard(input.availableReflectionCards, currentTargetId);
    if (!selectedCard) fail("reflection_card_unavailable");
    return { status: "redirected", reason: "reflected_to_previous_target",
      consumesReflectionCard: true, reflectionCardId: selectedCard.cardId,
      originalAttackConsumed: true, nextTargetId: previousTargetId,
      nextPreviousTargetId: currentTargetId };
  } else if (input.defense != null) {
    fail("unknown_divine_defense");
  }

  if (input.guardianStatus === "active") {
    if (input.guardianOutcome === "success") {
      return { status: "terminated", reason: "guardian_blocked", nextTargetId: null };
    }
    if (input.guardianOutcome === "failure") {
      return { status: "terminated", reason: "guardian_sacrificed_for_target",
        guardianSacrifices: true, protectedTargetSurvives: true, nextTargetId: null };
    }
    return { status: "awaiting_resolution", reason: "guardian_roll_required" };
  }
  if (input.guardianStatus != null && input.guardianStatus !== "inactive") {
    fail("invalid_guardian_status");
  }

  return { status: "apply_attack", reason: "no_remaining_divine_defense",
    nextTargetId: currentTargetId };
}


/**
 * Select the oldest currently available 反弹 card from the ledger.
 * The caller must pass the current target's owned cards; used/frozen/
 * invalidated/reclaimed cards are never eligible.
 */
export function selectOldestAvailableReflectionCard(cards = [], ownerPlayerId) {
  if (!Array.isArray(cards)) fail("reflection_cards_must_be_array");
  if (!ownerPlayerId) fail("reflection_card_owner_required");
  return cards
    .filter((card) => card?.playerId === String(ownerPlayerId) && card?.cardName === "反弹" && card.status === "available" && card.cardId)
    .slice()
    .sort((a, b) => Number(a.sequence || 0) - Number(b.sequence || 0) ||
      String(a.grantedAt || "").localeCompare(String(b.grantedAt || "")) ||
      String(a.cardId).localeCompare(String(b.cardId)))
    .map((card) => ({ cardId: String(card.cardId), sequence: Number(card.sequence || 0) }))[0] ?? null;
}
