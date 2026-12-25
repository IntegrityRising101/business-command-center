// Bot Execution Engine worker — Deadline Bot deadline_scan (read-only),
// Tasky tasky_execute_task (guarded status lifecycle + structured check),
// Brainy brainy_analysis_scan (read-only pattern analysis), and Secretary
// secretary_daily_report (deterministic daily report, job output only), and
// Program Manager pm_delivery_scan (read-only delivery risk by lane), and
// Build Secretary build_records_scan (read-only build records, no GitHub),
// Security Monitor security_board_scan (read-only board + job log;
// never inspects live policies or changes security settings), and Cheer
// cheer_wins_verify (read-only Done-vs-wins matching; NEVER posts), and Doc
// doc_metadata_scan (storage metadata), doc_read_file (one owner-named
// text file, capped) and doc_move_file (owner-approved exact move, same
// filename, never overwrite/rename/delete), and Maily maily_draft (deterministic template
// draft in job output, pending owner approval; NEVER sends — no email
// connector or send action exists), and Scout scout_research_queue_scan
// (honest research queue report; NO web access, no findings), each
// with Boss verification. No publish/send/spend/deploy/security-change
// action types exist in this worker.
//
// Auth: every request must carry header `x-bot-worker-secret` matching the
// BOT_WORKER_SECRET function secret. There is no browser/JWT path in v1;
// Christina (or pg_cron/pg_net later) triggers it with the secret.
// Manual triggers:
//   POST { "action": "enqueue_deadline_scan", "user_id": "<owner uuid>", "scan_date": "YYYY-MM-DD"? }
//   POST { "action": "enqueue_tasky_task", "user_id": "<owner uuid>", "task_id": "<task uuid>" }
//   POST { "action": "enqueue_brainy_scan", "user_id": "<owner uuid>", "scan_date": "YYYY-MM-DD"? }
//   POST { "action": "enqueue_secretary_report", "user_id": "<owner uuid>", "report_date": "YYYY-MM-DD"? }
//   POST { "action": "enqueue_pm_scan", "user_id": "<owner uuid>", "scan_date": "YYYY-MM-DD"? }
//   POST { "action": "enqueue_build_scan", "user_id": "<owner uuid>", "scan_date": "YYYY-MM-DD"? }
//   POST { "action": "enqueue_security_scan", "user_id": "<owner uuid>", "scan_date": "YYYY-MM-DD"? }
//   POST { "action": "enqueue_cheer_verify", "user_id": "<owner uuid>", "scan_date": "YYYY-MM-DD"? }
//   POST { "action": "enqueue_maily_draft", "user_id": "<owner uuid>", "task_id": "<task uuid>" }
//   POST { "action": "enqueue_doc_scan", "user_id": "<owner uuid>", "scan_date": "YYYY-MM-DD"? }
//   POST { "action": "enqueue_doc_read", "user_id": "<owner uuid>", "path": "<relative path>", "purpose": "..."? }
//   POST { "action": "propose_doc_move", "user_id": "<owner uuid>", "source_path": "...", "dest_folder": "...", "reason": "..." }
//   POST { "action": "enqueue_scout_scan", "user_id": "<owner uuid>", "scan_date": "YYYY-MM-DD"? }
//   POST { "action": "enqueue_scout_research", "user_id": "<owner uuid>", "task_id": "<task uuid>" }
//   POST { "action": "run_queue", "batch": 5? }
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {
  buildMailyDraft,
  decideTaskyOutcome,
  isAllowedActionType,
  summarizeBrainy,
  summarizeBuildRecords,
  summarizeCheer,
  summarizeDocMetadata,
  DOC_BUCKET,
  summarizeDeadlines,
  summarizeProgramManager,
  summarizeSecretary,
  summarizeScout,
  summarizeSecurity,
  verifyBrainyEvidence,
  verifyBuildEvidence,
  verifyCheerEvidence,
  verifyDocEvidence,
  validateDocRelativePath,
  isDocReadablePath,
  buildDocReadEvidence,
  verifyDocReadEvidence,
  validateDocMove,
  buildDocMoveEvidence,
  verifyDocMoveEvidence,
  DOC_READ_MAX_BYTES,
  type DocMoveProposal,
  verifyMailyEvidence,
  verifyDeadlineEvidence,
  verifyPmEvidence,
  verifySecretaryEvidence,
  verifyScoutEvidence,
  verifySecurityEvidence,
  verifyTaskyEvidence,
  buildTaskEditEvidence,
  validateTaskEditValue,
  verifyTaskEditEvidence,
  type TaskEditProposal,
  type BotJobRow,
  type TaskCheck,
  type TaskRow,
  type DocObjectRow,
  type MailyTaskRow,
  type WinRow,
} from "./handler.ts";
import {
  buildScoutQueries,
  buildScoutResearchEvidence,
  isScoutResearchAssignee,
  normalizeTavilyResults,
  scoutApprovalGateOk,
  SCOUT_RESEARCH_CAPS,
  verifyScoutResearchEvidence,
} from "./scoutResearch.ts";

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

  if (body?.action === "enqueue_tasky_task") {
    const userId = body?.user_id;
    const taskId = body?.task_id;
    const uuid = /^[0-9a-f-]{36}$/i;
    if (typeof userId !== "string" || !uuid.test(userId) ||
        typeof taskId !== "string" || !uuid.test(taskId)) {
      return json({ error: "Invalid owner or task identifier." }, 400);
    }
    // Owner-approved enqueue is the approval (same model as assign_task);
    // the RPC validates assignment/approval/stop and claim re-enforces it.
    const { data, error } = await admin.rpc("enqueue_tasky_task", {
      p_user_id: userId,
      p_task_id: taskId,
      p_requested_by: "Boss Bot",
    });
    if (error) return json({ error: String(error.message || "Enqueue failed.") }, 400);
    return json({ enqueued: data });
  }

  if (body?.action === "enqueue_brainy_scan") {
    const userId = body?.user_id;
    if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) {
      return json({ error: "Invalid owner identifier." }, 400);
    }
    const scanDate = typeof body?.scan_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.scan_date)
      ? body.scan_date
      : null;
    const { data, error } = await admin.rpc("enqueue_brainy_scan", {
      p_user_id: userId,
      p_scan_date: scanDate,
      p_requested_by: "Boss Bot",
    });
    if (error) return json({ error: String(error.message || "Enqueue failed.") }, 400);
    return json({ enqueued: data });
  }

  if (body?.action === "enqueue_secretary_report") {
    const userId = body?.user_id;
    if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) {
      return json({ error: "Invalid owner identifier." }, 400);
    }
    const reportDate = typeof body?.report_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.report_date)
      ? body.report_date
      : null;
    const { data, error } = await admin.rpc("enqueue_secretary_report", {
      p_user_id: userId,
      p_report_date: reportDate,
      p_requested_by: "Boss Bot",
    });
    if (error) return json({ error: String(error.message || "Enqueue failed.") }, 400);
    return json({ enqueued: data });
  }


  if (body?.action === "enqueue_pm_scan") {
    const userId = body?.user_id;
    if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) {
      return json({ error: "Invalid owner identifier." }, 400);
    }
    const scanDate = typeof body?.scan_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.scan_date)
      ? body.scan_date
      : null;
    const { data, error } = await admin.rpc("enqueue_pm_scan", {
      p_user_id: userId,
      p_scan_date: scanDate,
      p_requested_by: "Boss Bot",
    });
    if (error) return json({ error: String(error.message || "Enqueue failed.") }, 400);
    return json({ enqueued: data });
  }

  if (body?.action === "enqueue_build_scan") {
    const userId = body?.user_id;
    if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) {
      return json({ error: "Invalid owner identifier." }, 400);
    }
    const scanDate = typeof body?.scan_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.scan_date)
      ? body.scan_date
      : null;
    const { data, error } = await admin.rpc("enqueue_build_scan", {
      p_user_id: userId,
      p_scan_date: scanDate,
      p_requested_by: "Boss Bot",
    });
    if (error) return json({ error: String(error.message || "Enqueue failed.") }, 400);
    return json({ enqueued: data });
  }

  if (body?.action === "enqueue_security_scan") {
    const userId = body?.user_id;
    if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) {
      return json({ error: "Invalid owner identifier." }, 400);
    }
    const scanDate = typeof body?.scan_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.scan_date)
      ? body.scan_date
      : null;
    const { data, error } = await admin.rpc("enqueue_security_scan", {
      p_user_id: userId,
      p_scan_date: scanDate,
      p_requested_by: "Boss Bot",
    });
    if (error) return json({ error: String(error.message || "Enqueue failed.") }, 400);
    return json({ enqueued: data });
  }

  if (body?.action === "enqueue_cheer_verify") {
    const userId = body?.user_id;
    if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) {
      return json({ error: "Invalid owner identifier." }, 400);
    }
    const scanDate = typeof body?.scan_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.scan_date)
      ? body.scan_date
      : null;
    const { data, error } = await admin.rpc("enqueue_cheer_verify", {
      p_user_id: userId,
      p_scan_date: scanDate,
      p_requested_by: "Boss Bot",
    });
    if (error) return json({ error: String(error.message || "Enqueue failed.") }, 400);
    return json({ enqueued: data });
  }

  if (body?.action === "enqueue_doc_scan") {
    const userId = body?.user_id;
    if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) {
      return json({ error: "Invalid owner identifier." }, 400);
    }
    const scanDate = typeof body?.scan_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.scan_date)
      ? body.scan_date
      : null;
    const { data, error } = await admin.rpc("enqueue_doc_scan", {
      p_user_id: userId,
      p_scan_date: scanDate,
      p_requested_by: "Boss Bot",
    });
    if (error) return json({ error: String(error.message || "Enqueue failed.") }, 400);
    return json({ enqueued: data });
  }


  if (body?.action === "enqueue_doc_read") {
    const userId = body?.user_id;
    if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) {
      return json({ error: "Invalid owner identifier." }, 400);
    }
    const path = validateDocRelativePath(body?.path);
    if (!path || !isDocReadablePath(path)) {
      return json({ error: "Path must be a relative text file (.txt/.md/.csv/.json/.log) inside the owner folder." }, 400);
    }
    // Owner/Boss enqueue naming the exact file is the approval; the RPC
    // re-validates path/extension/stop and claim re-enforces approval.
    const { data, error } = await admin.rpc("enqueue_doc_read", {
      p_user_id: userId,
      p_path: path,
      p_purpose: typeof body?.purpose === "string" ? body.purpose.slice(0, 500) : null,
      p_requested_by: "Boss Bot",
    });
    if (error) return json({ error: String(error.message || "Enqueue failed.") }, 400);
    return json({ enqueued: data });
  }

  if (body?.action === "propose_doc_move") {
    const userId = body?.user_id;
    if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) {
      return json({ error: "Invalid owner identifier." }, 400);
    }
    const source = validateDocRelativePath(body?.source_path);
    const dest = validateDocMove(body?.source_path, body?.dest_folder);
    if (!source || !dest) {
      return json({ error: "Move must name a relative source file and a different destination folder; filename never changes." }, 400);
    }
    // Proposal only: nothing moves until Christina approves that exact
    // proposal (approve_doc_move_proposal), which enqueues doc_move_file.
    const { data, error } = await admin.rpc("propose_doc_move", {
      p_user_id: userId,
      p_source_path: source,
      p_dest_folder: validateDocRelativePath(body?.dest_folder),
      p_reason: typeof body?.reason === "string" ? body.reason.slice(0, 1000) : "",
    });
    if (error) return json({ error: String(error.message || "Proposal failed.") }, 400);
    return json({ proposed: data });
  }

  if (body?.action === "enqueue_maily_draft") {
    const userId = body?.user_id;
    const taskId = body?.task_id;
    const uuid = /^[0-9a-f-]{36}$/i;
    if (typeof userId !== "string" || !uuid.test(userId) ||
        typeof taskId !== "string" || !uuid.test(taskId)) {
      return json({ error: "Invalid owner or task identifier." }, 400);
    }
    // Owner-approved enqueue is the approval (Tasky model); the RPC
    // validates Maily assignment/approval/stop, claim re-enforces it.
    // Draft only: nothing is sent, ever, by this worker.
    const { data, error } = await admin.rpc("enqueue_maily_draft", {
      p_user_id: userId,
      p_task_id: taskId,
      p_requested_by: "Boss Bot",
    });
    if (error) return json({ error: String(error.message || "Enqueue failed.") }, 400);
    return json({ enqueued: data });
  }

  if (body?.action === "enqueue_scout_scan") {
    const userId = body?.user_id;
    if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) {
      return json({ error: "Invalid owner identifier." }, 400);
    }
    const scanDate = typeof body?.scan_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.scan_date)
      ? body.scan_date
      : null;
    const { data, error } = await admin.rpc("enqueue_scout_scan", {
      p_user_id: userId,
      p_scan_date: scanDate,
      p_requested_by: "Boss Bot",
    });
    if (error) return json({ error: String(error.message || "Enqueue failed.") }, 400);
    return json({ enqueued: data });
  }


  if (body?.action === "enqueue_scout_research") {
    const userId = body?.user_id;
    const taskId = body?.task_id;
    const uuid = /^[0-9a-f-]{36}$/i;
    if (typeof userId !== "string" || !uuid.test(userId) ||
        typeof taskId !== "string" || !uuid.test(taskId)) {
      return json({ error: "Invalid owner or task identifier." }, 400);
    }
    // Owner-approved enqueue; RPC validates Scout assignment, approval
    // gate, Emergency Stop, and daily/monthly caps before queueing.
    const { data, error } = await admin.rpc("enqueue_scout_research", {
      p_user_id: userId,
      p_task_id: taskId,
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
        throw new Error(`Action type not allowlisted in worker: ${String(job.action_type)}`);
      }
      const now = new Date();
      const today = now.toISOString().slice(0, 10);
      let output: unknown;
      let resultText: string;

      if (job.action_type === "deadline_scan" || job.action_type === "boss_verify_deadline_scan") {
        const scanDate = typeof job.input_payload?.scan_date === "string"
          ? job.input_payload.scan_date
          : today;
        const { data: tasks, error: taskError } = await admin
          .from("tasks")
          .select("id,title,status,priority,due_date,assigned_to")
          .eq("user_id", job.user_id)
          .neq("status", "Done")
          .limit(1000);
        if (taskError) throw new Error(String(taskError.message || "Task scan failed."));
        const fresh = summarizeDeadlines((tasks ?? []) as TaskRow[], scanDate, now.toISOString());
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
      } else if (job.action_type === "brainy_analysis_scan" || job.action_type === "boss_verify_brainy_scan") {
        const scanDate = typeof job.input_payload?.scan_date === "string"
          ? job.input_payload.scan_date
          : today;
        const { data: tasks, error: taskError } = await admin
          .from("tasks")
          .select("id,title,status,priority,due_date,assigned_to,category,created_at,updated_at,completed_at")
          .eq("user_id", job.user_id)
          .limit(1000);
        if (taskError) throw new Error(String(taskError.message || "Task analysis failed."));
        const fresh = summarizeBrainy((tasks ?? []) as TaskRow[], scanDate, now.toISOString());
        if (job.action_type === "brainy_analysis_scan") {
          output = fresh;
          resultText =
            `Brainy analysis complete: ${fresh.counts.open} open, ${fresh.counts.blocked} blocked, ` +
            `${fresh.counts.unassigned_open} unassigned, ${fresh.counts.undated_open} undated, ` +
            `${fresh.counts.overdue_open} overdue, ${fresh.counts.stale_open} stale, ` +
            `${fresh.counts.completed_last_7_days} completed in last 7 days (${fresh.counts.total} total tasks).`;
        } else {
          const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
          if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
          const { data: parent, error: parentError } = await admin
            .from("bot_jobs")
            .select("id,output_payload,status")
            .eq("id", parentId)
            .eq("user_id", job.user_id)
            .single();
          if (parentError || !parent) throw new Error("Parent brainy_analysis_scan job not found.");
          const verification = verifyBrainyEvidence(parentId, parent.output_payload, fresh, now.toISOString());
          output = verification;
          resultText = verification.verified
            ? "Boss verification passed: Brainy evidence counts match a fresh scan."
            : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
        }
      } else if (job.action_type === "secretary_daily_report" || job.action_type === "boss_verify_secretary_report") {
        const reportDate = typeof job.input_payload?.report_date === "string"
          ? job.input_payload.report_date
          : today;
        const { data: tasks, error: taskError } = await admin
          .from("tasks")
          .select("id,title,status,priority,due_date,assigned_to,created_at,completed_at")
          .eq("user_id", job.user_id)
          .limit(1000);
        if (taskError) throw new Error(String(taskError.message || "Task read failed."));
        const { data: jobs, error: jobError } = await admin
          .from("bot_jobs")
          .select("id,title,status,action_type,approval_status,created_at,completed_at,verified_at")
          .eq("user_id", job.user_id)
          .limit(1000);
        if (jobError) throw new Error(String(jobError.message || "Bot job read failed."));
        const fresh = summarizeSecretary(
          (tasks ?? []) as TaskRow[], (jobs ?? []) as BotJobRow[], reportDate, now.toISOString());
        if (job.action_type === "secretary_daily_report") {
          output = fresh;
          resultText = fresh.summary;
        } else {
          const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
          if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
          const { data: parent, error: parentError } = await admin
            .from("bot_jobs")
            .select("id,output_payload,status")
            .eq("id", parentId)
            .eq("user_id", job.user_id)
            .single();
          if (parentError || !parent) throw new Error("Parent secretary_daily_report job not found.");
          const verification = verifySecretaryEvidence(parentId, parent.output_payload, fresh, now.toISOString());
          output = verification;
          resultText = verification.verified
            ? "Boss verification passed: Secretary report counts match a fresh recount."
            : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
        }
      } else if (job.action_type === "pm_delivery_scan" || job.action_type === "boss_verify_pm_scan") {
        const scanDate = typeof job.input_payload?.scan_date === "string"
          ? job.input_payload.scan_date
          : today;
        const { data: tasks, error: taskError } = await admin
          .from("tasks")
          .select("id,title,status,priority,due_date,assigned_to,category")
          .eq("user_id", job.user_id)
          .neq("status", "Done")
          .limit(1000);
        if (taskError) throw new Error(String(taskError.message || "Delivery scan failed."));
        const fresh = summarizeProgramManager((tasks ?? []) as TaskRow[], scanDate, now.toISOString());
        if (job.action_type === "pm_delivery_scan") {
          output = fresh;
          resultText =
            `Program Manager delivery scan complete: ${fresh.total_open} open across ` +
            `${Object.keys(fresh.lanes).length} lane(s), ${fresh.risk_count} at risk ` +
            `(blocked or overdue high-priority), ${fresh.multi_assignee_count} multi-assignee handoff candidate(s).`;
        } else {
          const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
          if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
          const { data: parent, error: parentError } = await admin
            .from("bot_jobs")
            .select("id,output_payload,status")
            .eq("id", parentId)
            .eq("user_id", job.user_id)
            .single();
          if (parentError || !parent) throw new Error("Parent pm_delivery_scan job not found.");
          const verification = verifyPmEvidence(parentId, parent.output_payload, fresh, now.toISOString());
          output = verification;
          resultText = verification.verified
            ? "Boss verification passed: Program Manager lanes and risk counts match a fresh scan."
            : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
        }
      } else if (job.action_type === "build_records_scan" || job.action_type === "boss_verify_build_scan") {
        const scanDate = typeof job.input_payload?.scan_date === "string"
          ? job.input_payload.scan_date
          : today;
        const { data: tasks, error: taskError } = await admin
          .from("tasks")
          .select("id,title,status,priority,due_date,assigned_to,category,updated_at,expected_outcome")
          .eq("user_id", job.user_id)
          .neq("status", "Done")
          .limit(1000);
        if (taskError) throw new Error(String(taskError.message || "Build records scan failed."));
        const fresh = summarizeBuildRecords((tasks ?? []) as TaskRow[], scanDate, now.toISOString());
        if (job.action_type === "build_records_scan") {
          output = fresh;
          resultText =
            `Build Secretary records scan complete: ${fresh.total_open} open build task(s), ` +
            `${fresh.stale_count} stale, ${fresh.undated_count} undated, ` +
            `${fresh.unassigned_count} unassigned, ${fresh.missing_outcome_count} missing expected outcome, ` +
            `${fresh.blocked_count} blocked.`;
        } else {
          const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
          if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
          const { data: parent, error: parentError } = await admin
            .from("bot_jobs")
            .select("id,output_payload,status")
            .eq("id", parentId)
            .eq("user_id", job.user_id)
            .single();
          if (parentError || !parent) throw new Error("Parent build_records_scan job not found.");
          const verification = verifyBuildEvidence(parentId, parent.output_payload, fresh, now.toISOString());
          output = verification;
          resultText = verification.verified
            ? "Boss verification passed: Build Secretary counts and lists match a fresh scan."
            : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
        }
      } else if (job.action_type === "security_board_scan" || job.action_type === "boss_verify_security_scan") {
        const scanDate = typeof job.input_payload?.scan_date === "string"
          ? job.input_payload.scan_date
          : today;
        const { data: tasks, error: taskError } = await admin
          .from("tasks")
          .select("id,title,status,priority,due_date,assigned_to,category")
          .eq("user_id", job.user_id)
          .neq("status", "Done")
          .limit(1000);
        if (taskError) throw new Error(String(taskError.message || "Security task scan failed."));
        const { data: jobs, error: jobError } = await admin
          .from("bot_jobs")
          .select("id,title,status,action_type,approval_status,created_at,completed_at,verified_at")
          .eq("user_id", job.user_id)
          .limit(1000);
        if (jobError) throw new Error(String(jobError.message || "Bot job log scan failed."));
        // Emergency Stop state: read-only. If unreadable, report unknown
        // honestly (null) instead of guessing.
        let emergencyStopOn: boolean | null = null;
        const { data: control, error: controlError } = await admin
          .from("bot_execution_control")
          .select("is_stopped")
          .eq("user_id", job.user_id)
          .maybeSingle();
        if (!controlError) emergencyStopOn = control ? Boolean(control.is_stopped) : false;
        const fresh = summarizeSecurity(
          (tasks ?? []) as TaskRow[], (jobs ?? []) as BotJobRow[],
          scanDate, now.toISOString(), emergencyStopOn);
        if (job.action_type === "security_board_scan") {
          output = fresh;
          resultText =
            `Security board scan complete: ${fresh.non_allowlisted_count} active non-allowlisted job(s) ` +
            `(must be 0), ${fresh.awaiting_approval_count} awaiting approval, ` +
            `${fresh.unverified_old_count} old unverified, ${fresh.security_tasks_open} security task(s) open ` +
            `(${fresh.security_tasks_overdue} overdue), Emergency Stop ` +
            `${fresh.emergency_stop_on === null ? "unknown" : fresh.emergency_stop_on ? "ON" : "off"}.`;
        } else {
          const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
          if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
          const { data: parent, error: parentError } = await admin
            .from("bot_jobs")
            .select("id,output_payload,status")
            .eq("id", parentId)
            .eq("user_id", job.user_id)
            .single();
          if (parentError || !parent) throw new Error("Parent security_board_scan job not found.");
          const verification = verifySecurityEvidence(parentId, parent.output_payload, fresh, now.toISOString());
          output = verification;
          resultText = verification.verified
            ? "Boss verification passed: Security board and job-log counts match a fresh scan."
            : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
        }
      } else if (job.action_type === "cheer_wins_verify" || job.action_type === "boss_verify_cheer_wins") {
        const scanDate = typeof job.input_payload?.scan_date === "string"
          ? job.input_payload.scan_date
          : today;
        const { data: tasks, error: taskError } = await admin
          .from("tasks")
          .select("id,title,status,priority,due_date,assigned_to,category,completed_at")
          .eq("user_id", job.user_id)
          .eq("status", "Done")
          .limit(1000);
        if (taskError) throw new Error(String(taskError.message || "Done task scan failed."));
        const { data: wins, error: winError } = await admin
          .from("daily_logs")
          .select("id,entry_date,text,entry_type,created_at")
          .eq("user_id", job.user_id)
          // Live wins are Progress rows with the cheer pattern (no
          // Accomplishment rows exist live); fetch both types and let
          // summarizeCheer/isCheerWin apply the exact deterministic filter.
          .in("entry_type", ["Accomplishment", "Progress"])
          .limit(1000);
        if (winError) throw new Error(String(winError.message || "Wins scan failed (check daily_logs.entry_type)."));
        const fresh = summarizeCheer(
          (tasks ?? []) as TaskRow[], (wins ?? []) as WinRow[],
          scanDate, now.toISOString());
        if (job.action_type === "cheer_wins_verify") {
          output = fresh;
          resultText =
            `Cheer wins verify complete: ${fresh.done_count} Done task(s), ${fresh.wins_count} win(s) recorded, ` +
            `${fresh.matched_count} matched, ${fresh.missing_win_count} Done without a win, ` +
            `${fresh.orphan_win_count} win(s) without a Done task, ${fresh.ambiguous_count} ambiguous ` +
            `(normalized-title matching). Nothing posted.`;
        } else {
          const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
          if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
          const { data: parent, error: parentError } = await admin
            .from("bot_jobs")
            .select("id,output_payload,status")
            .eq("id", parentId)
            .eq("user_id", job.user_id)
            .single();
          if (parentError || !parent) throw new Error("Parent cheer_wins_verify job not found.");
          const verification = verifyCheerEvidence(parentId, parent.output_payload, fresh, now.toISOString());
          output = verification;
          resultText = verification.verified
            ? "Boss verification passed: Cheer Done-vs-wins counts and lists match a fresh scan."
            : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
        }
      } else if (job.action_type === "doc_metadata_scan" || job.action_type === "boss_verify_doc_scan") {
        const scanDate = typeof job.input_payload?.scan_date === "string"
          ? job.input_payload.scan_date
          : today;
        // Metadata ONLY: recursive Storage list under the owner prefix.
        // No download, no signed URLs, no move/rename/delete calls exist
        // in this branch. Folder entries have id=null in list results.
        const objects: DocObjectRow[] = [];
        const walk = async (folder: string, depth: number): Promise<void> => {
          if (depth > 8 || objects.length >= 1000) return;
          const prefix = [job.user_id, folder].filter(Boolean).join("/");
          const { data, error } = await admin.storage.from(DOC_BUCKET).list(prefix, {
            limit: 1000, sortBy: { column: "name", order: "asc" },
          });
          if (error) throw new Error(String(error.message || "Storage metadata list failed (check bucket private-documents)."));
          for (const item of data ?? []) {
            if (!item.name) continue;
            const rel = [folder, item.name].filter(Boolean).join("/");
            if (!item.id) { await walk(rel, depth + 1); continue; }
            objects.push({
              path: rel,
              size_bytes: typeof item.metadata?.size === "number" ? item.metadata.size : null,
              created_at: item.created_at ?? null,
              updated_at: item.updated_at ?? null,
            });
            if (objects.length >= 1000) return;
          }
        };
        await walk("", 0);
        const fresh = summarizeDocMetadata(objects, scanDate, now.toISOString());
        if (job.action_type === "doc_metadata_scan") {
          output = fresh;
          resultText =
            `Doc metadata scan complete: ${fresh.total_objects} object(s) in ${fresh.bucket}, ` +
            `${fresh.total_bytes} byte(s), ${Object.keys(fresh.folders).length} top folder(s), ` +
            `${fresh.needs_review_count} in Needs Review, ${fresh.unfiled_count} unfiled at root. ` +
            `Metadata only; nothing read, moved, renamed, or deleted.`;
        } else {
          const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
          if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
          const { data: parent, error: parentError } = await admin
            .from("bot_jobs")
            .select("id,output_payload,status")
            .eq("id", parentId)
            .eq("user_id", job.user_id)
            .single();
          if (parentError || !parent) throw new Error("Parent doc_metadata_scan job not found.");
          const verification = verifyDocEvidence(parentId, parent.output_payload, fresh, now.toISOString());
          output = verification;
          resultText = verification.verified
            ? "Boss verification passed: Doc metadata counts and folders match a fresh scan."
            : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
        }
      } else if (job.action_type === "doc_read_file" || job.action_type === "boss_verify_doc_read" ||
                 job.action_type === "doc_move_file" || job.action_type === "boss_verify_doc_move") {
        // Read: one owner-named text file inside the owner prefix, size
        // checked from metadata BEFORE download, excerpt capped.
        // Move: only an owner-approved exact proposal, same filename,
        // destination must not exist; storage.move is the only write.
        // No delete/rename/share/publish call exists in this branch.
        const listParent = async (relPath: string) => {
          const parts = relPath.split("/");
          const name = parts.pop() as string;
          const prefix = [job.user_id, ...parts].join("/");
          const { data, error } = await admin.storage.from(DOC_BUCKET).list(prefix, {
            limit: 1000, search: name,
          });
          if (error) throw new Error(String(error.message || "Storage list failed."));
          return (data ?? []).find((item: any) => item.name === name && item.id) ?? null;
        };
        const readFile = async (relPath: string) => {
          const meta: any = await listParent(relPath);
          if (!meta) throw new Error(`File not found in owner folder: ${relPath}`);
          const size = typeof meta.metadata?.size === "number" ? meta.metadata.size : null;
          if (size !== null && size > DOC_READ_MAX_BYTES) {
            throw new Error(`File is ${size} bytes; Doc read cap is ${DOC_READ_MAX_BYTES}. Refusing.`);
          }
          const { data, error } = await admin.storage.from(DOC_BUCKET)
            .download(`${job.user_id}/${relPath}`);
          if (error || !data) throw new Error(String(error?.message || "Download failed."));
          const buf = await data.arrayBuffer();
          if (buf.byteLength > DOC_READ_MAX_BYTES) {
            throw new Error("Downloaded file exceeds Doc read cap; refusing.");
          }
          const digest = await crypto.subtle.digest("SHA-256", buf);
          const sha256 = [...new Uint8Array(digest)]
            .map((b) => b.toString(16).padStart(2, "0")).join("");
          const text = new TextDecoder("utf-8", { fatal: false }).decode(buf);
          return buildDocReadEvidence({
            path: relPath, text, sha256,
            sizeBytes: size ?? buf.byteLength, readAt: now.toISOString(),
          });
        };
        const parentOutput = async (label: string) => {
          const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
          if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
          const { data: parent, error: parentError } = await admin
            .from("bot_jobs").select("id,output_payload,status")
            .eq("id", parentId).eq("user_id", job.user_id).single();
          if (parentError || !parent) throw new Error(`Parent ${label} job not found.`);
          return { parentId, parent };
        };
        if (job.action_type === "doc_read_file") {
          const path = validateDocRelativePath(job.input_payload?.path);
          if (!path || !isDocReadablePath(path)) throw new Error("Doc read job path is not an approved text file path.");
          const evidence = await readFile(path);
          output = evidence;
          resultText =
            `Doc read complete: "${path}" (${evidence.size_bytes} bytes, ` +
            `${evidence.word_count} words). Excerpt capped; nothing modified, deleted, or published.`;
        } else if (job.action_type === "boss_verify_doc_read") {
          const { parentId, parent } = await parentOutput("doc_read_file");
          const path = validateDocRelativePath((parent.output_payload as any)?.path);
          let fresh = null;
          if (path && isDocReadablePath(path)) {
            try { fresh = await readFile(path); } catch { fresh = null; }
          }
          const verification = verifyDocReadEvidence(parentId, parent.output_payload, fresh, now.toISOString());
          output = verification;
          resultText = verification.verified
            ? "Boss verification passed: Doc read hash/counts/excerpt match a fresh re-read."
            : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
        } else {
          const readProposal = async (proposalId: string): Promise<DocMoveProposal> => {
            const { data, error } = await admin.rpc("doc_move_proposal_check", {
              p_user_id: job.user_id, p_proposal_id: proposalId,
            });
            if (error || !data) throw new Error(String(error?.message || "Move proposal check failed."));
            return data as DocMoveProposal;
          };
          if (job.action_type === "doc_move_file") {
            const proposalId = job.input_payload?.proposal_id;
            if (typeof proposalId !== "string") throw new Error("Doc move job has no proposal_id.");
            const proposal = await readProposal(proposalId);
            if (proposal.status === "applied") {
              // Idempotent retry after a lost completion: verify state, do not move again.
              if (!(await listParent(proposal.dest_path)) || (await listParent(proposal.source_path))) {
                throw new Error("Proposal says applied but storage state does not match; refusing.");
              }
            } else {
              if (proposal.status !== "approved" || !proposal.decided_by || !proposal.decided_at) {
                throw new Error("Move proposal is not owner-approved; refusing to move.");
              }
              if (validateDocMove(proposal.source_path, proposal.dest_folder) !== proposal.dest_path) {
                throw new Error("Proposal destination fails move validation; refusing.");
              }
              if (!(await listParent(proposal.source_path))) {
                throw new Error(`Source not found: ${proposal.source_path}`);
              }
              if (await listParent(proposal.dest_path)) {
                throw new Error(`Destination already exists, never overwrite: ${proposal.dest_path}`);
              }
              const { error } = await admin.storage.from(DOC_BUCKET).move(
                `${job.user_id}/${proposal.source_path}`,
                `${job.user_id}/${proposal.dest_path}`,
              );
              if (error) throw new Error(String(error.message || "Storage move failed."));
              const { data: marked, error: markError } = await admin.rpc("mark_doc_move_applied", {
                p_user_id: job.user_id, p_proposal_id: proposalId, p_job_id: job.id,
              });
              if (markError) throw new Error(String(markError.message || "Mark applied failed."));
              proposal.applied_at = String(marked?.applied_at ?? now.toISOString());
            }
            output = buildDocMoveEvidence(proposal, proposal.applied_at ?? now.toISOString());
            resultText =
              `Approved Doc move complete: "${proposal.source_path}" -> "${proposal.dest_path}". ` +
              `Same filename; nothing renamed, overwritten, or deleted.`;
          } else {
            const { parentId, parent } = await parentOutput("doc_move_file");
            const proposalId = (parent.output_payload as any)?.proposal_id ??
              job.input_payload?.proposal_id;
            let proposal: DocMoveProposal | null = null;
            let sourceExists = false;
            let destExists = false;
            if (typeof proposalId === "string") {
              try { proposal = await readProposal(proposalId); } catch { proposal = null; }
            }
            if (proposal) {
              sourceExists = Boolean(await listParent(proposal.source_path));
              destExists = Boolean(await listParent(proposal.dest_path));
            }
            const verification = verifyDocMoveEvidence(
              parentId, parent.output_payload, proposal, sourceExists, destExists, now.toISOString());
            output = verification;
            resultText = verification.verified
              ? "Boss verification passed: approved Doc move is at destination, gone from source, filename unchanged."
              : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
          }
        }
      } else if (job.action_type === "maily_draft" || job.action_type === "boss_verify_maily_draft") {
        // Draft only. The task is re-read through the guarded check RPC;
        // assignment + owner-approval gate are re-checked at execution
        // time, not only enqueue. No email connector, no recipient, no
        // send call exists in this branch — or anywhere in this worker.
        const readMailyTask = async (taskId: string): Promise<any> => {
          const { data, error } = await admin.rpc("maily_task_check", {
            p_user_id: job.user_id, p_task_id: taskId,
          });
          if (error || !data) throw new Error(String(error?.message || "Maily task check failed."));
          return data;
        };
        const approvalGateOk = (t: any): boolean =>
          !t.approval_required ||
          (t.approval_status === "approved" &&
            t.owner_approved_by === job.user_id &&
            Boolean(t.owner_approved_at));
        if (job.action_type === "maily_draft") {
          const taskId = job.input_payload?.task_id ?? job.task_id;
          if (typeof taskId !== "string") throw new Error("Maily job has no task_id.");
          const task = await readMailyTask(taskId);
          if (task.assigned_to !== "Maily") {
            throw new Error(`Task is assigned to ${task.assigned_to ?? "nobody"}, not Maily.`);
          }
          if (!approvalGateOk(task)) {
            throw new Error("Task requires owner approval before Maily can draft for it.");
          }
          const evidence = buildMailyDraft(task as MailyTaskRow, now.toISOString());
          output = evidence;
          resultText =
            `Maily draft ready for "${evidence.task_title}": subject ` +
            `"${evidence.draft_subject}", status pending_owner_approval. ` +
            `Nothing sent — Christina reviews, copies, and sends herself.`;
        } else {
          const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
          if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
          const { data: parent, error: parentError } = await admin
            .from("bot_jobs")
            .select("id,output_payload,status,task_id")
            .eq("id", parentId)
            .eq("user_id", job.user_id)
            .single();
          if (parentError || !parent) throw new Error("Parent maily_draft job not found.");
          const taskId = (parent.output_payload as any)?.task_id ?? parent.task_id ??
            job.input_payload?.task_id;
          let freshTask: MailyTaskRow | null = null;
          let sendJobCount = 0;
          if (typeof taskId === "string") {
            try { freshTask = await readMailyTask(taskId) as MailyTaskRow; } catch { freshTask = null; }
            // No send action type is allowlisted; this count must stay 0.
            const { count, error: countError } = await admin
              .from("bot_jobs")
              .select("id", { count: "exact", head: true })
              .eq("user_id", job.user_id)
              .eq("task_id", taskId)
              .in("action_type", ["maily_send", "send_email", "email_send", "maily_send_email"]);
            if (countError) throw new Error(String(countError.message || "Send-job check failed."));
            sendJobCount = count ?? 0;
          }
          const verification = verifyMailyEvidence(
            parentId, parent.output_payload, freshTask, sendJobCount, now.toISOString());
          output = verification;
          resultText = verification.verified
            ? "Boss verification passed: Maily draft matches the task template, is pending owner approval, and nothing was sent."
            : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
        }
      } else if (job.action_type === "scout_research_queue_scan" || job.action_type === "boss_verify_scout_scan") {
        const scanDate = typeof job.input_payload?.scan_date === "string"
          ? job.input_payload.scan_date
          : today;
        // Queue report ONLY: reads tasks, identifies Scout research by
        // assignee token. No web/fetch/search call exists in this branch.
        const { data: tasks, error: taskError } = await admin
          .from("tasks")
          .select("id,title,status,priority,due_date,assigned_to,category,created_at,notes,expected_outcome")
          .eq("user_id", job.user_id)
          .limit(1000);
        if (taskError) throw new Error(String(taskError.message || "Scout queue scan failed."));
        const fresh = summarizeScout((tasks ?? []) as TaskRow[], scanDate, now.toISOString());
        if (job.action_type === "scout_research_queue_scan") {
          output = fresh;
          resultText =
            `Scout research queue scan complete: ${fresh.research_open} open research task(s) ` +
            `(${fresh.research_total} total, ${fresh.research_done} Done), ` +
            `${fresh.missing_evidence_count} lacking a source URL, ${fresh.overdue_count} overdue, ` +
            `${fresh.blocked_count} blocked. Queue report only; no web access, no findings invented.`;
        } else {
          const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
          if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
          const { data: parent, error: parentError } = await admin
            .from("bot_jobs")
            .select("id,output_payload,status")
            .eq("id", parentId)
            .eq("user_id", job.user_id)
            .single();
          if (parentError || !parent) throw new Error("Parent scout_research_queue_scan job not found.");
          const verification = verifyScoutEvidence(parentId, parent.output_payload, fresh, now.toISOString());
          output = verification;
          resultText = verification.verified
            ? "Boss verification passed: Scout queue counts and lists match a fresh scan."
            : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
        }
      } else if (job.action_type === "scout_web_research" || job.action_type === "boss_verify_scout_research") {
        // Real research: Tavily basic search only, owner-approved task,
        // caps enforced at enqueue and re-checked here via usage RPC.
        // Findings are cited snippets in job evidence; nothing published.
        const readScoutTask = async (taskId: string): Promise<any> => {
          const { data, error } = await admin.rpc("scout_research_task_check", {
            p_user_id: job.user_id, p_task_id: taskId,
          });
          if (error || !data) throw new Error(String(error?.message || "Scout task check failed."));
          return data;
        };
        if (job.action_type === "scout_web_research") {
          const taskId = job.input_payload?.task_id ?? job.task_id;
          if (typeof taskId !== "string") throw new Error("Scout research job has no task_id.");
          const task = await readScoutTask(taskId);
          if (!isScoutResearchAssignee(task.assigned_to)) {
            throw new Error(`Task is assigned to ${task.assigned_to ?? "nobody"}, not Scout.`);
          }
          if (!scoutApprovalGateOk(task, job.user_id)) {
            throw new Error("Task requires owner approval before Scout can research it.");
          }
          const { data: usage, error: usageError } = await admin.rpc("scout_research_usage", {
            p_user_id: job.user_id,
          });
          if (usageError) throw new Error(String(usageError.message || "Scout usage check failed."));
          if ((usage?.credits_this_month ?? 0) + SCOUT_RESEARCH_CAPS.max_searches_per_task >
              SCOUT_RESEARCH_CAPS.max_credits_per_month) {
            throw new Error("Scout monthly credit cap reached; stopping, not spending.");
          }
          const tavilyKey = Deno.env.get("TAVILY_API_KEY");
          if (!tavilyKey) throw new Error("TAVILY_API_KEY secret is not set in Edge Function secrets.");
          const queries = buildScoutQueries(task);
          const perQuery: ReturnType<typeof normalizeTavilyResults>[] = [];
          for (const query of queries) {
            const res = await fetch("https://api.tavily.com/search", {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${tavilyKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                query,
                search_depth: SCOUT_RESEARCH_CAPS.search_depth,
                max_results: SCOUT_RESEARCH_CAPS.max_results_per_search,
                include_answer: false,
                include_raw_content: false,
              }),
            });
            if (!res.ok) {
              // Never echo the key or provider body; status only.
              throw new Error(`Tavily search failed with status ${res.status}; Scout stopped.`);
            }
            perQuery.push(normalizeTavilyResults(await res.json(), query, now.toISOString()));
          }
          const evidence = buildScoutResearchEvidence(task, queries, perQuery, now.toISOString());
          if (evidence.findings_count === 0) {
            throw new Error("Tavily returned no cited findings; nothing stored as a finding.");
          }
          output = evidence;
          resultText =
            `Scout research complete for "${evidence.task_title}": ${evidence.findings_count} cited finding(s) ` +
            `(${evidence.reputable_count} reputable, ${evidence.flagged_count} flagged for review), ` +
            `${evidence.searches_used} basic search(es), ${evidence.credits_used} credit(s). Nothing published.`;
        } else {
          const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
          if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
          const { data: parent, error: parentError } = await admin
            .from("bot_jobs")
            .select("id,output_payload,status,task_id")
            .eq("id", parentId)
            .eq("user_id", job.user_id)
            .single();
          if (parentError || !parent) throw new Error("Parent scout_web_research job not found.");
          const taskId = (parent.output_payload as any)?.task_id ?? parent.task_id ??
            job.input_payload?.task_id;
          let freshTask: any = null;
          if (typeof taskId === "string") {
            try { freshTask = await readScoutTask(taskId); } catch { freshTask = null; }
          }
          const verification = verifyScoutResearchEvidence(
            parentId, parent.output_payload, freshTask, job.user_id, now.toISOString());
          output = verification;
          resultText = verification.verified
            ? "Boss verification passed: Scout findings are cited, caps respected, approval gate passes, nothing published."
            : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
        }
      } else if (job.action_type === "task_edit_apply" || job.action_type === "boss_verify_task_edit") {
        // Approval-gated task edits: apply ONLY a proposal Christina
        // approved exactly; Boss re-reads proposal + task. No deletes.
        const readProposal = async (proposalId: string): Promise<TaskEditProposal> => {
          const { data, error } = await admin.rpc("task_edit_proposal_check", {
            p_user_id: job.user_id, p_proposal_id: proposalId,
          });
          if (error || !data) throw new Error(String(error?.message || "Proposal check failed."));
          return data as TaskEditProposal;
        };
        if (job.action_type === "task_edit_apply") {
          const proposalId = job.input_payload?.proposal_id;
          if (typeof proposalId !== "string") throw new Error("Task edit job has no proposal_id.");
          const before = await readProposal(proposalId);
          if (before.status !== "approved" || !before.decided_by || !before.decided_at) {
            throw new Error("Proposal is not owner-approved; refusing to apply.");
          }
          if (validateTaskEditValue(before.field_name, before.proposed_value) === null) {
            throw new Error("Approved value fails field validation; refusing to apply.");
          }
          const { data: applied, error } = await admin.rpc("apply_approved_task_edit", {
            p_user_id: job.user_id, p_proposal_id: proposalId, p_job_id: job.id,
          });
          if (error) throw new Error(String(error.message || "Apply failed."));
          const after = await readProposal(proposalId);
          if (after.status !== "applied") throw new Error("Proposal did not reach applied state.");
          output = buildTaskEditEvidence(after, String(applied?.applied_at ?? now.toISOString()));
          resultText =
            `Approved task edit applied: ${after.field_name} ` +
            `${after.current_value ?? "(empty)"} -> ${after.proposed_value} ` +
            `on "${after.task_title ?? after.task_id}". Nothing deleted.`;
        } else {
          const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
          if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
          const { data: parent, error: parentError } = await admin
            .from("bot_jobs")
            .select("id,output_payload,status")
            .eq("id", parentId)
            .eq("user_id", job.user_id)
            .single();
          if (parentError || !parent) throw new Error("Parent task_edit_apply job not found.");
          const proposalId = (parent.output_payload as any)?.proposal_id ??
            job.input_payload?.proposal_id;
          let fresh: TaskEditProposal | null = null;
          if (typeof proposalId === "string") {
            try { fresh = await readProposal(proposalId); } catch { fresh = null; }
          }
          const verification = verifyTaskEditEvidence(
            parentId, parent.output_payload, fresh, now.toISOString());
          output = verification;
          resultText = verification.verified
            ? "Boss verification passed: approved task edit is applied exactly, nothing deleted."
            : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
        }
      } else if (job.action_type === "tasky_execute_task") {
        const taskId = job.input_payload?.task_id ?? job.task_id;
        if (typeof taskId !== "string") throw new Error("Tasky job has no task_id.");
        const readCheck = async (): Promise<TaskCheck> => {
          const { data, error } = await admin.rpc("tasky_task_check", {
            p_user_id: job.user_id, p_task_id: taskId,
          });
          if (error || !data) throw new Error(String(error?.message || "Task check failed."));
          return data as TaskCheck;
        };
        let check = await readCheck();
        if (check.assigned_to !== "Tasky") {
          throw new Error(`Task is assigned to ${check.assigned_to ?? "nobody"}, not Tasky.`);
        }
        const beforeStatus = check.status;
        // Planned -> In Progress first (guarded RPC; no-op states refused there).
        if (check.status === "Planned" || check.status === "Blocked") {
          const { error } = await admin.rpc("tasky_update_task_status", {
            p_user_id: job.user_id, p_task_id: taskId, p_new_status: "In Progress",
          });
          if (error) throw new Error(String(error.message || "Status update failed."));
          check = await readCheck();
        }
        const evidence = decideTaskyOutcome(check, today, now.toISOString());
        evidence.before_status = beforeStatus;
        if (evidence.after_status !== check.status) {
          const { error } = await admin.rpc("tasky_update_task_status", {
            p_user_id: job.user_id, p_task_id: taskId, p_new_status: evidence.after_status,
          });
          if (error) throw new Error(String(error.message || "Status update failed."));
        }
        output = evidence;
        resultText =
          `Tasky executed "${check.title}": ${beforeStatus} -> ${evidence.after_status}; ` +
          `steps ${evidence.steps.done}/${evidence.steps.total} done, due ${evidence.due_state}` +
          (evidence.blockers.length ? `; blockers: ${evidence.blockers.join("; ")}` : "") + ".";
      } else if (job.action_type === "boss_verify_tasky_task") {
        const parentId = job.parent_job_id ?? job.input_payload?.parent_job_id;
        if (typeof parentId !== "string") throw new Error("Verification job has no parent job.");
        const { data: parent, error: parentError } = await admin
          .from("bot_jobs")
          .select("id,output_payload,status")
          .eq("id", parentId)
          .eq("user_id", job.user_id)
          .single();
        if (parentError || !parent) throw new Error("Parent tasky_execute_task job not found.");
        const taskId = (parent.output_payload as any)?.task_id ?? job.input_payload?.task_id;
        let freshCheck: TaskCheck | null = null;
        if (typeof taskId === "string") {
          const { data, error } = await admin.rpc("tasky_task_check", {
            p_user_id: job.user_id, p_task_id: taskId,
          });
          if (!error && data) freshCheck = data as TaskCheck;
        }
        const verification = verifyTaskyEvidence(parentId, parent.output_payload, freshCheck, now.toISOString());
        output = verification;
        resultText = verification.verified
          ? "Boss verification passed: task status and step counts match Tasky evidence."
          : `Boss verification found mismatches: ${verification.mismatches.join("; ")}`;
      } else {
        throw new Error(`Action type not allowlisted in worker: ${String(job.action_type)}`);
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
