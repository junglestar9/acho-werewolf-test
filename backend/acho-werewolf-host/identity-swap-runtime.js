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

  // Awakening ownership and usage belong to the player. Fragrance's branch,
  // however, follows that player's current profession identity.
  const nextAwakeningRuntime = awakeningRuntime == null ? null : clone(awakeningRuntime);
  const fragranceBranchByRole = { seer: "言灵师", witch: "掌药者", hunter: "游侠" };
  for (const player of [first, second]) {
    const entry = nextAwakeningRuntime?.byPlayer?.[String(player.id)];
    if (!entry || entry.awakeningId !== "awakening_01" || entry.disabled) continue;
    entry.branch = fragranceBranchByRole[String(player.role)] ?? null;
    entry.status = entry.branch ? "active" : "dormant";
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
