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
5. Persist durable player rows, room `engine_state`, `public_state`, `host_state`, and public/host events through `ww_commit_game_state` in the same transaction. The six fixed awakenings are persisted only in `engine_state.fixedAwakeningRuntime`; do not write them to `ww_player_awakenings.effect_state`.
6. Mark the chain `completed`, set `completed_at`, and insert a unique finalization step/request record in that same transaction.
7. On retry with the same request ID, return the prior result without reapplying elimination, awakening changes, events, or card consumption. A different request ID after completion must not create a second settlement.
8. Reject stale room versions and any mismatch between the durable chain and the proposed terminal outcome.

## Current repository evidence and blockers

- The host endpoint calls `ww_commit_game_state` with room ID, expected version, engine/public/host snapshots, status, phase, player updates, and events.
- `ww_confirm_opening_victory_atomic` demonstrates that a wrapper transaction can call `ww_commit_game_state` and update a related match row in the same transaction.
- The full definition of `ww_commit_game_state` is not present in this repository's SQL migrations. Its implementation contract must be obtained from the active database schema or authoritative source before writing the finalizer.
- The existing pure runtime `settleDivinePunishmentTerminalCheckpoint` handles the terminal rules but does not persist database state.
- No `host_finalize_divine_punishment` edge action or finalizer RPC is implemented yet.

## Exact defense-card identity and consumption

The v108 terminal-decision checkpoint now pins the exact available 不信 card when 不信 was selected:
- It locks the target player first, then locks the oldest available 不信 card by `grant_sequence`, `granted_at`, and `id`.
- Its UUID is stored as `pending_payload.unbeliefCardId`.
- If that selected card is no longer available, the checkpoint fails with `unbelief_card_no_longer_available`; it must not silently substitute another card.
- The finalizer must lock that exact card after the affected player locks and consume it only when `unbeliefOutcome='success'`, using the established effect-card state convention (`status='used'`, `used_at`, `used_round`) and a matching `ww_effect_card_logs` entry. Failed 不信 remains unconsumed.
- The 神罚 card is already consumed by the chain-start transaction. 反弹 is already consumed by the reflection transaction. The finalizer must not consume either again.

The active test database's existing effect-card settlement functions confirm the physical-card lifecycle: successful use changes the card to `used` and records `used_at` / `used_round`; effect-card logs record the action. The v108 checkpoint change is a branch migration artifact only and has not been applied to the database.

## Safety boundary

Do not call the RPC, apply migrations, or deploy until the v109 finalizer SQL and its dependent v104-v108 migrations have been reviewed and explicitly approved. The branch implementation has not been applied to the active test database.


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
- Call `ww_commit_game_state_checked` exactly once with the expected room version and player updates; the checked wrapper validates every player reference and invokes the established `ww_commit_game_state` exactly once.
- Keep the six fixed-awakening runtime changes inside `engine_state.fixedAwakeningRuntime`; do not write them into the separate grant-based `ww_player_awakenings.effect_state` table.
- The checked commit wrapper verifies every affected player update matched exactly the expected rows before the chain is marked completed.
- Insert the finalization idempotency step and mark chain completed only after all prior writes succeed. Any exception rolls the whole transaction back.

## Verified fixed-awakening runtime data

The pure awakening runtime is a match-wide object shaped as `{ version, matchNumber, byPlayer, silence, copiedProfessionSkills }`. Individual player entries contain `awakeningId`, `branch`, `used`, `disabled`, `disabledReason`, `assignedAtMatch`, and mutable `state`.
The inspected host runtime already serializes this match-wide object directly inside `engine_state`. The finalizer should preserve and update that same snapshot; no row-by-row grant-table mapping is required or justified.


## Critical distinction: fixed six-awakening runtime vs grant-based awakening records

Further source inspection found two distinct data models that must not be merged by assumption:

1. The six fixed in-match awakening skills are represented by `engine_state.fixedAwakeningRuntime`. The host runtime creates this object from `fixedAwakeningAssignments` at game start, mutates it during play, and commits it inside the room's `engine_state` snapshot through `ww_commit_game_state`.
2. `ww_player_awakenings` is a separate grant-based awakening capability system. Its rows are created by `ww_grant_player_awakening_atomic`, carry UUID `awakening_id` references and arbitrary `ability_snapshot` data, and are separately displayed/managed by the awakening grant/request endpoints.

The inspected host commit path persists `fixedAwakeningRuntime` as part of `engine_state`; it does not serialize that fixed runtime into `ww_player_awakenings.effect_state`. The player endpoint also reads grant-based `ww_player_awakenings` records separately from the fixed runtime data.

Therefore the finalizer must update the authoritative `engine_state.fixedAwakeningRuntime` snapshot for the six fixed skills. It must **not** write fixed awakening entries into `ww_player_awakenings.effect_state` unless a separately verified, explicit cross-system mapping is introduced. That table is not the persistence location for the six fixed skills.

A read-only sample query of `ww_player_awakenings` in the active test project returned no rows, so no live row payload was available to establish any cross-system mapping. No mapping is inferred.


## Active test project migration status (read-only check)

The active test project's migration history does not contain the divine punishment chain migrations (v104-v107) or the finalization migration. The chain tables and RPCs are therefore branch-source artifacts only in the current test database. The migration history query was read-only. No migration was applied.


## Terminal-decision checkpoint implementation (v108)

The chain stores host-confirmed outcomes in `pending_payload` through the host-only v108 checkpoint and moves to `awaiting_terminal_settlement`. The defense-choice RPC stores the player's selected defense; v108 stores the host-confirmed 不信 outcome, active Guardian identity/outcome, and the reflected-target marker. The checkpoint validates:
- `defense_selected` with 不信: store exactly one host-confirmed outcome (`success` or `failed`); if failed, also store whether an active Guardian exists and, if so, its player ID and host-confirmed outcome.
- `apply_attack`: do not invent a 不信 result, but still check the current target's active Guardian relation; if one exists, persist the host-confirmed Guardian outcome, otherwise proceed to attack.
- Reflected hit on an already-eliminated previous target: preserve the existing `awaiting_terminal_settlement` checkpoint created by the reflection RPC.
- Reflected hit on a living target: return to ordinary defense selection; do not finalize yet.

The host endpoint must obtain the Guardian from `engine_state.guardianRelations` using the active, unused relation for the current target. It must not accept a client-supplied guardian ID as authoritative. The finalizer must reload and revalidate that relation under lock.

The v106 choice RPC does not consume 不信. The v109 finalizer consumes the exact card pinned by v108 only when 不信 successfully blocks 神罚. Failed 不信 remains available. The v109 host finalization action runs only after the v108 terminal checkpoint is ready.


## Reflected-target identity in the terminal checkpoint

The chain's `used_reflection_card_ids` is append-only and records every physical 反弹 card consumed by this chain. At the terminal-decision checkpoint, v108 derives `isReflectedTarget` from whether that array contains at least one card and persists the boolean in `pending_payload`. The already-eliminated reflected-target promotion stores `isReflectedTarget=true` explicitly. The v109 finalizer validates this persisted flag for reflected terminal outcomes; it does not infer reflected status from the current target ID or trust a client-supplied flag. Flame Rebirth priority is enforced earlier by the v106 reflected-defense preemption checkpoint.

## Original attacker revival checkpoint

The original attacker can be eliminated and later revived before a reflected chain returns to them. Current alive state alone is insufficient: `is_alive=true` cannot distinguish a player who never died from one who has revived.

The confirmed in-game revival source is the fixed awakening 寻香魅影. Its round-boundary integration is in `backend/acho-werewolf-day/index.ts`:
- `finishAfterDeaths` increments the round, then calls `resolveFragranceRebirthAtRoundStart`.
- The runtime changes the fixed-awakening entry's `state.fragranceRebirth.status` from `pending` to `revived` and records `revivedAtRound`.
- The same day-state commit persists the updated `engine_state.fixedAwakeningRuntime` and the revived player's `is_alive=true`.

The finalizer must determine `originalAttackerRevived` from the locked room snapshot, not from current `ww_players.is_alive` alone. For the currently implemented 寻香魅影 revival, the durable signal is:

```text
engine_state.fixedAwakeningRuntime.byPlayer[attacker_player_id]
  .state.fragranceRebirth.status == "revived"
```

When the chain has returned to its original attacker and this signal is true, the finalizer must terminate with `original_attacker_revived` and must not apply another attack. The check must be performed against the fresh, locked room snapshot in the same finalization transaction. Do not infer revival from a generic alive flag, and do not overwrite the awakening's revived state while settling the chain.

No other in-game effect-card revival path was found in the inspected host, day, resolve, player, effects, and awakening handlers. If another revival source is added later, it must persist an equally durable revival marker and be included in this check before it is considered supported.

## Atomic finalizer implementation (v109 branch artifact)

The branch now contains `20261206_divine_punishment_finalization_atomic_v109.sql` and the host-only `host_finalize_divine_punishment` action.

The finalizer:
- Locks room, active match, chain, affected players in UUID order, then the exact 不信 card when successful 不信 is being consumed.
- Requires `awaiting_terminal_settlement / terminal_decision_ready`; a terminal checkpoint is not treated as completion.
- Revalidates the persisted terminal kind, target/guardian player rows against the locked engine snapshot, the exact pinned 不信 card, the Guardian relation and Guardian awakening identity, and the durable 寻香魅影 revival marker.
- Applies the fixed awakening rules to `engine_state.fixedAwakeningRuntime`: first 烈焰重生 trigger, extra-round survival/elimination, and 寻香魅影's round+4 pending revival after a real elimination.
- Consumes the pinned 不信 card only when it successfully blocks 神罚. A failed 不信 card remains available.
- Marks the matching Guardian relation consumed. A failed Guardian roll eliminates the 守护 holder while the protected target survives.
- Updates the engine, public and host player snapshots, player rows/private last words, chain completion record and host/screen events in the same transaction by calling `ww_commit_game_state` exactly once.
- Journals a unique finalization request ID so retries cannot repeat card consumption or player elimination.

The host UI now presents terminal chains for host confirmation and finalization. For a normal attack, the host confirms the Guardian roll if an active relation exists. For 不信, the host confirms its outcome first; a failed 不信 proceeds to the Guardian check. A reflected chain reaching a terminal checkpoint can be finalized without asking for a second defense roll.

## Flame Rebirth preemption in a reflection chain

The v106 defense-choice checkpoint now checks the current target's fixed-awakening snapshot before offering 不信/反弹. If a reflected strike reaches a player whose fixed awakening entry is 烈焰重生, or whose extra-round state is active, the chain moves directly to `apply_attack` with `preemptedDefense=flame_rebirth`. The finalizer then triggers the unused awakening if eligible, preserves an already-granted extra round, or applies normal elimination if the awakening has already been spent/disabled. The v108 terminal-decision checkpoint then skips Guardian interception for this preempted occurrence, allowing the finalizer to resolve 烈焰重生 first. The reflection RPC contains a second guard against stale selected reflections, and will reject such a reflection rather than consume another 反弹 card.

