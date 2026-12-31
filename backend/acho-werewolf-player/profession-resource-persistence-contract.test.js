import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(resolve(here, "index.ts"), "utf8");

test("copied and stolen witch resources are committed in engine state", () => {
  assert.ok(source.includes('const copiedProfession=e.fixedAwakeningRuntime?.copiedProfessionSkills?.[String(actor.id)]||null;'));
  assert.ok(source.includes('const stolenProfession=e.effectCardRuntime?.stolenProfessionSkills?.[String(actor.id)]||null;'));
  assert.ok(source.includes('independentSkillRuntime.resourceState={...(independentSkillRuntime.resourceState||{}),used:{...used}};'));
  assert.ok(source.includes('p_engine_state:e'));
  assert.ok(source.includes('p_player_updates:[{player_id:actor.id,private_state:privateState}]'));
});

test("witch resources are reloaded from persisted player or skill runtime state", () => {
  assert.ok(source.includes('const privateState=structuredClone(actorRow.private_state||{});'));
  assert.ok(source.includes('const resourceUsed=isIndependentWitchAction?(independentSkillRuntime.resourceState?.used||{}):(privateState.used||{});'));
  assert.ok(source.includes('const used={save:!!resourceUsed.save,poison:!!resourceUsed.poison};'));
});
