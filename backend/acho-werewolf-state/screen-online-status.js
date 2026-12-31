export function isPlayerOnline(player, now = Date.now(), staleAfterMs = 20_000) {
  if (player?.is_online !== true) return false;
  if (!player.updated_at) return true;
  const updatedAt = Date.parse(player.updated_at);
  if (!Number.isFinite(updatedAt)) return false;
  return now - updatedAt <= staleAfterMs;
}
