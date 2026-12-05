/**
 * Eligibility gate for custom player-awakening use requests.
 *
 * This deliberately does not execute an effect or consume a use. Effect types
 * are user-defined JSON and have no complete executor registry yet, so every
 * accepted request must continue to host review / an effect-specific resolver.
 */
const fail = (code) => {
  const error = new Error(code);
  error.code = code;
  throw error;
};

export function validateCustomAwakeningUseRequest({
  grant,
  player,
  match,
  requestId,
  currentFaction = null,
}) {
  if (!grant || !player || !match) fail("awakening_use_context_missing");
  if (!/^[0-9a-f-]{36}$/i.test(String(requestId || ""))) fail("invalid_awakening_request_id");
  if (String(grant.player_id) !== String(player.id)) fail("awakening_not_owned_by_player");
  if (String(grant.match_id) !== String(match.id) || String(match.status) !== "active") {
    fail("awakening_match_not_active");
  }
  if (String(grant.status) !== "active") fail("awakening_not_active");
  if (player.alive === false || player.is_alive === false) fail("player_eliminated");

  const ability = grant.ability_snapshot;
  if (!ability || typeof ability !== "object" || Array.isArray(ability)) {
    fail("awakening_snapshot_invalid");
  }

  const roles = Array.isArray(ability.allowed_roles) ? ability.allowed_roles.map(String) : [];
  if (roles.length && !roles.includes(String(player.role || ""))) {
    fail("awakening_role_not_allowed");
  }
  const factions = Array.isArray(ability.allowed_factions) ? ability.allowed_factions.map(String) : [];
  if (factions.length && !factions.includes(String(currentFaction || ""))) {
    fail("awakening_faction_not_allowed");
  }

  const remaining = grant.remaining_uses;
  if (remaining !== null && remaining !== undefined &&
      (!Number.isInteger(Number(remaining)) || Number(remaining) <= 0)) {
    fail("awakening_uses_depleted");
  }

  return Object.freeze({
    requestId: String(requestId),
    awakeningId: String(grant.id),
    playerId: String(player.id),
    matchId: String(match.id),
    abilitySnapshot: structuredClone(ability),
    executionMode: String(ability.execution_mode || "player"),
    requiresHostReview: true,
    consumeUse: false,
    effectApplied: false,
  });
}
