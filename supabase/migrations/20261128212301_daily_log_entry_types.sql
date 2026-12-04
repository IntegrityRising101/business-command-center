-- Provenance: recovered verbatim from the applied production migration ledger.
-- Original migration version: 20261128212301

alter table public.daily_logs
  add column if not exists entry_type text not null default 'Progress';

alter table public.daily_logs
  drop constraint if exists daily_logs_entry_type_check;

alter table public.daily_logs
  add constraint daily_logs_entry_type_check
  check (entry_type in ('Accomplishment','Progress','Blocker','Decision','Next Step','Learning','Report'));
