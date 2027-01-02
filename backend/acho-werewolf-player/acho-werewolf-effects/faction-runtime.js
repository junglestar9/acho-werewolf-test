/**
 * Canonical faction helpers for identity/faction separation.
 * role is the current runtime profession; originalRole preserves the identity-card profession after faction conversion.
 */
export const FACTIONS = Object.freeze({ GOOD: "good", WOLF: "wolf" });

export function initialFactionForRole(role) {
  if (!role) return null;
  if (String(role) === "wolf") return FACTIONS.WOLF;
  if (["villager", "seer", "witch", "hunter"].includes(String(role))) return FACTIONS.GOOD;
  return null;
}

export function getPlayerFaction(player) {
  if (!player || typeof player !== "object") return null;
  if (player.faction === FACTIONS.GOOD || player.faction === FACTIONS.WOLF) return player.faction;
  if (player.alignment === FACTIONS.GOOD || player.alignment === FACTIONS.WOLF) return player.alignment;
  return initialFactionForRole(player.role);
}

export function isWolfFactionMember(player) {
  return getPlayerFaction(player) === FACTIONS.WOLF;
}

export function getFactionAlignment(player) {
  return isWolfFactionMember(player) ? FACTIONS.WOLF : FACTIONS.GOOD;
}

export function countLivingFactions(players) {
  const living = (players || []).filter((p) => p && p.alive !== false && p.is_alive !== false);
  const unresolved = living.filter((p) => getPlayerFaction(p) === null);
  return {
    living: living.length,
    wolves: living.filter(isWolfFactionMember).length,
    good: living.filter((p) => getPlayerFaction(p) === FACTIONS.GOOD).length,
    unresolved: unresolved.map((p) => String(p.id)),
  };
}

/**
 * The confirmed victory conditions are mode-independent:
 * all wolves eliminated => good faction wins;
 * all villagers OR all gods eliminated OR living villagers < living wolves => wolf faction wins.
 * Parity/city/edge settings must not override these agreed rules.
 */
export function evaluateFactionVictory(players, rules = {}) {
  const counts = countLivingFactions(players);
  if (counts.unresolved.length) return null;

  const living = (players || []).filter((p) => p && p.alive !== false && p.is_alive !== false);
  const villagers = living.filter((p) => String(p.role) === "villager").length;
  const gods = living.filter((p) => ["seer", "witch", "hunter"].includes(String(p.role))).length;

  // Priority: once the wolf faction is completely eliminated, the good side wins.
  if (counts.wolves === 0) {
    return { winner: "光明阵营", reason: "所有狼人均已出局，光明阵营获胜！" };
  }
  if (gods === 0) {
    return { winner: "黑暗阵营", reason: "所有神职均已出局，黑暗阵营获胜！" };
  }
  if (villagers === 0) {
    return { winner: "黑暗阵营", reason: "所有平民均已出局，黑暗阵营获胜！" };
  }
  if (villagers < counts.wolves) {
    return { winner: "黑暗阵营", reason: "存活平民人数少于夜枭，黑暗阵营获胜！" };
  }
  return null;
}
