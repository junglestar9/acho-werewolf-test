export function resolveHunterSkillSources(engineState, player) {
  const playerId = String(player?.id ?? "");
  const nativeState = engineState?.professionSkillState?.[playerId] || {};
  const hasNativeHunterSkill =
    player?.role === "hunter" &&
    nativeState.nativeSkillDisabled !== true &&
    nativeState.frozenUntilRoundEnd !== true;
  const hasCopiedHunterSkill =
    engineState?.fixedAwakeningRuntime?.copiedProfessionSkills?.[playerId]?.skill?.skillId === "hunter_shot";
  const stolenHunter = engineState?.effectCardRuntime?.stolenProfessionSkills?.[playerId];
  const hasStolenHunterSkill =
    stolenHunter?.status === "active" &&
    stolenHunter?.used !== true &&
    stolenHunter?.skill?.skillId === "hunter_shot";

  return {
    hasNativeHunterSkill,
    hasCopiedHunterSkill,
    hasStolenHunterSkill,
    useStolenHunterSkill:
      hasStolenHunterSkill && !hasNativeHunterSkill && !hasCopiedHunterSkill,
    hasAnyHunterSkill:
      hasNativeHunterSkill || hasCopiedHunterSkill || hasStolenHunterSkill,
  };
}

export function consumeStolenHunterSkill(engineState, playerId) {
  const stolenHunter = engineState?.effectCardRuntime?.stolenProfessionSkills?.[String(playerId)];
  if (
    stolenHunter?.status !== "active" ||
    stolenHunter?.used === true ||
    stolenHunter?.skill?.skillId !== "hunter_shot"
  ) return false;

  stolenHunter.used = true;
  stolenHunter.status = "consumed";
  stolenHunter.consumedAt = new Date().toISOString();
  return true;
}
