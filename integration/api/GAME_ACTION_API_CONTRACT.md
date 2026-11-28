# Acho Werewolf game-action API contract (Stage 8 draft)

This is a contract and implementation skeleton only. It is not deployed.

## Endpoint
`POST /functions/v1/acho-werewolf-game`

All requests are JSON. The Edge Function must:
- Load the room and its players server-side.
- Validate the bearer credential by SHA-256 hash comparison.
- Reject requests for expired rooms.
- Never trust client-supplied player IDs, roles, alive flags, phase, or state snapshots.
- Use the stored `engine_state` as the authoritative game state.
- Commit all player and room state through `ww_commit_game_state`.
- Return only the caller's audience-specific state.
- Treat version conflicts as retryable conflicts, not as successful actions.

## Request types

### Host
```json
{ "action": "start_game", "roomCode": "123456", "hostToken": "...", "roleConfig": { "villager": 4, "wolf": 2, "seer": 1, "witch": 1, "hunter": 1 }, "expectedVersion": 1 }
{ "action": "host_control", "roomCode": "123456", "hostToken": "...", "command": "..." , "expectedVersion": 2 }
```

Host commands are intentionally not finalized here. They must be ported from the exact V3.2 host message handlers before implementation. Do not invent phase transitions.

### Player
```json
{ "action": "player_action", "roomCode": "123456", "playerToken": "...", "kind": "vote", "payload": { "targetSeat": 3 }, "expectedVersion": 4 }
```

Allowed player action kinds are constrained by the V3.2 engine and current phase. Player identity is resolved from the hashed token, never from the request body.

## Persistence invariants
- Room row version is the concurrency authority.
- Every successful mutation increments the room version once.
- Player role/alive/private_state writes and room snapshots commit in one PostgreSQL transaction.
- Any mismatch or exception rolls back the complete transaction.
- A stale expectedVersion returns HTTP 409 and does not broadcast a success event.
- Realtime payloads are derived from `buildAudienceState`; raw `engine_state` is never broadcast.

## Audience boundaries
- Host: host view only, after host token validation.
- Player: public state plus that player's own role/private result/used items.
- Screen: public projection state only. Host chooses which scene to display; screen never advances the game.
- Wolf chat: only wolves receive it. It must not be placed in public state or screen state.

## Next implementation gates
1. Reopen the exact V3.2 host message handlers and port every host command.
2. Implement action dispatcher with the actual host command names and state transitions.
3. Add integration tests for invalid token, role leakage, duplicate action, phase mismatch, and version race.
4. Deploy only to a test function after review. Do not replace `acho-werewolf-room` or `acho-werewolf-state`.
