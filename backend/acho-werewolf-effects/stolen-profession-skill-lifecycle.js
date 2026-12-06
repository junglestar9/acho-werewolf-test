const clone = (value) => structuredClone(value);

/**
 * Lifecycle helpers for the separately sourced 移花接木 skill.
 * Rebellion and 换帅 are explicit preservation exceptions in v102.
 * 遗志 sacrifice is an immediate permanent invalidation.
 */
export function transitionStolenProfessionSkill({
  engineState,
  playerId,
  transition,
}) {
  const next = clone(engineState);
  const skills = next.effectCardRuntime?.stolenProfessionSkills;
  const entry = skills?.[String(playerId)];
  if (!entry || entry.status !== "active") {
    return { status: "unchanged", engineState: next };
  }

  if (transition === "反水" || transition === "换帅") {
    return {
      status: "preserved",
      engineState: next,
      reason: transition === "反水" ? "rebellion_exception" : "identity_swap_exception",
    };
  }

  if (transition === "遗志牺牲" || transition === "牺牲" || transition === "出局" || transition === "其他身份或阵营变化") {
    entry.status = "invalid";
    entry.invalidatedReason = transition;
    return { status: "invalidated", engineState: next, reason: transition };
  }

  return {
    status: "awaiting_host_arbitration",
    engineState: next,
    reason: "unrecognized_stolen_skill_transition",
  };
}

export function releaseProfessionSkillFreezeAtRoundEnd({ engineState, sourcePlayerId }) {
  const next = clone(engineState);
  const state = next.professionSkillState?.[String(sourcePlayerId)];
  if (!state || state.frozenUntilRoundEnd !== true) {
    return { status: "unchanged", engineState: next };
  }
  state.frozenUntilRoundEnd = false;
  state.frozenReason = null;
  return { status: "released", engineState: next };
}

export function consumeStolenProfessionSkill({ engineState, thiefPlayerId }) {
  const next = clone(engineState);
  const entry = next.effectCardRuntime?.stolenProfessionSkills?.[String(thiefPlayerId)];
  if (!entry || entry.status !== "active" || entry.used === true) {
    return { status: "invalid", reason: "stolen_profession_skill_unavailable", engineState: next };
  }
  entry.used = true;
  entry.status = "consumed";
  return { status: "consumed", engineState: next, skill: clone(entry.skill), resourceState: clone(entry.resourceState ?? {}) };
}
