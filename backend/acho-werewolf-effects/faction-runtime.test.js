import test from "node:test";
import assert from "node:assert/strict";
import {
  FACTIONS, initialFactionForRole, getPlayerFaction, isWolfFactionMember,
  getFactionAlignment, countLivingFactions,
} from "./faction-runtime.js";

test("initial profession identity maps to a separate starting faction", () => {
  assert.equal(initialFactionForRole("wolf"), FACTIONS.WOLF);
  for (const role of ["villager", "seer", "witch", "hunter"]) {
    assert.equal(initialFactionForRole(role), FACTIONS.GOOD);
  }
  assert.equal(initialFactionForRole("unknown"), null);
});

test("explicit faction overrides profession identity after a faction change", () => {
  const rebelledWolf = { id: "p1", role: "seer", faction: "wolf" };
  const rebelledGood = { id: "p2", role: "wolf", faction: "good" };
  assert.equal(getPlayerFaction(rebelledWolf), "wolf");
  assert.equal(isWolfFactionMember(rebelledWolf), true);
  assert.equal(getPlayerFaction(rebelledGood), "good");
  assert.equal(isWolfFactionMember(rebelledGood), false);
  assert.equal(getFactionAlignment(rebelledGood), "good");
});

test("legacy role-only snapshots remain readable while unknown roles fail closed", () => {
  assert.equal(getPlayerFaction({ role: "wolf" }), "wolf");
  assert.equal(getPlayerFaction({ role: "seer" }), "good");
  assert.equal(getPlayerFaction({ role: "custom_role" }), null);
});

test("living faction counts exclude eliminated players and expose unresolved members", () => {
  const counts = countLivingFactions([
    { id: "w", role: "seer", faction: "wolf", alive: true },
    { id: "g", role: "wolf", faction: "good", alive: true },
    { id: "dead", role: "wolf", alive: false },
    { id: "unknown", role: "custom_role", alive: true },
  ]);
  assert.deepEqual(counts, {
    living: 3, wolves: 1, good: 1, unresolved: ["unknown"],
  });
});

test("victory evaluation follows current faction rather than profession role", async () => {
  const { evaluateFactionVictory } = await import("./faction-runtime.js");
  const players = [
    { id: "rebel", role: "seer", faction: "wolf", alive: true },
    { id: "nativeWolf", role: "wolf", faction: "good", alive: true },
    { id: "good", role: "villager", faction: "good", alive: true },
    { id: "wolf2", role: "wolf", faction: "wolf", alive: true },
  ];
  assert.equal(evaluateFactionVictory(players, { victoryMode: "parity" }).winner, "狼人阵营");
});

test("victory evaluation fails closed when a living player's faction is unknown", async () => {
  const { evaluateFactionVictory } = await import("./faction-runtime.js");
  const players = [
    { id: "wolf", role: "wolf", faction: "wolf", alive: true },
    { id: "mystery", role: "custom_role", alive: true },
  ];
  assert.equal(evaluateFactionVictory(players, { victoryMode: "parity" }), null);
});
