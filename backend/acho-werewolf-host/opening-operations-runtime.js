/**
 * Shared 60-second pre-game operation window.
 *
 * This module only manages choices and timeout selection. It deliberately
 * does not execute card effects or mutate role/awakening game mechanics.
 */
export const OPENING_OPERATION_MS = 60_000;

export const OPENING_EFFECT_CARDS = Object.freeze([
  "换帅", "不信", "复活", "遗志", "反水",
  "视奸", "点石成渣", "移花接木", "神罚", "反弹",
]);

const clone = (value) => structuredClone(value);
const randomIndex = (length, random) => Math.min(length - 1, Math.max(0, Math.floor(random() * length)));

export function createOpeningOperationState({
  players,
  awakeningAssignments = [],
  startedAt = Date.now(),
  durationMs = OPENING_OPERATION_MS,
}) {
  if (!Array.isArray(players) || players.length < 1) throw new Error("opening_players_required");
  const ids = new Set(players.map((p) => String(p.id)));
  const assigned = new Map(awakeningAssignments.map((a) => [String(a.playerId), String(a.awakeningId)]));
  const tasks = [];

  for (const player of players) {
    const playerId = String(player.id);
    const awakeningId = assigned.get(playerId);
    if (!awakeningId) continue;
    if (awakeningId === "awakening_02") {
      tasks.push({
        id: `mirror:${playerId}`, playerId, kind: "mirror_target",
        status: "pending", choice: null, skipped: false,
        legalChoices: players.filter((p) => String(p.id) !== playerId).map((p) => String(p.id)),
      });
    } else if (awakeningId === "awakening_03") {
      tasks.push({
        id: `slash:${playerId}`, playerId, kind: "slash_card",
        status: "pending", choice: null, skipped: false,
        legalChoices: [...OPENING_EFFECT_CARDS],
      });
    } else if (awakeningId === "awakening_05") {
      tasks.push({
        id: `guardian:${playerId}`, playerId, kind: "guardian_target",
        status: "pending", choice: null, skipped: false,
        legalChoices: players.filter((p) => String(p.id) !== playerId).map((p) => String(p.id)),
      });
    } else if (awakeningId === "awakening_06") {
      tasks.push({
        id: `silence:${playerId}`, playerId, kind: "silence_activation",
        status: "pending", choice: null, skipped: false, legalChoices: ["activate"],
      });
    }
  }

  return {
    version: 1,
    status: "collecting",
    startedAt: Number(startedAt),
    deadline: Number(startedAt) + Number(durationMs),
    durationMs: Number(durationMs),
    playerIds: [...ids],
    tasks,
    resolvedAt: null,
    hostDecisionRequired: null,
  };
}

export function submitOpeningChoice(state, playerId, taskId, choice, now = Date.now()) {
  const next = clone(state);
  if (next.status !== "collecting") throw new Error("opening_operations_not_collecting");
  if (Number(now) >= Number(next.deadline)) throw new Error("opening_operations_expired");
  const task = next.tasks.find((x) => x.id === String(taskId) && x.playerId === String(playerId));
  if (!task) throw new Error("opening_operation_not_found");
  if (task.skipped) throw new Error("opening_operation_already_skipped");
  if (!task.legalChoices.includes(choice)) throw new Error("opening_choice_not_legal");
  if (task.kind === "guardian_target" && next.tasks.some((other) =>
    other.id !== task.id && other.kind === "guardian_target" && String(other.choice || "") === String(choice)
  )) throw new Error("guardian_target_already_assigned");
  task.choice = choice;
  task.skipped = false;
  task.status = "selected";
  task.updatedAt = Number(now);
  return next;
}

export function skipOpeningChoice(state, playerId, taskId, now = Date.now()) {
  const next = clone(state);
  if (next.status !== "collecting") throw new Error("opening_operations_not_collecting");
  if (Number(now) >= Number(next.deadline)) throw new Error("opening_operations_expired");
  const task = next.tasks.find((x) => x.id === String(taskId) && x.playerId === String(playerId));
  if (!task) throw new Error("opening_operation_not_found");
  task.choice = null;
  task.skipped = true;
  task.status = "skipped";
  task.updatedAt = Number(now);
  return next;
}

export function resolveOpeningChoices(state, { now = Date.now(), random = Math.random } = {}) {
  const next = clone(state);
  if (next.status === "resolved") return next;
  if (next.status !== "collecting") throw new Error("opening_operations_not_collecting");
  if (Number(now) < Number(next.deadline)) throw new Error("opening_operations_not_expired");

  const protectedTargets = new Set(
    next.tasks.filter((t) => t.kind === "guardian_target" && t.choice).map((t) => String(t.choice)),
  );
  for (const task of next.tasks) {
    if (task.status === "selected" && task.choice !== null) continue;
    let legal = [...task.legalChoices];
    if (task.kind === "guardian_target") {
      legal = legal.filter((id) => !protectedTargets.has(String(id)));
    }
    if (!legal.length) {
      next.status = "awaiting_host_decision";
      next.hostDecisionRequired = {
        taskId: task.id,
        playerId: task.playerId,
        kind: task.kind,
        reason: "no_legal_random_choice",
      };
      return next;
    }
    const choice = legal[randomIndex(legal.length, random)];
    task.choice = choice;
    task.status = "auto_selected";
    task.selectedBy = "timeout_random";
    if (task.kind === "guardian_target") protectedTargets.add(String(choice));
  }
  next.status = "resolved";
  next.resolvedAt = Number(now);
  return next;
}

export function publicOpeningOperation(task, players = []) {
  const byId = new Map(players.map((p) => [String(p.id), p]));
  const legalChoices = task.kind === "slash_card"
    ? [...task.legalChoices]
    : task.legalChoices.map((id) => {
      const p = byId.get(String(id));
      return p ? { id: String(p.id), seat: Number(p.seat), name: String(p.display_name || p.name || "") } : null;
    }).filter(Boolean);
  const selectedTarget=task.choice===null||task.choice===undefined?null:byId.get(String(task.choice));
  return {
    id: task.id,
    kind: task.kind,
    status: task.status,
    choice: task.choice,
    choiceLabel: task.kind==="slash_card"?String(task.choice||""):(task.kind==="silence_activation"&&task.choice==="activate"?"已启用":selectedTarget?String(selectedTarget.seat)+"号 · "+String(selectedTarget.display_name||selectedTarget.name||"玩家"):null),
    skipped: !!task.skipped,
    effectApplied: task.effectApplied===true,
    grantPending: task.grantPending===true&&!task.grantConfirmed,
    grantConfirmed: task.grantConfirmed===true,
    legalChoices,
  };
}
