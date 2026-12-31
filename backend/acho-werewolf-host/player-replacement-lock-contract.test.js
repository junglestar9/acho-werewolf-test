import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const host = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const ui = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");

test("player replacement is blocked by the server after game start", () => {
  assert.match(host, /action==="replace_player"[\s\S]{0,180}status!=="waiting"[\s\S]{0,160}replace_only_before_game/);
});

test("host UI only renders replace-player action while room is waiting", () => {
  assert.match(ui, /p\.status==='waiting'[\s\S]{0,180}data-replace-seat=/);
});
