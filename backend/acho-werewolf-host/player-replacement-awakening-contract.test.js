import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");

function actionBlock(action, nextAction) {
  const start = source.indexOf(`}else if(action==="${action}"){`);
  const end = source.indexOf(`}else if(action==="${nextAction}"){`, start);
  assert.ok(start >= 0 && end > start, `${action} action must exist`);
  return source.slice(start, end);
}

test("replacing a waiting-room player removes their fixed awakening assignment", () => {
  const block = actionBlock("replace_player", "issue_recovery_code");
  const removal = block.indexOf("e.fixedAwakeningAssignments=");
  const replacement = block.indexOf('p_display_name:newName');
  assert.ok(removal >= 0, "fixed awakening assignment must be filtered");
  assert.ok(replacement > removal, "assignment cleanup must be persisted with player replacement");
  assert.ok(block.includes('String(assignment.playerId)!==String(target.id)'));
  assert.ok(block.includes('invalidateGuardianRelationsForPlayer(String(target.id),"player_replaced")'));
});

test("removing a test bot clears its fixed awakening assignment after validation", () => {
  const start = source.indexOf(`}else if(action==="remove_test_bot"){`);
  const end = source.indexOf(`}else if(action==="lock_seat"||action==="unlock_seat"){`, start);
  assert.ok(start >= 0 && end > start, "remove_test_bot action must exist");
  const block = source.slice(start, end);
  const validation = block.indexOf('role_config_exceeds_player_count');
  const removal = block.indexOf("e.fixedAwakeningAssignments=");
  const commit = block.indexOf('ww_kick_and_compact_players');
  assert.ok(validation >= 0 && removal > validation, "do not mutate awakening assignments before validation");
  assert.ok(commit > removal, "assignment cleanup must be included in the room-state commit");
  assert.ok(block.includes('String(assignment.playerId)!==String(bot.id)'));
});

test("kicking a player clears their fixed awakening assignment in the atomic room commit", () => {
  const block = actionBlock("kick_player", "set_flow_modes");
  const removal = block.indexOf("e.fixedAwakeningAssignments=");
  const removedId = block.indexOf('removedPlayerId=String(p.id)');
  assert.ok(removal >= 0 && removedId > removal);
  assert.ok(block.includes('String(assignment.playerId)!==String(p.id)'));
  assert.ok(source.includes('ww_kick_and_commit_game_state'));
});

test("replacement does not transfer the previous occupant's private gameplay state", () => {
  const block = actionBlock("replace_player", "issue_recovery_code");
  assert.match(block, /const privateState=\{[\s\S]*used:\{save:false,poison:false\}/);
  assert.match(block, /privateResult:null,lastWords:null/);
  assert.match(block, /avatar:null,[\s\S]*recoveryHash,recoveryExpiresAt:expiresAt/);
  assert.doesNotMatch(block, /\.\.\.previousPrivateState/);
});

test("kick, bot removal, and replacement clear the removed occupant's runtime awakening state", () => {
  assert.match(source, /const removePlayerAwakeningState=\(playerId:string\)=>/);
  assert.match(source, /delete runtime\.byPlayer\[id\]/);
  assert.match(source, /delete runtime\.copiedProfessionSkills\[id\]/);
  assert.match(source, /runtime\.silence\.lastTargetPlayerId=null/);
  assert.match(source, /runtime\.silence\.currentTargetPlayerId=null/);
  assert.match(source, /runtime\.silence\.history=runtime\.silence\.history\.filter/);
  const replacement = actionBlock("replace_player", "issue_recovery_code");
  const botStart = source.indexOf('}else if(action==="remove_test_bot"){');
  const botEnd = source.indexOf('}else if(action==="lock_seat"||action==="unlock_seat"){', botStart);
  const bot = source.slice(botStart, botEnd);
  const kick = actionBlock("kick_player", "set_flow_modes");
  assert.match(replacement, /removePlayerAwakeningState\(String\(target\.id\)\)/);
  assert.match(bot, /removePlayerAwakeningState\(String\(bot\.id\)\)/);
  assert.match(kick, /removePlayerAwakeningState\(String\(p\.id\)\)/);
});
