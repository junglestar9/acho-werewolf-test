import test from "node:test";
import assert from "node:assert/strict";
import {
  transitionStolenProfessionSkill,
  releaseProfessionSkillFreezeAtRoundEnd,
  consumeStolenProfessionSkill,
} from "./stolen-profession-skill-lifecycle.js";

const base = () => ({
  effectCardRuntime: {
    stolenProfessionSkills: {
      p1: { status: "active", used: false, skill: { skillId: "witch_potions" }, resourceState: { antidote: 1 } },
    },
  },
  professionSkillState: {
    p2: { frozenUntilRoundEnd: true, frozenReason: "stolen_by_effect_card" },
  },
});

test("rebellion and identity swap preserve stolen skill", () => {
  for (const transition of ["反水", "换帅"]) {
    const result = transitionStolenProfessionSkill({ engineState: base(), playerId: "p1", transition });
    assert.equal(result.status, "preserved");
    assert.equal(result.engineState.effectCardRuntime.stolenProfessionSkills.p1.status, "active");
  }
});

test("legacy identity, faction, sacrifice and elimination changes invalidate stolen skill", () => {
  for (const transition of ["遗志牺牲", "牺牲", "出局", "其他身份或阵营变化"]) {
    const result = transitionStolenProfessionSkill({ engineState: base(), playerId: "p1", transition });
    assert.equal(result.status, "invalidated");
    assert.equal(result.engineState.effectCardRuntime.stolenProfessionSkills.p1.status, "invalid");
  }
});

test("unknown lifecycle transition goes to arbitration", () => {
  const result = transitionStolenProfessionSkill({ engineState: base(), playerId: "p1", transition: "未知" });
  assert.equal(result.status, "awaiting_host_arbitration");
});

test("original profession skill freeze releases at round end", () => {
  const result = releaseProfessionSkillFreezeAtRoundEnd({ engineState: base(), sourcePlayerId: "p2" });
  assert.equal(result.status, "released");
  assert.equal(result.engineState.professionSkillState.p2.frozenUntilRoundEnd, false);
});

test("stolen profession skill can be consumed once", () => {
  const first = consumeStolenProfessionSkill({ engineState: base(), thiefPlayerId: "p1" });
  assert.equal(first.status, "consumed");
  assert.equal(first.engineState.effectCardRuntime.stolenProfessionSkills.p1.used, true);
  const second = consumeStolenProfessionSkill({ engineState: first.engineState, thiefPlayerId: "p1" });
  assert.equal(second.status, "invalid");
});
