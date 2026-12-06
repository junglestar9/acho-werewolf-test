import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source=readFileSync(new URL("./../../crossborder-v1/index.html",import.meta.url),"utf8");

test("eliminated Fragrance Ranger UI reports passive retaliation rather than only saying the player cannot act",()=>{
  assert.match(source,/entry\.branch==="游侠"\?"玩家已出局 · 被动反击待结算"/);
  assert.match(source,/engine\.activeRole==='hunter'&&actor\?\.alive===false\?'游侠行动阶段：持有人已出局，被动反击待结算'/);
});

test("night flow defaults to automatic progression and retains host manual advance as fallback",()=>{
  assert.match(source,/engine\.nightMode!=='manual'&&p\.phase==='night'/);
  assert.match(source,/else if\(active==='hunter'\)[\s\S]*?rangerState\.snipeSubmitted===true/);
  assert.match(source,/activeDeadline=Number\(engine\.roleTurnDeadline\|\|engine\.roleDeadline\|\|0\),timedOut=!!active&&activeDeadline>0&&activeDeadline<=now/);
  assert.match(source,/<button id="next" type="button">切换下一夜间职业<\/button>/);
  assert.match(source,/夜晚默认自动推进；主持人也可强制结算/);
});
