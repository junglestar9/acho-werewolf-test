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
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
const sha256 = async (value: string) => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((v) => v.toString(16).padStart(2, "0")).join("");
};
const cleanText = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

async function requireHost(roomCodeValue: unknown, hostTokenValue: unknown) {
  const roomCode = cleanText(roomCodeValue, 6);
  const hostToken = cleanText(hostTokenValue, 512);
  if (!/^\d{6}$/.test(roomCode) || !hostToken) return false;
  const { data: room, error: roomError } = await db
    .from("ww_rooms").select("id,host_token_hash,expires_at")
    .eq("room_code", roomCode).is("deleted_at", null).maybeSingle();
  if (roomError) throw roomError;
  if (!room || new Date(room.expires_at).getTime() <= Date.now()) return false;
  const tokenHash = await sha256(hostToken);
  const { data: session, error: sessionError } = await db.from("ww_host_sessions")
    .select("id,last_seen_at").eq("room_id", room.id)
    .eq("session_token_hash", tokenHash).is("released_at", null).maybeSingle();
  if (sessionError) throw sessionError;
  if (session) {
    const lastSeen = session.last_seen_at ? new Date(session.last_seen_at).getTime() : 0;
    if (!lastSeen || Date.now() - lastSeen >= 10000) {
      const { error } = await db.from("ww_host_sessions")
        .update({ last_seen_at: new Date().toISOString() }).eq("id", session.id).is("released_at", null);
      if (error) throw error;
    }
    return true;
  }
  const { count, error: countError } = await db.from("ww_host_sessions")
    .select("id", { count: "exact", head: true }).eq("room_id", room.id);
  if (countError) throw countError;
  if ((count || 0) > 0) return false;
  const expected = String(room.host_token_hash || "");
  if (tokenHash.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < tokenHash.length; i++) mismatch |= tokenHash.charCodeAt(i) ^ expected.charCodeAt(i);
  return mismatch === 0;
}

function validateSkill(input: Record<string, unknown>, partial = false) {
  const skill: Record<string, unknown> = {};
  if (!partial || "skill_code" in input) {
    const code = cleanText(input.skill_code, 24).toUpperCase();
    if (!/^AW-[0-9]{3}$/.test(code)) throw new Error("invalid_skill_code");
    skill.skill_code = code;
  }
  if (!partial || "name" in input) {
    const name = cleanText(input.name, 80);
    if (!name) throw new Error("invalid_skill_name");
    skill.name = name;
  }
  if (!partial || "description" in input) skill.description = cleanText(input.description, 2000);
  if (!partial || "image_url" in input) {
    const image = cleanText(input.image_url, 2048);
    if (image) {
      let parsed: URL;
      try { parsed = new URL(image); } catch { throw new Error("invalid_image_url"); }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("invalid_image_url");
    }
    skill.image_url = image || null;
  }
  if (!partial || "rules_json" in input) {
    const rules = input.rules_json ?? {};
    if (!rules || typeof rules !== "object" || Array.isArray(rules)) throw new Error("invalid_rules_json");
    if (JSON.stringify(rules).length > 30000) throw new Error("rules_json_too_large");
    skill.rules_json = rules;
  }
  if (!partial || "enabled" in input) {
    if (typeof input.enabled !== "boolean" && !(!partial && input.enabled === undefined)) throw new Error("invalid_enabled");
    skill.enabled = input.enabled ?? true;
  }
  if (!partial || "sort_order" in input) {
    const order = Number(input.sort_order ?? 0);
    if (!Number.isInteger(order) || order < -999999 || order > 999999) throw new Error("invalid_sort_order");
    skill.sort_order = order;
  }
  return skill;
}

const FIELDS = "id,skill_code,name,description,image_url,rules_json,enabled,sort_order,created_at,updated_at";
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  try {
    const body = await req.json();
    if (!await requireHost(body.roomCode, body.hostToken)) return reply({ error: "host_auth_required" }, 401);
    const action = cleanText(body.action, 30);

    if (action === "upload_image") {
      const dataUrl = cleanText(body.dataUrl, 8_000_000);
      const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) return reply({ error: "invalid_image_file" }, 400);
      const mime = match[1], binary = atob(match[2]);
      if (binary.length > 5 * 1024 * 1024) return reply({ error: "image_too_large" }, 400);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const ext = mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp";
      const path = "awakening/" + crypto.randomUUID() + "." + ext;
      const { error } = await db.storage.from("acho-effect-card-images")
        .upload(path, new Blob([bytes], { type: mime }), { contentType: mime, upsert: false });
      if (error) throw error;
      const { data } = db.storage.from("acho-effect-card-images").getPublicUrl(path);
      return reply({ ok: true, image_url: data.publicUrl });
    }

    if (action === "list") {
      const { data, error } = await db.from("acho_awakening_skills")
        .select(FIELDS).order("sort_order", { ascending: true }).order("skill_code", { ascending: true });
      if (error) throw error;
      return reply({ ok: true, skills: data ?? [] });
    }

    if (action === "create") {
      const skill = validateSkill(body.skill ?? {});
      const { data, error } = await db.from("acho_awakening_skills").insert(skill).select(FIELDS).single();
      if (error) {
        if (error.code === "23505") return reply({ error: "skill_code_already_exists" }, 409);
        throw error;
      }
      return reply({ ok: true, skill: data }, 201);
    }

    if (action === "update") {
      const id = cleanText(body.id, 64);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return reply({ error: "invalid_skill_id" }, 400);
      const skill = validateSkill(body.skill ?? {}, true);
      if (!Object.keys(skill).length) return reply({ error: "no_skill_fields_to_update" }, 400);
      const { data, error } = await db.from("acho_awakening_skills")
        .update({ ...skill, updated_at: new Date().toISOString() }).eq("id", id).select(FIELDS).maybeSingle();
      if (error) {
        if (error.code === "23505") return reply({ error: "skill_code_already_exists" }, 409);
        throw error;
      }
      if (!data) return reply({ error: "awakening_skill_not_found" }, 404);
      return reply({ ok: true, skill: data });
    }

    if (action === "set_enabled") {
      const id = cleanText(body.id, 64);
      if (!/^[0-9a-f-]{36}$/i.test(id) || typeof body.enabled !== "boolean") return reply({ error: "invalid_enabled_request" }, 400);
      const { data, error } = await db.from("acho_awakening_skills")
        .update({ enabled: body.enabled, updated_at: new Date().toISOString() })
        .eq("id", id).select("id,enabled,updated_at").maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "awakening_skill_not_found" }, 404);
      return reply({ ok: true, skill: data });
    }

    if (action === "delete") {
      const id = cleanText(body.id, 64);
      if (!/^[0-9a-f-]{36}$/i.test(id)) return reply({ error: "invalid_skill_id" }, 400);
      const { data, error } = await db.from("acho_awakening_skills").delete().eq("id", id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "awakening_skill_not_found" }, 404);
      return reply({ ok: true, deletedId: data.id });
    }

    return reply({ error: "unknown_action" }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "internal_error";
    const known = ["invalid_skill_code","invalid_skill_name","invalid_image_url","invalid_rules_json","rules_json_too_large","invalid_enabled","invalid_sort_order"];
    if (known.includes(message)) return reply({ error: message }, 400);
    console.error("awakening-skill-library error", error);
    return reply({ error: "internal_error" }, 500);
  }
});
