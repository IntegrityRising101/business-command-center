import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://integrityrising101.github.io",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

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
  try { body = await req.json(); } catch { return json({ error: "A valid JSON request is required." }, 400); }
  const jobId = body?.job_id;
  const decision = body?.decision;
  if (typeof jobId !== "string" || !/^[0-9a-f-]{36}$/i.test(jobId)) {
    return json({ error: "Invalid approval request identifier." }, 400);
  }
  if (decision !== "approve" && decision !== "reject") {
    return json({ error: "Choose approve or reject." }, 400);
  }

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: result, error } = await admin.rpc("resolve_bot_task_assignment_approval", {
    p_user_id: authData.user.id,
    p_job_id: jobId,
    p_decision: decision,
  });
  if (error) {
    const message = String(error.message || "The approval decision could not be saved.");
    const status = /not found/i.test(message) ? 404 : /changed|already|approval|pending/i.test(message) ? 409 : 400;
    return json({ error: message }, status);
  }
  return json({ success: true, result });
});
