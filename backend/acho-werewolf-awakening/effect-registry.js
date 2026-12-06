/**
 * Explicit allowlist for custom awakening effect handlers.
 *
 * A handler must be deliberately registered here before any effect may run.
 * The initial registry intentionally contains no mutating gameplay effects.
 * Unknown/user-authored effect_type values are always blocked.
 */
export const AWAKENING_EFFECT_REGISTRY = Object.freeze({
  manual_resolution: Object.freeze({
    id: "manual_resolution",
    label: "需要主持人按规则裁定",
    execution: "review_only",
    resolve: ({ abilitySnapshot, requestPayload }) => Object.freeze({
      supported: true,
      executable: false,
      outcome: "manual_resolution_required",
      abilityName: String(abilitySnapshot?.name || ""),
      requestPayload: structuredClone(requestPayload || {}),
      effectApplied: false,
      usesConsumed: false,
    }),
  }),
});

export function inspectAwakeningEffect(effectType) {
  const key=String(effectType || "custom").trim();
  const handler=AWAKENING_EFFECT_REGISTRY[key];
  if(!handler) return Object.freeze({
    effectType:key,
    registered:false,
    supported:false,
    executable:false,
    reason:"effect_type_not_registered",
  });
  return Object.freeze({
    effectType:key,
    registered:true,
    supported:true,
    executable:handler.execution==="automatic",
    mode:handler.execution,
    label:handler.label,
  });
}

export function prepareAwakeningEffectReview({ effectType, abilitySnapshot, requestPayload }) {
  const capability=inspectAwakeningEffect(effectType);
  if(!capability.registered) {
    const error=new Error("awakening_effect_type_not_registered");
    error.code="awakening_effect_type_not_registered";
    throw error;
  }
  const handler=AWAKENING_EFFECT_REGISTRY[capability.effectType];
  return handler.resolve({abilitySnapshot:structuredClone(abilitySnapshot||{}),requestPayload:structuredClone(requestPayload||{})});
}
