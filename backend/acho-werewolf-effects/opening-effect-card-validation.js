/**
 * v102 opening-window rule validation for four independent effect cards.
 * Validation only: it never mutates identities, factions, skills or card state.
 * Actual mutations must be committed atomically by the host state transaction.
 */
const OPENING_CARDS = new Set(["换帅", "反水", "点石成渣", "移花接木"]);
const PROFESSION_ROLES = new Set(["seer", "witch", "hunter"]);
const text = (v) => String(v ?? "").trim();

export function validateOpeningEffectCard({ cardName, actorId, payload = {}, room, players, hostSettings = {} }) {
  if (!OPENING_CARDS.has(cardName)) return { status: "unsupported_card" };
  if (!room || !Array.isArray(players)) return { status: "invalid_context" };
  if (room.status !== "waiting" || room.gameStarted === true) {
    return { status: "invalid", reason: "opening_window_closed", consumesCard: false };
  }

  const actor = players.find((p) => String(p.id) === String(actorId));
  if (!actor) return { status: "invalid", reason: "actor_not_found", consumesCard: false };

  if (cardName === "反水") {
    if (hostSettings.反水开放 !== true) {
      return { status: "invalid", reason: "host_has_not_opened_rebellion", consumesCard: false };
    }
    return {
      status: "validated",
      effect: "change_actor_faction",
      actorId: String(actor.id),
      preserveAwakening: true,
      preserveAwakeningUseCount: true,
      preserveStolenProfessionSkill: true,
      recheckVictoryAfterFactionChange: true,
    };
  }

  if (cardName === "换帅") {
    const aId = text(payload.playerAId);
    const bId = text(payload.playerBId);
    if (!aId || !bId || aId === bId) {
      return { status: "awaiting_host_arbitration", reason: "swap_targets_not_fully_specified", consumesCard: false };
    }
    const a = players.find((p) => String(p.id) === aId);
    const b = players.find((p) => String(p.id) === bId);
    if (!a || !b) return { status: "invalid", reason: "swap_target_not_found", consumesCard: false };
    return {
      status: "validated",
      effect: "swap_profession_identity_only",
      playerAId: aId,
      playerBId: bId,
      swapFactionWithIdentity: true,
      preserveAwakening: true,
      preserveEffectCards: true,
      preservePersonalData: true,
      preserveStolenProfessionSkillsWithThief: true,
    };
  }

  const targetId = text(payload.targetPlayerId);
  const target = players.find((p) => String(p.id) === targetId);
  if (!target) return { status: "invalid", reason: "target_not_found", consumesCard: false };
  if (target.is_alive === false || target.alive === false) {
    return { status: "invalid", reason: "target_not_alive", consumesCard: false };
  }

  if (cardName === "点石成渣") {
    const role = text(target.role);
    if (role === "villager" || role === "平民") {
      return {
        status: "validated",
        effect: "no_effect",
        exception: "villager_target_still_consumes_card",
        consumesCard: true,
      };
    }
    if (!PROFESSION_ROLES.has(role)) {
      return { status: "awaiting_host_arbitration", reason: "target_profession_classification_unclear", consumesCard: false };
    }
    return {
      status: "validated",
      effect: "convert_profession_to_villager",
      targetId,
      permanentlyDisableProfessionSkill: true,
      permanentlyDisableAwakening: true,
      preserveVillagerIdentityAfterRevival: true,
    };
  }

  if (cardName === "移花接木") {
    const role = text(target.role);
    if (role === "villager" || role === "平民" || role === "wolf" || role === "夜枭") {
      return { status: "validated", effect: "no_stealable_profession_skill", consumesCard: true };
    }
    if (!role) return { status: "awaiting_host_arbitration", reason: "target_profession_missing", consumesCard: false };
    if (hostSettings.stealableProfessions && hostSettings.stealableProfessions[role] === false) {
      return { status: "validated", effect: "profession_not_stealable", consumesCard: true };
    }
    const stealableProfessions = hostSettings.stealableProfessions;
    if (!stealableProfessions || typeof stealableProfessions !== "object" ||
        !Object.prototype.hasOwnProperty.call(stealableProfessions, role)) {
      return { status: "awaiting_host_arbitration", reason: "profession_steal_permission_not_configured", consumesCard: false };
    }
    return {
      status: "validated",
      effect: "steal_profession_skill",
      targetId,
      skillUseLimitPerGame: 1,
      separateUsageResource: true,
      freezeOriginalOwnersMatchingSkillUntilRoundEnd: true,
      preserveStolenSkillOnRebellion: true,
      preserveStolenSkillWithThiefOnSwap: true,
    };
  }
}
