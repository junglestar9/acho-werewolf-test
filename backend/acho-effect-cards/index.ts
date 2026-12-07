import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const hash = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((v) => v.toString(16).padStart(2, "0")).join("");
};
const eq = (a: string, b: string) =>
  a.length === b.length && [...a].reduce((n, c, i) => n | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;

async function authenticateHost(roomId: string, credential: string, legacyHash: string) {
  const suppliedHash = await hash(credential);
  const { data: session, error } = await db.from("ww_host_sessions")
    .select("id,slot").eq("room_id", roomId).eq("session_token_hash", suppliedHash)
    .is("released_at", null).maybeSingle();
  if (error) throw error;
  if (session) {
    const { data: touched, error: touchError } = await db.from("ww_host_sessions")
      .update({ last_seen_at: new Date().toISOString() }).eq("id", session.id)
      .is("released_at", null).select("id").maybeSingle();
    if (touchError) throw touchError;
    if (touched) return true;
  }
  const { count, error: countError } = await db.from("ww_host_sessions")
    .select("id", { count: "exact", head: true }).eq("room_id", roomId);
  if (countError) throw countError;
  if ((count || 0) > 0) return false;
  return eq(suppliedHash, legacyHash);
}

function cleanCard(input: any) {
  const card_code = String(input?.card_code || "").trim().toUpperCase();
  const name = String(input?.name || "").trim();
  const image_url = String(input?.image_url || "").trim() || null;
  const effect_text = String(input?.effect_text || "").trim();
  const usage_condition = String(input?.usage_condition || "").trim();
  const usage_limit = Number(input?.usage_limit ?? 1);
  const allow_duplicate = input?.allow_duplicate === true;
  const enabled = input?.enabled !== false;
  const sort_order = Number(input?.sort_order ?? 0);
  if (!/^[A-Z0-9_-]{1,24}$/.test(card_code)) throw new Error("invalid_card_code");
  if (!name || [...name].length > 40) throw new Error("invalid_card_name");
  if ([...effect_text].length > 2000 || [...usage_condition].length > 500) throw new Error("card_text_too_long");
  if (image_url && (!/^https:\/\//i.test(image_url) || image_url.length > 1000)) throw new Error("invalid_image_url");
  if (!Number.isInteger(usage_limit) || usage_limit < 1 || usage_limit > 99) throw new Error("invalid_usage_limit");
  if (!Number.isInteger(sort_order) || Math.abs(sort_order) > 100000) throw new Error("invalid_sort_order");
  return { card_code, name, image_url, effect_text, usage_condition, usage_limit, allow_duplicate, enabled, sort_order, updated_at: new Date().toISOString() };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "method_not_allowed" }, 405);
  try {
    const body = await req.json();
    const roomCode = String(body.roomCode || "").trim();
    const hostToken = String(body.hostToken || "");
    const action = String(body.action || "");
    if (!/^\d{6}$/.test(roomCode) || !hostToken) return out({ error: "missing_credentials" }, 400);
    const { data: room, error: roomError } = await db.from("ww_rooms")
      .select("id,host_token_hash,expires_at").eq("room_code", roomCode).maybeSingle();
    if (roomError) throw roomError;
    if (!room || new Date(room.expires_at).getTime() <= Date.now()) return out({ error: "room_not_found_or_expired" }, 404);
    if (!await authenticateHost(room.id, hostToken, String(room.host_token_hash || ""))) return out({ error: "invalid_host_token" }, 403);

    if (action === "get_trigger_rule") {
      const cardId = String(body.cardId || "");
      const triggerKey = String(body.triggerKey || "").trim();
      if (!/^[0-9a-f-]{36}$/i.test(cardId) || !triggerKey || triggerKey.length > 160) {
        return out({ error: "invalid_trigger_rule_key" }, 400);
      }
      const { data, error } = await db.from("acho_effect_card_trigger_rules")
        .select("id,effect_card_id,trigger_key,trigger_label,allow_effect,decided_at")
        .eq("effect_card_id", cardId).eq("trigger_key", triggerKey).maybeSingle();
      if (error) throw error;
      return out({ ok: true, rule: data || null, requiresHostDecision: !data });
    }
    if (action === "create_trigger_rule") {
      const cardId = String(body.cardId || "");
      const triggerKey = String(body.triggerKey || "").trim();
      const triggerLabel = String(body.triggerLabel || "").trim();
      if (!/^[0-9a-f-]{36}$/i.test(cardId) || !triggerKey || triggerKey.length > 160 || triggerLabel.length > 500 || typeof body.allowEffect !== "boolean") {
        return out({ error: "invalid_trigger_rule" }, 400);
      }
      const { data: card, error: cardError } = await db.from("acho_effect_cards")
        .select("id").eq("id", cardId).maybeSingle();
      if (cardError) throw cardError;
      if (!card) return out({ error: "card_not_found" }, 404);
      const { data: inserted, error: insertError } = await db.from("acho_effect_card_trigger_rules")
        .insert({ effect_card_id: cardId, trigger_key: triggerKey, trigger_label: triggerLabel, allow_effect: body.allowEffect })
        .select("id,effect_card_id,trigger_key,trigger_label,allow_effect,decided_at").single();
      if (!insertError) return out({ ok: true, rule: inserted, created: true });
      if (insertError.code === "23505") {
        const { data: existing, error: existingError } = await db.from("acho_effect_card_trigger_rules")
          .select("id,effect_card_id,trigger_key,trigger_label,allow_effect,decided_at")
          .eq("effect_card_id", cardId).eq("trigger_key", triggerKey).single();
        if (existingError) throw existingError;
        return out({ ok: true, rule: existing, created: false });
      }
      throw insertError;
    }
    if (action === "list") {
      const { data, error } = await db.from("acho_effect_cards").select("*").order("sort_order").order("created_at");
      if (error) throw error;
      return out({ ok: true, cards: data || [] });
    }
    if (action === "create") {
      const card = cleanCard(body.card);
      const { data, error } = await db.from("acho_effect_cards").insert(card).select("*").single();
      if (error) {
        if (error.code === "23505") return out({ error: "card_code_exists" }, 409);
        throw error;
      }
      return out({ ok: true, card: data });
    }
    if (action === "update") {
      const id = String(body.id || "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return out({ error: "invalid_card_id" }, 400);
      const card = cleanCard(body.card);
      const { data, error } = await db.from("acho_effect_cards").update(card).eq("id", id).select("*").maybeSingle();
      if (error) {
        if (error.code === "23505") return out({ error: "card_code_exists" }, 409);
        throw error;
      }
      if (!data) return out({ error: "card_not_found" }, 404);
      return out({ ok: true, card: data });
    }
    if (action === "delete") {
      const id = String(body.id || "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return out({ error: "invalid_card_id" }, 400);
      const { data, error } = await db.from("acho_effect_cards").delete().eq("id", id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) return out({ error: "card_not_found" }, 404);
      return out({ ok: true, deleted: true });
    }
    return out({ error: "unsupported_action" }, 400);
  } catch (error) {
    return out({ error: error instanceof Error ? error.message : "internal_error" }, 400);
  }
});
