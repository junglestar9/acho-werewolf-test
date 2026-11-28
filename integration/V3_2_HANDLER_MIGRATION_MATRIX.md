# V3.2 Handler Migration Matrix · Stage 9

Source of truth: the uploaded `werewolf_online_v3_2/server.js`. This matrix records behavior visible in the original WebSocket handlers. It is a migration specification, not proof that the Supabase version implements these commands.

## Host-only handlers

| Command | Source behavior / guards |
|---|---|
| `set_screen_scene` | Accepts lobby/night/day/speech/voting/results/elimination/victory/blank/announcement. Victory is rejected until phase is ended. Host selects the scene; screen does not advance itself. |
| `set_screen_message` | Title trimmed to 40 chars, message to 240 chars; selects announcement scene. |
| `lock_seat`, `unlock_seat` | Waiting room only; seat integer within 1..maxPlayers; cannot lock occupied seat. |
| `kick_player` | Waiting room only; removes player and that player's queued actions; closes their socket. |
| `start_game` | Role total must equal player count. Edge victory mode requires at least one villager and one god role. Assigns roles, starts night round 1, clears prior actions/events/logs and prepares night. |
| `change_player_role` | In-game and not ended; valid role; resets private result and witch item flags; removes pending hunter state when changing away from hunter; if night, clears night actions and rebuilds night queue. |
| `set_roles` | Waiting room only; each role count clamped 0..20; total must equal player count; at least one wolf. |
| `start_speech` | Day only; duration clamped 15..180 seconds; alive players sorted by seat; starts ordered speech. |
| `next_speaker`, `stop_speech` | Require active speech. Next speaker advances index and timer; stop ends sequence. |
| `start_vote_timer` | Voting/runoff only; duration clamped 10..600 seconds. |
| `pause_vote_timer`, `resume_vote_timer`, `stop_vote_timer` | Validate running/remaining timer state; preserve remaining seconds when paused. |
| `set_auto_vote` | Rejected only after game ended; toggles auto-resolution after all votes. |
| `set_rules` | Waiting room only. victoryMode parity/edge/city; tieMode runoff/no_kill/random; booleans witchSelfSave, hunterPoisonShot, lastWordsEnabled, wolfSelfAttack, revealVotes. |
| `pause_game`, `resume_game` | Preserve previous phase; pause vote timer with remaining seconds and resume it after game resumes. |
| `rewind_phase` | Paused phase rejected. Supports day→night, voting→day, runoff→voting. Clears actions and relevant timer/night-completion state. |
| `next_night_role` | Night only; rejects after nightComplete; increments nightStep and marks completion when queue exhausted. |
| `advance_phase` | Night requires all night roles awakened, then resolves night. Day→voting. Voting resolves vote and prepares next night if appropriate. Other phases rejected. |
| `resolve_night` | Night only and nightComplete required. |
| `resolve_vote` | Voting/runoff only; resolves vote; prepares next night when phase transitions to night. |
| `continue_after_hunter` | Hunter phase only and no pending hunters; resumes prior phase, prepares next night if needed, checks victory. |
| `skip_hunter` | Hunter phase with pending hunter required; removes first pending hunter; resumes/checks victory when queue empties. |
| `close_room` | Notifies connected clients, removes room, closes sockets. |
| `force_kill` | Requires living player at seat; marks dead, records event, checks victory. |

## Player-only handlers

| Command | Source behavior / guards |
|---|---|
| `wolf_chat` | Wolf role only and game not ended; non-empty text, max 300 chars. Sends only to host and wolf players. |
| `last_words` | Rule must enable; player must be dead; once only; non-empty text max 240 chars. |
| `hunter_pass` | Must be first pending hunter, current phase hunter, role hunter. Removes self from pending queue; resumes/checks victory when empty. |
| `hunter_shot` | Same pending-hunter guard; living target required and cannot target self; delegates to completeHunterShot. |
| `submit_action` night | Player must be alive and their role must equal activeRole. Duplicate same-kind action rejected. wolf/seer/witch save/poison permissions checked; seer cannot self-check; wolf cannot target another wolf; wolf self-attack follows rule; witch potions once only; witch self-save follows rule. Seer result is sent privately. |
| `submit_action` voting | In voting accepts vote; in runoff accepts runoff_vote. Target must be living, not self; runoff target must be in runoffCandidates. Abstention allowed. Replaces that player's prior action of the same vote kind. May auto-resolve when all votes complete. |

## Migration invariants inferred directly from these handlers
1. Authorization is based on server-side socket role and host identity in V3.2. In the new API, map this to validated host token or player token, never client-supplied role/player ID.
2. Host-only and player-only commands must remain separated.
3. Wolf chat is an audience-restricted event, not part of public projection state.
4. Seer result is private to that seer.
5. Projection scene changes only on host command.
6. Phase actions must be idempotent or protected by expected-version compare-and-swap to prevent double resolution.
7. Host role changes during a night rebuild the night queue and clear night actions, matching source behavior.

## Explicit gaps requiring additional source review
- This matrix does not yet capture every helper's full implementation (e.g. `resolveNight`, `resolveVote`, `completeHunterShot`, `maybeAutoResolveVote`, `assignRoles`, `prepareNight`, `endCheck`) or every broadcast payload shape.
- Before implementing the Edge Function, port these helpers and their exact data contracts from the same V3.2 source.
