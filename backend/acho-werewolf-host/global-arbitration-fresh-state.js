const stable = (value) => {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  return value;
};
const same = (left, right) => JSON.stringify(stable(left ?? {})) === JSON.stringify(stable(right ?? {}));

/**
 * Reject automatic reuse when the room or involved players changed after the
 * arbitration snapshot was captured. The atomic RPC still performs the final
 * room-version compare-and-swap.
 */
export function validateGlobalArbitrationFreshState(snapshot, freshRoom, freshPlayers) {
  const capturedRoom = snapshot?.room || {};
  // Opening this arbitration itself increments the room version exactly once.
  // Accept only that known lifecycle increment; any additional version change
  // means another room mutation raced with the captured snapshot.
  const capturedVersion = Number(capturedRoom.version);
  if (!freshRoom || !Number.isFinite(capturedVersion) || Number(freshRoom.version) !== capturedVersion + 1) {
    return { valid: false, reason: "global_rule_room_version_changed" };
  }
  if (String(freshRoom.status || "") !== String(capturedRoom.status || "") ||
      String(freshRoom.phase || "") !== String(capturedRoom.phase || "")) {
    return { valid: false, reason: "global_rule_room_state_changed" };
  }
  const involved = snapshot?.event?.involvedPlayerIds;
  if (!Array.isArray(involved) || new Set(involved.map(String)).size !== involved.length) {
    return { valid: false, reason: "global_rule_involved_players_invalid" };
  }
  const captured = new Map((Array.isArray(snapshot?.players) ? snapshot.players : [])
    .map((player) => [String(player.id), player]));
  const current = new Map((Array.isArray(freshPlayers) ? freshPlayers : [])
    .map((player) => [String(player.id), player]));
  for (const id of involved.map(String)) {
    const before = captured.get(id);
    const after = current.get(id);
    if (!before || !after) return { valid: false, reason: "global_rule_involved_player_missing" };
    const beforeRole = before.role ?? null;
    const afterRole = after.role ?? null;
    const beforeFaction = before.faction ?? before.private_state?.faction ??
      (beforeRole === "wolf" ? "wolf" : beforeRole ? "good" : null);
    const afterFaction = after.private_state?.faction ??
      (afterRole === "wolf" ? "wolf" : afterRole ? "good" : null);
    if (Number(before.seat) !== Number(after.seat) ||
        beforeRole !== afterRole ||
        beforeFaction !== afterFaction ||
        (before.alive !== false) !== (after.is_alive !== false) ||
        !same(before.privateState, after.private_state) ||
        !same(before.used, after.private_state?.used)) {
      return { valid: false, reason: "global_rule_involved_player_state_changed" };
    }
  }
  return { valid: true };
}
