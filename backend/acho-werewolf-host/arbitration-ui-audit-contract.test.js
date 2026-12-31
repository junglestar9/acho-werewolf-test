import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../../crossborder-v1/index.html", import.meta.url), "utf8");

test("global ruling audit distinguishes a matched rule from a successful execution", () => {
  assert.match(html, /系统已尝试自动执行/);
  assert.match(html, /请以本条裁定状态及执行记录为准/);
  assert.doesNotMatch(html, /系统已复用该裁定/);
});
