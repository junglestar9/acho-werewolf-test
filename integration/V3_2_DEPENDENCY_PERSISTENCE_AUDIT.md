# Stage 12 — V3.2 dependency and persistence audit

Status: source audit only. No production code deployed and no Supabase schema changed.

Source: uploaded `werewolf_online_v3_2/server.js` (36,134 characters). This document records behavior directly found in that file.

## 1. Death and hunter queue

### `queueDeath(r, p, reason)`
- Returns false if player is absent or already dead.
- Sets `p.alive = false` and clears `p.lastWords`.
- Appends a public event containing seat, player name and reason.
- If the dead player is a hunter, it detects poison by checking whether `String(reason)` contains the Chinese substring `中毒`.
- A hunter killed by poison enters `pendingHunters` only when `hunterPoisonShot` is enabled. A hunter killed for any other reason enters the queue.

### `continueAfterDeath(r, resume)`
- Saves `resume` in `r.resumePhase`.
- If pending hunters exist, changes phase to `hunter` and returns.
- Otherwise restores the requested phase and calls `endCheck(r)`.

### `completeHunterShot(r, targetSeat)`
- Removes the first pending hunter with `shift()` before validating the target.
- If target is not alive, returns false after the hunter has already been removed.
- Otherwise kills the target through `queueDeath`, appends a public shot event, and either remains in hunter phase for the next pending hunter or restores `resumePhase`.
- If the restored phase is night, increments `round` and calls `prepareNight`.
- Calls `endCheck` after the queue is exhausted.

**Compatibility hazard:** invalid target consumes the pending hunter. This is actual source behavior, not an inference. A migration should add a regression test and decide whether to preserve it or intentionally fix it.

## 2. Wolf vote resolution

### `wolfVoteSummary(r)`
- Counts only living wolves.
- Includes only actions with kind `wolf`, submitted by a currently living wolf, and whose target seat resolves to a living player.
- Returns `{submitted,total,counts,leader,tied}`.
- `leader` is null when there are no valid votes or the top count is tied; otherwise it is the winning seat as a number.
- `tied` is true only when the maximum count is greater than zero and multiple targets share it.

### `currentWolfTarget(r)`
- Uses `wolfVoteSummary`.
- Returns null without a unique leader.
- Otherwise returns `{seat,name}` for the still-living target.

## 3. Night setup and resolution

### `prepareNight(r)`
- Builds `nightQueue` from `NIGHT_ORDER = ['wolf','seer','witch']`.
- Includes a role only if at least one living player currently has that role.
- Sets `nightStep = -1`, `activeRole = null`.
- Sets `nightComplete` true only when the queue is empty.

### `resolveNight(r)`
- Recomputes wolf target using `currentWolfTarget`.
- Detects whether any `save` action exists and takes the first `poison` action.
- Adds wolf target to deaths only when there is a unique target and no witch save.
- Adds poison target if still alive and not already in the death list.
- Kills each still-living target through `queueDeath`.
- The reason string is `昨夜中毒出局` for the poison target, otherwise `昨夜出局`.
- Adds a peace-night event when the death list is empty.
- Stores `lastNight = {wolfTarget,witchSave,poison,deaths}`.
- Clears actions, active role and nightComplete; sets status `in_game`; then calls `continueAfterDeath(r,'day')`.

**Important source detail:** a save cancels only the wolf kill; poison is still processed. If wolf and poison target the same player and the wolf kill was cancelled, poison can still kill that player. If wolf kill was not cancelled, the target is added only once.

## 4. Vote resolution and auto-resolution

### `resolveVote(r)`
- Stops and clears vote timer.
- Chooses `vote` or `runoff_vote` according to current phase.
- `lastVoteResults` is populated only when `revealVotes` is enabled.
- When reveal is enabled, each submission is appended to `actionLog`.
- Abstentions are excluded from vote counts.
- No valid votes: public event distinguishes no submissions from all abstentions; clears actions and runoff candidates; resumes through `continueAfterDeath(r,'night')`.
- First-round tie:
  - `random`: selects one tied seat with `crypto.randomInt`, kills that player if still alive.
  - `no_kill`: no elimination.
  - otherwise enters `runoff`, stores tied seats in `runoffCandidates`, clears actions and returns.
- Runoff tie: no elimination regardless of configured tie mode.
- Unique leader: kills that player if still alive.
- Non-runoff completion clears candidates/actions and continues to night.

### `maybeAutoResolveVote(r)`
- Does nothing unless `autoVote` is enabled and phase is voting or runoff.
- Checks every currently living player has submitted the matching vote kind.
- If all have submitted, calls `resolveVote`.
- If that resolution changed phase to night, increments round and prepares the next night.
- Returns true after triggering resolution, otherwise false.

**Migration hazard:** round advancement is not centralized. It occurs in `maybeAutoResolveVote` after auto-resolution and in `completeHunterShot` when hunter flow resumes to night. Other paths may be handled by their caller. The new server must model these call paths explicitly to avoid double increments or missed increments.

## 5. Victory and completed-game persistence

### `endCheck(r)`
- Counts living players, wolves, good players, villagers, and gods (`seer`, `witch`, `hunter`).
- If no wolves remain, good team wins, independent of victory mode.
- `parity`: wolves win when wolves >= good players.
- `city`: wolves win when good players === 0.
- `edge`: wolves win when villagers === 0 OR gods === 0.
- Sets status and phase to ended and winner to the relevant team.
- Adds the public victory reason event.
- Calls `saveCompletedGame` when phase is ended.

### `saveCompletedGame(r)`
- Returns if `recordSaved` is already true or phase is not ended.
- Creates the records directory and writes a JSON file named from room code.
- Record contains end time, round, winner, victory/tie mode, role configuration, player seats/names/roles/alive status, action log, public events, and last words.
- Sets `recordSaved = true` after successful write.
- Catches file-write errors and logs an error.

**Critical security finding:** the record object includes the host access token as `accessToken:r.hostToken`. This means the original V3.2 local record file contains a reusable host credential in plaintext. A cloud migration must not reproduce this field. Historical records should not expose it either. If existing record exports are migrated, strip this field and rotate any credential that may have been exposed.

**Architecture mismatch:** `saveCompletedGame` writes to the local filesystem. An Edge Function must replace this with an atomic database record write, not attempt to use the Node filesystem API.

## 6. Required migration tests

1. Death helper: already-dead player ignored; last words cleared; public event appended; poisoned hunter respects `hunterPoisonShot`; non-poison hunter always queued.
2. Hunter queue: multiple pending hunters; invalid target compatibility behavior; valid shot; pass; queue exhaustion; resume to day vs night; round increments exactly once.
3. Wolf summary: dead wolf vote ignored; non-wolf vote ignored; dead target ignored; no votes; tied votes; unique leader.
4. Night: role queue filters absent roles; save plus poison; same wolf/poison target; tied wolf vote; no deaths; hunters queued and phase resumes correctly.
5. Voting: all abstain; no submissions; random tie; no-kill tie; runoff tie always no-kill; vote reveal enabled/disabled; timer cleared.
6. Auto-vote: disabled; incomplete living voters; all living voters submitted; dead player submission does not satisfy eligibility; round increment exactly once.
7. Victory: all wolves eliminated; parity equality; city; edge by no villagers; edge by no gods; no duplicate completion record.
8. Persistence/privacy: completed record contains no host token, player token, topic capability or other credential; atomic record and room state commit; failed persistence does not mark record saved.

## 7. What remains unverified

This audit does not verify the live Supabase schema, whether player records can be updated atomically with room snapshots, whether Realtime topics are private, or whether the staged engine matches every V3.2 helper. No gameplay Edge Function has been deployed. No cross-region multiplayer test has been performed.
