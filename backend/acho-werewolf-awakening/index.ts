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
const safeEqual = (a: string, b: string) =>
  a.length === b.length && [...a].reduce((n, c, i) => n | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;

const ROLES = ["villager", "wolf", "witch", "hunter", "seer"];
const CATEGORIES = ["information", "attack", "defense", "support", "control", "special"];
const EXECUTION_MODES = ["automatic", "player", "host", "passive"];
const STACKING = ["host_decides", "stack", "replace", "strongest", "reject"];
const VISIBILITY = ["private", "public_event"];
const own = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v);
const cleanText = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

function normalizeAbility(input: any) {
  if (!own(input)) throw fail("invalid_ability");
  const name = cleanText(input.name, 80);
  const category = String(input.category || "");
  if (!name || !CATEGORIES.includes(category)) throw fail("invalid_ability_fields");
  const roles = Array.isArray(input.allowed_roles) ? [...new Set(input.allowed_roles.map(String))] : [];
  if (roles.some((role: string) => !ROLES.includes(role))) throw fail("invalid_allowed_roles");
  const uses = input.uses_per_grant === null || input.uses_per_grant === "" || input.uses_per_grant === undefined
    ? null : Number(input.uses_per_grant);
  if (uses !== null && (!Number.isInteger(uses) || uses < 1 || uses > 99)) throw fail("invalid_uses_per_grant");
  const execution = String(input.execution_mode || "player");
  const stacking = String(input.stacking_policy || "host_decides");
  const visibility = String(input.default_visibility || "private");
  if (!EXECUTION_MODES.includes(execution) || !STACKING.includes(stacking) || !VISIBILITY.includes(visibility)) {
    throw fail("invalid_ability_options");
  }
  if (input.effect_config !== undefined && !own(input.effect_config)) throw fail("invalid_effect_config");
  if (input.allowed_factions !== undefined && (!Array.isArray(input.allowed_factions) || input.allowed_factions.some((x: unknown) => typeof x !== "string" || x.length > 40))) {
    throw fail("invalid_allowed_factions");
  }
  return {
    name, category, description: cleanText(input.description, 1000),
    allowed_roles: roles,
    allowed_factions: Array.isArray(input.allowed_factions) ? [...new Set(input.allowed_factions.map((x: string) => cleanText(x, 40)))] : [],
    uses_per_grant: uses, execution_mode: execution,
    effect_type: cleanText(input.effect_type || "custom", 60),
    effect_config: input.effect_config || {},
    allow_duplicate: input.allow_duplicate !== false,
    stacking_policy: stacking, default_visibility: visibility,
    is_active: input.is_active !== false,
  };
}

function normalizeTemplateItems(items: unknown) {
  if (!Array.isArray(items) || items.length > 50) throw fail("invalid_template_items");
  const seen = new Set<string>();
  return items.map((raw: any, index: number) => {
    const abilityId = String(raw?.ability_id || raw?.abilityId || "");
    if (!/^[0-9a-f-]{36}$/i.test(abilityId) || seen.has(abilityId)) throw fail("invalid_or_duplicate_template_ability");
    seen.add(abilityId);
    const overrides = raw?.config_overrides ?? raw?.configOverrides ?? {};
    if (!own(overrides)) throw fail("invalid_template_override");
    return { ability_id: abilityId, position: Number.isInteger(raw.position) ? raw.position : index, config_overrides: overrides };
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "method_not_allowed" }, 405);
  try {
    const body = await req.json();
    const roomCode = String(body.roomCode || "").trim();
    const hostToken = String(body.hostToken || "");
    const action = String(body.action || "");
    if (!/^\d{6}$/.test(roomCode) || !hostToken || !action) return out({ error: "missing_credentials_or_action" }, 400);

    const { data: room, error: roomError } = await db.from("ww_rooms").select("id,room_code,status,expires_at,host_token_hash")
      .eq("room_code", roomCode).maybeSingle();
    if (roomError) throw roomError;
    if (!room || (room.status !== "in_game" && new Date(room.expires_at).getTime() <= Date.now())) {
      return out({ error: "room_not_found_or_expired" }, 404);
    }
    if (!safeEqual(await hash(hostToken), String(room.host_token_hash || ""))) return out({ error: "invalid_host_token" }, 403);

    const roomId = room.id;
    const logEvent = async (eventType: string, payload: Record<string, unknown>) => {
      const { error } = await db.from("ww_awakening_event_logs").insert({
        room_id: roomId, room_code_snapshot: roomCode, actor_type: "host",
        actor_label: "主持人", event_type: eventType, payload,
      });
      if (error) throw error;
    };
    const getAbility = async (id: string) => {
      const { data, error } = await db.from("ww_awakening_abilities").select("*")
        .eq("id", id).eq("room_id", roomId).maybeSingle();
      if (error) throw error;
      if (!data) throw fail("ability_not_found", 404);
      return data;
    };
    const getTemplate = async (id: string) => {
      const { data, error } = await db.from("ww_awakening_templates").select("*")
        .eq("id", id).eq("room_id", roomId).maybeSingle();
      if (error) throw error;
      if (!data) throw fail("template_not_found", 404);
      return data;
    };
    const getTemplateItems = async (templateId: string) => {
      const { data, error } = await db.from("ww_awakening_template_items").select("*")
        .eq("template_id", templateId).order("position", { ascending: true });
      if (error) throw error;
      return data || [];
    };

    if (action === "sync_match") {
      let { data: activeMatch, error: activeError } = await db.from("ww_awakening_matches")
        .select("*").eq("room_id", roomId).eq("status", "active").maybeSingle();
      if (activeError) throw activeError;

      if (room.status === "in_game") {
        if (!activeMatch) {
          const { data: latest, error: latestError } = await db.from("ww_awakening_matches")
            .select("match_number").eq("room_id", roomId)
            .order("match_number", { ascending: false }).limit(1).maybeSingle();
          if (latestError) throw latestError;
          const nextNumber = Number(latest?.match_number || 0) + 1;
          const { data: created, error: createError } = await db.from("ww_awakening_matches").insert({
            room_id: roomId, room_code_snapshot: roomCode, match_number: nextNumber, status: "active",
          }).select("*").single();
          if (createError) {
            // Concurrent refreshes may race to create the same active match.
            const { data: raced, error: racedError } = await db.from("ww_awakening_matches")
              .select("*").eq("room_id", roomId).eq("status", "active").maybeSingle();
            if (racedError || !raced) throw createError;
            activeMatch = raced;
          } else {
            activeMatch = created;
            const { error: logError } = await db.from("ww_awakening_event_logs").insert({
              match_id: activeMatch.id, room_id: roomId, room_code_snapshot: roomCode,
              actor_type: "host", actor_label: "主持人", event_type: "match_started",
              payload: { matchNumber: activeMatch.match_number, source: "host_game_lifecycle" },
            });
            if (logError) throw logError;
          }
        }
        return out({ ok: true, match: activeMatch, created: activeMatch.match_number === Number(activeMatch.match_number) });
      }

      if (activeMatch) {
        const endedAt = new Date().toISOString();
        const { data: ended, error: endError } = await db.from("ww_awakening_matches").update({
          status: "ended", ended_at: endedAt,
        }).eq("id", activeMatch.id).eq("status", "active").select("*").single();
        if (endError) throw endError;
        const { error: logError } = await db.from("ww_awakening_event_logs").insert({
          match_id: activeMatch.id, room_id: roomId, room_code_snapshot: roomCode,
          actor_type: "host", actor_label: "主持人", event_type: "match_ended",
          payload: { matchNumber: activeMatch.match_number, roomStatus: room.status, endedAt },
        });
        if (logError) throw logError;
        return out({ ok: true, match: ended, ended: true });
      }
      return out({ ok: true, match: null, ended: false });
    }

    if (action === "list_abilities") {
      let query = db.from("ww_awakening_abilities").select("*").eq("room_id", roomId).order("created_at", { ascending: false });
      if (body.includeInactive !== true) query = query.eq("is_active", true);
      const { data, error } = await query;
      if (error) throw error;
      return out({ ok: true, abilities: data || [] });
    }

    if (action === "save_ability") {
      const ability = normalizeAbility(body.ability);
      let saved: any;
      if (body.abilityId) {
        const id = String(body.abilityId);
        await getAbility(id);
        const { data, error } = await db.from("ww_awakening_abilities").update({ ...ability, updated_at: new Date().toISOString() })
          .eq("id", id).eq("room_id", roomId).select("*").single();
        if (error) throw error;
        saved = data;
      } else {
        const { data, error } = await db.from("ww_awakening_abilities").insert({
          ...ability, room_id: roomId, room_code_snapshot: roomCode,
        }).select("*").single();
        if (error) throw error;
        saved = data;
      }
      await logEvent(body.abilityId ? "ability_updated" : "ability_created", { abilityId: saved.id, name: saved.name });
      return out({ ok: true, ability: saved });
    }

    if (action === "set_ability_active") {
      const id = String(body.abilityId || "");
      await getAbility(id);
      const active = body.active === true;
      const { data, error } = await db.from("ww_awakening_abilities").update({
        is_active: active, updated_at: new Date().toISOString(),
      }).eq("id", id).eq("room_id", roomId).select("*").single();
      if (error) throw error;
      await logEvent(active ? "ability_activated" : "ability_deactivated", { abilityId: id });
      return out({ ok: true, ability: data });
    }

    if (action === "list_templates") {
      const { data, error } = await db.from("ww_awakening_templates").select("*").eq("room_id", roomId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      const templates = [];
      for (const template of data || []) {
        const items = await getTemplateItems(template.id);
        templates.push({ ...template, items });
      }
      return out({ ok: true, templates });
    }

    if (action === "save_template") {
      const name = cleanText(body.name, 80);
      const description = cleanText(body.description, 1000);
      if (!name) return out({ error: "template_name_required" }, 400);
      const items = normalizeTemplateItems(body.items);
      const ids = items.map((x: any) => x.ability_id);
      if (ids.length) {
        const { data: abilities, error } = await db.from("ww_awakening_abilities").select("id")
          .eq("room_id", roomId).in("id", ids);
        if (error) throw error;
        if ((abilities || []).length !== ids.length) return out({ error: "template_contains_foreign_or_missing_ability" }, 400);
      }
      let template: any;
      if (body.templateId) {
        const existing = await getTemplate(String(body.templateId));
        const { data, error } = await db.from("ww_awakening_templates").update({
          name, description, version: Number(existing.version || 1) + 1, updated_at: new Date().toISOString(),
        }).eq("id", existing.id).eq("room_id", roomId).select("*").single();
        if (error) throw error;
        template = data;
      } else {
        const { data, error } = await db.from("ww_awakening_templates").insert({
          room_id: roomId, room_code_snapshot: roomCode, name, description,
        }).select("*").single();
        if (error) throw error;
        template = data;
      }
      if (ids.length) {
        const rows = items.map((item: any) => ({ template_id: template.id, ...item }));
        const { error } = await db.from("ww_awakening_template_items").upsert(rows, { onConflict: "template_id,ability_id" });
        if (error) throw error;
        const keep = ids.map((id: string) => '"' + id + '"').join(",");
        const { error: deleteError } = await db.from("ww_awakening_template_items").delete()
          .eq("template_id", template.id).not("ability_id", "in", "(" + keep + ")");
        if (deleteError) throw deleteError;
      } else {
        const { error } = await db.from("ww_awakening_template_items").delete().eq("template_id", template.id);
        if (error) throw error;
      }
      await logEvent(body.templateId ? "template_updated" : "template_created", { templateId: template.id, name });
      return out({ ok: true, template: { ...template, items } });
    }

    if (action === "duplicate_template") {
      const source = await getTemplate(String(body.templateId || ""));
      const sourceItems = await getTemplateItems(source.id);
      const name = cleanText(body.name || (source.name + " 副本"), 80);
      if (!name) return out({ error: "template_name_required" }, 400);
      const { data: copy, error } = await db.from("ww_awakening_templates").insert({
        room_id: roomId, room_code_snapshot: roomCode, name,
        description: source.description, version: 1,
      }).select("*").single();
      if (error) throw error;
      if (sourceItems.length) {
        const rows = sourceItems.map((item: any) => ({
          template_id: copy.id, ability_id: item.ability_id,
          position: item.position, config_overrides: item.config_overrides,
        }));
        const { error: itemError } = await db.from("ww_awakening_template_items").insert(rows);
        if (itemError) throw itemError;
      }
      await logEvent("template_duplicated", { sourceTemplateId: source.id, templateId: copy.id });
      return out({ ok: true, template: { ...copy, items: sourceItems } });
    }

    if (action === "set_template_active") {
      const id = String(body.templateId || "");
      await getTemplate(id);
      const { data, error } = await db.from("ww_awakening_templates").update({
        is_active: body.active === true, updated_at: new Date().toISOString(),
      }).eq("id", id).eq("room_id", roomId).select("*").single();
      if (error) throw error;
      await logEvent(body.active === true ? "template_activated" : "template_deactivated", { templateId: id });
      return out({ ok: true, template: data });
    }

    if (action === "delete_template") {
      const id = String(body.templateId || "");
      await getTemplate(id);
      const { data, error } = await db.from("ww_awakening_templates").update({
        is_active: false, updated_at: new Date().toISOString(),
      }).eq("id", id).eq("room_id", roomId).select("*").single();
      if (error) throw error;
      await logEvent("template_deleted", { templateId: id, softDelete: true });
      return out({ ok: true, template: data, deleted: true });
    }

    if (action === "apply_template") {
      const template = await getTemplate(String(body.templateId || ""));
      if (template.is_active !== true) return out({ error: "template_inactive" }, 409);
      const matchId = String(body.matchId || "");
      if (!/^[0-9a-f-]{36}$/i.test(matchId)) return out({ error: "invalid_match_id" }, 400);
      const { data: match, error: matchError } = await db.from("ww_awakening_matches").select("id,status")
        .eq("id", matchId).eq("room_id", roomId).maybeSingle();
      if (matchError) throw matchError;
      if (!match || match.status !== "active") return out({ error: "active_match_not_found" }, 404);

      const items = await getTemplateItems(template.id);
      const ids = items.map((item: any) => item.ability_id);
      let abilities: any[] = [];
      if (ids.length) {
        const { data, error } = await db.from("ww_awakening_abilities").select("*")
          .eq("room_id", roomId).in("id", ids);
        if (error) throw error;
        abilities = data || [];
      }
      const byId = new Map(abilities.map((ability: any) => [ability.id, ability]));
      const snapshot = {
        format: "acho-awakening-template-snapshot",
        version: 1,
        template: { id: template.id, name: template.name, description: template.description, version: template.version },
        appliedAt: new Date().toISOString(),
        items: items.map((item: any) => ({
          position: item.position,
          ability: byId.get(item.ability_id) || null,
          config_overrides: item.config_overrides,
        })),
      };
      const { error } = await db.from("ww_awakening_matches").update({
        applied_template_id: template.id, template_snapshot: snapshot,
      }).eq("id", matchId).eq("room_id", roomId).eq("status", "active");
      if (error) throw error;
      await logEvent("template_applied_to_match", {
        templateId: template.id, matchId, itemCount: items.length, grantsCreated: 0,
      });
      return out({ ok: true, applied: true, grantsCreated: 0, matchId, snapshot });
    }

    if (action === "export_template") {
      const template = await getTemplate(String(body.templateId || ""));
      const items = await getTemplateItems(template.id);
      const ids = items.map((item: any) => item.ability_id);
      let abilities: any[] = [];
      if (ids.length) {
        const { data, error } = await db.from("ww_awakening_abilities").select("*").eq("room_id", roomId).in("id", ids);
        if (error) throw error;
        abilities = data || [];
      }
      return out({
        ok: true,
        export: {
          format: "acho-awakening-template", version: 1,
          exportedAt: new Date().toISOString(),
          template: { name: template.name, description: template.description, version: template.version },
          abilities,
          items: items.map((item: any) => ({
            ability_id: item.ability_id, position: item.position, config_overrides: item.config_overrides,
          })),
        },
      });
    }

    if (action === "import_template") {
      const pack = body.import;
      if (!own(pack) || pack.format !== "acho-awakening-template" || Number(pack.version) !== 1 ||
          !own(pack.template) || !Array.isArray(pack.abilities) || !Array.isArray(pack.items) ||
          pack.abilities.length > 50 || pack.items.length > 50) return out({ error: "invalid_import_package" }, 400);
      const normalizedAbilities = pack.abilities.map((raw: any) => ({
        sourceId: String(raw?.id || ""),
        value: normalizeAbility(raw),
      }));
      const sourceIds = new Set(normalizedAbilities.map((x: any) => x.sourceId));
      if (sourceIds.size !== normalizedAbilities.length || normalizedAbilities.some((x: any) => !x.sourceId)) {
        return out({ error: "invalid_import_ability_ids" }, 400);
      }
      const itemSourceIds = pack.items.map((item: any) => String(item?.ability_id || ""));
      if (new Set(itemSourceIds).size !== itemSourceIds.length ||
          itemSourceIds.some((id: string) => !sourceIds.has(id)) ||
          pack.items.some((item: any) => !own(item?.config_overrides || {}))) {
        return out({ error: "invalid_import_template_items" }, 400);
      }
      const name = cleanText(body.name || pack.template.name || "导入方案", 80);
      if (!name) return out({ error: "template_name_required" }, 400);
      const importedAbilities = new Map<string, string>();
      for (const raw of normalizedAbilities) {
        const { data, error } = await db.from("ww_awakening_abilities").insert({
          ...raw.value, room_id: roomId, room_code_snapshot: roomCode,
        }).select("id").single();
        if (error) throw error;
        importedAbilities.set(raw.sourceId, data.id);
      }
      const { data: template, error } = await db.from("ww_awakening_templates").insert({
        room_id: roomId, room_code_snapshot: roomCode, name,
        description: cleanText(pack.template.description, 1000),
      }).select("*").single();
      if (error) throw error;
      const rows = pack.items.map((item: any, index: number) => ({
        template_id: template.id,
        ability_id: importedAbilities.get(String(item.ability_id)),
        position: Number.isInteger(item.position) ? item.position : index,
        config_overrides: item.config_overrides || {},
      }));
      if (rows.length) {
        const { error: itemError } = await db.from("ww_awakening_template_items").insert(rows);
        if (itemError) throw itemError;
      }
      await logEvent("template_imported", { templateId: template.id, abilityCount: importedAbilities.size });
      return out({ ok: true, template: { ...template, items: rows } });
    }

    if (action === "preview_template") {
      const template = await getTemplate(String(body.templateId || ""));
      const items = await getTemplateItems(template.id);
      const ids = items.map((item: any) => item.ability_id);
      let abilities: any[] = [];
      if (ids.length) {
        const { data, error } = await db.from("ww_awakening_abilities").select("*").eq("room_id", roomId).in("id", ids);
        if (error) throw error;
        abilities = data || [];
      }
      const byId = new Map(abilities.map((ability: any) => [ability.id, ability]));
      return out({
        ok: true, applied: false, grantsCreated: 0,
        preview: { template: { id: template.id, name: template.name, description: template.description }, items: items.map((item: any) => ({
          position: item.position, ability: byId.get(item.ability_id) || null, config_overrides: item.config_overrides,
        })) },
      });
    }

    return out({ error: "unknown_action" }, 400);
  } catch (error: any) {
    if (error && typeof error === "object" && "status" in error) {
      return out({ error: String(error.message || "request_failed") }, Number(error.status) || 400);
    }
    console.error("acho-werewolf-awakening", error);
    return out({ error: "internal_error" }, 500);
  }
});
