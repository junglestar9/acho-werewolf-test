import test from "node:test";
import assert from "node:assert/strict";
import { validateCustomAwakeningUseRequest } from "./awakening-use-runtime.js";

const base = () => ({
  grant: { id:"grant-1", player_id:"player-1", match_id:"match-1", status:"active", remaining_uses:2,
    ability_snapshot:{ name:"测试能力", execution_mode:"player", allowed_roles:["seer"], allowed_factions:["good"], effect_type:"custom", effect_config:{} } },
  player: { id:"player-1", role:"seer", alive:true },
  match: { id:"match-1", status:"active" },
  requestId:"12345678-1234-4234-8234-123456789abc",
  currentFaction:"good",
});

test("eligible request is only an application, never an effect or use consumption", () => {
  const result = validateCustomAwakeningUseRequest(base());
  assert.equal(result.requiresHostReview, true);
  assert.equal(result.consumeUse, false);
  assert.equal(result.effectApplied, false);
  assert.equal(result.abilitySnapshot.name, "测试能力");
});

for (const [name, patch, code] of [
  ["rejects another player's grant", { player:{id:"player-2",role:"seer",alive:true} }, "awakening_not_owned_by_player"],
  ["rejects inactive grant", { grant:{...base().grant,status:"revoked"} }, "awakening_not_active"],
  ["rejects ended match", { match:{id:"match-1",status:"ended"} }, "awakening_match_not_active"],
  ["rejects disallowed faction", { currentFaction:"wolf" }, "awakening_faction_not_allowed"],
  ["rejects eliminated player", { player:{id:"player-1",role:"seer",alive:false} }, "player_eliminated"],
  ["rejects depleted uses", { grant:{...base().grant,remaining_uses:0} }, "awakening_uses_depleted"],
]) {
  test(name, () => {
    const input = {...base(), ...patch};
    assert.throws(() => validateCustomAwakeningUseRequest(input), {code});
  });
}

test("allows the original player to use awakening after profession identity changes", () => {
  const input = base();
  input.player.role = "wolf";
  const result = validateCustomAwakeningUseRequest(input);
  assert.equal(result.playerId, "player-1");
  assert.equal(result.requiresHostReview, true);
  assert.equal(result.effectApplied, false);
});

test("rejects missing or malformed idempotency request id", () => {
  assert.throws(() => validateCustomAwakeningUseRequest({...base(),requestId:"bad"}), {code:"invalid_awakening_request_id"});
});
