import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(resolve(here, "index.ts"), "utf8");

test("stolen witch skill exposes both save and poison actions", () => {
  assert.ok(source.includes('(stolenActive&&stolenRole==="witch")'));
  assert.ok(source.includes('const canWitchSave=activeTurn&&((role==="witch"&&!nativeProfessionSkillDisabled)||copiedRole==="witch"||(stolenActive&&stolenRole==="witch"))'));
  assert.ok(source.includes('const canWitchPoison=activeTurn&&((role==="witch"&&!nativeProfessionSkillDisabled)||copiedRole==="witch"||(stolenActive&&stolenRole==="witch"))'));
});

test("stolen witch skill can resolve the victim preview", () => {
  assert.ok(source.includes('if((role==="witch"||copiedRole==="witch"||(stolenActive&&stolenRole==="witch"))&&r.status==="in_game"&&r.phase==="night")'));
});
