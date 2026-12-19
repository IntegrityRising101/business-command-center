import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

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
  const action = body?.action;
  if (!["status", "stop", "resume"].includes(action)) return json({ error: "Choose status, stop, or resume." }, 400);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  if (action === "status") {
    const { data, error } = await admin.rpc("get_bot_execution_stop", { p_user_id: authData.user.id });
    if (error) return json({ error: "The execution status could not be read." }, 500);
    return json({ ok: true, control: data });
  }

  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  const { data, error } = await admin.rpc("set_bot_execution_stop", {
    p_user_id: authData.user.id,
    p_stopped: action === "stop",
    p_reason: reason || (action === "stop" ? "Stopped by the signed-in owner." : null),
  });
  if (error) return json({ error: "The execution control change could not be saved." }, 500);
  return json({ ok: true, control: data });
});
