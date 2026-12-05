import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const host = readFileSync(join(here, "index.ts"), "utf8");
const player = readFileSync(join(here, "../acho-werewolf-player/index.ts"), "utf8");
const state = readFileSync(join(here, "../acho-werewolf-state/index.ts"), "utf8");

test("host-confirmed profession swap targets private role events to the two affected player IDs", () => {
  const start = host.indexOf('if(candidateId===SWAP_ROLES_CANDIDATE_ID){', host.indexOf('if(action==="confirm_arbitration"){'));
  const end = host.indexOf("if(resolutionError)", start);
  assert.ok(start >= 0 && end > start);
  const block = host.slice(start, end);
  assert.match(block, /involved\.map\(\(playerId:string\)=>/);
  assert.match(block, /audience:"player_private",recipient_player_id:playerId/);
  assert.match(block, /event_type:"role_assigned"/);
  assert.match(block, /payload:\{role:player\.role,roleName:NAMES\[player\.role\]\}/);
  assert.doesNotMatch(block, /payload:\{[^}]*privateState/);
});

test("host-confirmed profession swap writes each changed role to its matching player row", () => {
  const start = host.indexOf('if(candidateId===SWAP_ROLES_CANDIDATE_ID){', host.indexOf('if(action==="confirm_arbitration"){'));
  const end = host.indexOf("if(resolutionError)", start);
  const block = host.slice(start, end);
  assert.match(block, /playerUpdates=nextPlayers\.filter\(\(p:any\)=>swappedIds\.has\(String\(p\.id\)\)\)/);
  assert.match(block, /player_id:p\.id,role:p\.role,private_state:p\.privateState\|\|\{\}/);
  assert.match(block, /p_player_updates:playerUpdates/);
});

test("player endpoint derives the authenticated player's role from their own persisted player row", () => {
  assert.match(player, /actorRow=\(dbps\|\|\[\]\)\.find\(\(p:any\)=>eq\(p\.token_hash,th\)\)/);
  assert.match(player, /players\.find\(\(p:any\)=>p\.id===actorRow\.id\)/);
  assert.match(player, /fixedAwakeningRuntime\?\.byPlayer\?\.\[String\(actor\.id\)\]/);
});

test("host state and end-game screen role projections use persisted player roles", () => {
  assert.match(state, /role:p\.role\|\|null,roleName:p\.role\?NAMES\[p\.role\]/);
  assert.match(state, /state\.players=\(ps\|\|\[\]\)\.map\(\(p:any\)=>\(\{\.\.\.pub\(p\),role:p\.role,roleName:NAMES\[p\.role\]\}\)\)/);
});

test("opening victory confirmation re-evaluates the current faction state before ending the game", () => {
  const start = host.indexOf('if(String(b.action||"")==="confirm_opening_victory"');
  const end = host.indexOf('if(String(b.action||"")==="repair_start_cleanup"', start);
  assert.ok(start >= 0 && end > start);
  const block = host.slice(start, end);
  assert.match(block, /evaluateFactionVictory\(currentEngine\.players\|\|\[\],currentEngine\.rules\|\|\{\}\)/);
  assert.match(block, /!candidate \\|\\| candidate\\.winner!==pending\\.winner \\|\\| candidate\\.reason!==pending\\.reason/);
  assert.match(block, /opening_victory_candidate_stale/);
  assert.match(block, /currentEngine\.status="ended";currentEngine\.phase="ended"/);
  assert.match(block, /ww_confirm_opening_victory_atomic/);
});

test("cancelling the victory prompt leaves the game in waiting state and records cancellation", () => {
  const start = host.indexOf('if(String(b.action||"")==="confirm_opening_victory"');
  const end = host.indexOf('if(String(b.action||"")==="repair_start_cleanup"', start);
  const block = host.slice(start, end);
  const cancelStart = block.indexOf('if(action==="cancel_opening_victory")');
  const confirmStart = block.indexOf('const candidate=evaluateFactionVictory');
  assert.ok(cancelStart >= 0 && confirmStart > cancelStart);
  const cancelBlock = block.slice(cancelStart, confirmStart);
  assert.match(cancelBlock, /status:"cancelled"/);
  assert.match(cancelBlock, /opening_victory_cancelled/);
  assert.match(cancelBlock, /p_status:r\.status,p_phase:r\.phase/);
  assert.doesNotMatch(cancelBlock, /currentEngine\.status="ended"/);
});

test("profession swap only raises victory confirmation when the new faction state reaches a win condition", () => {
  const start = host.indexOf('if(candidateId===SWAP_ROLES_CANDIDATE_ID){', host.indexOf('if(action==="confirm_arbitration"){'));
  const end = host.indexOf("if(resolutionError)", start);
  const block = host.slice(start, end);
  assert.match(block, /const swapVictory=evaluateFactionVictory\(nextPlayers,e\.rules\|\|\{\}\)/);
  assert.match(block, /if\(swapVictory\)\{/);
  assert.match(block, /status:"awaiting_host_confirmation",winner:swapVictory\.winner/);
  assert.match(block, /if\(hostForApply\.pendingVictoryCheck\?\.sourceCard==="换帅"\)/);
});
