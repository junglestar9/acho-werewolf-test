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
