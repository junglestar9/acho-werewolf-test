import test from "node:test";
import assert from "node:assert/strict";
import { resolveHunterSkillSources, consumeStolenHunterSkill } from "./hunter-skill-runtime.js";

const state = () => ({
  professionSkillState: { native: { nativeSkillDisabled: true } },
  fixedAwakeningRuntime: { copiedProfessionSkills: {} },
  effectCardRuntime: {
    stolenProfessionSkills: {
      thief: { status: "active", used: false, skill: { skillId: "hunter_shot" } },
    },
  },
});

test("stolen hunter skill is available independently of the player's native profession", () => {
  const engineState = state();
  const sources = resolveHunterSkillSources(engineState, { id: "thief", role: "villager" });
  assert.equal(sources.hasNativeHunterSkill, false);
  assert.equal(sources.hasCopiedHunterSkill, false);
  assert.equal(sources.hasStolenHunterSkill, true);
  assert.equal(sources.useStolenHunterSkill, true);
  assert.equal(sources.hasAnyHunterSkill, true);
});

test("disabled native hunter skill does not suppress a separately stolen hunter skill", () => {
  const engineState = state();
  engineState.professionSkillState.thief = { nativeSkillDisabled: true };
  const sources = resolveHunterSkillSources(engineState, { id: "thief", role: "hunter" });
  assert.equal(sources.hasNativeHunterSkill, false);
  assert.equal(sources.useStolenHunterSkill, true);
});

test("consuming a stolen hunter skill is one-time and does not mutate other players", () => {
  const engineState = state();
  engineState.effectCardRuntime.stolenProfessionSkills.other = {
    status: "active", used: false, skill: { skillId: "hunter_shot" },
  };
  assert.equal(consumeStolenHunterSkill(engineState, "thief"), true);
  assert.equal(engineState.effectCardRuntime.stolenProfessionSkills.thief.used, true);
  assert.equal(engineState.effectCardRuntime.stolenProfessionSkills.thief.status, "consumed");
  assert.equal(engineState.effectCardRuntime.stolenProfessionSkills.other.status, "active");
  assert.equal(consumeStolenHunterSkill(engineState, "thief"), false);
});

test("unrelated stolen skills cannot be consumed as hunter shots", () => {
  const engineState = state();
  engineState.effectCardRuntime.stolenProfessionSkills.thief.skill.skillId = "seer_check";
  assert.equal(consumeStolenHunterSkill(engineState, "thief"), false);
});

test("overlapping native, copied, and stolen hunter sources still produce one hunter eligibility", () => {
  const engineState = state();
  engineState.professionSkillState.thief = { nativeSkillDisabled: false };
  engineState.fixedAwakeningRuntime.copiedProfessionSkills.thief = {
    skill: { skillId: "hunter_shot" },
  };
  const sources = resolveHunterSkillSources(engineState, { id: "thief", role: "hunter" });
  assert.equal(sources.hasNativeHunterSkill, true);
  assert.equal(sources.hasCopiedHunterSkill, true);
  assert.equal(sources.hasStolenHunterSkill, true);
  assert.equal(sources.hasAnyHunterSkill, true);
  assert.equal(sources.useStolenHunterSkill, false);
});
