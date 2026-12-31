# Acho independent effect cards (v102)

This module provides the shared independent-effect-card ledger and authenticated API.

## API

Endpoint: `/functions/v1/acho-werewolf-effects`

Every request is POST JSON with `roomCode` and `action`.

Before granting cards, the host calls the Awakening endpoint action `prepare_match` while the room is waiting and after the role-count configuration is valid. This creates the match ledger before the formal game start. `start_game` marks the prepared match as started; `end_game` closes it.

Host-authenticated actions use `hostToken`:
- `host_list_cards`
- `host_list_submissions`
- `grant_card` (`playerId`, `cardName`, `grantRequestId`); manual host grants are recorded only as `awakening_designated`.
- `confirm_card` / `reject_card` / `cancel_card` (`submissionId`)
- `freeze_player_cards` / `restore_player_cards` / `invalidate_player_cards` (`playerId`)
- `reclaim_card` (`cardId`)

Player-authenticated actions use `playerToken`:
- `my_cards`: returns only the authenticated player's physical cards in the active match.
- `my_submissions`: returns up to the latest 30 submissions belonging to the authenticated player, newest first. It deliberately omits other players' identities and request payloads.
- `submit_card` (`cardId`, optional object `payload`).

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
- Elimination/leave lifecycle helpers freeze, restore or invalidate unspent cards.
- Host reclaim is only allowed before the room enters `in_game`.

## Deliberate non-implementation

The ten individual card effects and unresolved effect interactions are not all implemented. `confirm_card` currently returns `effect_executor_not_ready`; it does not reserve or consume the physical card. Keep the submission available until the corresponding effect has a complete server-side executor and its result can be durably applied atomically.
