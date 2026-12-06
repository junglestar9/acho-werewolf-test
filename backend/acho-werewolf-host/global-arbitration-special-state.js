const stable = (value) => {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
};
const same = (left, right) => JSON.stringify(stable(left ?? null)) === JSON.stringify(stable(right ?? null));

/**
 * Special-system state is not guaranteed to advance the room version.
 * Compare the authoritative card and awakening snapshots directly before
 * reusing a global ruling.
 */
export function validateGlobalArbitrationSpecialState(snapshotSpecial, freshSpecial) {
  const keys = ["match", "cards", "submissions", "cardLogs", "awakenings", "awakeningEvents"];
  for (const key of keys) {
    if (!same(snapshotSpecial?.[key] ?? (key === "match" ? null : []),
      freshSpecial?.[key] ?? (key === "match" ? null : []))) {
      return { valid: false, reason: "global_rule_special_system_state_changed", system: key };
    }
  }
  return { valid: true };
}
