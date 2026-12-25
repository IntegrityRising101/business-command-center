-- Keep step audit history even when a parent task is deleted.
-- The audit table intentionally stores task_id as a historical identifier,
-- not a cascading foreign key.
alter table public.task_step_activity
  drop constraint if exists task_step_activity_task_id_fkey;
