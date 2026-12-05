# Opening effect-card atomic settlement

Status: integrated on `feature/awakening-v1` and applied to the Singapore test project.

## Database migrations
- `20261204_opening_effect_card_atomic_settlement_v102.sql`
- `20261205_opening_card_target_lock_v102.sql`
- `20261205_opening_card_failure_consumption_v103.sql`

RPC: `ww_settle_opening_effect_card`

## Execution flow
1. Players submit the four opening cards during the shared 60-second window.
2. Host resolves the opening operations after the window closes.
3. Host executes each supported opening-card submission while the room is still waiting.
4. The Edge Function reloads authoritative room, match, submission, card, and player records.
5. It builds a server-side settlement plan and checks durable player identity/alive snapshots.
6. The SQL RPC locks the room, match, submission, involved players (including payload targets), and physical card in deterministic order.
7. Room state, player role/private-state updates, events, submission result, and card consumption are committed atomically.

Supported opening-card executors: 换帅、点石成渣、反水、移花接木.

## No-effect consumption exceptions
- 点石成渣 targets 平民: no role change, card is consumed.
- 移花接木 targets 平民/夜枭 or a profession explicitly disabled by the host whitelist: no skill is stolen, card is consumed.
- Other failed or ambiguous conditions do not silently consume the card. Uncovered rule interactions go to host arbitration only when the authoritative state is complete and the reason is eligible.

## Safety rules
- The browser never submits authoritative engine/player state.
- Execution is allowed only after `openingOperations.status === "resolved"`, while room status remains `waiting` and before the match starts.
- The SQL RPC is restricted to `service_role`.
- Duplicate execution is idempotent.
- Public projections do not expose private identities.
- Formal production deployment and branch merge are intentionally separate and have not been performed by this test deployment.
