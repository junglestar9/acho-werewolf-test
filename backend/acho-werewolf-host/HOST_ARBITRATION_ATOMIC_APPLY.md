# Host arbitration atomic application (v102)

Migration: `20261204_host_arbitration_atomic_apply_v102.sql`

RPC: `ww_apply_host_arbitration_atomic`

## What it fixes

The existing host endpoint can confirm an arbitration and store the selected result, but returns `confirmed_not_yet_applied`. Confirmed events continue to block conflicting game actions. That is intentional until the result is actually applied, but the missing application transaction left the room paused indefinitely.

The new RPC provides the database half of the missing step:
- Locks the room, then its arbitration row.
- Requires `status = confirmed` and `resolution_scope = single_event`.
- Checks room version through `ww_commit_game_state`.
- Validates that player updates are unique and belong to this room.
- Commits engine/public/host state, player changes and events.
- Marks the arbitration `applied` and writes the application log in the same transaction.
- Treats retries after `applied` as idempotent.

## Not yet connected

This is a database primitive, not a complete UI feature. The host Edge Function must still:
1. Load the confirmed arbitration and its immutable event snapshot.
2. Interpret the selected candidate through a server-side, event-specific resolver.
3. Refuse free-text custom results unless that event type has a safe explicit resolver.
4. Build the complete state and audience-safe events on the server.
5. Call this RPC with the current room version.
6. Refresh the host/screen/player projections after success.

Do not pass browser-supplied engine state directly to this RPC. Do not mark arbitrary custom text as applied. Room-rule persistence remains unsupported by this RPC and must use a separate validated rule workflow.
