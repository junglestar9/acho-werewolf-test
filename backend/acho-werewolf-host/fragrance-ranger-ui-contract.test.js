import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source=readFileSync(new URL("./../../crossborder-v1/index.html",import.meta.url),"utf8");

test("eliminated Fragrance Ranger UI reports passive retaliation rather than only saying the player cannot act",()=>{
  assert.match(source,/entry\.branch==="游侠"\?"玩家已出局 · 被动反击待结算"/);
  assert.match(source,/engine\.activeRole==='hunter'&&actor\?\.alive===false\?'游侠行动阶段：持有人已出局，被动反击待结算'/);
});
