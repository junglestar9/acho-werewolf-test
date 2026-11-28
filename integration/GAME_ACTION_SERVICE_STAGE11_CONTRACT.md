# Stage 11 — Server-authoritative game action service contract

Status: design only. No Edge Function has been deployed and no database schema has been changed.

## Scope and safety boundary

This contract defines the next isolated implementation step for the Acho Werewolf migration. It must preserve the uploaded V3.2 server behavior. Implement only in `integration/realtime-bridge-stage1`. Do not modify the V3.2 source, the main Acho repository, or other games. Do not deploy or merge without explicit approval.

The current room and state Edge Functions are read/create/join foundations. They do not yet implement gameplay actions. The browser Realtime bridge is read-only.

## Request envelope

All commands go to a future `acho-werewolf-game` Edge Function using POST JSON:

```json
{
  "roomCode": "six-digit-room-code",
  "actor": { "kind": "host", "token": "host-token" },
  "action": "start_game",
  "payload": {}
}
```

Player actor shape is `{"kind":"player","token":"player-token"}`. Screen clients have no gameplay actor and must be rejected. The client must never supply a trusted player ID, role, alive flag, winner, phase, engine snapshot, or audience topic as authority.

The function must hash the supplied token and compare it server-side with the stored hash. Do not log raw tokens, token hashes, hostTopic, screenTopic, or derived player topics. Use service_role only inside the Edge Function; never expose it to browser code.

## Transaction sequence

1. Validate method, JSON shape, action name, payload bounds, room code and actor kind.
2. Load the room and validate actor token hash. For player actions, resolve the player from the validated token hash, not a client-supplied ID.
3. Acquire a room-level serialization lock or equivalent transaction boundary.
4. Load the authoritative engine snapshot and current player rows.
5. Validate command permission, game phase, actor role/alive state, and target eligibility against the locked snapshot.
6. Apply exactly one V3.2-equivalent transition.
7. Persist engine snapshot, public snapshot, host snapshot, player role/alive/private state, room phase/status and version atomically.
8. Append audience-scoped events in the same transaction.
9. Broadcast only after successful commit. A failed version check must leave all rows and events unchanged.
10. Return a minimal acknowledgement and the caller-authorized state view. Never return other players' private state to a player or any private state to screen.

## Command ownership

### Host-only commands
`set_screen_scene`, `set_screen_message`, `lock_seat`, `unlock_seat`, `kick_player`, `start_game`, `change_player_role`, `set_roles`, `start_speech`, `next_speaker`, `stop_speech`, `start_vote_timer`, `pause_vote_timer`, `resume_vote_timer`, `stop_vote_timer`, `set_auto_vote`, `set_rules`, `pause_game`, `resume_game`, `rewind_phase`, `next_night_role`, `advance_phase`, `resolve_night`, `resolve_vote`, `continue_after_hunter`, `skip_hunter`, `close_room`, `force_kill`.

### Player-only commands
- `wolf_chat`: only a living wolf during an active game; message max 300 characters; audience restricted to host and wolves.
- `last_words`: only a dead player when enabled; once only; max 240 characters.
- `hunter_pass`: only the first pending hunter during hunter phase.
- `hunter_shot`: only the first pending hunter during hunter phase; target must be living and not self.
- `submit_action`: player must be alive. Night action must match active role and V3.2 action validation. Voting accepts vote or runoff_vote according to phase; target must be living and non-self, and runoff target must be a candidate. Abstention is allowed.

A screen actor is never authorized to mutate game state.

## Source-verified transition invariants

- Role assignment must match player count exactly; the role bag is shuffled; players are reset alive, online, with cleared private result, potion usage and last words.
- Night queue is the V3.2 order: wolf, seer, witch, filtered to roles with living players. Night starts with step -1 and no active role.
- Night resolution: wolf target comes from the V3.2 wolf target resolver; witch save cancels the wolf kill only; poison still resolves. A poison target already in the death list is not killed twice. Night actions are cleared before continuing through death/hunter flow.
- Vote resolution stops and clears the vote timer. Reveal-votes behavior controls public vote result detail and action log. No valid votes means no elimination. First-round ties follow tieMode; runoff ties always produce no elimination. Runoff candidates are cleared after resolution.
- Hunter shot consumes the first pending hunter before target validation in the original helper. Preserve this legacy behavior only if exact caller validation guarantees the target is valid before calling; otherwise write a compatibility test and decide deliberately rather than accidentally changing it.
- Auto-vote resolves only when every living player has submitted the relevant vote kind. When that resolution advances to night, round increments and night preparation runs.
- Victory checks: no wolves means good wins; parity means wolves >= all good players; city means good count is zero; edge means either villagers or gods (seer/witch/hunter) is zero. The function persists completed game when phase becomes ended.

## Critical implementation notes

- The original `completeHunterShot` shifts `pendingHunters` before checking whether target is valid. If the target is invalid, it returns false after consuming the pending hunter. This is a source behavior and a likely bug. Do not silently "fix" it during migration. Add a regression test and explicitly choose compatibility vs intentional correction.
- The original `resolveVote` on a runoff tie bypasses tieMode and ends with no elimination.
- `resolveNight` delegates death sequencing to `continueAfterDeath`; do not implement hunter queue or phase resumption independently.
- `assignRoles` depends on `shuffle`; role distribution randomness and fairness need separate testability.
- `endCheck` invokes `saveCompletedGame`; persistence side effects need to be replaced with transactional database writes, not copied as a network side effect.

## Required test groups before any deployment

1. Authorization: host token, player token, wrong-room token, revoked/expired room, screen cannot act, client-supplied player ID/role ignored.
2. Role setup: exact count, mismatch rejected without partial mutation, one wolf minimum, role reset, deterministic seeded shuffle tests.
3. Night: no wolf target, wolf tie, witch save, poison alone, save plus poison, same player targeted by wolf and poison, duplicate actions, inactive role, dead player.
4. Vote: no submissions, all abstain, single winner, first tie in each tie mode, runoff tie, runoff candidate restriction, vote replacement, revealVotes on/off.
5. Hunter: valid shot, pass, multiple pending hunters, invalid target compatibility case, poisoned hunter rule, self-shot rejected.
6. Phase: pause/resume, rewind restrictions, speech and timer bounds, night queue exhaustion, auto-vote only after all living players submit.
7. Victory: parity threshold, city, edge by villagers, edge by gods, all wolves eliminated, no duplicate end event.
8. Atomicity/concurrency: two actions racing on same version, duplicate request idempotency, failed commit leaves player rows, room snapshot and events unchanged.
9. Privacy: seer result only to seer and host; wolf chat only to wolves and host; screen sees only public state; host can see host view; player never sees other roles/privateState.

## Not yet verified

This contract does not assert that the transaction RPC is ready, that the player table schema has every required column, that Realtime topics are private, or that the action service exists. Before coding, inspect the actual deployed schema and exact helper dependencies (`queueDeath`, `continueAfterDeath`, `currentWolfTarget`, `wolfVoteSummary`, `aliveBySeat`, `saveCompletedGame`, timer helpers and event builders) from V3.2 and compare them with the staged engine module.
