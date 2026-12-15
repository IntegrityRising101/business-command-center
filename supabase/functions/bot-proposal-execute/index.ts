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
const WORKER_ID = "integrity-bot-action-worker";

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

  let body: any;
  try { body = await req.json(); }
  catch { return json({ error: "A valid JSON request is required." }, 400); }

  const proposalId = body?.proposal_id;
  if (typeof proposalId !== "string" || !/^[0-9a-f-]{36}$/i.test(proposalId)) {
    return json({ error: "Invalid proposal identifier." }, 400);
  }

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: proposal, error: proposalError } = await admin
    .from("bot_proposals")
    .select("id,user_id,status,job_id,action_type,target_task_id")
    .eq("id", proposalId)
    .eq("user_id", authData.user.id)
    .maybeSingle();

  if (proposalError) return json({ error: "Could not verify the proposal." }, 500);
  if (!proposal) return json({ error: "Proposal not found." }, 404);
  if (proposal.status !== "approved" || !proposal.job_id || proposal.action_type !== "assign_task") {
    return json({ error: "Only an approved proposal with a queued assignment job can execute." }, 409);
  }

  const { data: claimedRows, error: claimError } = await admin.rpc("claim_bot_job_by_id", {
    p_job_id: proposal.job_id,
    p_user_id: authData.user.id,
    p_worker_id: WORKER_ID,
  });
  const claimed = Array.isArray(claimedRows) ? claimedRows[0] : null;
  if (claimError || !claimed?.claim_token) {
    return json({
      error: String(claimError?.message || "The approved job is not claimable. Check Emergency Stop and job status."),
      job: { id: proposal.job_id, status: "queued" },
    }, 409);
  }

  const { data: completed, error: completionError } = await admin.rpc("complete_bot_task_assignment", {
    p_job_id: proposal.job_id,
    p_claim_token: claimed.claim_token,
    p_worker_id: WORKER_ID,
  });

  if (completionError) {
    const detail = String(completionError.message || "The approved assignment could not be completed.").slice(0, 4000);
    await admin.from("bot_jobs")
      .update({
        status: "failed",
        error: detail,
        failure_code: "proposal_execution_failed",
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", proposal.job_id)
      .eq("user_id", authData.user.id)
      .eq("status", "working")
      .eq("claim_token", claimed.claim_token);
    return json({ error: detail, job: { id: proposal.job_id, status: "failed" } }, 500);
  }

  return json({
    executed: true,
    proposal_id: proposal.id,
    result: completed,
    job: { id: completed.job_id, status: completed.job_status, worker_id: WORKER_ID },
  });
});
