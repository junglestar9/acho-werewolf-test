# Stage 13 — V3.2 source-to-engine parity audit

Status: comparison and test audit only. No game code, Supabase schema, Edge Function, deployment, or main repository was changed.

Compared:
- Uploaded source: `werewolf_online_v3_2/server.js`
- Staged port: `acho_werewolf_engine_stage/engine.js`
- Tests: `acho_werewolf_engine_stage/engine.test.mjs`

## 1. Test result

Executed:

`node --test /mnt/data/acho_werewolf_engine_stage/engine.test.mjs`

Result: **19 tests passed, 0 failed**.

This confirms the 19 existing unit tests pass in this environment. It does not establish full V3.2 parity, database integration, multiplayer correctness, or deployment readiness.

## 2. Areas with direct parity coverage

The staged engine contains corresponding logic for:
- Five-role catalogue: villager, wolf, seer, witch, hunter; no sheriff.
- Night role order: wolf → seer → witch.
- Night queue filtering by living roles.
- Role assignment count validation, shuffle and player state reset.
- Wolf vote summary and unique target calculation.
- Witch save cancelling wolf kill while poison still resolves.
- First-round tie handling and runoff tie no-kill behavior.
- Parity and edge victory examples.
- Night action validation for role, active phase, duplicate action, potion reuse, self-save, self-check, wolf-on-wolf and self-attack rules.
- Player voting validation, abstention and vote replacement.
- Last words bounds and one-time behavior.
- Hunter pass/shot entry checks.
- Screen audience state excludes roles and private night results.

## 3. Parity gaps and risks found by inspection

These are not all proven runtime failures. They are unimplemented or insufficiently tested areas relative to the uploaded server source.

### A. Auto-vote orchestration is missing from the engine module
The source has `maybeAutoResolveVote(r)`: it checks `autoVote`, all living players' submissions, invokes `resolveVote`, and when resolution transitions to night increments round and prepares the next night. The staged engine file has no equivalent exported helper. The action service must not rely on a browser to trigger this.

### B. Night queue advancement is not represented as a complete engine command
The engine has `prepareNight`, but no corresponding `next_night_role` transition helper that increments the queue step, sets active role, and marks the night complete at the correct boundary. The source host handler owns this transition. Add deterministic tests for empty queue, first wake, each subsequent wake and final completion.

### C. Vote timer and speech orchestration are absent
The source implements start/pause/resume/stop vote timer, auto-resolution on timer completion, speech start/next/stop, and pause/resume integration. These are host workflow features, not just display details. They need server-side transition functions and bounded-input tests before a playable host UI is wired.

### D. Hunter action API shape differs
The source player messages are `hunter_pass` and `hunter_shot`; the engine exposes a combined `hunterAction` helper and calls `completeHunterShot`. This is acceptable as an internal abstraction only if the future API still enforces the original actor, first-pending-hunter, role, phase, alive and target constraints. Add tests for dead hunter, wrong pending hunter, invalid target, self target, poisoned hunter disabled, and multiple pending hunters.

### E. Wolf chat eligibility needs explicit parity test
The source handler checks wolf role and ended state and sends to host plus wolves. The staged helper checks role and ended state, but its audience delivery is outside the helper. Add tests for dead wolf, wrong role, ended game, message length, and audience filtering. Server action authorization must additionally resolve the actor from the token, not accept a client-supplied player object.

### F. Vote resolution needs edge-case tests
Current tests cover entering runoff, but not all source branches: no submissions vs all abstain, random tie selection, no-kill tie, runoff tie independent of configured tie mode, revealVotes/actionLog, vote timer reset, no valid living target, and `continueAfterDeath` hunter interruption.

### G. Night resolution needs edge-case tests
Current tests cover save plus poison. Add wolf tie, no wolf votes, poison target already in death list, no deaths, multiple hunter deaths, poison hunter with rule on/off, and hunter queue resume path.

### H. Round increments are caller-owned in the source
Round increments occur in more than one caller path, including auto-vote resolution and hunter flow resuming to night. The staged helper `completeHunterShot` includes a round increment, but no centralized transition contract prevents a future caller from incrementing again. Make the server action dispatcher the sole owner of command sequencing and test exactly-once round advancement.

### I. Persistence behavior intentionally not portable
The source `saveCompletedGame` writes a local JSON record and includes `accessToken` in that record. The cloud implementation must replace filesystem writes with atomic database persistence and must never store or return host/player credentials or topic capabilities in game records. The engine module correctly has no filesystem side effect, but the future server still needs an explicit completion-record transaction.

### J. Role assignment behavior requires compatibility decision
The staged engine validates unknown roles and invalid counts before assignment. The source `assignRoles` copies configured roles and checks total count before shuffling; upstream `set_roles` performs role count clamping and game-start checks. Preserve the full host command validation, not just the helper. The engine's injected random function is useful for tests but must use a cryptographically secure server-side random source in production.

### K. Audience state needs a schema-level allowlist
The engine's public/screen state is explicit and safe for current engine shape. Host state spreads player objects. Before database integration, construct host/player/screen response schemas from explicit allowlists so future player row columns (token hashes, auth metadata, private state) cannot leak accidentally.

## 4. Required next implementation order

1. Add pure engine helpers for `next_night_role` and `maybeAutoResolveVote`, preserving source semantics.
2. Add pure, testable vote timer and speech state transitions.
3. Expand parity tests for all listed branches before API wiring.
4. Define server action dispatcher with token-derived actor identity and host/player allowlists.
5. Verify actual Supabase columns and RPC transaction semantics.
6. Only then implement the Edge Function in the isolated test branch.
7. Run local unit tests, endpoint tests, two-player/two-client smoke tests, then cross-region tests. Do not claim China/Malaysia reliability until measured.

## 5. Release gate

Not ready for deployment. The 19 passing tests are a useful baseline, not a full parity certificate. No production deployment, no schema change and no main-branch merge has occurred.
