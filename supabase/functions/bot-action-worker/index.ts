// Integrity Rising — Bot Action Worker
// Server-side only. Deploy/enable only after migration review and owner approval.
// This worker intentionally supports one narrow action: assign an unassigned open task.
// It never sends messages, publishes, spends money, changes permissions, or edits task content.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "null",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-bot-worker-secret",
};

const BOT_NAMES = new Set([
  "Boss Bot", "Tasky", "Deadline Bot", "Doc Bot", "Scout", "Brainy",
  "Maily", "Cheer Bot", "Program Manager Bot", "Build Secretary",
  "Secretary Bot", "Security & Policy Monitor",
]);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);

  const workerSecret = Deno.env.get("BOT_WORKER_SECRET");
  const suppliedSecret = req.headers.get("x-bot-worker-secret");
  if (!workerSecret || !suppliedSecret || suppliedSecret !== workerSecret) {
    return json({ error: "Worker authentication failed" }, 401);
  }

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Worker service configuration is incomplete" }, 500);

  const supabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let job: any = null;
  try {
    const { data, error } = await supabase.rpc("claim_next_bot_job", {
      p_worker_id: "integrity-bot-action-worker",
    });
    if (error) throw error;
    job = Array.isArray(data) ? data[0] : data;
    if (!job) return json({ claimed: false, message: "No approved action jobs are ready." });

    // Every action must have an explicit owner approval. No implicit execution.
    if (job.job_kind !== "action" || job.approval_status !== "approved") {
      throw new Error("Job is not an explicitly approved action.");
    }

    if (job.action_type === "assign_task") {
      const payload = job.input_payload ?? {};
      const taskId = payload.task_id;
      const botName = payload.bot_name;
      if (typeof taskId !== "string" || !/^[0-9a-f-]{36}$/i.test(taskId)) {
        throw new Error("Invalid task_id payload.");
      }
      if (typeof botName !== "string" || !BOT_NAMES.has(botName)) {
        throw new Error("bot_name is not in the registered bot roster.");
      }

      const { data: task, error: readError } = await supabase
        .from("tasks")
        .select("id,user_id,title,status,assigned_to,approval_required")
        .eq("id", taskId)
        .eq("user_id", job.user_id)
        .maybeSingle();
      if (readError) throw readError;
      if (!task) throw new Error("Task not found for this job owner.");
      if (task.status === "Done" || task.assigned_to) {
        throw new Error("Task is already completed or assigned; no change made.");
      }
      if (task.approval_required) {
        throw new Error("Task has an additional approval requirement not supported by this worker; no change made.");
      }

      const { data: updated, error: updateError } = await supabase
        .from("tasks")
        .update({ assigned_to: botName })
        .eq("id", task.id)
        .eq("user_id", job.user_id)
        .is("assigned_to", null)
        .neq("status", "Done")
        .select("id,title,status,assigned_to")
        .maybeSingle();
      if (updateError) throw updateError;
      if (!updated) throw new Error("Task changed during execution; no assignment was saved.");

      const { data: finishedJob, error: finishError } = await supabase
        .from("bot_jobs")
        .update({
          status: "completed",
          output_payload: { action: "assign_task", task: updated },
          result: "Task assigned to " + botName + ".",
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", job.id)
        .eq("claim_token", job.claim_token)
        .eq("worker_id", "integrity-bot-action-worker")
        .select("id")
        .maybeSingle();
      if (finishError) throw finishError;
      if (!finishedJob) throw new Error("Task assignment was saved, but the job completion update was not confirmed.");
      return json({ claimed: true, completed: true, job_id: job.id, action: "assign_task", task: updated });
    }

    throw new Error("Unsupported action type. No action was performed.");
  } catch (error) {
    const message = String((error as Error)?.message ?? error).slice(0, 1000);
    if (job?.id && job?.claim_token) {
      await supabase.from("bot_jobs").update({
        status: "failed",
        failure_code: "ACTION_REJECTED_OR_FAILED",
        error: message,
        updated_at: new Date().toISOString(),
      }).eq("id", job.id).eq("claim_token", job.claim_token)
        .eq("worker_id", "integrity-bot-action-worker");
    }
    return json({ claimed: Boolean(job), completed: false, job_id: job?.id ?? null, error: message }, 400);
  }
});
