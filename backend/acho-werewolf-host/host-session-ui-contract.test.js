import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");

test("host state polling authenticates with the dedicated host session token", () => {
  assert.match(html, /api\('state',\{mode:'host',roomCode:s\.code,hostToken:\(s\.hostSession\|\|s\.host\)\}\)/);
});

test("new host sessions are persisted separately from the legacy host action token", () => {
  assert.match(html, /hostSession=d\\.hostSessionToken/);
  assert.match(html, /hostSession:s\.hostSession\|\|''/);
  assert.match(html, /deviceId:s\.deviceId\|\|''/);
});

test("legacy saved host sessions are reclaimed before host polling resumes", () => {
  assert.match(html, /room\('claim_host',\{roomCode:s\.code,recoveryToken:s\.host,deviceId\}\)/);
});
