import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, "../../../crossborder-v1/index.html"), "utf8");

test("Fragrance Ranger active target list excludes eliminated players and self", () => {
  assert.match(html, /__achoPlayerPublicPlayers\|\|\[\]\)\.filter\(x=>x\.alive!==false&&x\.is_alive!==false&&String\(x\.id\)!==String\(d\.me\.id\)\)/);
});

test("Hunter passive retaliation target list excludes eliminated players", () => {
  assert.match(html, /targets=\(p\.players\|\|\[\]\)\.filter\(x=>x\.alive!==false&&x\.is_alive!==false/);
});

test("active target UI does not promise reselection after target elimination", () => {
  assert.doesNotMatch(html, /若目标在结算前出局，系统会开放重新选择/);
});
