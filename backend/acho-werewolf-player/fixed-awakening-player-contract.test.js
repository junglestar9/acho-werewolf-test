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

test("Fragrance Ranger target submission is restricted to the active night action stage",()=>{
  const start=player.indexOf('if(action==="submit_fragrance_snipe"){');
  const end=player.indexOf('if(!alive(actor))',start);
  assert.ok(start>=0&&end>start);
  const branch=player.slice(start,end);
  assert.ok(branch.includes('snipeSubmittedPhase="night"'));
  assert.ok(branch.includes('r.phase!=="night"||e.activeRole!=="hunter"'));
  assert.ok(branch.includes('submitFragranceSnipe'));
  assert.match(branch,/!alive\(actor\)\|\|actor\.is_alive===false\|\|actorRow\.is_alive===false/);
  assert.doesNotMatch(branch,/refreshFragranceSnipeTarget|snipeNeedsReselection/);
  assert.ok(!branch.includes('["day","night"]'));
});

test("Fragrance Ranger can only lock a target who is alive at selection time",()=>{
  const start=player.indexOf('if(action==="submit_fragrance_snipe"){');
  const end=player.indexOf('if(!alive(actor))',start);
  const branch=player.slice(start,end);
  assert.match(branch,/players\.find\(\(p:any\)=>alive\(p\)&&p\.is_alive!==false&&Number\(p\.seat\)===targetSeat\)/);
  assert.match(branch,/!alive\(actor\)\|\|actor\.is_alive===false\|\|actorRow\.is_alive===false/);
  assert.match(branch,/if\(!target\)return out\(\{error:"snipe_target_not_alive"\},400\)/);
  const uiStart=html.indexOf('const canSnipe=');
  const uiEnd=html.indexOf('snipeBox.classList.remove("hidden")',uiStart);
  const ui=html.slice(uiStart,uiEnd);
  assert.match(ui,/filter\(x=>x\.alive!==false&&x\.is_alive!==false&&String\(x\.id\)!==String\(d\.me\.id\)\)/);
});

test("Fragrance Ranger UI appears only during the Ranger night action and lists living opponents",()=>{
  const uiStart=html.indexOf('const canSnipe=');
  const uiEnd=html.indexOf('snipeBox.classList.remove("hidden")',uiStart);
  const ui=html.slice(uiStart,uiEnd);
  assert.match(ui,/p\.phase==="night"/);
  assert.match(ui,/fixed\.activeRole==="hunter"/);
  assert.match(ui,/filter\(x=>x\.alive!==false&&String\(x\.id\)!==String\(d\.me\.id\)\)/);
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
  const advanceStart=host.indexOf('e.nightStep=Number(e.nightStep??-1)+1;');
  const advanceEnd=host.indexOf('}else if(action==="set_night_role")',advanceStart);
  assert.ok(advanceStart>=0&&advanceEnd>advanceStart);
  const advance=host.slice(advanceStart,advanceEnd);
  assert.doesNotMatch(advance,/night_role_skipped/);
  const day=readFileSync(new URL("../acho-werewolf-day/index.ts",import.meta.url),"utf8");
  assert.match(day,/const hunterSkillSources=resolveHunterSkillSources\(e,p\);\s*if\(hunterSkillSources\.hasAnyHunterSkill\)\{\s*e\.pendingHunters\.push\(p\.seat\)/);
});


test("an eliminated Fragrance Ranger cannot submit another active shot and a locked target is not reopened for reselection",()=>{
  const start=player.indexOf('if(action==="submit_fragrance_snipe"){');
  const end=player.indexOf('if(!alive(actor))',start);
  const branch=player.slice(start,end);
  assert.match(branch,/!alive\(actor\)\|\|actor\.is_alive===false\|\|actorRow\.is_alive===false/);
  assert.match(branch,/submitFragranceSnipe\(e\.fixedAwakeningRuntime,actor\.id/);
  assert.doesNotMatch(branch,/refreshFragranceSnipeTarget/);
  const runtime=readFileSync(new URL("../acho-werewolf-awakening/runtime.js",import.meta.url),"utf8");
  assert.match(runtime,/assert\(!entry\.disabled && !entry\.used, "fragrance_already_used"\)/);
  assert.match(runtime,/assert\(!prior \|\| entry\.state\?\.snipeNeedsReselection === true, "snipe_target_already_locked"\)/);
});
