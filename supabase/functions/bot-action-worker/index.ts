// Integrity Rising — Bot Action Worker
// Server-side only. Deploy/enable only after migration review and owner approval.
// Task assignment and job completion are committed together by a database RPC.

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
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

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

    if (job.job_kind !== "action" || job.approval_status !== "approved" || job.action_type !== "assign_task") {
      throw new Error("Job is not an explicitly approved supported action.");
    }
    const payload = job.input_payload ?? {};
    if (typeof payload.task_id !== "string" || !/^[0-9a-f-]{36}$/i.test(payload.task_id)) {
      throw new Error("Invalid task_id payload.");
    }
    if (typeof payload.bot_name !== "string" || !BOT_NAMES.has(payload.bot_name)) {
      throw new Error("bot_name is not in the registered bot roster.");
    }

    // One transaction updates both the task and job. If either update fails,
    // PostgreSQL rolls both back; the catch below records a failed job separately.
    const { data: result, error: completionError } = await supabase.rpc("complete_bot_task_assignment", {
      p_job_id: job.id,
      p_claim_token: job.claim_token,
      p_worker_id: "integrity-bot-action-worker",
    });
    if (completionError) throw completionError;
    return json({ claimed: true, completed: true, job_id: job.id, result });
  } catch (_error) {
    // Do not return database or runtime exception details to the caller.
    const message = "The approved task assignment could not be completed. Review the private job record.";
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
