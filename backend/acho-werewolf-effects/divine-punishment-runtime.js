import {
  AWAKENING_IDS,
  recordFragranceRebirthElimination,
  resolveFlameRebirthElimination,
} from "../acho-werewolf-host/runtime.js";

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


/**
 * Apply only terminal 神罚 outcomes. Reflection/defense checkpoints never
 * eliminate players; the caller must first finish the complete chain and
 * supply the final guardian and 不信 outcomes.
 *
 * Flame Rebirth is checked before elimination. Only an actual elimination
 * records Fragrance/余香, so an intercepted strike cannot start its timer.
 */
export function settleDivinePunishmentTerminalCheckpoint({
  state,
  input = {},
  awakeningRuntime,
  players,
  round,
}) {
  if (!Array.isArray(players)) fail("divine_players_must_be_array");
  if (!Number.isInteger(Number(round)) || Number(round) < 1) fail("invalid_divine_round");
  const nextPlayers = players.map((player) => ({ ...player }));
  let nextAwakeningRuntime = awakeningRuntime;
  const eliminations = [];

  // A reflected strike must stop at an already-eliminated target before
  // checking awakenings. Otherwise a stale checkpoint could trigger Flame
  // Rebirth on a player who is no longer alive.
  if (input.isReflectedTarget === true && input.originalAttackerRevived === true &&
      String(state?.currentTargetId) === String(state?.attackerId)) {
    return {
      finalized: true,
      chain: { status: "completed", terminationReason: "original_attacker_revived" },
      players: nextPlayers,
      awakeningRuntime: nextAwakeningRuntime,
      eliminations,
      targetOutcome: { eliminated: false, reason: "original_attacker_revived" },
    };
  }

  if (input.isReflectedTarget === true) {
    const reflectedTarget = nextPlayers.find(
      (player) => String(player.id) === String(state?.currentTargetId),
    );
    if (!reflectedTarget) fail("divine_elimination_player_not_found");
    if (input.currentTargetAlive === false || reflectedTarget.alive === false) {
      return {
        finalized: true,
        chain: {
          status: "completed",
          terminationReason: "target_already_eliminated",
        },
        players: nextPlayers,
        awakeningRuntime: nextAwakeningRuntime,
        eliminations,
        targetOutcome: { eliminated: false, reason: "already_eliminated" },
      };
    }
    if (nextAwakeningRuntime) {
    const rebirth = resolveFlameRebirthElimination(
      nextAwakeningRuntime,
      String(reflectedTarget.id),
      Number(round),
    );
    nextAwakeningRuntime = rebirth.runtime;
    if (rebirth.survives) {
      return {
        finalized: true,
        chain: {
          status: "completed",
          terminationReason: "flame_rebirth_triggered",
        },
        players: nextPlayers,
        awakeningRuntime: nextAwakeningRuntime,
        eliminations,
        targetOutcome: { eliminated: false, reason: rebirth.outcome },
      };
    }
    reflectedTarget.alive = false;
    reflectedTarget.lastWords = null;
    // A reflected strike is still a real elimination. Start Fragrance's
    // delayed revival timer just as the ordinary attack path does.
    nextAwakeningRuntime = recordFragranceRebirthElimination(
      nextAwakeningRuntime,
      String(reflectedTarget.id),
      Number(round),
    );
    eliminations.push({
      playerId: String(reflectedTarget.id),
      reason: rebirth.outcome === "eliminated" ? "神罚反弹成功淘汰" : "神罚反弹命中，烈焰重生额外回合再次受到淘汰",
    });
    return {
      finalized: true,
      chain: {
        status: "completed",
        terminationReason: rebirth.outcome === "eliminated" ? "attack_applied" : "flame_rebirth_extra_round_ended",
      },
      players: nextPlayers,
      awakeningRuntime: nextAwakeningRuntime,
      eliminations,
      targetOutcome: { eliminated: true, reason: rebirth.outcome },
    };
    }
  }

  const chainResult = advanceDivinePunishmentChain(state, input);

  const eliminate = (playerId, reason) => {
    const player = nextPlayers.find((candidate) => String(candidate.id) === String(playerId));
    if (!player) fail("divine_elimination_player_not_found");
    if (player.alive === false) return { eliminated: false, reason: "already_eliminated" };
    if (nextAwakeningRuntime) {
      const rebirth = resolveFlameRebirthElimination(nextAwakeningRuntime, String(player.id), Number(round));
      nextAwakeningRuntime = rebirth.runtime;
      if (rebirth.survives) {
        return { eliminated: false, reason: rebirth.outcome };
      }
      player.alive = false;
      player.lastWords = null;
      nextAwakeningRuntime = recordFragranceRebirthElimination(
        nextAwakeningRuntime,
        String(player.id),
        Number(round),
      );
    } else {
      player.alive = false;
      player.lastWords = null;
    }
    eliminations.push({ playerId: String(player.id), reason });
    return { eliminated: true, reason: "eliminated" };
  };

  if (chainResult.status === "apply_attack") {
    const target = eliminate(state.currentTargetId, "神罚成功淘汰");
    return {
      finalized: true,
      chain: { ...chainResult, status: "completed", terminationReason: target.eliminated ? "attack_applied" : target.reason },
      players: nextPlayers,
      awakeningRuntime: nextAwakeningRuntime,
      eliminations,
      targetOutcome: target,
    };
  }

  if (chainResult.guardianSacrifices === true) {
    // The guardian role here is awakening_05 (守护). Since each player may
    // hold only one awakening, this player cannot also hold awakening_04
    // (烈焰重生); the failed sacrifice is therefore a normal elimination.
    const guardianEntry = nextAwakeningRuntime?.byPlayer?.[String(input.guardianId)];
    if (guardianEntry && guardianEntry.awakeningId !== AWAKENING_IDS.guardian) {
      fail("divine_guardian_awakening_mismatch");
    }
    const guardian = eliminate(input.guardianId, "神罚守护失败，守护者牺牲");
    return {
      finalized: true,
      chain: { ...chainResult, status: "completed", terminationReason: "guardian_sacrifice" },
      players: nextPlayers,
      awakeningRuntime: nextAwakeningRuntime,
      eliminations,
      guardianOutcome: guardian,
      protectedTargetSurvives: true,
    };
  }

  const terminal = chainResult.status === "terminated";
  return {
    finalized: terminal,
    chain: terminal
      ? { ...chainResult, status: "completed", terminationReason: chainResult.reason }
      : chainResult,
    players: nextPlayers,
    awakeningRuntime: nextAwakeningRuntime,
    eliminations,
  };
}

/**
 * Fragrance's delayed self-revival is eligible only after a real elimination.
 * Its timer is round+4 and is resolved by the ordinary round-start checkpoint.
 */
