# Divine Punishment Final Settlement Contract

Status: implementation contract for the feature/awakening-v1 branch.
This document does not apply migrations or deploy functions.

## Durable chain states

- `active` and the `awaiting_*` interaction states are not terminal.
- `awaiting_terminal_settlement` means the chain has reached its terminal checkpoint but the room/player snapshot has not yet been committed.
- `terminated` is retained for historical/legacy terminal records and must not be treated as proof that room/player settlement committed.
- `completed` is written only by the final settlement transaction after room/player state and events commit.
- `completed_at` is null before that transaction and set in the same transaction as completion.

## Finalizer RPC requirements

The host-only edge action must call one service-role RPC. The RPC must:

1. Lock in the established order: room -> active match -> chain -> affected players in UUID order -> affected cards/awakening rows.
2. Verify room and match ownership, active match, chain room/match, and `status='awaiting_terminal_settlement'` (or an explicitly supported terminal checkpoint).
3. Use the persisted chain state and fresh locked player/awakening/card state. Do not trust client-supplied elimination or awakening outcomes.
4. Run the terminal checkpoint rules:
   - already-eliminated reflected target: no second elimination;
   - Flame Rebirth has priority when the target is alive and eligible;
   - otherwise apply target elimination and clear last words;
   - Guardian sacrifice eliminates the guardian while preserving the protected target;
   - successful Unbelief or Guardian defense does not eliminate the protected target.
5. Persist durable player rows, awakening `effect_state`, room `engine_state`, `public_state`, `host_state`, and public/host events through `ww_commit_game_state` in the same transaction.
6. Mark the chain `completed`, set `completed_at`, and insert a unique finalization step/request record in that same transaction.
7. On retry with the same request ID, return the prior result without reapplying elimination, awakening changes, events, or card consumption. A different request ID after completion must not create a second settlement.
8. Reject stale room versions and any mismatch between the durable chain and the proposed terminal outcome.

## Current repository evidence and blockers

- The host endpoint calls `ww_commit_game_state` with room ID, expected version, engine/public/host snapshots, status, phase, player updates, and events.
- `ww_confirm_opening_victory_atomic` demonstrates that a wrapper transaction can call `ww_commit_game_state` and update a related match row in the same transaction.
- The full definition of `ww_commit_game_state` is not present in this repository's SQL migrations. Its implementation contract must be obtained from the active database schema or authoritative source before writing the finalizer.
- The existing pure runtime `settleDivinePunishmentTerminalCheckpoint` handles the terminal rules but does not persist database state.
- No `host_finalize_divine_punishment` edge action or finalizer RPC is implemented yet.

## Safety boundary

Do not call the RPC, apply migrations, or deploy until the finalizer SQL has been reviewed against the actual database definition of `ww_commit_game_state` and the awakening runtime persistence shape.


## Verified active database contract (read-only inspection)

The active Singapore test project's `public.ww_commit_game_state(uuid,bigint,jsonb,jsonb,jsonb,text,text,jsonb,jsonb)` definition was inspected read-only.

Its actual behavior:
- Updates `ww_rooms` snapshots/status/phase using `WHERE id=p_room_id AND version=p_expected_version`, increments version, and raises SQLSTATE `40001` on a version conflict.
- Applies each `p_player_updates` item to `ww_players.role`, `is_alive`, `is_online`, and `private_state`.
- Inserts each event into `ww_events(room_id,audience,recipient_player_id,event_type,payload)`.
- It does not update `ww_player_awakenings.effect_state`.
- It does not validate that every requested player update matched a row.
- It does not itself lock the room with a preceding `SELECT ... FOR UPDATE`; the version-checked room update is its concurrency gate.

The active database schema confirms:
- `ww_players` stores `is_alive` and `private_state`.
- `ww_rooms` stores `engine_state`, `public_state`, `host_state`, and `version`.
- `ww_player_awakenings` stores `effect_state` as JSONB, with `match_id`, `room_id`, and `player_id`.
- `ww_events` supports audience and optional recipient targeting.

## Consequences for the finalizer implementation

The finalizer must be a wrapper transaction around `ww_commit_game_state`, not a replacement for it:
- Pre-lock and validate the room, match, chain, player rows, and relevant awakening rows in the documented deterministic order.
- Build all three room snapshots from fresh locked state and apply the pure runtime result.
- Call `ww_commit_game_state` exactly once with the expected room version and player updates.
- Update the corresponding `ww_player_awakenings.effect_state` rows in the same surrounding transaction, because the commit helper does not persist awakening runtime state.
- Verify every player update and awakening row update matched exactly the expected rows before marking the chain completed.
- Insert the finalization idempotency step and mark chain completed only after all prior writes succeed. Any exception rolls the whole transaction back.

## Remaining implementation data needed

The pure awakening runtime is a match-wide object shaped as `{ version, matchNumber, byPlayer, silence, copiedProfessionSkills }`. Individual player entries contain `awakeningId`, `branch`, `used`, `disabled`, `disabledReason`, `assignedAtMatch`, and mutable `state`.
The codebase does not yet establish a single authoritative serialization contract mapping that whole runtime object to the individual `ww_player_awakenings.effect_state` rows. Before implementing writes, the finalizer must explicitly define and test that mapping, or use the authoritative existing serializer if one exists.
