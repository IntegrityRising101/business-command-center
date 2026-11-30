// Authenticated request endpoint. Creates a pending task-assignment approval request;
// it does not change the task. The owner must approve the exact job in the Bot Job Center.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://integrityrising101.github.io",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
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

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "A valid JSON request is required." }, 400); }
  if (body?.action_type !== "request_assign_task") {
    return json({ error: "Only the owner-approval task-assignment request is currently supported." }, 400);
  }
  const taskId = body?.input_payload?.task_id;
  const botName = body?.input_payload?.bot_name;
  if (typeof taskId !== "string" || !/^[0-9a-f-]{36}$/i.test(taskId)) {
    return json({ error: "Invalid task identifier." }, 400);
  }
  if (typeof botName !== "string" || !BOT_NAMES.has(botName)) {
    return json({ error: "Choose a registered bot." }, 400);
  }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: result, error } = await admin.rpc("request_bot_task_assignment_approval", {
    p_user_id: authData.user.id,
    p_task_id: taskId,
    p_bot_name: botName,
  });
  if (error) {
    const message = String(error.message || "The assignment request could not be queued.");
    const status = /not found/i.test(message) ? 404 : /already assigned|open tasks|approval|duplicate|unique/i.test(message) ? 409 : 400;
    return json({ error: message }, status);
  }
  return json({
    requested: true,
    approval_required: true,
    result,
    task: { id: result.task_id, title: result.task_title, assigned_to: result.assigned_to, requested_bot: result.requested_bot },
    job: { id: result.job_id, status: result.job_status, approval_status: result.approval_status },
  });
});
