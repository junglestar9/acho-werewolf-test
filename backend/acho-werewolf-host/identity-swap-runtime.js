/**
 * Host arbitration identity swap.
 *
 * Only the profession identity and its attached faction move between players.
 * Player-owned awakenings, cards, copied/stolen skills, resources and history
 * remain on their original player records.
 */
const clone = (value) => structuredClone(value ?? {});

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

  // Awakening skills and their branches belong to the player, not the
  // profession identity. Preserve the complete awakening runtime unchanged.
  const nextAwakeningRuntime = awakeningRuntime == null ? null : clone(awakeningRuntime);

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
