import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "index.ts"), "utf8");

test("Fragrance Snipe night resolution does not branch into Guardian interception arbitration", () => {
  assert.doesNotMatch(source, /buildFragranceSnipeArbitrationCase/);
  assert.doesNotMatch(source, /fragranceSnipeArbitrationPending/);
  assert.match(source, /const snipe=resolveFragranceSnipe/);
});

test("Ranger self-sacrifice does not trigger its own passive hunter retaliation", () => {
  assert.match(source, /const rangerSelfSacrifice=item\.reason==="寻香魅影游侠主动攻击，双方出局"/);
  assert.match(source, /if\(!rangerSelfSacrifice&&hasHunterSkill/);
});

test("Other eliminated hunter-skill holders remain eligible for passive retaliation", () => {
  assert.match(source, /resolveHunterSkillSources\(e,player\)\.hasAnyHunterSkill/);
  assert.match(source, /!rangerSelfSacrifice&&hasHunterSkill/);
});

test("A successful Ranger shot adds both participants to the shared night death settlement", () => {
  const snipeAt = source.indexOf("const snipe=resolveFragranceSnipe");
  const settledAt = source.indexOf("if(snipe.settled)", snipeAt);
  const holderDeathAt = source.indexOf('reason:"寻香魅影游侠主动攻击，双方出局"', settledAt);
  const targetDeathAt = source.indexOf('reason:"被寻香魅影游侠攻击带走"', settledAt);
  const normalSettlementAt = source.indexOf("for(const d of deaths)", targetDeathAt);
  assert.ok(snipeAt >= 0 && settledAt > snipeAt);
  assert.ok(holderDeathAt > settledAt);
  assert.ok(targetDeathAt > settledAt);
  assert.ok(normalSettlementAt > targetDeathAt, "both deaths must flow into the common elimination settlement");
});

test("A Ranger's own active-shot sacrifice is excluded, while another hunter remains queued", () => {
  const rangerExclusionAt = source.indexOf('const rangerSelfSacrifice=d.reason==="寻香魅影游侠主动攻击，双方出局"');
  const queueAt = source.indexOf("if(!rangerSelfSacrifice&&hasHunterSkill", rangerExclusionAt);
  assert.ok(rangerExclusionAt >= 0);
  assert.ok(queueAt > rangerExclusionAt);
  assert.match(source, /pendingHunters\.push\(p\.seat\)/);
});

test("Night settlement opens the passive hunter action window with preparation and turn deadlines", () => {
  assert.match(source, /if\(pendingHunters\.length\)\{phase="hunter";e\.resumePhase="day";e\.hunterIntroDeadline=Date\.now\(\)\+3000;e\.hunterTurnDeadline=Date\.now\(\)\+13000;\}/);
  assert.match(source, /pendingHunterSeat:pendingHunters\[0\]\|\|null/);
});

test("When the Ranger's active attack eliminates a Hunter target, that target keeps passive retaliation eligibility", () => {
  const rangerReason = 'reason:"寻香魅影游侠主动攻击，双方出局"';
  const targetReason = 'reason:"被寻香魅影游侠攻击带走"';
  const rangerAt = source.indexOf(rangerReason);
  const targetAt = source.indexOf(targetReason);
  const settlementAt = source.indexOf("for(const d of deaths)", targetAt);
  const skillCheckAt = source.indexOf("resolveHunterSkillSources(e,p).hasAnyHunterSkill", settlementAt);
  const rangerExclusionAt = source.indexOf('const rangerSelfSacrifice=d.reason==="寻香魅影游侠主动攻击，双方出局"', skillCheckAt);
  const queueAt = source.indexOf("if(!rangerSelfSacrifice&&hasHunterSkill", rangerExclusionAt);
  assert.ok(rangerAt >= 0 && targetAt > rangerAt);
  assert.ok(settlementAt > targetAt);
  assert.ok(skillCheckAt > settlementAt);
  assert.ok(rangerExclusionAt > skillCheckAt);
  assert.ok(queueAt > rangerExclusionAt);
  assert.match(source.slice(targetAt, settlementAt), /被寻香魅影游侠攻击带走/);
});

test("both Ranger and target eliminations are persisted and reflected in public and host player states", () => {
  const snipeAt = source.indexOf("const snipe=resolveFragranceSnipe");
  const targetDeathAt = source.indexOf('reason:"被寻香魅影游侠攻击带走"', snipeAt);
  const settlementAt = source.indexOf("for(const d of deaths)", targetDeathAt);
  const updatesAt = source.indexOf("updates.push(dbp)", settlementAt);
  const publicStateAt = source.indexOf("const publicState={...(r.public_state||{})", updatesAt);
  const hostStateAt = source.indexOf("const hostState={...(r.host_state||{})", publicStateAt);
  assert.ok(snipeAt >= 0 && targetDeathAt > snipeAt);
  assert.ok(settlementAt > targetDeathAt && updatesAt > settlementAt);
  assert.ok(publicStateAt > updatesAt && hostStateAt > publicStateAt);
  assert.match(source.slice(settlementAt, publicStateAt), /p\.alive=false/);
  assert.match(source.slice(settlementAt, publicStateAt), /updates\.push\(dbp\)/);
  assert.match(source.slice(publicStateAt, hostStateAt), /players\.map\(\(p:any\)=>\(\{id:p\.id,seat:p\.seat,name:p\.name,alive:alive\(p\),online:p\.online\}\)\)/);
  assert.match(source.slice(hostStateAt), /players:hostPlayers/);
  assert.match(source.slice(hostStateAt), /p_player_updates:updates/);
});

test("night resolution emits both eliminated players in the host night_resolved event", () => {
  const eventsAt = source.lastIndexOf("const events=[");
  const commitAt = source.indexOf("ww_commit_game_state", eventsAt);
  const eventBody = source.slice(eventsAt, commitAt);
  assert.match(eventBody, /deaths:deaths\.map\(d=>\(\{playerId:d\.id,reason:d\.reason\}\)\)/);
  assert.match(eventBody, /pendingHunterSeat:pendingHunters\[0\]\|\|null/);
});
