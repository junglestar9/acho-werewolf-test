-- 20261206_divine_punishment_terminal_settlement_state_v107
-- A chain may reach a terminal checkpoint before player/room state is committed.
-- Only the finalization transaction may move it to completed and set completed_at.
alter table public.ww_divine_punishment_chains
  drop constraint if exists ww_divine_punishment_chains_status_check;
alter table public.ww_divine_punishment_chains
  add constraint ww_divine_punishment_chains_status_check
  check (status in ('active','awaiting_player_choice','awaiting_unbelief_resolution',
                    'awaiting_guardian_roll','awaiting_host_arbitration',
                    'awaiting_terminal_settlement','terminated','completed'));

comment on column public.ww_divine_punishment_chains.completed_at is
  'Set only after the final settlement transaction commits player and room state. A terminal checkpoint is not completion.';
