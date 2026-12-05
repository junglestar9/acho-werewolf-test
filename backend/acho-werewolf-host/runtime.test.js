import test from "node:test";
import assert from "node:assert/strict";
import {
  AWAKENING_IDS,
  createAwakeningRuntime,
  copyProfessionSkill,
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
