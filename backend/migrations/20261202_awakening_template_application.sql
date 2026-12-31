-- Awakening template selection for an active match.
-- Additive only; this does not change existing game state columns.
alter table public.ww_awakening_matches
  add column if not exists applied_template_id uuid
    references public.ww_awakening_templates(id) on delete set null,
  add column if not exists template_snapshot jsonb not null default '{}'::jsonb
    check (jsonb_typeof(template_snapshot) = 'object');

create index if not exists ww_awakening_matches_template_idx
  on public.ww_awakening_matches (applied_template_id);
