-- 20261206_divine_punishment_terminal_settlement_state_v107
-- A chain may reach a terminal checkpoint before player/room state is committed.
-- Only the finalization transaction may move it to completed and set completed_at.
-- Repair rows written by the earlier reflection RPC, which marked this exact
-- terminal condition completed before the room/player settlement existed.
alter table public.ww_divine_punishment_chains
  drop constraint if exists ww_divine_punishment_chains_status_check;
alter table public.ww_divine_punishment_chains
  add constraint ww_divine_punishment_chains_status_check
  check (status in ('active','awaiting_player_choice','awaiting_unbelief_resolution',
                    'awaiting_guardian_roll','awaiting_host_arbitration',
                    'awaiting_terminal_settlement','terminated','completed'));

update public.ww_divine_punishment_chains
   set status='awaiting_terminal_settlement', completed_at=null,
       updated_at=now()
 where status='terminated'
   and termination_reason='reflected_target_already_eliminated';

comment on column public.ww_divine_punishment_chains.completed_at is
  'Set only after the final settlement transaction commits player and room state. A terminal checkpoint is not completion.';
