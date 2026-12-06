import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const player=readFileSync(new URL("./index.ts",import.meta.url),"utf8");
const html=readFileSync(new URL("../../crossborder-v1/index.html",import.meta.url),"utf8");

test("fixed awakening details are returned only for the authenticated player during an active game",()=>{
  const start=player.indexOf('if(action==="get_fixed_awakening"){');
  const end=player.indexOf('if(!alive(actor))',start);
  assert.ok(start>=0&&end>start);
  const branch=player.slice(start,end);
  assert.match(branch,/r\.status!=="in_game"/);
  assert.match(branch,/byPlayer\?\.\[String\(actor\.id\)\]/);
  assert.match(branch,/guardianId\)===String\(actor\.id\)/);
  assert.match(branch,/guardianConsumed/);
  assert.match(branch,/guardianInvalidated/);
  assert.match(branch,/used,disabled,disabledReason/);
});

test("player page refreshes fixed awakening status and keeps the card hidden when no grant exists",()=>{
  assert.match(html,/action:"get_fixed_awakening"/);
  assert.match(html,/if\(entry\)/);
  assert.match(html,/card\.classList\.remove\("hidden"\)/);
  assert.match(html,/else card\.classList\.add\("hidden"\)/);
  assert.match(html,/entry\.disabled\?/);
  assert.match(html,/entry\.used\?/);
});

test("opening operations are limited to the authenticated player's own tasks",()=>{
  const start=player.indexOf('if(action==="get_opening_operations"){');
  const end=player.indexOf('if(action==="submit_opening_operation"',start);
  assert.ok(start>=0&&end>start);
  const branch=player.slice(start,end);
  assert.match(branch,/String\(task\.playerId\)===String\(actor\.id\)/);
  assert.match(branch,/return out\(\{ok:true,active:true,status:opening\.status/);
  assert.match(branch,/startedAt:opening\.startedAt,deadline:opening\.deadline,serverNow:now/);
  assert.match(branch,/role:actor\.role,roleName:NAMES\[actor\.role\]/);
});

test("opening operation UI offers only server-provided legal choices and submits the selected operation",()=>{
  assert.match(html,/const choices=\(task\.legalChoices\|\|\[\]\)/);
  assert.match(html,/data-opening-task=/);
  assert.match(html,/data-opening-choice=/);
  assert.match(html,/action,operationId/);
  assert.match(html,/submit_opening_operation/);
  assert.match(html,/get_opening_operations/);
});

test("fixed awakening and effect-card panels remain separate from the deprecated custom request flow",()=>{
  assert.match(html,/id="playerAwakeningCard"/);
  assert.match(html,/id="playerEffectCards"/);
  assert.match(html,/async function refreshMyEffectCards/);
  assert.doesNotMatch(html,/playerCustomAwakenings|playerCustomAwakeningList|request_custom_awakening_use|myAwakeningUseRequests/);
});

test("Fragrance Ranger selects and resolves the active attack only during its own night action",()=>{
  const start=player.indexOf('if(action==="submit_fragrance_snipe"){');
  const end=player.indexOf('if(!alive(actor))',start);
  assert.ok(start>=0&&end>start);
  const branch=player.slice(start,end);
  assert.match(branch,/r\.phase!=="night"\|\|e\.activeRole!=="hunter"/);
  assert.match(branch,/!e\.roleTurnDeadline\|\|Date\.now\(\)>Number\(e\.roleTurnDeadline\)/);
  assert.match(branch,/entry\.used=true/);
  assert.match(branch,/actor\.alive=false/);
  assert.match(branch,/target\.alive=false/);
  assert.match(branch,/snipeStatus:"settled"/);
  assert.match(branch,/resolveHunterSkillSources\(e,target\)/);
  assert.match(branch,/e\.nightComplete=true/);
  assert.doesNotMatch(branch,/submitFragranceSnipe|pending_settlement|snipe_target_already_locked/);
  assert.match(html,/主动攻击已执行，游侠与目标均已出局/);
});

test("Fragrance Ranger target selection excludes self and every eliminated player",()=>{
  const start=player.indexOf('if(action==="submit_fragrance_snipe"){');
  const end=player.indexOf('if(!alive(actor))',start);
  const branch=player.slice(start,end);
  assert.match(branch,/players\.find\(\(p:any\)=>alive\(p\)&&p\.is_alive!==false&&Number\(p\.seat\)===targetSeat&&String\(p\.id\)!==String\(actor\.id\)\)/);
  assert.match(branch,/if\(!target\)return out\(\{error:"snipe_target_not_alive"\},400\)/);
  const uiStart=html.indexOf('const canSnipe=');
  const uiEnd=html.indexOf('snipeBox.classList.remove("hidden")',uiStart);
  const ui=html.slice(uiStart,uiEnd);
  assert.match(ui,/filter\(x=>x\.alive!==false&&x\.is_alive!==false&&String\(x\.id\)!==String\(d\.me\.id\)\)/);
});

test("night queue includes the Fragrance Ranger only when the assigned holder is alive",()=>{
  const host=readFileSync(new URL("../acho-werewolf-host/index.ts",import.meta.url),"utf8");
  const queueLine=host.split("\\n").find(line=>line.includes('e.nightQueue=["wolf","witch","seer","hunter"]'));
  assert.ok(queueLine);
  assert.ok(queueLine.includes('role==="hunter"?(p?.alive&&p?.role==="hunter"'));
  assert.ok(queueLine.includes('awakeningId==="awakening_01"'));
  assert.ok(queueLine.includes('branch==="游侠"'));
});

test("an eliminated Fragrance Ranger is excluded from the active night queue and remains eligible for passive retaliation",()=>{
  const host=readFileSync(new URL("../acho-werewolf-host/index.ts",import.meta.url),"utf8");
  const queueLine=host.split("\\n").find(line=>line.includes('e.nightQueue=["wolf","witch","seer","hunter"]'));
  assert.ok(queueLine);
  assert.match(queueLine,/p\?\.alive&&p\?\.role==="hunter"/);
  const day=readFileSync(new URL("../acho-werewolf-day/index.ts",import.meta.url),"utf8");
  assert.match(day,/const hunterSkillSources=resolveHunterSkillSources\(e,p\);\s*if\(hunterSkillSources\.hasAnyHunterSkill\)\{/);
  assert.match(day,/if\(hunterSkillSources\.hasAnyHunterSkill\)\{\s*e\.pendingHunters=Array\.isArray\(e\.pendingHunters\)\?e\.pendingHunters:\[\];\s*if\(!e\.pendingHunters\.includes\(p\.seat\)\)e\.pendingHunters\.push\(p\.seat\)/);
  const playerAction=player.slice(player.indexOf('if(action==="submit_fragrance_snipe"){'),player.indexOf('if(!alive(actor))',player.indexOf('if(action==="submit_fragrance_snipe"){')));
  assert.match(playerAction,/const targetHunterSkill=resolveHunterSkillSources\(e,target\)/);
  assert.match(playerAction,/if\(targetHunterSkill\.hasAnyHunterSkill&&!e\.pendingHunters\.includes\(target\.seat\)\)e\.pendingHunters\.push\(target\.seat\)/);
  assert.match(playerAction,/actor\.alive=false/);
  assert.match(playerAction,/target\.alive=false/);
});

test("Fragrance Ranger active attack is one-time, action-stage-only, and does not use deferred target locking",()=>{
  const start=player.indexOf('if(action==="submit_fragrance_snipe"){');
  const end=player.indexOf('if(!alive(actor))',start);
  const branch=player.slice(start,end);
  assert.match(branch,/r\.phase!=="night"\|\|e\.activeRole!=="hunter"/);
  assert.match(branch,/entry\.used=true/);
  assert.match(branch,/entry\.state=.*snipeStatus:"settled"/);
  assert.match(branch,/!alive\(actor\)\|\|actor\.is_alive===false\|\|actorRow\.is_alive===false/);
  assert.doesNotMatch(branch,/submitFragranceSnipe|pending_settlement|snipe_target_already_locked/);
  const runtime=readFileSync(new URL("../acho-werewolf-awakening/runtime.js",import.meta.url),"utf8");
  assert.match(runtime,/assert\(!entry\.disabled && !entry\.used, "fragrance_already_used"\)/);
});

test("Fragrance Ranger action timeout automatically advances the night role queue",()=>{
  assert.match(html,/d\.canSeerCheck\|\|d\.canWitchSave\|\|d\.canWitchPoison\|\|d\.canFragranceSnipe/);
  assert.doesNotMatch(html,/d\.canFragranceSnipe\|\|d\.canFragranceSnipe/);
  assert.match(html,/正在自动推进夜间流程/);
  assert.match(html,/action:'role_turn_timeout'/);
  const start=player.indexOf('if(action==="wolf_turn_timeout"||action==="role_turn_timeout")');
  const end=player.indexOf('if(action==="wolf_chat_send")',start);
  assert.ok(start>=0&&end>start);
  const timeout=player.slice(start,end);
  assert.match(timeout,/e\.nightStep=Number\(e\.nightStep\?\?-1\)\+1/);
  assert.match(timeout,/e\.nightComplete=true/);
});
