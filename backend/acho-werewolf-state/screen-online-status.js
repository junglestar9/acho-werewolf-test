export const PLAYER_ONLINE_GRACE_MS = 180_000;
export function isPlayerOnline(player, now = Date.now(), staleAfterMs = PLAYER_ONLINE_GRACE_MS) {
  if (player?.is_online !== true) return false;
  if (!player.updated_at) return true;
  const updatedAt = Date.parse(player.updated_at);
  if (!Number.isFinite(updatedAt)) return false;
  return now - updatedAt <= staleAfterMs;
}
