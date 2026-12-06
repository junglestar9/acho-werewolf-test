import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");

test("host state polling authenticates with the dedicated host session token", () => {
  assert.match(html, /api\('state',\{mode:'host',roomCode:s\.code,hostToken:\(s\.hostSession\|\|s\.host\)\}\)/);
});

test("new host sessions are persisted separately from the legacy host action token", () => {
  assert.match(html, /hostSession=d\.hostSessionToken/);
  assert.match(html, /hostSession:s\.hostSession\|\|''/);
  assert.match(html, /deviceId:s\.deviceId\|\|''/);
});

test("legacy saved host sessions are reclaimed before host polling resumes", () => {
  assert.match(html, /room\('claim_host',\{roomCode:s\.code,recoveryToken:s\.host,deviceId\}\)/);
});

test("manual host recovery claims a session before reading host state", () => {
  assert.match(html, /functions\/v1\/acho-werewolf-room/);
  assert.match(html, /action:'claim_host',roomCode:code,recoveryToken:token,deviceId:deviceId/);
  assert.match(html, /hostToken:claimed\.hostSessionToken/);
  assert.match(html, /hostSession:claimed\.hostSessionToken/);
  assert.match(html, /acho_ww_host_device_v1/);
});

test("host session heartbeat refreshes the five-minute lease every 60 seconds", () => {
  assert.match(html, /room\('heartbeat_host',\{roomCode:s\.code,hostSessionToken:s\.hostSession\}\)/);
  assert.match(html, /hostHeartbeatTimer=setInterval\(sendHostHeartbeat,60000\)/);
});

test("host heartbeat is refreshed immediately when the tab resumes or reconnects", () => {
  assert.match(html, /document\.addEventListener\('visibilitychange',\(\)=>\{if\(document\.visibilityState==='visible'\)\{sendHostHeartbeat\(\);refresh\(\)\}\}\)/);
  assert.match(html, /window\.addEventListener\('focus',\(\)=>\{sendHostHeartbeat\(\);refresh\(\)\}\)/);
  assert.match(html, /window\.addEventListener\('online',\(\)=>\{sendHostHeartbeat\(\);refresh\(\)\}\)/);
});

test("main host refresh uses the claimed host session token", () => {
  assert.match(html, /let d=initialHostState\|\|await api\('state',\{mode:'host',roomCode:s\.code,hostToken:\(s\.hostSession\|\|s\.host\)\}\)/);
});

test("all host state reads prefer the active host session token", () => {
  assert.doesNotMatch(html, /api\(['"]state['"],\{mode:['"]host['"],roomCode:s\.code,hostToken:s\.host\}\)/);
  assert.match(html, /api\('state',\{mode:'host',roomCode:s\.code,hostToken:\(s\.hostSession\|\|s\.host\)\}\)/);
});
