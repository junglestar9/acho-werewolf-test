-- 20261205_divine_punishment_chain_persistence_v104
-- Durable checkpoints for the documented 神罚 reflection/defense chain.
-- This migration creates storage only. It deliberately does not expose an
-- executor or consume cards until the complete server-side atomic settlement
-- path is implemented and reviewed.

-- PostgreSQL requires a unique key for the composite card/match reference.
create unique index if not exists ww_effect_cards_id_match_uidx
  on public.ww_effect_cards(id, match_id);

create table public.ww_divine_punishment_chains (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.ww_awakening_matches(id) on delete cascade,
  room_id uuid not null references public.ww_rooms(id) on delete cascade,
  divine_card_id uuid not null references public.ww_effect_cards(id) on delete restrict,
  divine_submission_id uuid references public.ww_effect_card_submissions(id) on delete restrict,
  attacker_player_id uuid not null references public.ww_players(id) on delete restrict,
  current_target_player_id uuid not null references public.ww_players(id) on delete restrict,
  previous_target_player_id uuid not null references public.ww_players(id) on delete restrict,
  status text not null default 'active'
    check (status in ('active','awaiting_player_choice','awaiting_unbelief_resolution',
                      'awaiting_guardian_roll','awaiting_host_arbitration',
                      'terminated','completed')),
  step_number integer not null default 0 check (step_number >= 0),
  pending_action text,
  pending_payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(pending_payload) = 'object'),
  used_reflection_card_ids uuid[] not null default '{}',
  termination_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint ww_divine_chain_card_match_fk
    foreign key (divine_card_id, match_id)
    references public.ww_effect_cards(id, match_id)
    deferrable initially immediate
);

-- One live 神罚 chain per match prevents concurrent chains from racing the
-- same player/card state. A terminated/completed chain remains as audit data.
create unique index ww_divine_chain_one_live_per_match_idx
  on public.ww_divine_punishment_chains(match_id)
  where status not in ('terminated','completed');
create index ww_divine_chain_room_status_idx
  on public.ww_divine_punishment_chains(room_id, status, created_at);

create table public.ww_divine_punishment_chain_steps (
  id uuid primary key default gen_random_uuid(),
  chain_id uuid not null references public.ww_divine_punishment_chains(id) on delete cascade,
  step_number integer not null check (step_number > 0),
  request_id uuid not null,
  actor_player_id uuid references public.ww_players(id) on delete set null,
  action text not null,
  target_player_id uuid references public.ww_players(id) on delete set null,
  consumed_card_id uuid references public.ww_effect_cards(id) on delete restrict,
  input_payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(input_payload) = 'object'),
  result_payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(result_payload) = 'object'),
  created_at timestamptz not null default now(),
  unique (chain_id, step_number),
  unique (chain_id, request_id)
);
create index ww_divine_chain_steps_timeline_idx
  on public.ww_divine_punishment_chain_steps(chain_id, step_number);

alter table public.ww_divine_punishment_chains enable row level security;
alter table public.ww_divine_punishment_chain_steps enable row level security;
revoke all on public.ww_divine_punishment_chains,
              public.ww_divine_punishment_chain_steps from anon, authenticated;
grant all on public.ww_divine_punishment_chains,
             public.ww_divine_punishment_chain_steps to service_role;

comment on table public.ww_divine_punishment_chains is
  'Durable 神罚 chain checkpoint. Writes must be performed by a future service-role RPC that locks room, match, chain, players in UUID order, then cards.';
comment on column public.ww_divine_punishment_chains.previous_target_player_id is
  'The immediately previous target in the reflection chain; first checkpoint is the original attacker.';
comment on column public.ww_divine_punishment_chains.used_reflection_card_ids is
  'Append-only record of physical 反弹 card IDs consumed by this chain.';
comment on table public.ww_divine_punishment_chain_steps is
  'Idempotent per-chain step journal. Each step request_id may be committed only once.';
