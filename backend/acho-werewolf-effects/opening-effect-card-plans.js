function syncFragranceBranch(runtime, playerId, role) {
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(playerId)];
  if (!entry || entry.awakeningId !== "awakening_01" || entry.disabled) return next;
  const branch = ({ seer: "言灵师", witch: "掌药者", hunter: "游侠" })[String(role)] || null;
  entry.branch = branch;
  entry.status = branch ? "active" : "dormant";
  return next;
}
function permanentlyDisableAwakening(runtime, playerId, reason = "point_stone") {
  const next = clone(runtime);
  const entry = next.byPlayer?.[String(playerId)];
  if (!entry) return next;
  entry.disabled = true;
  entry.disabledReason = reason;
  entry.status = "disabled";
  entry.branch = null;
  return next;
}

/**
 * Build pure, reviewable state plans for v102 opening identity cards.
 * This module never writes to Supabase. The caller must commit the returned
 * engine state, player role updates, event records and card consumption in one
 * database transaction.
 */
const clone = (value) => structuredClone(value);
const findPlayer = (players, id) => players.find((p) => String(p.id) === String(id));
const alive = (p) => p && p.alive !== false && p.is_alive !== false;

export function planSwapProfessionIdentity({ engineState, playerAId, playerBId }) {
  const next = clone(engineState);
  if (!Array.isArray(next.players)) return { status: "awaiting_host_arbitration", reason: "engine_players_missing" };
  if (!playerAId || !playerBId || String(playerAId) === String(playerBId)) {
    return { status: "invalid", reason: "two_distinct_players_required", consumesCard: false };
  }
  const a = findPlayer(next.players, playerAId);
  const b = findPlayer(next.players, playerBId);
  if (!alive(a) || !alive(b)) {
    return { status: "invalid", reason: "both_swap_players_must_be_alive", consumesCard: false };
  }
  const roleA = a.role;
  const roleB = b.role;
  if (!roleA || !roleB) return { status: "awaiting_host_arbitration", reason: "identity_not_assigned" };

  a.role = roleB;
  b.role = roleA;

  if (next.fixedAwakeningRuntime) {
    next.fixedAwakeningRuntime = syncFragranceBranch(next.fixedAwakeningRuntime, a.id, roleB);
    next.fixedAwakeningRuntime = syncFragranceBranch(next.fixedAwakeningRuntime, b.id, roleA);
  }

  return {
    status: "planned",
    cardName: "换帅",
    engineState: next,
    playerRoleUpdates: [
      { player_id: String(a.id), role: roleB },
      { player_id: String(b.id), role: roleA },
    ],
    event: {
      audience: "host",
      event_type: "effect_card_identity_swapped",
      payload: { playerAId: String(a.id), playerBId: String(b.id), roleA: roleA, roleB: roleB },
    },
    recheckVictory: true,
    consumesCard: true,
  };
}

export function planPointStoneToVillager({ engineState, targetPlayerId }) {
  const next = clone(engineState);
  if (!Array.isArray(next.players)) return { status: "awaiting_host_arbitration", reason: "engine_players_missing" };
  const target = findPlayer(next.players, targetPlayerId);
  if (!alive(target)) return { status: "invalid", reason: "target_not_alive", consumesCard: false };
  if (target.role === "villager") {
    return { status: "planned", cardName: "点石成渣", effect: "no_effect", consumesCard: true };
  }
  if (!["seer", "witch", "hunter"].includes(String(target.role))) {
    return { status: "awaiting_host_arbitration", reason: "target_role_not_classified_as_profession", consumesCard: false };
  }

  const oldRole = target.role;
  const oldFaction = target.faction ?? target.alignment ?? target.privateState?.faction ?? null;
  target.role = "villager";
  // 第100轮已确认：点石成渣后的平民归入好人阵营。
  target.faction = "good";
  target.privateState = { ...(target.privateState || {}), faction: "good" };
  if ("alignment" in target) target.alignment = "good";
  // The original profession skill must be permanently disabled separately
  // from the role label; preserve all existing usage/resource bookkeeping.
  next.professionSkillState = next.professionSkillState || {};
  const priorProfessionSkillState = next.professionSkillState[String(target.id)] || {};
  next.professionSkillState[String(target.id)] = {
    ...priorProfessionSkillState,
    nativeSkillDisabled: true,
    nativeSkillDisabledReason: "point_stone",
  };
  if (next.fixedAwakeningRuntime) {
    next.fixedAwakeningRuntime = permanentlyDisableAwakening(
      next.fixedAwakeningRuntime, target.id, "point_stone",
    );
  }

  // 万镜复制技能属于复制者的独立技能来源。点石成渣只使目标
  // 当前职业技能与觉醒失效，不清除其已复制的技能记录。
  return {
    status: "planned",
    cardName: "点石成渣",
    engineState: next,
    playerRoleUpdates: [{
      player_id: String(target.id),
      role: "villager",
      private_state: { faction: "good" },
    }],
    event: {
      audience: "host",
      event_type: "effect_card_point_stone",
      payload: { targetPlayerId: String(target.id), previousRole: oldRole, newRole: "villager", previousFaction: oldFaction, newFaction: "good" },
    },
    permanentlyDisableProfessionSkill: true,
    permanentlyDisableAwakening: true,
    recheckVictory: true,
    consumesCard: true,
  };
}
