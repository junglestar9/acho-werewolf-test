import test from "node:test";
import assert from "node:assert/strict";
import { inspectAwakeningEffect, prepareAwakeningEffectReview, AWAKENING_EFFECT_REGISTRY } from "./effect-registry.js";

test("unknown and user-authored effect types are never executable",()=>{
  for(const type of ["custom","javascript","sql","damage","anything"]) {
    const result=inspectAwakeningEffect(type);
    assert.equal(result.registered,false);
    assert.equal(result.executable,false);
    assert.equal(result.reason,"effect_type_not_registered");
    assert.throws(()=>prepareAwakeningEffectReview({effectType:type,abilitySnapshot:{},requestPayload:{}}),{code:"awakening_effect_type_not_registered"});
  }
});
test("manual resolution is registered for review only and cannot mutate game state",()=>{
  const result=inspectAwakeningEffect("manual_resolution");
  assert.equal(result.registered,true);
  assert.equal(result.executable,false);
  const prepared=prepareAwakeningEffectReview({effectType:"manual_resolution",abilitySnapshot:{name:"测试"},requestPayload:{target:"p2"}});
  assert.equal(prepared.outcome,"manual_resolution_required");
  assert.equal(prepared.effectApplied,false);
  assert.equal(prepared.usesConsumed,false);
});
test("registry is explicit and frozen",()=>{
  assert.deepEqual(Object.keys(AWAKENING_EFFECT_REGISTRY),["manual_resolution"]);
  assert.equal(Object.isFrozen(AWAKENING_EFFECT_REGISTRY),true);
});
