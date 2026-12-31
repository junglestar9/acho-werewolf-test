import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here=dirname(fileURLToPath(import.meta.url));
const source=readFileSync(resolve(here,"index.ts"),"utf8");

test("day handler imports fixed awakening helpers from the shared host runtime",()=>{
  const runtimePath=resolve(here,"../acho-werewolf-host/runtime.js");
  assert.equal(existsSync(runtimePath),true);
  assert.ok(source.includes("completeFlameRebirthRound, expireFlameRebirthAtGameEnd"));
  assert.doesNotMatch(source,/from "\.\/awakening-runtime\.js"/);
});

test("day vote pauses before applying a protected elimination and resumes from its saved ballot",()=>{
  assert.match(source,/function pauseVoteForGuardian/);
  assert.match(source,/createDayVoteGuardianContinuation\(/);
  assert.match(source,/if\(action==="resume_guardian_vote"\)/);
  assert.match(source,/vote\.submissions/);
  assert.match(source,/protectedSeat:vote\.eliminatedSeat/);
  assert.match(source,/guardianInterception:e\.guardianContinuation\?\.status==="awaiting_host_rolls"/);
});

test("day flow expires active Flame Rebirth on victory and completes it at round boundary",()=>{
  assert.ok(source.includes("expireFlameRebirthAtGameEnd(e.fixedAwakeningRuntime,playerId)"));
  assert.ok(source.includes("completeFlameRebirthRound(e.fixedAwakeningRuntime,playerId,Number(e.round||1))"));
  assert.ok(source.includes("extra_round_expired"));
  assert.ok(source.includes(`die(e,player,"烈焰重生额外回合结束，玩家出局")`));
  assert.ok(source.includes(`if(e.pendingHunters.length){\n   e.resumePhase=resume;e.phase="hunter"`));
  assert.ok(source.includes("win=victory(players,e.rules)"));
});

test("Flame Rebirth round-end eliminations are persisted to player rows in the atomic state commit",()=>{
  assert.ok(source.includes('e.pendingPlayerUpdates.push({player_id:player.id,is_alive:false})'));
  assert.ok(source.includes('for(const item of [...updates,...e.pendingPlayerUpdates])'));
  assert.ok(source.includes('p_player_updates:updates'));
});
