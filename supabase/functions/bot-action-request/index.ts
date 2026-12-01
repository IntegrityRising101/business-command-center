// Owner-authenticated request endpoint for narrowly scoped bot actions.
// The owner click queues the approved assignment. The server-side worker then
// claims that exact job and completes the task-board assignment with an audit result.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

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
const WORKER_ID = "integrity-bot-action-worker";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return json({ error: "Sign-in required." }, 401);
  }

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) {
    return json({ error: "Server configuration is incomplete." }, 500);
  }

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) {
    return json({ error: "Your session could not be verified." }, 401);
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "A valid JSON request is required." }, 400);
  }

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

  const { data: queued, error: queueError } = await admin.rpc("request_bot_task_assignment", {
    p_user_id: authData.user.id,
    p_task_id: taskId,
    p_bot_name: botName,
  });
  if (queueError) {
    const message = String(queueError.message || "The approved assignment could not be queued.");
    const status = /not found/i.test(message) ? 404
      : /already assigned|open tasks|approval|duplicate|unique/i.test(message) ? 409 : 400;
    return json({ error: message }, status);
  }

  const jobId = queued?.job_id;
  if (typeof jobId !== "string") {
    return json({ error: "The assignment was not queued with a valid job ID." }, 500);
  }

  // Claim only this owner's exact job; never consume another owner's queue item.
  const { data: claimedRows, error: claimError } = await admin.rpc("claim_bot_job_by_id", {
    p_job_id: jobId,
    p_user_id: authData.user.id,
    p_worker_id: WORKER_ID,
  });
  const claimed = Array.isArray(claimedRows) ? claimedRows[0] : null;
  if (claimError || !claimed?.claim_token) {
    const detail = String(claimError?.message || "The queued job could not be claimed.");
    await admin.from("bot_jobs")
      .update({ status: "failed", error: detail.slice(0, 4000), failure_code: "claim_failed", updated_at: new Date().toISOString() })
      .eq("id", jobId).eq("user_id", authData.user.id).eq("status", "queued");
    return json({ error: detail, job: { id: jobId, status: "failed" } }, 500);
  }

  const { data: completed, error: completionError } = await admin.rpc("complete_bot_task_assignment", {
    p_job_id: jobId,
    p_claim_token: claimed.claim_token,
    p_worker_id: WORKER_ID,
  });

  if (completionError) {
    const detail = String(completionError.message || "The worker could not complete the approved assignment.");
    await admin.from("bot_jobs")
      .update({ status: "failed", error: detail.slice(0, 4000), failure_code: "execution_failed", completed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", jobId).eq("user_id", authData.user.id).eq("status", "working")
      .eq("claim_token", claimed.claim_token);
    return json({ error: detail, job: { id: jobId, status: "failed" } }, 500);
  }

  return json({
    assigned: true,
    result: completed,
    task: {
      id: completed.task_id,
      title: queued.task_title,
      assigned_to: completed.assigned_to,
    },
    job: {
      id: completed.job_id,
      status: completed.job_status,
      worker_id: WORKER_ID,
      started_at: claimed.started_at,
    },
  });
});
