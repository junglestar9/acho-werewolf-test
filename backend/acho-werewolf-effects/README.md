# Acho independent effect cards (v102)

This module provides the shared independent-effect-card ledger and authenticated API.

## API

Endpoint: `/functions/v1/acho-werewolf-effects`

Every request is POST JSON with `roomCode` and `action`.

Host-authenticated actions use `hostToken`:
- `host_list_cards`
- `host_list_submissions`
- `grant_card` (`playerId`, `cardName`, `source`, `grantRequestId`)
- `confirm_card` / `reject_card` / `cancel_card` (`submissionId`)
- `freeze_player_cards` / `restore_player_cards` / `invalidate_player_cards` (`playerId`)
- `reclaim_card` (`cardId`)

Player-authenticated actions use `playerToken`:
- `my_cards`
- `submit_card` (`cardId`, optional object `payload`)

The API verifies the room host token or player token itself. Edge Function JWT verification is disabled to preserve the project's existing custom-token authentication model.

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
