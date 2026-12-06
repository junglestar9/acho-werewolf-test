import { FACTIONS } from "./faction-runtime.js";

const clone = (value) => structuredClone(value);
const findPlayer = (players, id) => players.find((p) => String(p.id) === String(id));
const alive = (p) => p && p.alive !== false && p.is_alive !== false;

/**
 * v102 card planners. These return state plans only; the caller must persist
 * room state, player rows, events, and card settlement in one SQL transaction.
 */

export function planRebellion({
  engineState,
  playerId,
  newFaction,
  hostOpened = false,
  professionSkillSnapshot,
}) {
  const next = clone(engineState);
  if (!hostOpened) return { status: "invalid", reason: "rebellion_not_opened_by_host", consumesCard: false };
  const player = findPlayer(next.players || [], playerId);
  if (!alive(player)) return { status: "invalid", reason: "player_not_alive", consumesCard: false };
  if (!newFaction) return { status: "awaiting_host_arbitration", reason: "new_faction_not_selected" };
  if (![FACTIONS.GOOD, FACTIONS.WOLF].includes(String(newFaction))) {
    return { status: "invalid", reason: "unsupported_target_faction", consumesCard: false };
  }

  // Faction labels are a closed server-side enum. Do not accept arbitrary
  // host/client strings as a faction, even when a host opened the control.
  const beforeFaction = player.faction ?? player.alignment ?? null;
  if (beforeFaction === null) {
    return { status: "awaiting_host_arbitration", reason: "current_faction_not_stored" };
  }
  if (![FACTIONS.GOOD, FACTIONS.WOLF].includes(String(beforeFaction))) {
    return { status: "awaiting_host_arbitration", reason: "current_faction_unrecognized" };
  }
  if (String(beforeFaction) === String(newFaction)) {
    return { status: "invalid", reason: "new_faction_must_differ", consumesCard: false };
  }

  const playerSkillState = next.professionSkillState?.[String(player.id)];
  if (!playerSkillState && !professionSkillSnapshot) {
    return { status: "awaiting_host_arbitration", reason: "profession_skill_source_not_mapped" };
  }

  player.faction = newFaction;
  player.rebelled = true;
  player.privateState = { ...(player.privateState || {}), faction: newFaction, rebelled: true };
  if ("alignment" in player) player.alignment = newFaction;

  // Original profession skill is disabled, but the independently stolen skill
  // remains. Do not touch awakening usage or card inventory.
  next.professionSkillState = next.professionSkillState || {};
  next.professionSkillState[String(player.id)] = {
    ...(playerSkillState || professionSkillSnapshot || {}),
    nativeSkillDisabled: true,
    nativeSkillDisabledReason: "rebellion",
  };

  // A faction change must not reactivate, reset, or otherwise rewrite the
  // independently-held stolen skill. Its exact lifecycle state follows player.
  const stolen = next.effectCardRuntime?.stolenProfessionSkills?.[String(player.id)];

  return {
    status: "planned",
    cardName: "反水",
    engineState: next,
    playerRoleUpdates: [{
      player_id: String(player.id),
      private_state: { ...(player.privateState || {}), faction: newFaction, rebelled: true },
    }],
    event: {
      audience: "host",
      event_type: "effect_card_rebellion",
      payload: {
        playerId: String(player.id),
        previousFaction: beforeFaction,
        newFaction,
        originalProfessionSkillDisabled: true,
        stolenProfessionSkillPreserved: !!stolen,
        awakeningPreserved: true,
      },
    },
    recheckVictory: true,
    hostMustConfirmVictoryBeforeScreen: true,
    consumesCard: true,
  };
}

export function planStealProfessionSkill({
  engineState,
  thiefPlayerId,
  sourcePlayerId,
  sourceProfessionSkill,
  hostSettings = {},
}) {
  const next = clone(engineState);
  const thief = findPlayer(next.players || [], thiefPlayerId);
  const source = findPlayer(next.players || [], sourcePlayerId);
  if (!alive(thief) || !alive(source)) {
    return { status: "invalid", reason: "both_players_must_be_alive", consumesCard: false };
  }
  if (String(thief.id) === String(source.id)) {
    return { status: "invalid", reason: "cannot_steal_from_self", consumesCard: false };
  }
  if (["villager", "wolf"].includes(String(source.role))) {
    return { status: "planned", cardName: "移花接木", effect: "no_stealable_profession_skill", engineState: next, consumesCard: true };
  }

  const whitelist = hostSettings.stealableProfessions;
  if (!whitelist || typeof whitelist !== "object" ||
      !Object.prototype.hasOwnProperty.call(whitelist, String(source.role))) {
    return { status: "awaiting_host_arbitration", reason: "profession_steal_whitelist_not_configured" };
  }
  if (whitelist[String(source.role)] !== true) {
    return { status: "planned", cardName: "移花接木", effect: "profession_not_stealable", engineState: next, consumesCard: true };
  }
  if (!sourceProfessionSkill || sourceProfessionSkill.kind !== "profession_skill") {
    return { status: "awaiting_host_arbitration", reason: "profession_skill_snapshot_missing" };
  }

  next.effectCardRuntime = next.effectCardRuntime || {};
  next.effectCardRuntime.stolenProfessionSkills = next.effectCardRuntime.stolenProfessionSkills || {};
  if (next.effectCardRuntime.stolenProfessionSkills[String(thief.id)]) {
    return { status: "invalid", reason: "thief_already_has_stolen_profession_skill", consumesCard: false };
  }

  const existingSourceState = next.professionSkillState?.[String(source.id)] || {};
  if (existingSourceState.nativeSkillDisabled === true) {
    return { status: "invalid", reason: "source_native_profession_skill_disabled", consumesCard: false };
  }
  if (existingSourceState.frozenUntilRoundEnd === true) {
    return { status: "invalid", reason: "source_profession_skill_already_frozen", consumesCard: false };
  }
  next.professionSkillState = next.professionSkillState || {};
  next.professionSkillState[String(source.id)] = {
    ...existingSourceState,
    frozenUntilRoundEnd: true,
    frozenReason: "stolen_by_effect_card",
  };

  next.effectCardRuntime.stolenProfessionSkills[String(thief.id)] = {
    sourcePlayerId: String(source.id),
    sourceRole: String(source.role),
    skill: clone(sourceProfessionSkill),
    status: "active",
    usesPerMatch: 1,
    used: false,
    resourceState: clone(sourceProfessionSkill.initialResourceState ?? {}),
    invalidatedReason: null,
  };

  return {
    status: "planned",
    cardName: "移花接木",
    engineState: next,
    event: {
      audience: "host",
      event_type: "effect_card_profession_skill_stolen",
      payload: { thiefPlayerId: String(thief.id), sourcePlayerId: String(source.id), sourceRole: String(source.role) },
    },
    sourceSkillFrozenUntilRoundEnd: true,
    stolenSkillIndependentSource: true,
    consumesCard: true,
  };
}
