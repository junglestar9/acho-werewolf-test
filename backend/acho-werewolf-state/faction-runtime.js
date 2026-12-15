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

export function evaluateFactionVictory(players, rules = {}) {
  const counts = countLivingFactions(players);
  if (counts.unresolved.length) return null;
  const living = (players || []).filter((p) => p && p.alive !== false && p.is_alive !== false);
  const villagers = living.filter((p) => p.role === "villager").length;
  const gods = living.filter((p) => ["seer", "witch", "hunter"].includes(String(p.role))).length;
  const mode = rules?.victoryMode || "parity";
  if (counts.wolves === 0) {
    return { winner: "光明阵营", reason: "所有黑暗阵营玩家均已离开黑暗阵营，光明阵营获胜！" };
  }
  if (mode === "parity" && counts.wolves >= counts.good) {
    return { winner: "黑暗阵营", reason: "黑暗阵营人数达到或超过光明阵营，黑暗阵营获胜！" };
  }
  if (mode === "city" && counts.good === 0) {
    return { winner: "黑暗阵营", reason: "所有光明阵营玩家均已离开光明阵营，黑暗阵营获胜！" };
  }
  if (mode === "edge" && villagers === 0) {
    return { winner: "黑暗阵营", reason: "所有平民均已出局，黑暗阵营屠边获胜！" };
  }
  if (mode === "edge" && gods === 0) {
    return { winner: "黑暗阵营", reason: "所有神职均已出局，黑暗阵营屠边获胜！" };
  }
  return null;
}
