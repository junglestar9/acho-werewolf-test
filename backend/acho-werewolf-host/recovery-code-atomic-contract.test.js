import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const host = readFileSync(new URL("../acho-werewolf-host/index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../migrations/20261205_atomic_player_recovery_code_issue.sql", import.meta.url), "utf8");

test("host issues recovery codes through guarded RPC, not a stale private_state overwrite", () => {
  const start = host.indexOf('}else if(action==="issue_recovery_code"){');
  const end = host.indexOf('}else if(action==="start_day_flow"){', start);
  assert.ok(start >= 0 && end > start);
  const branch = host.slice(start, end);
  assert.match(branch, /ww_issue_player_recovery_code/);
  assert.match(branch, /p_expected_token_hash:p\.token_hash/);
  assert.doesNotMatch(branch, /\.from\("ww_players"\)\.update/);
});

test("recovery issuance locks room and player, then checks the original credential", () => {
  const roomLock = migration.indexOf("where id=p_room_id and deleted_at is null");
  const playerLock = migration.indexOf("where id=p_player_id and room_id=p_room_id");
  const credentialCheck = migration.indexOf("p.token_hash is distinct from p_expected_token_hash");
  const update = migration.indexOf("update public.ww_players");
  assert.ok(roomLock >= 0 && playerLock > roomLock && credentialCheck > playerLock && update > credentialCheck);
  assert.match(migration, /PLAYER_CREDENTIAL_CHANGED/);
  assert.match(migration, /coalesce\(p\.private_state,'\{\}'::jsonb\)\s*\|\|\s*jsonb_build_object/);
});

test("recovery issuance function is service-role only", () => {
  assert.match(migration, /revoke all on function public\.ww_issue_player_recovery_code/);
  assert.match(migration, /to service_role/);
});

const room = readFileSync(new URL("../acho-werewolf-room/index.ts", import.meta.url), "utf8");
const state = readFileSync(new URL("../acho-werewolf-state/index.ts", import.meta.url), "utf8");
const consumeMigration = readFileSync(new URL("../migrations/20261205_atomic_player_recovery_consume.sql", import.meta.url), "utf8");

test("player recovery consumes the code through one atomic room-versioned RPC", () => {
  const start = room.indexOf('if(action==="join_room"){');
  const end = room.indexOf('if(action==="get_state"){', start);
  assert.ok(start >= 0 && end > start);
  const joinBranch = room.slice(start, end);
  const recoveryStart = joinBranch.indexOf("if(recoveryCode){");
  const recoveryEnd = joinBranch.indexOf("if(resume){", recoveryStart);
  assert.ok(recoveryStart >= 0 && recoveryEnd > recoveryStart);
  const recoveryBranch = joinBranch.slice(recoveryStart, recoveryEnd);
  assert.match(recoveryBranch, /ww_recover_player/);
  assert.match(recoveryBranch, /p_expected_version:x\.room\.version/);
  assert.match(recoveryBranch, /p_expected_token_hash:p\.token_hash/);
  assert.doesNotMatch(recoveryBranch, /\.from\("ww_players"\)\.update/);
});

test("player recovery locks room and player, validates one-time code, and increments room version", () => {
  const roomLock = consumeMigration.indexOf("where id=p_room_id and deleted_at is null");
  const versionCheck = consumeMigration.indexOf("r.version <> p_expected_version");
  const playerLock = consumeMigration.indexOf("where id=p_player_id and room_id=p_room_id");
  const credentialCheck = consumeMigration.indexOf("p.token_hash is distinct from p_expected_token_hash");
  const recoveryCheck = consumeMigration.indexOf("p.private_state->>'recoveryHash' is distinct from p_recovery_hash");
  const roomVersionUpdate = consumeMigration.indexOf("set version=version+1");
  const tokenUpdate = consumeMigration.indexOf("set token_hash=p_new_token_hash");
  assert.ok(roomLock >= 0 && versionCheck > roomLock && playerLock > versionCheck);
  assert.ok(credentialCheck > playerLock && recoveryCheck > credentialCheck);
  assert.ok(roomVersionUpdate > recoveryCheck && tokenUpdate > roomVersionUpdate);
  assert.match(consumeMigration, /ROOM_VERSION_CONFLICT/);
  assert.match(consumeMigration, /PLAYER_RECOVERY_ALREADY_USED/);
  assert.match(consumeMigration, /PLAYER_RECOVERY_INVALID/);
});

test("player recovery RPC is service-role only", () => {
  assert.match(consumeMigration, /revoke all on function public\.ww_recover_player/);
  assert.match(consumeMigration, /to service_role/);
});

const replayMigration = readFileSync(new URL("../migrations/20261205_recovery_replay_error_priority.sql", import.meta.url), "utf8");

test("replayed recovery code is detected before stale room version conflict", () => {
  const playerLock = replayMigration.indexOf("where id=p_player_id and room_id=p_room_id");
  const recoveryCheck = replayMigration.indexOf("p.private_state->>'recoveryHash' is distinct from p_recovery_hash");
  const expiryCheck = replayMigration.indexOf("recoveryExpiresAt");
  const versionCheck = replayMigration.indexOf("r.version <> p_expected_version");
  assert.ok(playerLock >= 0 && recoveryCheck > playerLock && expiryCheck > recoveryCheck && versionCheck > expiryCheck);
  assert.match(replayMigration, /PLAYER_RECOVERY_ALREADY_USED/);
  assert.match(replayMigration, /private_state=coalesce\(p\.private_state,'\{\}'::jsonb\) - 'recoveryHash' - 'recoveryExpiresAt'/);
  assert.match(replayMigration, /coalesce\(length\(p_new_token_hash\),0\) <> 64/);
});

const playerUi = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");

test("player recovery UI submits the recovery code without creating a new join request", () => {
  assert.match(playerUi, /id="recoveryCode"[^>]*maxlength="16"/);
  const start = playerUi.indexOf("$('join').onclick=async()=>");
  const end = playerUi.indexOf("$('autoRoles').onclick=", start);
  assert.ok(start >= 0 && end > start);
  const joinHandler = playerUi.slice(start, end);
  assert.match(joinHandler, /recoveryCode\?\'\':pendingJoinId/);
  assert.match(joinHandler, /\?\{recoveryCode\}:\{joinRequestId\}/);
  assert.match(joinHandler, /recovery_code_already_used/);
  assert.match(joinHandler, /state_conflict_retry/);
});

const stateRuntime = readFileSync(new URL("../acho-werewolf-state/index.ts", import.meta.url), "utf8");
const hostRuntime = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const kickSql = readFileSync(new URL("../migrations/20261205_atomic_kick_and_state_commit.sql", import.meta.url), "utf8");
const swapSql = readFileSync(new URL("../migrations/20261205_atomic_swap_and_state_commit.sql", import.meta.url), "utf8");


test("recovered player status is sourced from live database rows across host, screen, and player state", () => {
  const hostStart = stateRuntime.indexOf('if(mode==="host"){');
  const playerStart = stateRuntime.indexOf('const token=String(b.playerToken||"")');
  assert.ok(hostStart >= 0 && playerStart > hostStart);
  const hostBranch = stateRuntime.slice(hostStart, playerStart);
  assert.match(hostBranch, /from\("ww_players"\)\.select\("id,seat,display_name,is_alive,is_online,role,private_state,updated_at"\)/);
  assert.match(hostBranch, /players:\(hostPlayers\|\|\[\]\)\.map/);

  const screenStart = stateRuntime.indexOf('if(mode==="screen"){');
  const hostModeStart = stateRuntime.indexOf('if(mode==="host"){', screenStart);
  const screenBranch = stateRuntime.slice(screenStart, hostModeStart);
  assert.match(screenBranch, /from\("ww_players"\)\.select/);
  assert.match(screenBranch, /online:isPlayerOnline\(p\)/);

  const playerBranch = stateRuntime.slice(playerStart);
  assert.match(playerBranch, /eq\("token_hash",th\)/);
  assert.match(playerBranch, /update\(\{is_online:true,updated_at:new Date\(\)\.toISOString\(\)\}\)/);
});


test("successful player recovery stores the rotated token, clears the used code, and refreshes player state", () => {
  const joinStart = playerUi.indexOf("$('join').onclick=async()=>");
  const catchStart = playerUi.indexOf("}catch(e){const messages=", joinStart);
  assert.ok(joinStart >= 0 && catchStart > joinStart);
  const joinSuccess = playerUi.slice(joinStart, catchStart);
  const storeToken = joinSuccess.indexOf("Object.assign(s,{mode:'player',code:d.roomCode,player:d.playerToken,me:d.me})");
  const persistSession = joinSuccess.indexOf("persist()", storeToken);
  const clearPending = joinSuccess.indexOf("clearPendingJoin()", persistSession);
  const showPlayer = joinSuccess.indexOf("show('player')", clearPending);
  const refreshPlayer = joinSuccess.indexOf("poll()", showPlayer);
  const clearRecoveryCode = joinSuccess.indexOf("$('recoveryCode').value=''", refreshPlayer);
  assert.ok(storeToken >= 0 && persistSession > storeToken);
  assert.ok(clearPending > persistSession && showPlayer > clearPending);
  assert.ok(refreshPlayer > showPlayer && clearRecoveryCode > refreshPlayer);
  assert.match(joinSuccess, /d\.recovered\?'已恢复原座位：'/);
});

test("failed player recovery keeps the entered recovery code available for a safe retry", () => {
  const joinStart = playerUi.indexOf("$('join').onclick=async()=>");
  const catchStart = playerUi.indexOf("}catch(e){const messages=", joinStart);
  const finallyStart = playerUi.indexOf("}finally{joinBusy=false;", catchStart);
  assert.ok(joinStart >= 0 && catchStart > joinStart && finallyStart > catchStart);
  const failureBranch = playerUi.slice(catchStart, finallyStart);
  assert.doesNotMatch(failureBranch, /\$\('recoveryCode'\)\.value\s*=/);
  assert.match(failureBranch, /state_conflict_retry/);
  assert.match(failureBranch, /recovery_code_already_used/);
});


test("host and screen use the same 20-second player heartbeat freshness window", () => {
  const hostStart = stateRuntime.indexOf('if(mode==="host"){');
  const playerStart = stateRuntime.indexOf('const token=String(b.playerToken||"")');
  const screenStart = stateRuntime.indexOf('if(mode==="screen"){');
  assert.ok(hostStart >= 0 && playerStart > hostStart && screenStart >= 0 && screenStart < hostStart);
  const hostBranch = stateRuntime.slice(hostStart, playerStart);
  const screenBranch = stateRuntime.slice(screenStart, hostStart);
  assert.match(hostBranch, /Date\.now\(\)-20000/);
  assert.match(hostBranch, /p\.updated_at<onlineCutoff/);
  assert.match(hostBranch, /update\(\{is_online:false\}\)/);
  assert.match(screenBranch, /online:isPlayerOnline\(p\)/);
  assert.match(readFileSync(new URL("../acho-werewolf-state/screen-online-status.js", import.meta.url), "utf8"), /staleAfterMs = 20_000/);
});

test("player state polling refreshes the online heartbeat after ten seconds", () => {
  const playerStart = stateRuntime.indexOf('const token=String(b.playerToken||"")');
  assert.ok(playerStart >= 0);
  const playerBranch = stateRuntime.slice(playerStart);
  assert.match(playerBranch, /Date\.now\(\)-new Date\(me\.updated_at\)\.getTime\(\)>10000/);
  assert.match(playerBranch, /is_online!==true/);
  assert.match(playerBranch, /update\(\{is_online:true,updated_at:new Date\(\)\.toISOString\(\)\}\)/);
});


test("explicit player exit authenticates the exact room token and marks only that player offline", () => {
  const start = room.indexOf('if(action==="leave_player"){');
  const end = room.indexOf('if(action==="heartbeat_host"){', start);
  assert.ok(start >= 0 && end > start);
  const branch = room.slice(start, end);
  assert.match(branch, /const tokenHash=await hash\(playerToken\)/);
  assert.match(branch, /x\.players\.find\(\(p:any\)=>eq\(p\.token_hash,tokenHash\)\)/);
  assert.match(branch, /update\(\{is_online:false,updated_at:new Date\(\)\.toISOString\(\)\}\)/);
  assert.match(branch, /eq\("id",player\.id\)\.eq\("room_id",x\.room\.id\)\.eq\("token_hash",tokenHash\)/);
  assert.doesNotMatch(branch, /\.update\(\{is_online:false\}\)\.eq\("room_id",x\.room\.id\)/);
});

test("player exit UI waits for server acknowledgement before clearing local credentials", () => {
  const start = playerUi.indexOf("$('playerExit').onclick=async()=>");
  const end = playerUi.indexOf("$('closeRecoveryModal').onclick=", start);
  assert.ok(start >= 0 && end > start);
  const handler = playerUi.slice(start, end);
  assert.match(handler, /room\('leave_player',\{roomCode:s\.code,playerToken:s\.player\}\)/);
  assert.ok(handler.indexOf("await room('leave_player'") < handler.indexOf("clearSession()"));
  assert.match(handler, /本地凭证未清除，请重试/);
});


test("player pagehide sends a best-effort keepalive leave request without affecting other modes", () => {
  const start = playerUi.indexOf("window.addEventListener('pagehide',()=>");
  const end = playerUi.indexOf("let refreshQueued=", start);
  assert.ok(start >= 0 && end > start);
  const handler = playerUi.slice(start, end);
  assert.match(handler, /s\.mode!=='player'/);
  assert.match(handler, /action:'leave_player'/);
  assert.match(handler, /keepalive:true/);
  assert.match(handler, /playerToken:s\.player/);
});


test("player state polling restores online status after reconnect using the same player token", () => {
  const heartbeatStart = state.indexOf("// Player state polling doubles as a heartbeat.");
  const heartbeatEnd = state.indexOf("const e=r.engine_state", heartbeatStart);
  assert.ok(heartbeatStart >= 0 && heartbeatEnd > heartbeatStart);
  const heartbeat = state.slice(heartbeatStart, heartbeatEnd);
  assert.match(heartbeat, /is_online!==true/);
  assert.match(heartbeat, /update\(\{is_online:true,updated_at:new Date\(\)\.toISOString\(\)\}\)/);
  assert.match(heartbeat, /eq\("id",me\.id\)\.eq\("room_id",r\.id\)\.eq\("token_hash",th\)/);
  assert.match(heartbeat, /select\("id"\)\.maybeSingle\(\)/);
  assert.match(heartbeat, /if\(!heartbeatPlayer\)return out\(\{error:"invalid_player_token"\},403\)/);
});

test("resume with the existing player token marks only the matching player online", () => {
  const start = room.indexOf("if(resume){");
  const end = room.indexOf("const serviceSecret=", start);
  assert.ok(start >= 0 && end > start);
  const branch = room.slice(start, end);
  assert.match(branch, /eq\(v\.token_hash,h\)/);
  assert.match(branch, /update\(\{is_online:true,updated_at:new Date\(\)\.toISOString\(\)\}\)/);
  assert.match(branch, /eq\("id",p\.id\)/);
});

test("player restored from browser back-forward cache immediately refreshes state", () => {
  const start = playerUi.indexOf("window.addEventListener('pageshow',event=>");
  const end = playerUi.indexOf("let refreshQueued=", start);
  assert.ok(start >= 0 && end > start);
  const handler = playerUi.slice(start, end);
  assert.match(handler, /event\.persisted&&s\.mode==='player'/);
  assert.match(handler, /refresh\(\)/);
});


test("stale player resume after host kick is rejected when the row was already deleted", () => {
  const start = room.indexOf("if(resume){");
  const end = room.indexOf("const serviceSecret=", start);
  assert.ok(start >= 0 && end > start);
  const branch = room.slice(start, end);
  assert.match(branch, /\.eq\("id",p\.id\)\.eq\("room_id",x\.room\.id\)\.eq\("token_hash",h\)\.select\("id,seat,display_name,is_alive"\)\.maybeSingle\(\)/);
  assert.match(branch, /if\(!resumedPlayer\)return out\(\{error:"invalid_player_token"\},403\)/);
});

test("join-request retry cannot revive a player row removed by the host", () => {
  const start = room.indexOf("if(requestId){");
  const end = room.indexOf("if(x.room.status!==", start);
  assert.ok(start >= 0 && end > start);
  const branch = room.slice(start, end);
  assert.match(branch, /\.eq\("id",existing\.id\)\.eq\("room_id",x\.room\.id\)\.eq\("token_hash",playerHash\)/);
  assert.match(branch, /if\(!resumedPlayer\)return out\(\{error:"join_request_conflict"\},409\)/);
});


test("player heartbeat cannot restore online status after host kick or token replacement", () => {
  const start = state.indexOf("// Player state polling doubles as a heartbeat.");
  const end = state.indexOf("const e=r.engine_state", start);
  assert.ok(start >= 0 && end > start);
  const heartbeat = state.slice(start, end);
  assert.match(heartbeat, /eq\("room_id",r\.id\)\.eq\("token_hash",th\)/);
  assert.match(heartbeat, /select\("id"\)\.maybeSingle\(\)/);
  assert.match(heartbeat, /if\(!heartbeatPlayer\)return out\(\{error:"invalid_player_token"\},403\)/);
});


test("player state response revalidates token and room version after assembling the snapshot", () => {
  const finalCheck = state.indexOf("// Revalidate the player credential and room version after assembling the response.");
  const response = state.indexOf("return out({ok:true,mode,version:r.version", finalCheck);
  assert.ok(finalCheck >= 0 && response > finalCheck);
  const guard = state.slice(finalCheck, response);
  assert.match(guard, /from\("ww_players"\)\.select\("id"\)\.eq\("id",me\.id\)\.eq\("room_id",r\.id\)\.eq\("token_hash",th\)/);
  assert.match(guard, /if\(!currentPlayer\)return out\(\{error:"invalid_player_token"\},403\)/);
  assert.match(guard, /from\("ww_rooms"\)\.select\("version"\)\.eq\("id",r\.id\)/);
  assert.match(guard, /Number\(currentRoom\.version\)!==Number\(r\.version\)/);
  assert.match(guard, /state_conflict_retry/);
});


test("host seat swap uses one version-guarded atomic database transaction", () => {
  const start = hostRuntime.indexOf('}else if(action==="swap_player_seats"){');
  const end = hostRuntime.indexOf('}else if(action==="kick_player"){', start);
  assert.ok(start >= 0 && end > start);
  const branch = hostRuntime.slice(start, end);
  assert.match(branch, /seatSwap=\{playerA:String\(a\.id\),playerB:z\?String\(z\.id\):null,toA:to,toB:z\?from:null\}/);
  assert.match(hostRuntime, /ww_swap_and_commit_game_state/);
  assert.match(hostRuntime, /if\(ce\)\{if\(ce\.code==="40001"\)return out\(\{error:"state_conflict_retry"\},409\)/);
  assert.match(swapSql, /where id=p_room_id and version=p_expected_version/);
  assert.match(swapSql, /set constraints ww_players_room_id_seat_key deferred/i);
  assert.match(swapSql, /get diagnostics affected=row_count;\s*if affected<>2 then raise exception 'PLAYER_NOT_FOUND'/);
});

test("host kick atomically deletes the selected player and renumbers remaining seats", () => {
  const start = hostRuntime.indexOf('}else if(action==="kick_player"){');
  const end = hostRuntime.indexOf('}else if(action==="set_flow_modes"){', start);
  assert.ok(start >= 0 && end > start);
  const branch = hostRuntime.slice(start, end);
  assert.match(branch, /removedPlayerId=String\(p\.id\)/);
  assert.match(hostRuntime, /ww_kick_and_commit_game_state/);
  assert.match(kickSql, /where id = p_room_id and version = p_expected_version/);
  assert.match(kickSql, /delete from public\.ww_players\s+where id = p_removed_player_id and room_id = p_room_id/i);
  assert.match(kickSql, /row_number\(\) over \(order by seat,id\)/i);
});

test("player replacement rotates the credential inside the room-version guarded RPC", () => {
  const start = hostRuntime.indexOf('}else if(action==="replace_player"){');
  const end = hostRuntime.indexOf('}else if(action==="issue_recovery_code"){', start);
  assert.ok(start >= 0 && end > start);
  const branch = hostRuntime.slice(start, end);
  assert.match(branch, /ww_replace_player/);
  assert.match(branch, /p_expected_version:r\.version/);
  assert.match(branch, /p_token_hash:await hash\(invalidatedToken\)/);
  assert.match(branch, /if\(replaceError\)\{if\(replaceError\.code==="40001"\)return out\(\{error:"state_conflict_retry"\},409\)/);
});


test("state version conflict refreshes latest snapshot without replaying the previous user action", () => {
  const refreshStart = playerUi.indexOf("let refreshQueued=false;async function refresh()");
  const refreshEnd = playerUi.indexOf("function esc(v)", refreshStart);
  assert.ok(refreshStart >= 0 && refreshEnd > refreshStart);
  const refreshBody = playerUi.slice(refreshStart, refreshEnd);
  assert.match(refreshBody, /e\.message==='state_conflict_retry'[\s\S]*?refreshQueued=true/);
  assert.match(refreshBody, /finally\{busy=false;if\(refreshQueued\)[\s\S]*?refresh\(\)/);
  const actionStart = playerUi.indexOf("async function act(action,extra={})");
  const actionEnd = playerUi.indexOf("function renderWolfChat", actionStart);
  assert.ok(actionStart >= 0 && actionEnd > actionStart);
  const actionBody = playerUi.slice(actionStart, actionEnd);
  assert.match(actionBody, /catch\(e\)\{say\('操作失败：'\+e\.message\)\}/);
  assert.doesNotMatch(actionBody, /state_conflict_retry[\s\S]*?act\(action/);
});


const awakeningRuntime = readFileSync(new URL("../acho-werewolf-awakening/index.ts", import.meta.url), "utf8");
const effectsRuntime = readFileSync(new URL("../acho-werewolf-effects/index.ts", import.meta.url), "utf8");
const awakeningGrantSql = readFileSync(new URL("../migrations/20261202_awakening_atomic_grants.sql", import.meta.url), "utf8");
const effectGrantSql = readFileSync(new URL("../migrations/20261204_effect_card_quota_and_idempotency_v102.sql", import.meta.url), "utf8");

test("profession assignments commit as one version-guarded room-state update", () => {
  const start = host.indexOf('}else if(action==="set_manual_roles"){');
  const end = host.indexOf('}else if(action==="set_rules"){', start);
  assert.ok(start >= 0 && end > start);
  const branch = host.slice(start, end);
  assert.match(branch, /e\.manualAssignments=next;e\.manualRoleMode=true;e\.roleConfig=cfg/);
  assert.match(host, /ww_commit_game_state/);
  assert.match(host, /p_expected_version:r\.version/);
  assert.match(host, /if\(ce\)\{if\(ce\.code==="40001"\)return out\(\{error:"state_conflict_retry"\},409\)/);
});

test("fixed awakening assignments use the same optimistic room-version guard", () => {
  const start = awakeningRuntime.indexOf('action === "save_fixed_awakenings"');
  const end = awakeningRuntime.indexOf('action === "prepare_match"', start);
  assert.ok(start >= 0 && end > start);
  const branch = awakeningRuntime.slice(start, end);
  assert.match(branch, /engine\.fixedAwakeningAssignments = normalized/);
  assert.match(branch, /ww_commit_game_state/);
  assert.match(branch, /p_expected_version: room\.version/);
  assert.match(branch, /saveError\.code === "40001"[\s\S]*?state_conflict_retry/);
});

test("awakening grants are request-idempotent and replace decisions are atomic with the grant", () => {
  const start = awakeningRuntime.indexOf('if (action === "grant_awakening")');
  const end = awakeningRuntime.indexOf('if (action === "revoke_awakening")', start);
  assert.ok(start >= 0 && end > start);
  const branch = awakeningRuntime.slice(start, end);
  assert.match(branch, /grantRequestId/);
  assert.match(branch, /ww_awaken_grant_atomic/);
  assert.match(awakeningGrantSql, /where grant_request_id = p_grant_request_id/);
  assert.match(awakeningGrantSql, /if found then[\s\S]*?duplicateRequest', true/);
  assert.match(awakeningGrantSql, /update public\.ww_player_awakenings[\s\S]*?insert into public\.ww_player_awakenings/);
});

test("effect-card grants reuse a stable request ID to avoid duplicate cards after retry", () => {
  const start = effectsRuntime.indexOf('if (action === "grant_card")');
  const end = effectsRuntime.indexOf('if (action === "submit_card")', start);
  assert.ok(start >= 0 && end > start);
  const branch = effectsRuntime.slice(start, end);
  assert.match(branch, /grantRequestId/);
  assert.match(branch, /ww_grant_effect_card/);
  assert.match(effectGrantSql, /where grant_request_id=p_grant_request_id for update/);
  assert.match(effectGrantSql, /return jsonb_build_object\('ok',true,'card_id',c\.id,'existing',true\)/);
});

test("opening slash grants persist the request ID before grant and safely reuse it on retry", () => {
  const start = host.indexOf('}else if(action==="confirm_opening_slash_grants"){');
  const end = host.indexOf('}else if(action==="resolve_opening_operations"){', start);
  assert.ok(start >= 0 && end > start);
  const branch = host.slice(start, end);
  const persistId = branch.indexOf("task.grantRequestId=crypto.randomUUID()");
  const persistRoom = branch.indexOf("ww_commit_game_state", persistId);
  const grant = branch.indexOf("ww_grant_effect_card", persistRoom);
  assert.ok(persistId >= 0 && persistRoom > persistId && grant > persistRoom);
  assert.match(branch, /p_grant_request_id:task\.grantRequestId/);
  assert.match(branch, /if\(task\.grantConfirmed\)continue/);
});

test("starting the game commits the resolved profession, awakening and opening-operation snapshot together", () => {
  const start = host.indexOf('}else if(action==="start_game"){');
  const end = host.indexOf('const publicState=', start);
  assert.ok(start >= 0 && end > start);
  const branch = host.slice(start, end);
  assert.match(branch, /openingOperations\.status!== "resolved"|openingOperations\.status!=="resolved"/);
  assert.match(branch, /e\.players=ep/);
  assert.match(branch, /e\.status="in_game"/);
  assert.match(host, /: await db\.rpc\("ww_commit_game_state",\{p_room_id:r\.id,p_expected_version:r\.version/);
});


const hostUi = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");

test("host UI coalesces overlapping requests for the same action until the first request settles", () => {
  assert.match(hostUi, /const hostInFlight=new Map\(\)/);
  assert.match(hostUi, /if\(hostInFlight\.has\(action\)\)return hostInFlight\.get\(action\)/);
  assert.match(hostUi, /hostInFlight\.set\(action,request\)/);
  assert.match(hostUi, /if\(hostInFlight\.get\(action\)===request\)hostInFlight\.delete\(action\)/);
});

test("host opening confirmation and start-game controls remain locked while their action is pending", () => {
  assert.match(hostUi, /if\(openingConfirmationBusy\)return/);
  assert.match(hostUi, /const button=\$\("startConfirmationConfirm"\);button\.disabled=true/);
  assert.match(hostUi, /const btn=\$\('start'\);if\(btn\.disabled\)return;btn\.disabled=true/);
});

test("player opening-operation retry is limited to an explicit version conflict and does not alter the submitted payload", () => {
  const start = hostUi.indexOf('let saved=false,lastError=null;');
  const end = hostUi.indexOf('const latest=await api("player"', start);
  assert.ok(start >= 0 && end > start);
  const branch = hostUi.slice(start, end);
  assert.match(branch, /attempt<2&&!saved/);
  assert.match(branch, /error\.message!=="state_conflict_retry"\|\|attempt===1/);
  assert.match(branch, /await api\("player",payload\)/);
  assert.doesNotMatch(branch, /payload\.[A-Za-z_$][\w$]*\s*=/);
});

const awakeningHostUi = readFileSync(new URL("../../crossborder-v1/awakening-host.js", import.meta.url), "utf8");

test("awakening grant UI retains the same request ID after an ambiguous network failure", () => {
  const start = awakeningHostUi.indexOf('let pendingAwakeningGrant=null;');
  const end = awakeningHostUi.indexOf('$("awNewAbility")', start);
  assert.ok(start >= 0 && end > start);
  const branch = awakeningHostUi.slice(start, end);
  assert.match(branch, /pendingAwakeningGrant\.fingerprint!==fingerprint/);
  assert.match(branch, /grantRequestId:pendingAwakeningGrant\.requestId/);
  assert.match(branch, /pendingAwakeningGrant=null/);
  assert.match(branch, /if\(button\.disabled\)return;button\.disabled=true/);
});

test("effect-card grant UI retains its idempotency key on retry and blocks rapid repeat clicks", () => {
  const start = hostUi.indexOf('let pendingEffectGrant=null;');
  const end = hostUi.indexOf('$("saveStealableProfessions")', start);
  assert.ok(start >= 0 && end > start);
  const branch = hostUi.slice(start, end);
  assert.match(branch, /pendingEffectGrant\.fingerprint!==fingerprint/);
  assert.match(branch, /grantRequestId:pendingEffectGrant\.requestId/);
  assert.match(branch, /pendingEffectGrant=null/);
  assert.match(branch, /if\(button\.disabled\)return/);
  assert.match(branch, /button\.disabled=true/);
});

const awakeningTemplateRuntime = readFileSync(new URL("../acho-werewolf-awakening/index.ts", import.meta.url), "utf8");
const awakeningTemplateUi = readFileSync(new URL("../../crossborder-v1/awakening-host.js", import.meta.url), "utf8");
const awakeningTemplateSql = readFileSync(new URL("../migrations/20261205_atomic_awakening_template_save.sql", import.meta.url), "utf8");

test("awakening template save delegates metadata and the full item replacement to one atomic RPC", () => {
  const start = awakeningTemplateRuntime.indexOf('if (action === "save_template")');
  const end = awakeningTemplateRuntime.indexOf('if (action === "duplicate_template")', start);
  assert.ok(start >= 0 && end > start);
  const branch = awakeningTemplateRuntime.slice(start, end);
  assert.match(branch, /ww_save_awakening_template_atomic/);
  assert.match(branch, /p_items: items/);
  assert.match(branch, /p_expected_version: expectedVersion/);
  assert.match(branch, /template_version_conflict/);
  assert.doesNotMatch(branch, /\.from\("ww_awakening_template_items"\)\.(upsert|delete)/);
  assert.match(awakeningTemplateSql, /delete from public\.ww_awakening_template_items where template_id=t\.id/);
  assert.match(awakeningTemplateSql, /insert into public\.ww_awakening_template_items/);
  assert.match(awakeningTemplateSql, /t\.version<>p_expected_version/);
});

test("awakening template editor sends the version it loaded to prevent stale overwrite", () => {
  assert.match(awakeningTemplateUi, /editingTemplateVersion = null/);
  assert.match(awakeningTemplateUi, /editingTemplateVersion=Number\(t\.version\|\|1\)/);
  assert.match(awakeningTemplateUi, /expectedVersion:editingTemplateVersion/);
  assert.match(awakeningTemplateUi, /editingTemplateVersion = null/);
});

const awakeningAbilityRuntime = readFileSync(new URL("../acho-werewolf-awakening/index.ts", import.meta.url), "utf8");
const awakeningAbilityUi = readFileSync(new URL("../../crossborder-v1/awakening-host.js", import.meta.url), "utf8");
const awakeningAbilitySql = readFileSync(new URL("../migrations/20261205_atomic_awakening_ability_version.sql", import.meta.url), "utf8");

test("awakening ability edits and active-state changes use atomic version-checked RPCs", () => {
  const saveStart = awakeningAbilityRuntime.indexOf('if (action === "save_ability")');
  const activeStart = awakeningAbilityRuntime.indexOf('if (action === "set_ability_active")', saveStart);
  const templatesStart = awakeningAbilityRuntime.indexOf('if (action === "list_templates")', activeStart);
  assert.ok(saveStart >= 0 && activeStart > saveStart && templatesStart > activeStart);
  const saveBranch = awakeningAbilityRuntime.slice(saveStart, activeStart);
  const activeBranch = awakeningAbilityRuntime.slice(activeStart, templatesStart);
  assert.match(saveBranch, /ww_save_awakening_ability_atomic/);
  assert.match(saveBranch, /p_expected_version: expectedVersion/);
  assert.match(saveBranch, /ability_version_conflict/);
  assert.match(activeBranch, /ww_set_awakening_ability_active_atomic/);
  assert.match(activeBranch, /p_expected_version: expectedVersion/);
  assert.match(awakeningAbilitySql, /version=version\+1/);
  assert.match(awakeningAbilitySql, /a\.version<>p_expected_version/);
  assert.match(awakeningAbilitySql, /for update/);
});

test("awakening ability UI submits the version it edited and the version used for activation", () => {
  assert.match(awakeningAbilityUi, /editingAbilityVersion = null/);
  assert.match(awakeningAbilityUi, /editingAbilityVersion = Number\(a\.version \|\| 1\)/);
  assert.match(awakeningAbilityUi, /expectedVersion:editingAbilityVersion/);
  assert.match(awakeningAbilityUi, /expectedVersion:Number\(targetAbility\.version\|\|1\)/);
});

const awakeningSchemaSql = readFileSync(new URL("../migrations/20261202_awakening_v1.sql", import.meta.url), "utf8");

test("issued awakening instances retain their grant-time ability snapshot", () => {
  const grantStart = awakeningRuntime.indexOf('if (action === "grant_awakening")');
  const revokeStart = awakeningRuntime.indexOf('if (action === "revoke_awakening")', grantStart);
  assert.ok(grantStart >= 0 && revokeStart > grantStart);
  const grantBranch = awakeningRuntime.slice(grantStart, revokeStart);
  assert.match(grantBranch, /const abilitySnapshot = \{/);
  assert.match(grantBranch, /p_ability_snapshot: abilitySnapshot/);
  assert.match(awakeningGrantSql, /ability_snapshot, grant_request_id/);
  assert.match(awakeningGrantSql, /p_ability_snapshot/);
  assert.match(awakeningSchemaSql, /ability_snapshot jsonb not null/);
  assert.match(awakeningSchemaSql, /ability_id uuid references public\.ww_awakening_abilities\(id\) on delete set null/);
  assert.match(grantBranch, /if \(ability\.is_active !== true\).*ability_inactive/s);
  assert.match(grantBranch, /ww_awaken_grant_atomic/);
});

test("ability library activation changes do not rewrite already-issued awakening records", () => {
  const activeStart = awakeningRuntime.indexOf('if (action === "set_ability_active")');
  const templatesStart = awakeningRuntime.indexOf('if (action === "list_templates")', activeStart);
  const activeBranch = awakeningRuntime.slice(activeStart, templatesStart);
  assert.match(activeBranch, /ww_set_awakening_ability_active_atomic/);
  assert.doesNotMatch(activeBranch, /ww_player_awakenings/);
  assert.match(awakeningGrantSql, /insert into public\.ww_player_awakenings[\s\S]*?p_ability_snapshot/);
  assert.match(awakeningGrantSql, /set status = 'revoked'/);
  assert.match(awakeningGrantSql, /revoke_reason = p_reason/);
});

const awakeningTemplateLifecycleSql = readFileSync(new URL("../migrations/20261205_atomic_awakening_template_lifecycle.sql", import.meta.url), "utf8");
const awakeningTemplateLifecycleUi = readFileSync(new URL("../../crossborder-v1/awakening-host.js", import.meta.url), "utf8");

test("template duplication copies metadata and all items in one locked transaction", () => {
  assert.match(awakeningRuntime, /ww_duplicate_awakening_template_atomic/);
  assert.match(awakeningTemplateLifecycleSql, /ww_duplicate_awakening_template_atomic[\s\S]*?for update[\s\S]*?insert into public\.ww_awakening_templates[\s\S]*?insert into public\.ww_awakening_template_items/);
  assert.match(awakeningRuntime, /p_expected_version: expectedVersion/);
  assert.match(awakeningTemplateLifecycleUi, /expectedVersion:Number\(t\.version\|\|1\)/);
});

test("template activation and deletion use expected-version checks", () => {
  assert.match(awakeningRuntime, /ww_set_awakening_template_active_atomic/);
  assert.match(awakeningTemplateLifecycleSql, /t\.version<>p_expected_version/);
  assert.match(awakeningTemplateLifecycleSql, /version=version\+1/);
  assert.match(awakeningTemplateLifecycleUi, /expectedVersion:Number\(del\.dataset\.version\|\|1\)/);
  assert.match(awakeningTemplateLifecycleUi, /expectedVersion:Number\(activate\.dataset\.version\|\|1\)/);
});

test("applying a template atomically rejects inactive abilities and snapshots active definitions", () => {
  assert.match(awakeningRuntime, /ww_apply_awakening_template_atomic/);
  assert.match(awakeningTemplateLifecycleSql, /template_contains_inactive_or_missing_ability/);
  assert.match(awakeningTemplateLifecycleSql, /a\.is_active is true/);
  assert.match(awakeningTemplateLifecycleSql, /template_snapshot=v_snapshot/);
  assert.match(awakeningTemplateLifecycleSql, /for update/);
});


const awakeningImportExportRuntime = readFileSync(new URL("../acho-werewolf-awakening/index.ts", import.meta.url), "utf8");
const awakeningImportExportSql = readFileSync(new URL("../migrations/20261205_atomic_awakening_template_import_export.sql", import.meta.url), "utf8");

test("awakening template import creates abilities, template and items through one atomic RPC", () => {
  const start = awakeningImportExportRuntime.indexOf('if (action === "import_template")');
  const end = awakeningImportExportRuntime.indexOf('if (action === "preview_template")', start);
  assert.ok(start >= 0 && end > start);
  const branch = awakeningImportExportRuntime.slice(start, end);
  assert.match(branch, /ww_import_awakening_template_atomic/);
  assert.match(branch, /p_abilities: normalizedAbilities/);
  assert.match(branch, /p_items:/);
  assert.doesNotMatch(branch, /\.from\("ww_awakening_abilities"\)\.insert/);
  assert.doesNotMatch(branch, /\.from\("ww_awakening_templates"\)\.insert/);
  assert.doesNotMatch(branch, /\.from\("ww_awakening_template_items"\)\.insert/);
  assert.match(awakeningImportExportSql, /ww_import_awakening_template_atomic[\s\S]*?for update[\s\S]*?insert into public\.ww_awakening_abilities[\s\S]*?insert into public\.ww_awakening_templates[\s\S]*?insert into public\.ww_awakening_template_items/);
  assert.match(awakeningImportExportSql, /id_map \? source_id/);
  assert.match(awakeningImportExportSql, /invalid_import_template_items/);
});

test("awakening import validation failures roll back all writes in the SQL transaction", () => {
  assert.match(awakeningImportExportSql, /language plpgsql[\s\S]*?security definer[\s\S]*?ww_import_awakening_template_atomic/);
  assert.match(awakeningImportExportSql, /raise exception 'invalid_import_ability'/);
  assert.match(awakeningImportExportSql, /raise exception 'invalid_import_template_items'/);
  assert.match(awakeningImportExportSql, /return jsonb_build_object\('template',to_jsonb\(t\),'items',saved_items/);
  assert.match(awakeningImportExportRuntime, /invalid_import_package/);
});

test("awakening template export reads one locked snapshot and preserves the v1 package shape", () => {
  const start = awakeningImportExportRuntime.indexOf('if (action === "export_template")');
  const end = awakeningImportExportRuntime.indexOf('if (action === "import_template")', start);
  assert.ok(start >= 0 && end > start);
  const branch = awakeningImportExportRuntime.slice(start, end);
  assert.match(branch, /ww_export_awakening_template_atomic/);
  assert.match(branch, /format: "acho-awakening-template", version: 1/);
  assert.match(branch, /template: data\.template/);
  assert.match(branch, /abilities: data\.abilities/);
  assert.match(branch, /items: data\.items/);
  assert.doesNotMatch(branch, /getTemplateItems|\.from\("ww_awakening_abilities"\)/);
  assert.match(awakeningImportExportSql, /ww_export_awakening_template_atomic[\s\S]*?for share[\s\S]*?jsonb_agg\(to_jsonb\(a\)/);
  assert.match(awakeningImportExportSql, /'ability_id',ti\.ability_id/);
});


const awakeningPreviewRuntime = readFileSync(new URL("../acho-werewolf-awakening/index.ts", import.meta.url), "utf8");
const awakeningPreviewSql = readFileSync(new URL("../migrations/20261205_atomic_awakening_template_preview.sql", import.meta.url), "utf8");
const awakeningPreviewUi = readFileSync(new URL("../../crossborder-v1/awakening-host.js", import.meta.url), "utf8");

test("awakening template preview uses a single locked snapshot and rejects stale template versions", () => {
  const start = awakeningPreviewRuntime.indexOf('if (action === "preview_template")');
  const end = awakeningPreviewRuntime.indexOf('return out({ error: "unknown_action" }', start);
  assert.ok(start >= 0 && end > start);
  const branch = awakeningPreviewRuntime.slice(start, end);
  assert.match(branch, /ww_preview_awakening_template_atomic/);
  assert.match(branch, /p_expected_version: expectedVersion/);
  assert.match(branch, /template_version_conflict/);
  assert.doesNotMatch(branch, /getTemplateItems|\.from\("ww_awakening_abilities"\)/);
  assert.match(awakeningPreviewSql, /where id=p_room_id and deleted_at is null for share/);
  assert.match(awakeningPreviewSql, /where id=p_template_id and room_id=p_room_id for share/);
  assert.match(awakeningPreviewSql, /for share of a/);
  assert.match(awakeningPreviewSql, /readyToApply/);
});

test("awakening template preview reports unavailable abilities and never grants players", () => {
  assert.match(awakeningPreviewRuntime, /applied: false, grantsCreated: 0/);
  assert.match(awakeningPreviewSql, /coalesce\(a\.is_active,false\)/);
  assert.match(awakeningPreviewSql, /'available',coalesce\(a\.is_active,false\)/);
  assert.match(awakeningPreviewUi, /expectedVersion:Number\(preview\.dataset\.version\|\|1\)/);
  assert.match(awakeningPreviewUi, /预览不会发放觉醒/);
  assert.match(awakeningPreviewUi, /data-aw-template-preview=.*data-version=/);
});


const awakeningPlayerStateRuntime = readFileSync(new URL("../acho-werewolf-state/index.ts", import.meta.url), "utf8");

test("player state returns only the authenticated player's active-match awakening snapshots", () => {
  assert.match(awakeningPlayerStateRuntime, /ww_awakening_matches[\s\S]*?eq\("status","active"\)/);
  assert.match(awakeningPlayerStateRuntime, /ww_player_awakenings[\s\S]*?eq\("room_id",r\.id\)\.eq\("player_id",me\.id\)\.eq\("match_id",activeAwakeningMatch\.id\)/);
  assert.match(awakeningPlayerStateRuntime, /select\("id,ability_snapshot,granted_uses,remaining_uses,status,visibility,presentation_mode,stacking_decision,granted_at,activated_at"\)/);
  assert.match(awakeningPlayerStateRuntime, /const myAwakenings/);
  assert.match(awakeningPlayerStateRuntime, /privateState,myAwakenings,myAwakeningUseRequests,activeAwakeningMatchId:activeAwakeningMatch\?\.id\|\|null,seerResult/);
  assert.doesNotMatch(awakeningPlayerStateRuntime, /\.from\("ww_player_awakenings"\)[\s\S]{0,500}\.select\("\*"\)/);
});


test("host awakening page refreshes grant records periodically while visible", () => {
  assert.match(awakeningTemplateLifecycleUi, /async function refreshGrantRecords\(\)/);
  assert.match(awakeningTemplateLifecycleUi, /request\("list_grants"\)/);
  assert.match(awakeningTemplateLifecycleUi, /setInterval\(refreshGrantRecords, 8000\)/);
  assert.match(awakeningTemplateLifecycleUi, /document\.hidden/);
  assert.match(awakeningTemplateLifecycleUi, /renderGrantPanel\(\)/);
});

const awakeningQueueSql = readFileSync(new URL("../migrations/20261206_atomic_awakening_request_retry.sql", import.meta.url), "utf8");
const awakeningState = readFileSync(new URL("../acho-werewolf-state/index.ts", import.meta.url), "utf8");
const playerRuntime = readFileSync(new URL("../acho-werewolf-player/index.ts", import.meta.url), "utf8");
const awakeningHostRuntime = readFileSync(new URL("../acho-werewolf-awakening/index.ts", import.meta.url), "utf8");
const awakeningPlayerUi = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");

test("recovery rotates only the credential and preserves the original player identity and private game state",()=>{
  assert.match(consumeMigration,/update public\.ww_players[\s\S]*?set token_hash=p_new_token_hash/);
  assert.match(consumeMigration,/private_state=coalesce\(p\.private_state,'\{\}'::jsonb\)[\s\S]*?jsonb_build_object\('recoveryHash',null,'recoveryExpiresAt',null\)/);
  assert.doesNotMatch(consumeMigration,/delete from public\.ww_players|insert into public\.ww_players/);
  assert.match(consumeMigration,/where id=p_player_id and room_id=p_room_id/);
});

test("awakening requests remain bound to the same player ID and active match after credential recovery",()=>{
  const playerAuth=playerRuntime.indexOf('const th=await hash(token),actorRow=');
  const requestAction=playerRuntime.indexOf('if(action==="request_custom_awakening_use")');
  assert.ok(playerAuth>=0&&requestAction>playerAuth);
  assert.match(playerRuntime,/\(dbps\|\|\[\]\)\.find\(\(p:any\)=>eq\(p\.token_hash,th\)\)/);
  assert.match(playerRuntime,/p_player_id:actorRow\.id/);
  const stateStart=awakeningState.indexOf('const token=String(b.playerToken||"")');
  const grantQuery=awakeningState.indexOf('from("ww_player_awakenings")',stateStart);
  const requestQuery=awakeningState.indexOf('from("ww_awakening_use_requests")',grantQuery);
  assert.ok(stateStart>=0&&grantQuery>stateStart&&requestQuery>grantQuery);
  assert.match(awakeningState,/\.eq\("player_id",me\.id\)\.eq\("match_id",activeAwakeningMatch\.id\)/);
  assert.match(awakeningQueueSql,/where room_id=p_room_id and player_id=p_player_id and request_id=p_request_id/);
  assert.match(awakeningQueueSql,/v_existing\.awakening_id <> p_awakening_id or v_existing\.match_id <> v_match\.id/);
});

test("host awakening request queue and player retry identifiers are isolated by active match",()=>{
  const queueStart=awakeningHostRuntime.indexOf('if(action==="list_use_requests"){');
  const queueEnd=awakeningHostRuntime.indexOf('if (action === "list_fixed_awakenings")',queueStart);
  assert.ok(queueStart>=0&&queueEnd>queueStart);
  const queue=awakeningHostRuntime.slice(queueStart,queueEnd);
  assert.ok(queue.includes('from("ww_awakening_matches")'));
  assert.ok(queue.includes('.eq("status","active")'));
  assert.ok(queue.includes('.eq("room_id",roomId).eq("match_id",activeMatch.id).in("status",statuses)'));
  assert.ok(queue.includes('matchId:activeMatch.id'));
  assert.ok(awakeningState.includes('activeAwakeningMatchId:activeAwakeningMatch?.id||null'));
  assert.ok(awakeningPlayerUi.includes('String(d.activeAwakeningMatchId||"no-match")'));
});

test("old device credentials are invalidated after recovery and cannot restore online status",()=>{
  assert.match(consumeMigration,/set token_hash=p_new_token_hash/);
  assert.match(room,/if\(!p\)return out\(\{error:"invalid_player_token"\},403\)/);
  const resumeStart=room.indexOf("if(resume){");
  const resumeEnd=room.indexOf("const serviceSecret=",resumeStart);
  const resumeBlock=room.slice(resumeStart,resumeEnd);
  assert.match(resumeBlock,/eq\(v\.token_hash,h\)/);
  assert.match(resumeBlock,/if\(!resumedPlayer\)return out\(\{error:"invalid_player_token"\},403\)/);
  const heartbeatStart=awakeningState.indexOf("// Player state polling doubles as a heartbeat.");
  const heartbeatEnd=awakeningState.indexOf("const e=r.engine_state",heartbeatStart);
  assert.match(awakeningState.slice(heartbeatStart,heartbeatEnd),/eq\("token_hash",th\)/);
  assert.match(awakeningState.slice(heartbeatStart,heartbeatEnd),/if\(!heartbeatPlayer\)return out\(\{error:"invalid_player_token"\},403\)/);
});

test("recovered player receives the rotated token before the client replaces its saved session",()=>{
  const recoveryStart=room.indexOf("if(recoveryCode){");
  const recoveryEnd=room.indexOf("if(resume){",recoveryStart);
  const branch=room.slice(recoveryStart,recoveryEnd);
  assert.match(branch,/playerToken=token\(\)/);
  assert.match(branch,/p_new_token_hash:await hash\(playerToken\)/);
  assert.match(branch,/playerToken,player:me,me/);
  const joinStart=playerUi.indexOf("$('join').onclick=async()=>");
  const joinEnd=playerUi.indexOf("$('autoRoles').onclick=",joinStart);
  const join=playerUi.slice(joinStart,joinEnd);
  assert.ok(join.indexOf("player:d.playerToken")<join.indexOf("persist()"));
  assert.match(join,/clearPendingJoin\(\)/);
  assert.match(join,/\$\('recoveryCode'\)\.value=''/);
});

test("ending a match clears pending guardian continuation and per-match skill runtime",()=>{
  const endStart=host.indexOf('}else if(action==="end_game"){');
  const endEnd=host.indexOf('}else if(e.paused&&',endStart);
  assert.ok(endStart>=0&&endEnd>endStart);
  const end=host.slice(endStart,endEnd);
  assert.match(end,/e\.guardianContinuation=null/);
  assert.match(end,/e\.guardianRelations=\[\]/);
  assert.match(end,/e\.fixedAwakeningRuntime=null/);
  assert.match(end,/e\.effectCardRuntime=null/);
  assert.match(end,/e\.professionSkillState=\{\}/);
});

test("starting a new match initializes fresh guardian, awakening, profession, and effect runtime",()=>{
  const start=host.indexOf('}else if(action==="start_game"){');
  const next=host.indexOf("e.gameStartedAt=Date.now()",start);
  assert.ok(start>=0&&next>start);
  const branch=host.slice(start,next);
  assert.match(branch,/e\.fixedAwakeningRuntime=createAwakeningRuntime/);
  assert.match(branch,/e\.guardianRelations=\[\]/);
  assert.match(branch,/e\.guardianContinuation=null/);
  assert.match(branch,/e\.eliminationInterceptions=\[\]/);
  assert.match(branch,/e\.effectCardRuntime=null/);
  assert.match(branch,/e\.professionSkillState=\{\}/);
});
