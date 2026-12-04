export const NO_STATE_CHANGE_CANDIDATE_ID = "no_state_change";

export function resolveArbitrationExecution(resolutionPayload) {
  if (resolutionPayload?.kind !== "candidate") {
    return { supported: false, reason: "custom_result_requires_manual_execution" };
  }
  const candidate = resolutionPayload.candidate;
  if (candidate?.id === NO_STATE_CHANGE_CANDIDATE_ID) {
    return { supported: true, type: "no_state_change" };
  }
  return { supported: false, reason: "candidate_execution_not_implemented" };
}
