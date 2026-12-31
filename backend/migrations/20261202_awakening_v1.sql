-- Awakening System V1.0
-- Additive schema only. Existing werewolf tables and game flow are not modified.

create table if not exists public.ww_awakening_matches (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.ww_rooms(id) on delete set null,
  room_code_snapshot text not null,
  match_number integer not null check (match_number > 0),
  status text not null default 'active'
    check (status in ('active', 'ended', 'cancelled')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  unique (room_id, match_number)
);

create table if not exists public.ww_awakening_abilities (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.ww_rooms(id) on delete set null,
  room_code_snapshot text not null,
  name text not null check (char_length(trim(name)) between 1 and 80),
  category text not null
    check (category in ('information', 'attack', 'defense', 'support', 'control', 'special')),
  description text not null default '',
  allowed_roles text[] not null default '{}'
    check (allowed_roles <@ array['villager','wolf','witch','hunter','seer']::text[]),
  allowed_factions text[] not null default '{}',
  uses_per_grant integer
    check (uses_per_grant is null or uses_per_grant > 0),
  execution_mode text not null default 'player'
    check (execution_mode in ('automatic', 'player', 'host', 'passive')),
  effect_type text not null default 'custom',
  effect_config jsonb not null default '{}'::jsonb
    check (jsonb_typeof(effect_config) = 'object'),
  allow_duplicate boolean not null default true,
  stacking_policy text not null default 'host_decides'
    check (stacking_policy in ('host_decides', 'stack', 'replace', 'strongest', 'reject')),
  default_visibility text not null default 'private'
    check (default_visibility in ('private', 'public_event')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ww_awakening_abilities_room_active_idx
  on public.ww_awakening_abilities (room_id, is_active, created_at desc);

create table if not exists public.ww_awakening_templates (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.ww_rooms(id) on delete set null,
  room_code_snapshot text not null,
  name text not null check (char_length(trim(name)) between 1 and 80),
  description text not null default '',
  version integer not null default 1 check (version > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ww_awakening_templates_room_idx
  on public.ww_awakening_templates (room_id, is_active, created_at desc);

create table if not exists public.ww_awakening_template_items (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null
    references public.ww_awakening_templates(id) on delete cascade,
  ability_id uuid not null
    references public.ww_awakening_abilities(id) on delete restrict,
  position integer not null default 0,
  config_overrides jsonb not null default '{}'::jsonb
    check (jsonb_typeof(config_overrides) = 'object'),
  created_at timestamptz not null default now(),
  unique (template_id, ability_id)
);

create index if not exists ww_awakening_template_items_order_idx
  on public.ww_awakening_template_items (template_id, position, created_at);

create table if not exists public.ww_player_awakenings (
  id uuid primary key default gen_random_uuid(),
  match_id uuid references public.ww_awakening_matches(id) on delete set null,
  room_id uuid references public.ww_rooms(id) on delete set null,
  room_code_snapshot text not null,
  player_id uuid references public.ww_players(id) on delete set null,
  player_name_snapshot text not null,
  player_seat_snapshot integer not null check (player_seat_snapshot between 1 and 20),
  ability_id uuid references public.ww_awakening_abilities(id) on delete set null,
  ability_snapshot jsonb not null check (jsonb_typeof(ability_snapshot) = 'object'),
  grant_request_id uuid not null unique,
  granted_by text not null default 'host',
  granted_uses integer check (granted_uses is null or granted_uses > 0),
  remaining_uses integer check (remaining_uses is null or remaining_uses >= 0),
  status text not null default 'active'
    check (status in ('pending', 'active', 'depleted', 'revoked', 'expired')),
  visibility text not null default 'private'
    check (visibility in ('private', 'public_event')),
  presentation_mode text not null default 'hidden'
    check (presentation_mode in ('hidden', 'animation', 'player', 'player_ability')),
  stacking_decision text
    check (stacking_decision is null or stacking_decision in ('stack', 'replace', 'strongest', 'reject', 'independent')),
  effect_state jsonb not null default '{}'::jsonb
    check (jsonb_typeof(effect_state) = 'object'),
  granted_at timestamptz not null default now(),
  activated_at timestamptz,
  revoked_at timestamptz,
  revoked_by text,
  revoke_reason text
);

create index if not exists ww_player_awakenings_match_idx
  on public.ww_player_awakenings (match_id, granted_at desc);
create index if not exists ww_player_awakenings_room_player_idx
  on public.ww_player_awakenings (room_id, player_id, granted_at desc);
create index if not exists ww_player_awakenings_status_idx
  on public.ww_player_awakenings (room_id, status);

create table if not exists public.ww_awakening_usage_logs (
  id bigint generated always as identity primary key,
  awakening_id uuid references public.ww_player_awakenings(id) on delete set null,
  match_id uuid references public.ww_awakening_matches(id) on delete set null,
  room_id uuid references public.ww_rooms(id) on delete set null,
  room_code_snapshot text not null,
  player_id uuid references public.ww_players(id) on delete set null,
  player_name_snapshot text not null,
  player_seat_snapshot integer not null check (player_seat_snapshot between 1 and 20),
  action text not null,
  game_phase text,
  outcome text,
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists ww_awakening_usage_match_idx
  on public.ww_awakening_usage_logs (match_id, created_at desc);
create index if not exists ww_awakening_usage_player_idx
  on public.ww_awakening_usage_logs (room_id, player_id, created_at desc);

create table if not exists public.ww_awakening_event_logs (
  id bigint generated always as identity primary key,
  match_id uuid references public.ww_awakening_matches(id) on delete set null,
  awakening_id uuid references public.ww_player_awakenings(id) on delete set null,
  room_id uuid references public.ww_rooms(id) on delete set null,
  room_code_snapshot text not null,
  actor_type text not null default 'host'
    check (actor_type in ('host', 'system', 'player')),
  actor_player_id uuid references public.ww_players(id) on delete set null,
  actor_label text,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists ww_awakening_event_match_idx
  on public.ww_awakening_event_logs (match_id, created_at desc);
create index if not exists ww_awakening_event_room_idx
  on public.ww_awakening_event_logs (room_id, created_at desc);

-- All awakening data is accessed through authenticated Edge Functions using
-- the service role after room/host/player token validation. Never expose it
-- directly to browser clients.
alter table public.ww_awakening_matches enable row level security;
alter table public.ww_awakening_abilities enable row level security;
alter table public.ww_awakening_templates enable row level security;
alter table public.ww_awakening_template_items enable row level security;
alter table public.ww_player_awakenings enable row level security;
alter table public.ww_awakening_usage_logs enable row level security;
alter table public.ww_awakening_event_logs enable row level security;

revoke all on public.ww_awakening_matches from public, anon, authenticated;
revoke all on public.ww_awakening_abilities from public, anon, authenticated;
revoke all on public.ww_awakening_templates from public, anon, authenticated;
revoke all on public.ww_awakening_template_items from public, anon, authenticated;
revoke all on public.ww_player_awakenings from public, anon, authenticated;
revoke all on public.ww_awakening_usage_logs from public, anon, authenticated;
revoke all on public.ww_awakening_event_logs from public, anon, authenticated;

grant select, insert, update, delete on public.ww_awakening_matches to service_role;
grant select, insert, update, delete on public.ww_awakening_abilities to service_role;
grant select, insert, update, delete on public.ww_awakening_templates to service_role;
grant select, insert, update, delete on public.ww_awakening_template_items to service_role;
grant select, insert, update, delete on public.ww_player_awakenings to service_role;
grant select, insert, update, delete on public.ww_awakening_usage_logs to service_role;
grant select, insert, update, delete on public.ww_awakening_event_logs to service_role;

grant usage, select on sequence public.ww_awakening_usage_logs_id_seq to service_role;
grant usage, select on sequence public.ww_awakening_event_logs_id_seq to service_role;
