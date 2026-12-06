import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root=resolve(new URL("../../",import.meta.url).pathname);
const night=readFileSync(resolve(root,"backend/acho-werewolf-resolve/index.ts"),"utf8");
const day=readFileSync(resolve(root,"backend/acho-werewolf-day/index.ts"),"utf8");
const host=readFileSync(resolve(root,"backend/acho-werewolf-host/index.ts"),"utf8");
const ui=readFileSync(resolve(root,"crossborder-v1/index.html"),"utf8");
const runtime=readFileSync(resolve(root,"backend/acho-werewolf-host/runtime.js"),"utf8");

test("night resolution pauses before applying a guardian-protected elimination",()=>{
  assert.match(night,/prepareGuardianInterception\(e\.guardianRelations,candidate,deaths\[i\]\.reason/);
  assert.match(night,/createGuardianContinuationSnapshot\(/);
  assert.match(night,/source:"night_resolve"/);
  assert.match(night,/guardianInterceptionPending:true/);
});

test("night guardian continuation restores the saved batch exactly once",()=>{
  assert.match(night,/action==="resume_guardian_night"/);
  assert.match(night,/snapshot\.status!=="ready_to_resume"/);
  assert.match(night,/snapshot\.appliedEliminations/);
  assert.match(night,/snapshot\.awakeningTriggers/);
  assert.match(night,/snapshot\.status="completed"/);
});

test("host guardian roll endpoint keeps the next pending guardian visible",()=>{
  assert.match(host,/action==="submit_guardian_rolls"/);
  assert.match(host,/nextTargetId:resumed\.nextPending\?\.targetId/);
  assert.match(host,/hs\.guardianInterception=e\.guardianContinuation\?\.status==="awaiting_host_rolls"/);
});

test("host UI resumes day vote and night resolution through their own endpoints",()=>{
  assert.match(ui,/window\.__guardianSource==='night_resolve'/);
  assert.match(ui,/action:'resume_guardian_night'/);
  assert.match(ui,/window\.__guardianSource==='day_vote'/);
  assert.match(ui,/resume_guardian_vote/);
});

test("guardian-ready snapshots block unrelated actions until their original flow resumes",()=>{
  assert.match(host,/status==="ready_to_resume"&&action!=="list_arbitrations"/);
  assert.match(day,/status==="ready_to_resume"&&!\["resume_guardian_vote","resume_guardian_hunter"\]\.includes\(action\)/);
  assert.match(night,/status==="ready_to_resume"&&action!=="resume_guardian_night"/);
});

test("hunter shot pauses on guardian and resumes without consuming the turn early",()=>{
  assert.match(day,/action==="hunter_shot"\|\|action==="hunter_pass"/);
  assert.match(day,/prepareGuardianInterception\(e\.guardianRelations,target,"被游侠开枪带走"/);
  assert.match(day,/source:"hunter_shot"/);
  assert.match(day,/action==="resume_guardian_hunter"/);
  assert.match(day,/hunterSources\.useStolenHunterSkill\)consumeStolenHunterSkill/);
  assert.match(runtime,/snapshot\.source === "hunter_shot"/);
  assert.match(runtime,/guardian_hunter_turn_snapshot_mismatch/);
  assert.match(runtime,/guardian_hunter_elimination_batch_invalid/);
  assert.match(day,/snapshot\.appliedEliminations\|\|\[\]/);
  assert.match(day,/snapshot\.awakeningTriggers\|\|\[\]/);
  assert.match(day,/sources\.hasAnyHunterSkill&&!e\.pendingHunters\.includes/);
  assert.match(day,/e\.eliminationInterceptions\.push\(event\)/);
  assert.match(day,/status==="ready_to_resume"&&!\["resume_guardian_vote","resume_guardian_hunter"\]\.includes\(action\)/);
});

test("host UI resumes guardian-protected hunter shots through the day endpoint",()=>{
  assert.match(ui,/window\.__guardianSource==='hunter_shot'/);
  assert.match(ui,/resume_guardian_hunter/);
});


test("guardian day continuations persist player deaths using atomic commit player_id keys",()=>{
  const hunter=day.slice(day.indexOf('if(action==="resume_guardian_hunter")'),day.indexOf('}else if(action==="resume_guardian_vote")'));
  const vote=day.slice(day.indexOf('}else if(action==="resume_guardian_vote")'),day.indexOf('}else if(action==="speech_timeout")'));
  assert.match(hunter,/updates\.push\(\{player_id:eliminated\.id,is_alive:false\}\)/);
  assert.doesNotMatch(hunter,/updates\.push\(\{id:eliminated\.id,is_alive:false\}\)/);
  assert.match(vote,/updates\.push\(\{player_id:player\.id,is_alive:false\}\)/);
  assert.doesNotMatch(vote,/updates\.push\(\{id:player\.id,is_alive:false\}\)/);
  assert.match(hunter,/eliminated\.lastWords=null/);
  assert.match(vote,/player\.lastWords=null/);
});

test("guardian roll state is written to the host engine and synchronized to the screen on continuation",()=>{
  assert.match(host,/e\.players=resumed\.snapshot\.engineState\.players/);
  assert.match(host,/updates\.push\(\{player_id:player\.id,is_alive:player\.alive!==false\}\)/);
  assert.match(day,/players:publicPlayers/);
  assert.match(night,/players:players\.map\(\(p:any\)=>\(\{id:p\.id,seat:p\.seat,name:p\.name,alive:alive\(p\),online:p\.online\}\)\)/);
});


test("night guardian continuation recognizes native, awakening-copied, and effect-card-stolen hunter skills consistently",()=>{
  const helper=readFileSync(resolve(root,"backend/acho-werewolf-day/hunter-skill-runtime.js"),"utf8");
  assert.match(night,/import \{ resolveHunterSkillSources \} from "\.\.\/acho-werewolf-day\/hunter-skill-runtime\.js"/);
  assert.match(night,/resolveHunterSkillSources\(e,player\)\.hasAnyHunterSkill/);
  assert.match(helper,/player\?\.role === "hunter"/);
  assert.match(helper,/fixedAwakeningRuntime\?\.copiedProfessionSkills/);
  assert.match(helper,/effectCardRuntime\?\.stolenProfessionSkills/);
  assert.match(helper,/hasAnyHunterSkill:/);
});

test("guardian hunter continuation appends additional eligible hunters without duplicates and preserves current turn order",()=>{
  const hunter=day.slice(day.indexOf('if(action==="resume_guardian_hunter")'),day.indexOf('}else if(action==="resume_guardian_vote")'));
  assert.match(hunter,/if\(sources\.hasAnyHunterSkill&&!e\.pendingHunters\.includes\(eliminated\.seat\)\)e\.pendingHunters\.push\(eliminated\.seat\)/);
  assert.match(hunter,/if\(e\.pendingHunters\[0\]!==hunter\.seat\)return out\(\{error:"guardian_hunter_turn_stale"\},409\)/);
  assert.match(hunter,/e\.pendingHunters\.shift\(\)/);
  assert.ok(hunter.indexOf("e.pendingHunters.push(eliminated.seat)") < hunter.indexOf("e.pendingHunters.shift()"));
});

test("night resolution settles the pending Fragrance Ranger shot after ordinary night deaths",()=>{
  assert.ok(night.includes('import { resolveFragranceSnipe } from "../acho-werewolf-awakening/runtime.js"'));
  assert.ok(night.includes('snipeSubmittedPhase==="night"'));
  assert.ok(night.includes('targetAlreadyDying'));
  assert.ok(night.includes('resolveFragranceSnipe(e.fixedAwakeningRuntime,holderId,settlementPlayers)'));
  assert.ok(night.includes('被寻香魅影游侠攻击带走'));
  assert.match(night,/prepareGuardianInterception\(e\.guardianRelations,candidate,deaths\[i\]\.reason/);
});
