// Owner-authenticated request endpoint for narrowly scoped bot actions.
// A request to this endpoint represents the owner's explicit "approve and run" click.
// The service-role key is used only server-side to create a protected action job.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://integrityrising101.github.io",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const BOT_NAMES = new Set([
  "Boss Bot", "Tasky", "Deadline Bot", "Doc Bot", "Scout", "Brainy",
  "Maily", "Cheer Bot", "Program Manager Bot", "Build Secretary",
  "Secretary Bot", "Security & Policy Monitor",
]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign-in required." }, 401);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({ error: "Server configuration is incomplete." }, 500);

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return json({ error: "Your session could not be verified." }, 401);
  const userId = authData.user.id;

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "A valid JSON request is required." }, 400); }
  if (body?.action_type !== "assign_task") {
    return json({ error: "Only the approved task-assignment action is currently supported." }, 400);
  }

  const taskId = body?.input_payload?.task_id;
  const botName = body?.input_payload?.bot_name;
  if (typeof taskId !== "string" || !/^[0-9a-f-]{36}$/i.test(taskId)) {
    return json({ error: "Invalid task identifier." }, 400);
  }
  if (typeof botName !== "string" || !BOT_NAMES.has(botName)) {
    return json({ error: "Choose a registered bot." }, 400);
  }

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: task, error: taskError } = await admin
    .from("tasks")
    .select("id,title,status,assigned_to,approval_required,approval_status")
    .eq("id", taskId)
    .eq("user_id", userId)
    .maybeSingle();
  if (taskError) return json({ error: "Task ownership could not be verified." }, 400);
  if (!task) return json({ error: "Task not found in your account." }, 404);
  if (task.status === "Done" || task.assigned_to) {
    return json({ error: "Only unassigned, open tasks can be assigned." }, 409);
  }
  if (task.approval_required && task.approval_status !== "approved") {
    return json({ error: "This task requires its own owner approval before assignment." }, 403);
  }

  const { data: job, error: insertError } = await admin
    .from("bot_jobs")
    .insert({
      user_id: userId,
      bot_name: botName,
      title: "Owner-approved task assignment: " + task.title,
      instructions: "Owner explicitly approved assigning this open task to " + botName + ".",
      status: "queued",
      priority: "medium",
      job_kind: "action",
      action_type: "assign_task",
      input_payload: { task_id: task.id, bot_name: botName },
      approval_required: true,
      approval_status: "approved",
      max_attempts: 1,
      idempotency_key: "assign-task:" + task.id + ":" + botName,
    })
    .select("id,bot_name,title,status,job_kind,action_type,approval_status,created_at")
    .single();

  if (insertError) {
    if (insertError.code === "23505") return json({ error: "An assignment request for this task and bot already exists." }, 409);
    return json({ error: "The approved action could not be queued." }, 400);
  }

  // This endpoint is the first synchronous executor: the authenticated owner
  // explicitly approved the assignment, and the server performs only this
  // narrowly allowlisted field update. The browser never writes action jobs.
  let assignmentQuery = admin
    .from("tasks")
    .update({ assigned_to: botName })
    .eq("id", task.id)
    .eq("user_id", userId)
    .is("assigned_to", null)
    .neq("status", "Done");
  if (task.approval_required) assignmentQuery = assignmentQuery.eq("approval_status", "approved");
  const { data: updatedTask, error: assignmentError } = await assignmentQuery
    .select("id,title,status,assigned_to")
    .maybeSingle();

  if (assignmentError || !updatedTask) {
    const failure = assignmentError?.message || "Task changed before the assignment could be saved.";
    await admin.from("bot_jobs").update({
      status: "failed",
      failure_code: "TASK_ASSIGNMENT_NOT_APPLIED",
      error: failure,
      updated_at: new Date().toISOString(),
    }).eq("id", job.id).eq("user_id", userId);
    return json({ error: failure, job_id: job.id }, 409);
  }

  const { error: finishError } = await admin.from("bot_jobs").update({
    status: "completed",
    result: "Owner-approved task assignment completed: " + task.title + " → " + botName + ".",
    output_payload: { action: "assign_task", task: updatedTask },
    completed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("id", job.id).eq("user_id", userId);

  if (finishError) {
    // The task assignment itself is already saved. Surface the reconciliation
    // condition rather than claiming the job record was completed.
    return json({
      assigned: true,
      job_record_updated: false,
      task: updatedTask,
      warning: "The task was assigned, but its bot job record needs reconciliation.",
    }, 500);
  }

  return json({ assigned: true, job, task: updatedTask });
});
