# Acho independent effect cards (v102)

This module provides the shared independent-effect-card ledger and authenticated API.

## API

Endpoint: `/functions/v1/acho-werewolf-effects`

Every request is POST JSON with `roomCode` and `action`.

Before granting cards, the host calls the Awakening endpoint action `prepare_match` while the room is waiting and after the role-count configuration is valid. This creates the match ledger before the formal game start, so pre-game cards can be stored. `start_game` marks the prepared match as started; `end_game` closes it. This currently prepares only the match/card ledger: the legacy host engine still assigns the actual player roles inside `start_game` and immediately begins the night. The shared 60-second opening operation phase and pre-start role reveal/selection flow are not yet implemented, so pre-game card effects must remain disabled until that phase is built.\n\nHost-authenticated actions use `hostToken`:
- `host_list_cards`
- `host_list_submissions`
- `grant_card` (`playerId`, `cardName`, `grantRequestId`); manual host grants are recorded only as `awakening_designated`.
- `confirm_card` / `reject_card` / `cancel_card` (`submissionId`)
- `freeze_player_cards` / `restore_player_cards` / `invalidate_player_cards` (`playerId`)
- `reclaim_card` (`cardId`)

Player-authenticated actions use `playerToken`:
- `my_cards`
- `submit_card` (`cardId`, optional object `payload`)

The API verifies the room host token or player token itself. The host list and player card list are sorted by the v102 source order: awakening-designated, match-random, slash, then acquisition order. Edge Function JWT verification is disabled to preserve the project's existing custom-token authentication model.

## Database

- `ww_effect_cards`: one row per physical card, including duplicate card names.
- `ww_effect_card_submissions`: submission, confirmation and result lifecycle.
- `ww_effect_card_logs`: audit trail.

Only `service_role` can access these tables and execute their RPCs. Browser clients cannot directly read or mutate card records.

## Shared v102 rules enforced

- Ten fixed card names.
- Maximum two acquired cards per player per match. Used, frozen, invalid and reclaimed cards continue counting.
- Slash-awarded card does not consume the per-round ordinary-card quota, but counts toward the two-card acquisition cap.
- Each physical card can execute at most once per match.
- At most two ordinary cards per player per round.
- Submission is editable/cancellable before confirmation. Rejection/cancellation does not consume the card.
- Confirmation reserves the card as processing. Successful completion consumes it; failed execution returns it to available.
- Elimination/leave lifecycle helpers freeze, restore or invalidate unspent cards.
- Host reclaim is only allowed before the room enters `in_game`.

## Deliberate non-implementation

This layer does not implement the ten individual card effects, attack resolution priority, or unresolved awakening/card interactions. Confirmation currently moves a submission into `processing`; it does not apply player-state changes. Do not call `ww_finish_effect_card(..., true, ...)` until the corresponding card effect has been implemented and its outcome is durably applied.
