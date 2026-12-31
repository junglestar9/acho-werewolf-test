import test from "node:test";
import assert from "node:assert/strict";
import { planRebellion, planStealProfessionSkill } from "./faction-and-theft-effect-plans.js";

const base = () => ({
  players: [
    { id: "a", role: "seer", faction: "good", alive: true },
    { id: "b", role: "witch", faction: "good", alive: true },
    { id: "c", role: "wolf", faction: "wolf", alive: true },
    { id: "d", role: "villager", faction: "good", alive: false },
  ],
  professionSkillState: {
    a: { skillId: "seer_check", nativeSkillDisabled: false },
    b: { skillId: "witch_potions", nativeSkillDisabled: false },
  },
  effectCardRuntime: {
    stolenProfessionSkills: {
      a: { skill: { skillId: "witch_potions" }, status: "active", used: false },
    },
  },
  fixedAwakeningRuntime: {
    byPlayer: {
      a: { playerId: "a", awakeningId: "awakening_01", branch: "言灵师", status: "active", used: false, disabled: false },
    },
  },
});

test("rebellion requires host opening", () => {
  const result = planRebellion({ engineState: base(), playerId: "a", newFaction: "wolf" });
  assert.equal(result.status, "invalid");
  assert.equal(result.consumesCard, false);
});

test("rebellion changes faction, disables native skill and preserves stolen skill", () => {
  const result = planRebellion({
    engineState: base(), playerId: "a", newFaction: "wolf", hostOpened: true,
  });
  assert.equal(result.status, "planned");
  assert.equal(result.engineState.players[0].faction, "wolf");
  assert.equal(result.engineState.professionSkillState.a.nativeSkillDisabled, true);
  assert.equal(result.playerRoleUpdates[0].private_state.faction, "wolf");
  assert.equal(result.engineState.effectCardRuntime.stolenProfessionSkills.a.status, "active");
  assert.deepEqual(
    result.engineState.fixedAwakeningRuntime.byPlayer.a,
    base().fixedAwakeningRuntime.byPlayer.a,
    "faction change must not alter the player's profession-bound Fragrance branch",
  );
  assert.equal(result.recheckVictory, true);
});

test("rebellion preserves a consumed stolen skill without reactivating it", () => {
  const state = base();
  state.effectCardRuntime.stolenProfessionSkills.a = {
    skill: { skillId: "witch_potions" }, status: "consumed", used: true,
    consumedAt: "2026-12-04T12:00:00.000Z",
  };
  const result = planRebellion({
    engineState: state, playerId: "a", newFaction: "wolf", hostOpened: true,
  });
  assert.equal(result.status, "planned");
  assert.deepEqual(result.engineState.effectCardRuntime.stolenProfessionSkills.a,
    state.effectCardRuntime.stolenProfessionSkills.a);
});

test("rebellion preserves invalidated stolen skill state", () => {
  const state = base();
  state.effectCardRuntime.stolenProfessionSkills.a = {
    skill: { skillId: "witch_potions" }, status: "invalidated", used: false,
    invalidatedReason: "host_invalidated",
  };
  const result = planRebellion({
    engineState: state, playerId: "a", newFaction: "wolf", hostOpened: true,
  });
  assert.equal(result.status, "planned");
  assert.deepEqual(result.engineState.effectCardRuntime.stolenProfessionSkills.a,
    state.effectCardRuntime.stolenProfessionSkills.a);
});

test("rebellion with missing faction context goes to host arbitration", () => {
  const state = base();
  delete state.players[0].faction;
  const result = planRebellion({ engineState: state, playerId: "a", newFaction: "wolf", hostOpened: true });
  assert.equal(result.status, "awaiting_host_arbitration");
});


test("rebellion rejects factions outside the canonical faction enum", () => {
  const result = planRebellion({
    engineState: base(), playerId: "a", newFaction: "admin", hostOpened: true,
  });
  assert.equal(result.status, "invalid");
  assert.equal(result.reason, "unsupported_target_faction");
  assert.equal(result.consumesCard, false);
});

test("rebellion does not overwrite an unrecognized current faction", () => {
  const state = base();
  state.players[0].faction = "unknown_team";
  const result = planRebellion({
    engineState: state, playerId: "a", newFaction: "wolf", hostOpened: true,
  });
  assert.equal(result.status, "awaiting_host_arbitration");
  assert.equal(result.reason, "current_faction_unrecognized");
  assert.equal(state.players[0].faction, "unknown_team");
});

test("cannot steal a disabled or already frozen native profession skill", () => {
  const disabled = base();
  disabled.effectCardRuntime.stolenProfessionSkills = {};
  disabled.professionSkillState.b.nativeSkillDisabled = true;
  const deniedDisabled = planStealProfessionSkill({
    engineState: disabled, thiefPlayerId: "a", sourcePlayerId: "b",
    sourceProfessionSkill: { kind: "profession_skill", skillId: "witch_potions" },
    hostSettings: { stealableProfessions: { witch: true } },
  });
  assert.equal(deniedDisabled.status, "invalid");
  assert.equal(deniedDisabled.reason, "source_native_profession_skill_disabled");

  const frozen = base();
  frozen.effectCardRuntime.stolenProfessionSkills = {};
  frozen.professionSkillState.b.frozenUntilRoundEnd = true;
  const deniedFrozen = planStealProfessionSkill({
    engineState: frozen, thiefPlayerId: "a", sourcePlayerId: "b",
    sourceProfessionSkill: { kind: "profession_skill", skillId: "witch_potions" },
    hostSettings: { stealableProfessions: { witch: true } },
  });
  assert.equal(deniedFrozen.status, "invalid");
  assert.equal(deniedFrozen.reason, "source_profession_skill_already_frozen");
});

test("stealing from villager or wolf consumes without taking skill", () => {
  const result = planStealProfessionSkill({
    engineState: base(), thiefPlayerId: "a", sourcePlayerId: "c",
  });
  assert.equal(result.status, "planned");
  assert.equal(result.effect, "no_stealable_profession_skill");
  assert.equal(result.consumesCard, true);
});

test("steal requires host whitelist for profession", () => {
  const result = planStealProfessionSkill({
    engineState: base(), thiefPlayerId: "a", sourcePlayerId: "b",
    sourceProfessionSkill: { kind: "profession_skill", skillId: "witch_potions" },
  });
  assert.equal(result.status, "awaiting_host_arbitration");
});

test("steal creates separate one-use skill and freezes source to round end", () => {
  const state = base();
  state.effectCardRuntime.stolenProfessionSkills = {};
  const result = planStealProfessionSkill({
    engineState: state, thiefPlayerId: "a", sourcePlayerId: "b",
    sourceProfessionSkill: { kind: "profession_skill", skillId: "witch_potions", initialResourceState: { antidote: 1 } },
    hostSettings: { stealableProfessions: { witch: true } },
  });
  assert.equal(result.status, "planned");
  assert.equal(result.engineState.effectCardRuntime.stolenProfessionSkills.a.usesPerMatch, 1);
  assert.deepEqual(result.engineState.effectCardRuntime.stolenProfessionSkills.a.resourceState, { antidote: 1 });
  assert.equal(result.engineState.professionSkillState.b.frozenUntilRoundEnd, true);
});
