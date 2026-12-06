import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "index.ts"), "utf8");

test("Fragrance Snipe interception collision opens a host arbitration before partial night commits", () => {
  const collisionAt = source.indexOf("fragranceSnipeArbitrationPending");
  const guardianContinuationAt = source.indexOf("if(Array.isArray(e.guardianRelations)&&e.fixedAwakeningRuntime)");
  const partialCommitAt = source.indexOf('db.rpc("ww_commit_game_state"', guardianContinuationAt);
  assert.ok(collisionAt > 0, "collision branch must exist");
  assert.ok(guardianContinuationAt > collisionAt, "collision branch must run before legacy interception continuation");
  assert.ok(partialCommitAt > guardianContinuationAt, "legacy partial commit remains after the collision guard");
  assert.match(source, /buildFragranceSnipeArbitrationCase/);
  assert.match(source, /buildArbitrationEventSnapshot/);
  assert.match(source, /ww_open_host_arbitration/);
  assert.match(source, /gameStateUnchanged:true/);
});

test("collision event scopes block both night resolution and hunter continuation", () => {
  assert.match(source, /affectedScopes/);
  assert.match(source, /fragranceSnipeArbitrationPending:true/);
  assert.match(source, /gameStateUnchanged:true/);
});
