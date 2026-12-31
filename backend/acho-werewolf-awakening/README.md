# Acho Awakening API (V1)

This is an isolated host-only management endpoint for the Awakening module. The host console panel is implemented in `crossborder-v1/awakening-host.js` and is loaded by `crossborder-v1/index.html`.

- Function slug: `acho-werewolf-awakening`
- Source: `backend/acho-werewolf-awakening/index.ts`
- Required request fields: `roomCode`, `hostToken`, `action`
- Method: `POST`
- Authentication: verifies the room's existing host token against `ww_rooms.host_token_hash`
- Data access: server-side Supabase service role only; the seven awakening tables have RLS enabled and no browser-role grants.

## Request example

```json
{
  "roomCode": "123456",
  "hostToken": "<existing-room-host-token>",
  "action": "list_abilities"
}
```

Call the deployed Edge Function at:

`https://<SUPABASE_PROJECT_REF>.supabase.co/functions/v1/acho-werewolf-awakening`

The source is committed to `feature/awakening-v1`. Edge Function version 1 is deployed to the existing Singapore test project only; it is not a production/main deployment.

## Supported actions

| Action | Additional fields | Behavior |
|---|---|---|
| `list_abilities` | `includeInactive?: boolean` | List room-scoped ability definitions |
| `save_ability` | `ability: object`, optional `abilityId` | Create or update an ability |
| `set_ability_active` | `abilityId`, `active: boolean` | Enable or disable an ability without deleting history |
| `list_templates` | | List room templates and their item rows |
| `save_template` | `name`, `description?`, `items[]`, optional `templateId` | Create or update a template |
| `duplicate_template` | `templateId`, optional `name` | Copy a template and its item settings |
| `set_template_active` | `templateId`, `active: boolean` | Enable or disable a template |\n| `delete_template` | `templateId` | Soft-delete a template; history remains |\n| `apply_template` | `templateId`, `matchId` | Save a template snapshot to an active match; creates no player grants |
| `export_template` | `templateId` | Return a portable JSON package |
| `import_template` | `import: object`, optional `name` | Import ability definitions and a template into this room |
| `preview_template` | `templateId` | Preview template contents; creates no player awakening grants |

## Ability definition

```json
{
  "name": "夜视",
  "category": "information",
  "description": "在主持人指定的阶段获得额外信息",
  "allowed_roles": ["villager", "seer"],
  "allowed_factions": [],
  "uses_per_grant": 1,
  "execution_mode": "player",
  "effect_type": "custom",
  "effect_config": {},
  "allow_duplicate": true,
  "stacking_policy": "host_decides",
  "default_visibility": "private",
  "is_active": true
}
```

Valid categories: `information`, `attack`, `defense`, `support`, `control`, `special`.

Valid roles: `villager`, `wolf`, `witch`, `hunter`, `seer`. The player-facing Chinese name for `witch` remains 掌药者 in game UI.

## Template item

```json
{
  "ability_id": "<ability-uuid>",
  "position": 0,
  "config_overrides": {}
}
```

Templates are room-scoped. A template cannot reference abilities belonging to another room.

## Safety boundaries

- Every request revalidates the room and host token.
- Player tokens and screen tokens are not accepted by this host management endpoint.
- Private ability definitions and template contents are never returned by the screen endpoint.
- Soft-disable is used instead of deleting ability or template records.
- Import packages are validated before writes; imported abilities are copied into the current room rather than reusing external IDs.
- `preview_template` explicitly returns `applied: false` and `grantsCreated: 0`.\n- `apply_template` writes only the selected template ID and immutable ability/config snapshot to the active match record; it explicitly returns `grantsCreated: 0`.
- This API does not yet issue awakenings, consume uses, alter game phases, or modify the existing host/player/screen Edge Functions.

## Next integration steps

1. Deploy this new function to the Singapore test project after review.
2. Test room/host credential checks and room isolation.
3. Build the host-side ability/template management panel.
4. Only after that, add match-level template selection and controlled awakening grants.


## Match lifecycle synchronization

The host client calls `sync_match` immediately after successful `start_game` and `end_game` actions. The action validates the room host token, then reconciles the awakening match row with the authoritative `ww_rooms.status`:

- `in_game`: create one active awakening match for the room if none exists; repeated calls return the existing active match.
- Any non-`in_game` status: close the active awakening match and record `match_ended`.
- Match numbers increase per room. A partial unique index guarantees at most one active match per room.
- This synchronization does not modify `ww_rooms`, `ww_players`, engine state, phases, roles, or game events.

The match is created only after the host game-start request succeeds. A repeated sync is safe and can reconcile after a transient client/network failure.


## Host grants and revocations

- `list_grants` returns the active match, room players, and that match's grant history.
- `grant_awakening` validates the active match, room-owned player and ability, allowed role, visibility, uses, stacking decision, and a UUID request key.
- `revoke_awakening` stops an active grant, sets remaining uses to zero, and retains the record and reason.
- Grant/revoke writes use the database RPCs `ww_awaken_grant_atomic` and `ww_awaken_revoke_atomic`; each state change and its event log are committed in one transaction.
- A repeated grant request UUID returns the original grant rather than creating a second instance.
- Choosing replacement revokes prior active instances of the same ability for that player and logs each replacement. Other stacking decisions are stored as explicit per-grant decisions for the later effect engine.
- These actions record and manage grants; they do not yet execute ability effects or decrement uses. Effect execution and transactional use consumption remain a later integration stage.
