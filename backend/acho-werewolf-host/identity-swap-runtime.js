/**
 * Host arbitration identity swap.
 *
 * Only the profession identity and its attached faction move between players.
 * Player-owned awakenings, cards, copied/stolen skills, resources and history
 * remain on their original player records.
 */
const clone = (value) => structuredClone(value ?? {});

const FRAGRANCE_BRANCH_BY_ROLE = Object.freeze({
  seer: "言灵师",
  witch: "掌药者",
  hunter: "游侠",
});

function syncHolderAwakening(awakeningRuntime, playerId, role) {
  const next = clone(awakeningRuntime);
  const entry = next.byPlayer?.[String(playerId)];
  if (!entry || entry.awakeningId !== "awakening_01" || entry.disabled) return next;
  entry.branch = FRAGRANCE_BRANCH_BY_ROLE[role] ?? null;
  entry.status = entry.branch ? "active" : "dormant";
  return next;
}

export function swapProfessionIdentities(players, firstPlayerId, secondPlayerId, awakeningRuntime = null) {
  if (!Array.isArray(players)) throw new Error("invalid_player_list");
  const firstId = String(firstPlayerId ?? "");
  const secondId = String(secondPlayerId ?? "");
  if (!firstId || !secondId) throw new Error("swap_player_id_required");
  if (firstId === secondId) throw new Error("swap_same_player_not_allowed");

  const nextPlayers = clone(players);
  const first = nextPlayers.find((p) => String(p.id) === firstId);
  const second = nextPlayers.find((p) => String(p.id) === secondId);
  if (!first || !second) throw new Error("swap_player_not_found");

  const firstRole = first.role;
  const firstFaction = first.faction ?? first.alignment ?? null;
  const secondRole = second.role;
  const secondFaction = second.faction ?? second.alignment ?? null;

  first.role = secondRole;
  second.role = firstRole;
  first.faction = secondFaction;
  second.faction = firstFaction;
  // Faction is persisted inside each player's private_state JSON as well.
  // Update only that field; all other player-owned data remains in place.
  first.privateState = { ...(first.privateState || {}), faction: secondFaction };
  second.privateState = { ...(second.privateState || {}), faction: firstFaction };

  let nextAwakeningRuntime = awakeningRuntime == null ? null : clone(awakeningRuntime);
  if (nextAwakeningRuntime) {
    nextAwakeningRuntime = syncHolderAwakening(nextAwakeningRuntime, firstId, first.role);
    nextAwakeningRuntime = syncHolderAwakening(nextAwakeningRuntime, secondId, second.role);
  }

  return {
    players: nextPlayers,
    awakeningRuntime: nextAwakeningRuntime,
    swapped: {
      firstPlayerId: firstId,
      secondPlayerId: secondId,
      firstRole,
      secondRole,
    },
  };
}
