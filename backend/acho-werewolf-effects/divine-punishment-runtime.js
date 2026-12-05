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
