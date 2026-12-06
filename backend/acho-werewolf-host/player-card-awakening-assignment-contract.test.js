import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");
const awakening = readFileSync(new URL("../acho-werewolf-awakening/index.ts", import.meta.url), "utf8");
const playerApi = readFileSync(new URL("../acho-werewolf-player/index.ts", import.meta.url), "utf8");
const roomApi = readFileSync(new URL("../acho-werewolf-room/index.ts", import.meta.url), "utf8");
const hostApi = readFileSync(new URL("./index.ts", import.meta.url), "utf8");

test("host assigns the six fixed awakening skills from each player's roster card", () => {
  const options = html.slice(html.indexOf("const FIXED_AWAKENING_OPTIONS"), html.indexOf("let __integratedAwakeningData"));
  for (const [id, name] of [
    ["awakening_01", "寻香魅影"],
    ["awakening_02", "万镜"],
    ["awakening_03", "斩击"],
    ["awakening_04", "烈焰重生"],
    ["awakening_05", "守护"],
    ["awakening_06", "沉默"],
  ]) {
    assert.ok(options.includes(id), `missing ${id}`);
    assert.ok(options.includes(name), `missing ${name}`);
  }
  assert.match(html, /id="playerCardAssignments"/);
  assert.match(html, /data-player-awakening=/);
  assert.match(html, /data-save-player-cards=/);
});

test("host assignment save preserves other players and rejects duplicate skill allocation", () => {
  assert.match(html, /assignments=__integratedAwakeningData\.assignments\.filter\(x=>String\(x\.playerId\)!==playerId\)/);
  assert.match(html, /同一种觉醒技能不能分配给多名玩家/);
  assert.match(html, /save_fixed_awakenings/);
});

test("server validates one awakening per player, one player per skill, and room membership", () => {
  const start = awakening.indexOf('if (action === "save_fixed_awakenings")');
  const end = awakening.indexOf('if (action === "prepare_match")', start);
  assert.ok(start >= 0 && end > start);
  const branch = awakening.slice(start, end);
  assert.match(branch, /room\.status !== "waiting"/);
  assert.match(branch, /openingConfirmation\?\.active === true/);
  assert.match(branch, /playerIds\.has\(playerId\)/);
  assert.match(branch, /playerSet\.has\(playerId\)/);
  assert.match(branch, /skillSet\.has\(awakeningId\)/);
  assert.match(branch, /ww_commit_game_state/);
});

test("host controls are disabled once the match or opening confirmation is locked", () => {
  assert.match(awakening, /editable: room\.status === "waiting" && room\.host_state\?\.openingConfirmation\?\.active !== true/);
  assert.match(html, /editable\?'':'disabled'/);
});

test("assignment UI releases the save lock before requesting a forced refresh", () => {
  const start = html.indexOf('$("playerCardAssignments")?.addEventListener');
  const end = html.indexOf('</script><script src="./awakening-host.js"', start);
  assert.ok(start >= 0 && end > start);
  const handler = html.slice(start, end);
  const unlock = handler.indexOf('finally{__integratedAssignmentBusy=false;}');
  const refresh = handler.indexOf('refreshIntegratedPlayerAssignments(refreshState.hostState?.players||[],true)');
  assert.ok(unlock >= 0 && refresh > unlock, "forced refresh must run after the busy lock is released");
});

test("opening operations lock awakening assignment reads and writes until game start", () => {
  const listStart = awakening.indexOf('if (action === "list_fixed_awakenings")');
  const saveStart = awakening.indexOf('if (action === "save_fixed_awakenings")');
  const prepareStart = awakening.indexOf('if (action === "prepare_match")', saveStart);
  assert.ok(listStart >= 0 && saveStart > listStart && prepareStart > saveStart);
  const listBranch = awakening.slice(listStart, saveStart);
  const saveBranch = awakening.slice(saveStart, prepareStart);
  for (const status of ["collecting", "resolved", "awaiting_host_decision"]) {
    assert.ok(listBranch.includes(status), `list must lock during ${status}`);
    assert.ok(saveBranch.includes(status), `save must lock during ${status}`);
  }
  assert.match(saveBranch, /opening_operations_locked/);
});


test("player awakening view is cleared on session changes and stale responses cannot overwrite the new player", () => {
  assert.match(html, /window\.__fixedAwakeningRequestSeq=\(Number\(window\.__fixedAwakeningRequestSeq\)\|\|0\)\+1/);
  assert.match(html, /if\(window\.__fixedAwakeningLastKey!==awakeningSessionKey\)\{\s*resetPlayerAwakeningView\(\);\s*window\.__fixedAwakeningLastKey=awakeningSessionKey;/);
  assert.match(html, /awakeningRequestIsCurrent=\(\)=>s\.mode==="player"&&s\.code===awakeningRequestCode&&s\.player===awakeningRequestPlayer&&window\.__fixedAwakeningRequestSeq===awakeningRequestSeq/);
  assert.match(html, /if\(!awakeningRequestIsCurrent\(\)\)return;/);
});

test("failed awakening reads hide stale UI and become eligible for the next poll retry", () => {
  const start = html.indexOf('const awakeningSessionKey=String(s.code||"")+":"+String(s.player||"");');
  const end = html.indexOf('syncAvatarPresetOptions(p.screenPreset)', start);
  assert.ok(start >= 0 && end > start);
  const block = html.slice(start, end);
  assert.match(block, /catch\(error\)\{\s*if\(!awakeningRequestIsCurrent\(\)\)return;[\s\S]*playerAwakeningCard[\s\S]*window\.__fixedAwakeningLastFetch=0;/);
  assert.match(block, /resetPlayerAwakeningView\(\);\s*window\.__fixedAwakeningLastKey=awakeningSessionKey;/);
});


test("player awakening reads resolve only through the authenticated player's stable database ID", () => {
  const start = playerApi.indexOf('if(action==="get_fixed_awakening")');
  const end = playerApi.indexOf('if(action==="', start + 10);
  assert.ok(start >= 0 && end > start);
  const branch = playerApi.slice(start, end);
  assert.match(playerApi, /actorRow=\(dbps\|\|\)\.find\(\(p:any\)=>eq\(p\.token_hash,th\)\)/);
  assert.match(branch, /byPlayer\?\.\[String\(actor\.id\)\]/);
  assert.doesNotMatch(branch, /byPlayer\?\.\[String\(actor\.seat\)\]/);
});

test("resume and recovery retain the same player ID so awakening ownership survives reconnection", () => {
  const start = roomApi.indexOf('if(action==="join_room")');
  const end = roomApi.indexOf('if(action==="get_state")', start);
  assert.ok(start >= 0 && end > start);
  const branch = roomApi.slice(start, end);
  assert.match(branch, /ww_recover_player/);
  assert.match(branch, /p_player_id:p\.id/);
  assert.match(branch, /const me=\{id:p\.id,seat:p\.seat,name:p\.display_name,alive:p\.is_alive\}/);
  assert.match(branch, /\.eq\("id",p\.id\).*\.eq\("token_hash",h\)/);
  assert.match(branch, /const me=\{id:resumedPlayer\.id,seat:resumedPlayer\.seat/);
});

test("replacing a seat occupant removes the former player's awakening assignment before issuing recovery credentials", () => {
  const start = hostApi.indexOf('}else if(action==="replace_player"){');
  const end = hostApi.indexOf('}else if(action==="issue_recovery_code"){', start);
  assert.ok(start >= 0 && end > start);
  const branch = hostApi.slice(start, end);
  assert.match(branch, /removePlayerAwakeningState\(String\(target\.id\)\)/);
  assert.match(branch, /filter\(\(assignment:any\)=>String\(assignment\.playerId\)!==String\(target\.id\)\)/);
  assert.match(branch, /ww_replace_player/);
  assert.match(branch, /p_player_id:target\.id/);
});
