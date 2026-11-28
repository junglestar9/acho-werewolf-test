# Acho Werewolf V3.2 Helper Semantics (Source-Verified)

Source: user-provided `werewolf_online_v3_2/server.js` in `werewolf_online_v3_2.zip`.
Status: source inspection only. Not an implementation, deployment, or multiplayer test.

## assignRoles(r)
Copies roleConfig to initialRoleConfig; expands role counts into a bag; shuffles with Fisher-Yates using crypto.randomInt; throws `身份总数必须与玩家人数一致` if bag length differs from players.size; assigns shuffled roles to players sorted by seat. Resets each player: alive=true, privateResult=null, used={save:false,poison:false}, lastWords=null, online=true. Wolf-presence and edge-composition checks are in the host start_game handler, not this helper.

## prepareNight(r)
Filters NIGHT_ORDER (wolf, seer, witch) to roles represented by living players. Sets nightStep=-1, activeRole=null, nightComplete when queue is empty. Does not increment round.

## wolfVoteSummary(r) / currentWolfTarget(r)
Counts only wolf actions from living wolves against currently living targets. submitted is valid action count; total is living wolf count. Tie requires max count > 0 and multiple leaders. leader is null for no votes or tie, otherwise the sole leading seat. currentWolfTarget returns {seat,name} only for a living non-tied leader.

## resolveNight(r)
Reads current wolf target, presence of any save action, and first poison action. Wolf tie emits `狼人袭击投票平票，今晚无人被袭击`. Save cancels only wolf attack. Poison still kills if target is alive and not already in deaths. Queues deaths with `昨夜中毒出局` or `昨夜出局`; no deaths emits `昨夜是平安夜`. Stores lastNight={wolfTarget,witchSave,poison,deaths}; clears actions and activeRole; nightComplete=false; status=in_game; calls continueAfterDeath(r,'day').

queueDeath marks target dead, clears lastWords, emits public event. A dead hunter enters pendingHunters unless poisoned and hunterPoisonShot is false. continueAfterDeath stores resumePhase; pending hunters route to phase hunter, otherwise it resumes and calls endCheck.

## resolveVote(r)
Stops vote timer. Uses vote in voting phase, runoff_vote in runoff. Separates submissions from valid non-abstaining positive numeric target votes. With revealVotes=true, builds lastVoteResults (voter/target seat and name, abstain, kind) and appends submissions to actionLog; otherwise lastVoteResults=[] and no vote records are appended here.
- No valid votes: distinguishes all-abstain from no-submission, clears actions/runoff candidates, continues to night.
- Tie + random: crypto.randomInt selects tied seat for death; clears and continues to night.
- Tie + no_kill, or any runoff tie: no death; clears and continues to night.
- Other first-round tie: sets runoffCandidates, phase=runoff, clears actions and returns.
- Unique leader: queues death, clears and continues to night.
Death may route through hunter phase.

## completeHunterShot(r,targetSeat)
Shifts first pending hunter before validating target. If target is not living, returns false after the shift. Otherwise queues target death and event. If more pending hunters remain, phase stays hunter. Otherwise resumes resumePhase || day; if resuming to night, increments round and prepares night; then endCheck. Returns true.

## maybeAutoResolveVote(r)
Runs only when autoVote and phase voting/runoff. Eligible voters are all living players. Requires every living player to have submitted the matching vote kind. Calls resolveVote; if phase becomes night, increments round and prepares night. Returns true after attempting resolution.

## endCheck(r)
Counts living wolves, non-wolves, villagers, and gods (seer/witch/hunter). Priority:
1. No living wolves: good side wins, regardless of selected mode.
2. parity: wolves >= good.
3. city: good === 0.
4. edge: villagers === 0 OR gods === 0.
A win sets status/phase ended and winner; emits reason; calls saveCompletedGame.

## Round-advance hazard
resolveNight and resolveVote do not increment round themselves. maybeAutoResolveVote increments and prepares night if resolution ends in night. Host advance_phase / resolve_vote handlers also contain progression. completeHunterShot increments only when final pending hunter resumes to night. Porting must prevent double increments.

## Regression tests required
- Role count mismatch fails before assignment; seat-ordered assignment resets all player fields.
- Night queue order wolf → seer → witch, skipping absent roles.
- Wolf target uses only living wolves and living targets; tied wolf vote means no attack.
- Witch save cancels wolf kill but not poison; poison cannot double-kill same target.
- Poisoned hunter pending action depends on hunterPoisonShot.
- Test hunter shift-before-target-validation behavior.
- Vote reveal privacy; no-vote/all-abstain; random/no-kill/runoff ties; runoff tie always no death; unique leader.
- Auto-vote requires all living players.
- Victory precedence and edge either-condition semantics.
- Round increments exactly once across normal vote, auto-vote and hunter continuation.

## Boundary
This describes only behavior visible in supplied V3.2 source. It does not define Supabase payloads, authorization, transaction or realtime behavior.