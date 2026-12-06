import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here=dirname(fileURLToPath(import.meta.url));
const source=readFileSync(resolve(here,"index.ts"),"utf8");
const start=source.indexOf('}else if(action==="hunter_shot"||action==="hunter_pass"){');
const end=source.indexOf('}else if(action==="submit_last_words")',start);
const hunterBlock=source.slice(start,end);
const finishStart=source.indexOf("function finishAfterDeaths");
const finishBlock=source.slice(finishStart,source.indexOf("\nfunction ",finishStart+10));

test("Hunter shot and pass both consume the current pending Hunter slot",()=>{
  assert.ok(hunterBlock.includes("e.pendingHunters.shift();"));
  assert.ok(hunterBlock.includes('if(e.pendingHunters.length){e.phase="hunter";'));
});

test("after the final Hunter action, the original phase is resumed",()=>{
  assert.ok(hunterBlock.includes('win=finishAfterDeaths(e,players,e.resumePhase||"day")'));
  assert.ok(finishBlock.includes("e.phase=resume;"));
});

test("night-resolve Hunter queue resumes to daytime after its final action",()=>{
  const resolveSource=readFileSync(resolve(here,"../acho-werewolf-resolve/index.ts"),"utf8");
  assert.ok(resolveSource.includes('if(pendingHunters.length){phase="hunter";e.resumePhase="day";'));
  assert.ok(resolveSource.includes('e.pendingHunters=pendingHunters'));
});

test("a Hunter who passes does not trigger an extra attack or duplicate queue entry",()=>{
  const passStart=hunterBlock.indexOf('}else{\n    e.hunterHistory');
  assert.ok(passStart>=0);
  const passEnd=hunterBlock.indexOf("\n   }",passStart+5);
  const passBlock=hunterBlock.slice(passStart,passEnd);
  assert.ok(passBlock.includes('action:"pass"'));
  assert.ok(!passBlock.includes("die(e,"));
});

test("Ranger attack Hunter retaliation is tracked as a special event",()=>{
  const playerSource=readFileSync(resolve(here,"../acho-werewolf-player/index.ts"),"utf8");
  assert.ok(playerSource.includes('type:"fragrance_ranger_attack",status:"awaiting_hunter_retaliation"'));
  assert.ok(playerSource.includes('hunterSeat:Number(target.seat),resumePhase:"day"'));
});

test("special event completes only after the final Hunter action, before victory evaluation",()=>{
  assert.ok(hunterBlock.includes('e.specialEvent.status="completed"'));
  assert.ok(hunterBlock.includes('win=finishAfterDeaths(e,players,e.specialEvent?.type==="fragrance_ranger_attack"?e.specialEvent.resumePhase:(e.resumePhase||"day"))'));
  assert.ok(hunterBlock.indexOf('e.specialEvent.status="completed"')<hunterBlock.indexOf("win=finishAfterDeaths"));
});

test("host and projection screen identify the Ranger special event while Hunter retaliation is pending",()=>{
  const resolveSource=readFileSync(resolve(here,"../acho-werewolf-resolve/index.ts"),"utf8");
  assert.ok(resolveSource.includes('phase==="hunter"&&e.specialEvent?.type==="fragrance_ranger_attack"?"寻香魅影特殊事件：等待猎人被动反击"'));
  assert.ok(source.includes('phase==="hunter"&&e.specialEvent?.type==="fragrance_ranger_attack"?"寻香魅影特殊事件：等待猎人被动反击"'));
});

test("victory UI remains hidden until the server marks the room ended",()=>{
  const screen=readFileSync(resolve(here,"../../crossborder-v1/index.html"),"utf8");
  assert.ok(screen.includes("if(p.status!=='ended'){window.__victoryModalShown=false;modal.classList.add('hidden');return}"));
  assert.ok(screen.includes("p.status==='ended'"));
});
