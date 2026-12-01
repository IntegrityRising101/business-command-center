-- This function is invoked only by the task_steps audit trigger.
-- Prevent direct RPC execution of its SECURITY DEFINER privileges.
revoke all on function public.log_task_step_activity() from public;
revoke all on function public.log_task_step_activity() from anon;
revoke all on function public.log_task_step_activity() from authenticated;
