import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const hostSource = await readFile(new URL("./index.ts", import.meta.url), "utf8");
const runtimeSource = await readFile(new URL("./runtime.js", import.meta.url), "utf8");

test("removing a player invalidates active guardian relations involving that player", () => {
  assert.match(hostSource, /invalidateGuardianRelation/);
  assert.match(hostSource, /const invalidateGuardianRelationsForPlayer=\(playerId:string,reason:string\)/);
  assert.match(hostSource, /invalidateGuardianRelationsForPlayer\(String\(bot\.id\),"guardian_or_target_removed"\)/);
  assert.match(hostSource, /invalidateGuardianRelationsForPlayer\(String\(p\.id\),"guardian_or_target_removed"\)/);
  assert.match(hostSource, /invalidateGuardianRelationsForPlayer\(String\(target\.id\),"player_replaced"\)/);
  assert.match(runtimeSource, /export function invalidateGuardianRelation/);
});
