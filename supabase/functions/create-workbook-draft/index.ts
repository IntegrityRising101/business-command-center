import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const ALLOWED_BOTS = ["Academy Bot", "Doc Bot", "Boss Bot"];

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return respond({ error: "Use POST." }, 405);

  try {
    const authorization = request.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return respond({ error: "Please sign in again." }, 401);
    }

    const geminiKey = Deno.env.get("GEMINI_API_KEY") || Deno.env.get("Gemini_API_Key") || "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    let supabaseKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    try {
      const keys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
      supabaseKey = keys.default || supabaseKey;
    } catch {
      // keep legacy anon key fallback
    }
    if (!geminiKey || !supabaseUrl || !supabaseKey) {
      return respond({ error: "Function configuration is incomplete." }, 503);
    }

    let body: { bot_name?: string; topic?: string; audience?: string; sections?: number };
    try {
      body = await request.json();
    } catch {
      return respond({ error: "Request body must be valid JSON." }, 400);
    }

    const botName = String(body.bot_name || "Academy Bot").slice(0, 100);
    if (!ALLOWED_BOTS.includes(botName)) {
      return respond({ error: "This bot is not approved to create workbooks." }, 403);
    }
    const topic = String(body.topic || "").trim().slice(0, 300);
    if (!topic) return respond({ error: "A topic is required." }, 400);
    const audience = String(body.audience || "general readers").trim().slice(0, 200);
    const sections = Math.min(Math.max(Number(body.sections) || 5, 3), 8);

    const supabase = createClient(supabaseUrl, supabaseKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) {
      return respond({ error: "Your sign-in session could not be verified." }, 401);
    }
    const userId = userData.user.id;

    const prompt =
      `Write a printable workbook on this topic: "${topic}".\n` +
      `Audience: ${audience}. Use exactly ${sections} sections.\n` +
      `Each section: a short warm intro (2-3 sentences), 4-6 reflection questions, and one small practical exercise.\n` +
      `Tone: warm, practical, values-based. Supportive education only. Do not give medical or therapy advice or diagnose.\n` +
      `Format: Markdown. The first line must be "# <workbook title>".`;

    const model = Deno.env.get("GEMINI_MODEL") || "gemini-3.5-flash-lite";
    const geminiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "x-goog-api-key": geminiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 4000 },
        }),
      },
    );
    const result = await geminiResponse.json();
    if (!geminiResponse.ok) {
      console.error("Gemini error:", geminiResponse.status, result?.error?.message);
      if (geminiResponse.status === 429) {
        return respond({ error: "Gemini's free-tier quota is used up for now. Try again later." }, 429);
      }
      return respond({ error: "Gemini could not write the workbook." }, 502);
    }

    const content = (result?.candidates?.[0]?.content?.parts || [])
      .map((part: { text?: string }) => part.text || "")
      .join("")
      .trim();
    if (!content) return respond({ error: "Gemini returned no text." }, 502);

    const title = (content.split("\n")[0] || "").replace(/^#+\s*/, "").trim().slice(0, 200) || topic;

    const { data: saved, error: saveError } = await supabase
      .from("workbook_drafts")
      .insert({ user_id: userId, bot_name: botName, title, topic, audience, content, status: "draft" })
      .select("id, title, status")
      .single();

    if (saveError) {
      console.error("Save failed:", saveError.message);
      return respond({ error: "The workbook was written but could not be saved." }, 500);
    }

    return respond({ ok: true, id: saved.id, title: saved.title, status: saved.status });
  } catch (error) {
    console.error("create-workbook-draft unhandled error:", error);
    return respond({ error: "Unexpected error. Check the function logs." }, 500);
  }
});