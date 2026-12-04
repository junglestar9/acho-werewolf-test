import { swapProfessionIdentities } from "./identity-swap-runtime.js";

export const NO_STATE_CHANGE_CANDIDATE_ID = "no_state_change";
export const SWAP_ROLES_CANDIDATE_ID = "swap_roles";

export function resolveArbitrationExecution(resolutionPayload, eventSnapshot = null) {
  if (resolutionPayload?.kind !== "candidate") {
    return { supported: false, reason: "custom_result_requires_manual_execution" };
  }
  const candidate = resolutionPayload.candidate;
  if (candidate?.id === NO_STATE_CHANGE_CANDIDATE_ID) {
    return { supported: true, type: "no_state_change" };
  }
  if (candidate?.id === SWAP_ROLES_CANDIDATE_ID) {
    const room = eventSnapshot?.room;
    const involved = eventSnapshot?.event?.involvedPlayerIds;
    const players = eventSnapshot?.players;
    if (room?.status !== "waiting") {
      return { supported: false, reason: "swap_roles_window_closed" };
    }
    if (!Array.isArray(involved) || involved.length !== 2 || new Set(involved.map(String)).size !== 2) {
      return { supported: false, reason: "swap_roles_requires_exactly_two_players" };
    }
    if (!Array.isArray(players)) {
      return { supported: false, reason: "swap_roles_snapshot_missing_players" };
    }
    try {
      const swapped = swapProfessionIdentities(players, involved[0], involved[1], eventSnapshot.engineState?.fixedAwakeningRuntime ?? null);
      return {
        supported: true,
        type: "swap_roles",
        players: swapped.players,
        awakeningRuntime: swapped.awakeningRuntime,
        swapped: swapped.swapped,
      };
    } catch (error) {
      return { supported: false, reason: error?.message || "swap_roles_invalid" };
    }
  }
  return { supported: false, reason: "candidate_execution_not_implemented" };
}
