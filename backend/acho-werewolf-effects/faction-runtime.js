/**
 * Canonical faction helpers for identity/faction separation.
 * Profession role remains the identity card; faction is a separate runtime field.
 */
export const FACTIONS = Object.freeze({ GOOD: "good", WOLF: "wolf" });

export function initialFactionForRole(role) {
  if (role === "wolf") return FACTIONS.WOLF;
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
