// Bot Execution Engine worker — first slice: Deadline Bot deadline_scan
// plus Boss verification. Read-only handlers only; no publish/send/spend/
// deploy/security action types exist in this worker.
//
// Auth: every request must carry header `x-bot-worker-secret` matching the
// BOT_WORKER_SECRET function secret. There is no browser/JWT path in v1;
// Christina (or pg_cron/pg_net later) triggers it with the secret.
// Manual triggers:
//   POST { "action": "enqueue_deadline_scan", "user_id": "<owner uuid>", "scan_date": "YYYY-MM-DD"? }
//   POST { "action": "run_queue", "batch": 5? }
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {
  isAllowedActionType,
  summarizeDeadlines,
  verifyDeadlineEvidence,
  type TaskRow,
} from "./handler.ts";

const WORKER_ID = "integrity-bot-worker";
const MAX_BATCH = 5;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST required" }, 405);
  const secret = Deno.env.get("BOT_WORKER_SECRET");
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret || !url || !serviceKey) return json({ error: "Server configuration is incomplete." }, 500);
  const presented = req.headers.get("x-bot-worker-secret") ?? "";
  if (!timingSafeEqual(presented, secret)) return json({ error: "Unauthorized." }, 401);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "A valid JSON request is required." }, 400); }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  if (body?.action === "enqueue_deadline_scan") {
    const userId = body?.user_id;
    if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) {
      return json({ error: "Invalid owner identifier." }, 400);
    }
    const scanDate = typeof body?.scan_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.scan_date)
      ? body.scan_date
      : null;
    const { data, error } = await admin.rpc("enqueue_deadline_scan", {
      p_user_id: userId,
      p_scan_date: scanDate,
      p_requested_by: "Boss Bot",
    });
    if (error) return json({ error: String(error.message || "Enqueue failed.") }, 400);
    return json({ enqueued: data });
  }

  if (body?.action !== "run_queue") return json({ error: "Unknown action." }, 400);

  const batch = Math.min(Math.max(Number(body?.batch) || MAX_BATCH, 1), MAX_BATCH);
  // Return expired-lease jobs to retry_wait / dead-letter before claiming.
  const { data: reaped, error: reapError } = await admin.rpc("reap_expired_bot_jobs");
  if (reapError) return json({ error: String(reapError.message || "Reaper failed.") }, 500);

  const results: Array<Record<string, unknown>> = [];
  for (let i = 0; i < batch; i++) {
    const { data: claimedRows, error: claimError } = await admin.rpc("claim_next_bot_worker_job", {
      p_worker_id: WORKER_ID,
    });
    if (claimError) return json({ error: String(claimError.message || "Claim failed."), results }, 500);
    const job = Array.isArray(claimedRows) ? claimedRows[0] : null;
    if (!job) break; // queue empty, or every queued job's owner has Emergency Stop on

    try {
      if (!isAllowedActionType(job.action_type)) {
        throw new Error(`Action type not allowlisted in worker v1: ${String(job.action_type)}`);
      }
      const now = new Date();
      const scanDate = typeof job.input_payload?.scan_date === "string"
        ? job.input_payload.scan_date
        : now.toISOString().slice(0, 10);

      const { data: tasks, error: taskError } = await admin
        .from("tasks")
        .select("id,title,status,priority,due_date,assigned_to")
        .eq("user_id", job.user_id)
        .neq("status", "Done")
        .limit(1000);
      if (taskError) throw new Error(String(taskError.message || "Task scan failed."));
      const fresh = summarizeDeadlines((tasks ?? []) as TaskRow[], scanDate, now.toISOString());

      let output: unknown;
      let resultText: string;
      if (job.action_type === "deadline_scan") {
        output = fresh;
        resultText =
          `Deadline scan complete: ${fresh.counts.overdue} overdue, ${fresh.counts.due_today} due today, ` +
          `${fresh.counts.due_soon} due within 7 days, ${fresh.counts.undated} undated ` +
          `(${fresh.counts.open} open tasks).`;
      } else {
        const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
        if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
        const { data: parent, error: parentError } = await admin
          .from("bot_jobs")
          .select("id,output_payload,status")
          .eq("id", parentId)
          .eq("user_id", job.user_id)
          .single();
        if (parentError || !parent) throw new Error("Parent deadline_scan job not found.");
        const verification = verifyDeadlineEvidence(parentId, parent.output_payload, fresh, now.toISOString());
        output = verification;
        resultText = verification.verified
          ? "Boss verification passed: deadline evidence counts match a fresh scan."
          : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
      }

      const { data: completed, error: completeError } = await admin.rpc("complete_bot_worker_job", {
        p_job_id: job.id,
        p_claim_token: job.claim_token,
        p_worker_id: WORKER_ID,
        p_output: output,
        p_result: resultText,
      });
      if (completeError) throw new Error(String(completeError.message || "Completion failed."));
      results.push({ job_id: job.id, action_type: job.action_type, status: "completed", completion: completed });
    } catch (err) {
      const detail = String((err as Error)?.message || err).slice(0, 4000);
      const { data: failed } = await admin.rpc("fail_bot_worker_job", {
        p_job_id: job.id,
        p_claim_token: job.claim_token,
        p_worker_id: WORKER_ID,
        p_error: detail,
      });
      results.push({ job_id: job.id, action_type: job.action_type, status: "failed_or_retry", detail, failure: failed });
    }
  }

  return json({ worker_id: WORKER_ID, reaped: reaped ?? 0, processed: results.length, results });
});
