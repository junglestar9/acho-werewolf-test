import test from "node:test";
import assert from "node:assert/strict";
import {
  AWAKENING_IDS,
  createAwakeningRuntime,
  copyProfessionSkill,
  resolveFlameRebirthElimination,
} from "./runtime.js";

const players = [
  { id: "mirror", role: "villager", alive: true },
  { id: "villager", role: "villager", alive: true },
  { id: "seer", role: "seer", alive: true },
  { id: "dead-seer", role: "seer", alive: false },
];

function runtime() {
  return createAwakeningRuntime(
    [{ playerId: "mirror", awakeningId: AWAKENING_IDS.mirror }],
    players,
    1,
  );
}

test("Mirror is consumed when the selected living target has no profession skill", () => {
  const next = copyProfessionSkill(runtime(), "mirror", players[1], null);
  assert.equal(next.byPlayer.mirror.used, true);
  assert.equal(next.copiedProfessionSkills.mirror, undefined);
  assert.deepEqual(next.mirrorCopyResults.mirror, {
    success: false,
    sourcePlayerId: "villager",
    reason: "mirror_target_has_no_profession_skill",
  });
});

test("Mirror copies an actual profession skill with independent resources", () => {
  const skill = {
    kind: "profession_skill",
    role: "seer",
    skillId: "seer_check",
    initialResourceState: { usesRemaining: 1 },
  };
  const next = copyProfessionSkill(runtime(), "mirror", players[2], skill);
  assert.equal(next.byPlayer.mirror.used, true);
  assert.equal(next.copiedProfessionSkills.mirror.sourcePlayerId, "seer");
  assert.deepEqual(next.copiedProfessionSkills.mirror.resourceState, { usesRemaining: 1 });
  assert.deepEqual(next.mirrorCopyResults.mirror, {
    success: true,
    sourcePlayerId: "seer",
  });
});

test("Mirror rejects a dead target", () => {
  assert.throws(
    () => copyProfessionSkill(runtime(), "mirror", players[3], null),
    /mirror_target_required/,
  );
});

test("Mirror rejects its own holder as target", () => {
  assert.throws(
    () => copyProfessionSkill(runtime(), "mirror", players[0], null),
    /mirror_cannot_target_self/,
  );
});

test("Flame Rebirth grants one extra round on first elimination and eliminates on the next", () => {
 const initial=createAwakeningRuntime([{playerId:"phoenix",awakeningId:AWAKENING_IDS.flameRebirth}],[{id:"phoenix",role:"villager",alive:true}],1);
 const first=resolveFlameRebirthElimination(initial,"phoenix",2);
 assert.equal(first.survives,true);assert.equal(first.outcome,"extra_round_granted");assert.equal(first.runtime.byPlayer.phoenix.used,true);assert.equal(first.runtime.byPlayer.phoenix.state.finalRound,3);
 const sameRound=resolveFlameRebirthElimination(first.runtime,"phoenix",2);
 assert.equal(sameRound.survives,true);assert.equal(sameRound.outcome,"extra_round_still_protected");assert.equal(sameRound.runtime.byPlayer.phoenix.state.extraRoundActive,true);
 const second=resolveFlameRebirthElimination(first.runtime,"phoenix",3);
 assert.equal(second.survives,false);assert.equal(second.outcome,"eliminated_immediately");assert.equal(second.runtime.byPlayer.phoenix.state.extraRoundActive,false);
});
