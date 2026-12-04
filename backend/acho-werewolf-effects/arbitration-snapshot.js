const clone = (value) => structuredClone(value ?? {});

/**
 * Build an immutable-by-copy host-only snapshot from authoritative server state.
 * Browser-provided snapshots must never be used for player identity, faction,
 * private abilities, card state, or submitted action order.
 */
export function buildArbitrationEventSnapshot({
  room,
  status,
  phase,
  engineState,
  hostState,
  publicState,
  specialSystems = {},
  event,
}) {
  if (!room?.id || !event?.eventKey || !event?.issue) {
    throw new Error("arbitration_snapshot_context_incomplete");
  }
  const engine = clone(engineState);
  const players = Array.isArray(engine.players) ? engine.players : [];
  return {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    source: "server",
    room: {
      id: String(room.id),
      status: String(status || room.status || ""),
      phase: String(phase || room.phase || ""),
      version: Number(room.version || 0),
      round: Number(engine.round || 1),
    },
    event: {
      eventKey: String(event.eventKey),
      phase: String(event.phase || phase || ""),
      triggerReason: String(event.triggerReason || "undefined_rule"),
      issue: String(event.issue),
      affectedScopes: [...new Set(event.affectedScopes || [])],
      involvedPlayerIds: [...new Set((event.involvedPlayerIds || []).map(String))],
    },
    players: players.map((player) => ({
      id: String(player.id),
      seat: Number(player.seat),
      name: String(player.name || ""),
      role: player.role || null,
      faction: player.faction || null,
      alive: player.alive !== false,
      online: player.online !== false,
      privateState: clone(player.privateState),
      used: clone(player.used),
    })),
    engineState: engine,
    hostState: clone(hostState),
    publicState: clone(publicState),
    specialSystems: clone(specialSystems),
  };
}
