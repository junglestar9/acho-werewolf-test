import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");

test("screen refuses a mixed room-version and player-roster snapshot", () => {
  const start = source.indexOf('if(mode==="screen")');
  const end = source.indexOf('if(mode==="host")', start);
  const branch = source.slice(start, end);
  assert.match(branch, /select\("version"\)/);
  assert.match(branch, /Number\(screenVersion\.version\)!==Number\(r\.version\)/);
  assert.match(branch, /state_conflict_retry/);
  assert.ok(branch.indexOf("screenVersion") < branch.indexOf("return out({ok:true,mode,version:r.version"));
});

test("host refuses a mixed room-version and host roster snapshot", () => {
  const start = source.indexOf('if(mode==="host")');
  const end = source.indexOf('const token=String(b.playerToken', start);
  const branch = source.slice(start, end);
  assert.match(branch, /select\("version"\)/);
  assert.match(branch, /Number\(hostVersion\.version\)!==Number\(r\.version\)/);
  assert.match(branch, /state_conflict_retry/);
  assert.ok(branch.indexOf("hostVersion") < branch.indexOf("return out({ok:true,mode,version:r.version"));
});

test("player state already revalidates its token and room version before responding", () => {
  const start = source.indexOf("Revalidate the player credential and room version");
  const end = source.indexOf("const {data:activeAwakeningMatch", start);
  const block = source.slice(start, end);
  assert.match(block, /eq\("token_hash",th\)/);
  assert.match(block, /Number\(currentRoom\.version\)!==Number\(r\.version\)/);
});
