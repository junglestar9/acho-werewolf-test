import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const playerApi = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const playerPage = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");

test("opening host-decision detail is exposed only to the affected player", () => {
  assert.match(playerApi, /opening\.hostDecisionRequired&&String\(opening\.hostDecisionRequired\.playerId\)===String\(actor\.id\)/);
  assert.match(playerApi, /hostDecisionRequired:decision/);
});

test("player opening results distinguish the blocked task from already selected tasks", () => {
  assert.match(playerPage, /String\(hostDecision\.taskId\)===String\(task\.id\)/);
  assert.match(playerPage, /需要主持人裁定（没有可用的合法随机选项）/);
  assert.match(playerPage, /已记录选择，等待主持人完成裁定后结算/);
  assert.match(playerPage, /系统已按合法选项选定，等待主持人完成裁定后结算/);
});

test("pending host arbitration never labels unresolved choices as executed", () => {
  const start = playerPage.indexOf("const resultStatus=isDecisionTask");
  const end = playerPage.indexOf("const choiceLabel=", start);
  assert.notEqual(start, -1);
  const statusExpression = playerPage.slice(start, end);
  assert.doesNotMatch(statusExpression, /reviewPending\?"等待主持人裁定"/);
});
