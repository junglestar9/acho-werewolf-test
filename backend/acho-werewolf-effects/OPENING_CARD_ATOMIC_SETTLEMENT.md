# Opening effect-card atomic settlement (v102)

Migration: `20261204_opening_effect_card_atomic_settlement_v102.sql`

RPC: `ww_settle_opening_effect_card`

## Transaction contract

The RPC is intentionally staged on `feature/awakening-v1`. It is not applied to Supabase yet and the Edge Function does not call it yet.

A successful call must include the complete authoritative room state:
- `p_engine_state`
- `p_public_state`
- `p_host_state`
- `p_player_updates`
- `p_events`
- `p_expected_room_version`

The database serializes settlement by room, rechecks the active match, processing submission, processing physical card, and pre-game window, then calls `ww_commit_game_state` and marks the submission/card executed in the same Postgres transaction.

If the submission is already executed, the RPC returns `existing: true` before trying to apply state again. A failed effect marks the submission failed and returns the card to available without changing room/player state.

Only the four opening cards are accepted: 换帅、反水、点石成渣、移花接木.

## Important integration requirements before deployment

1. The Edge Function must build state from fresh server-side database reads, never accept authoritative engine/player state from the browser.
2. It must call the pure planner and validator, and refuse settlement for `awaiting_host_arbitration`.
3. The Edge Function must update the public and host projections consistently with the authoritative engine state.
4. The host UI must refresh after settlement and handle `ROOM_VERSION_CONFLICT` by reloading authoritative state.
5. Host arbitration must be persisted through the existing arbitration system, not treated as a successful or failed card execution.
6. Faction mapping for 反水 and the profession-skill registry/whitelist must be explicitly wired from persisted room settings. Do not infer them.
7. Lock ordering across existing effect-card RPCs must be reviewed before applying this migration; current confirm/submit helpers use their own row-lock sequence.

## Why this is not deployed

The current opening-card validator is validation-only, and the host UI does not yet submit a trusted state plan. Applying this RPC before those pieces are integrated would create an unused database surface, not a working feature. No existing room data is changed by this migration file.
