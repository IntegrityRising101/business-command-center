// Owner-authenticated proposal endpoint for the shared bot execution bridge.
// Raw task_id/bot_name direct-assignment requests are intentionally rejected.
// Proposal creation is safe while Safe Mode is ON; only explicit approval queues work.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {
  taskAssignmentBindingHash,
  taskAssignmentSnapshot,
  taskVersionHash,
} from "../_shared/proposal-binding.ts";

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

const CORE_BOTS = new Set([
  "Boss Bot", "Tasky", "Deadline Bot", "Doc Bot",
  "Scout", "Brainy", "Maily", "Cheer Bot",
]);
const PROPOSER_BOTS = new Set(["Boss Bot", "Tasky"]);
const WORKER_ID = "integrity-bot-action-worker";
const TASK_FIELDS =
  "id,title,status,assigned_to,approval_required,approval_status,owner_approved_by";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function proposalRow(value: unknown): Record<string, unknown> | null {
  if (Array.isArray(value)) return value.length ? asRecord(value[0]) : null;
  return value && typeof value === "object" ? asRecord(value) : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign-in required." }, 401);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const configuredOwnerId = Deno.env.get("BOT_BRIDGE_OWNER_ID");
  if (!url || !anonKey || !serviceKey || !configuredOwnerId) {
    return json({
      error: "Server configuration is incomplete. Set BOT_BRIDGE_OWNER_ID and the Supabase function secrets.",
    }, 503);
  }

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return json({ error: "Your session could not be verified." }, 401);

  const userId = authData.user.id;
  if (userId.toLowerCase() !== configuredOwnerId.toLowerCase()) {
    return json({ error: "This action is restricted to the configured Business Command Center owner." }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = asRecord(await req.json());
  } catch {
    return json({ error: "A valid JSON request is required." }, 400);
  }

  const action = body.action;
  if (action !== "propose" && action !== "approve" && action !== "reject" && action !== "resume" && action !== "safe_mode") {
    return json({
      error: "Unsupported action. Use action='propose', action='approve', or action='reject'.",
    }, 400);
  }

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Seeds the one global bridge row in fail-closed mode. A different owner
  // cannot replace the existing singleton owner.
  const { error: initializeError } = await admin.rpc("initialize_bot_bridge_owner", {
    p_owner_user_id: userId,
  });
  if (initializeError) {
    console.error("Bridge owner initialization rejected:", initializeError.message);
    return json({ error: "The execution bridge owner could not be verified." }, 403);
  }

  if (action === "safe_mode") {
    if (typeof body.enabled !== "boolean") {
      return json({ error: "Set enabled to true or false." }, 400);
    }
    const { data, error } = await admin.rpc("set_bot_bridge_safe_mode", {
      p_owner_user_id: userId,
      p_enabled: body.enabled,
    });
    if (error) {
      console.error("Safe Mode update failed:", error.message);
      return json({ error: "Safe Mode could not be updated." }, 400);
    }
    const config = asRecord(data);
    return json({ ok: true, global_safe_mode: config.global_safe_mode === true });
  }

  if (action === "propose") {
    const proposer = body.bot_name;
    const taskId = body.task_id;
    const assignee = body.assignee;
    const idempotencyKey = typeof body.idempotency_key === "string"
      ? body.idempotency_key
      : "";

    if (typeof proposer !== "string" || !PROPOSER_BOTS.has(proposer)) {
      return json({ error: "Only the Phase 1 enabled bots may propose task assignments." }, 400);
    }
    if (typeof taskId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
      return json({ error: "Invalid task identifier." }, 400);
    }
    if (typeof assignee !== "string" || !CORE_BOTS.has(assignee)) {
      return json({ error: "Choose one of the eight registered core bots as the assignee." }, 400);
    }
    if (idempotencyKey.length < 8 || idempotencyKey.length > 160) {
      return json({ error: "Invalid idempotency key." }, 400);
    }

    const { data: task, error: taskError } = await admin.from("tasks")
      .select(TASK_FIELDS).eq("id", taskId).eq("user_id", userId).maybeSingle();
    if (taskError) {
      console.error("Task read failed:", taskError.message);
      return json({ error: "The task could not be checked." }, 500);
    }
    if (!task) return json({ error: "Task not found in your owner account." }, 404);

    const snapshot = taskAssignmentSnapshot(task as Record<string, unknown>);
    const targetHash = await taskVersionHash(snapshot);
    const bindingHash = await taskAssignmentBindingHash({
      botName: proposer,
      actionType: "task.assign",
      targetType: "task",
      targetId: taskId,
      assignee,
      targetVersionHash: targetHash,
    });

    const { data, error } = await admin.rpc("create_task_assignment_proposal", {
      p_user_id: userId,
      p_bot_name: proposer,
      p_target_id: taskId,
      p_assignee: assignee,
      p_task_snapshot: snapshot,
      p_target_version_hash: targetHash,
      p_approval_binding_hash: bindingHash,
      p_idempotency_key: idempotencyKey,
    });
    if (error) {
      console.error("Proposal creation failed:", error.message);
      const status = /not found/i.test(error.message) ? 404
        : /already assigned|completed|changed|approval/i.test(error.message) ? 409 : 400;
      return json({ error: error.message }, status);
    }

    const proposal = proposalRow(data);
    if (!proposal?.id) return json({ error: "The proposal was not saved with a valid ID." }, 500);
    return json({
      ok: true,
      proposal: {
        id: proposal.id,
        status: proposal.status,
        bot_name: proposal.bot_name,
        action_type: proposal.action_type,
        target_id: proposal.target_id,
        assignee: asRecord(proposal.input_payload).assignee,
        expires_at: proposal.expires_at,
        idempotency_key: proposal.idempotency_key,
      },
      safe_mode_note: "Proposal saved. No task assignment or job execution occurred.",
    }, 201);
  }

  if (action === "reject") {
    const proposalId = body.proposal_id;
    if (typeof proposalId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(proposalId)) {
      return json({ error: "Invalid proposal identifier." }, 400);
    }
    const { data, error } = await admin.rpc("reject_task_assignment_proposal", {
      p_user_id: userId,
      p_proposal_id: proposalId,
    });
    if (error) {
      const status = /not awaiting|not found|expired/i.test(error.message) ? 409 : 400;
      return json({ error: error.message }, status);
    }
    const result = asRecord(data);
    return json({ ok: result.ok === true, proposal: result });
  }

  if (action === "resume") {
    const proposalId = body.proposal_id;
    if (typeof proposalId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(proposalId)) {
      return json({ error: "Invalid proposal identifier." }, 400);
    }
    const { data: proposal, error: proposalError } = await admin.from("bot_proposals")
      .select("id,user_id,status,bot_job_id,consumed_at")
      .eq("id", proposalId).eq("user_id", userId).maybeSingle();
    if (proposalError) return json({ error: "The queued proposal could not be loaded." }, 500);
    if (!proposal || proposal.status !== "queued" || !proposal.bot_job_id || !proposal.consumed_at) {
      return json({ error: "This proposal has no recoverable queued job." }, 409);
    }

    const { data: claimedRows, error: claimError } = await admin.rpc("claim_bot_job_by_id", {
      p_job_id: proposal.bot_job_id,
      p_user_id: userId,
      p_worker_id: WORKER_ID,
    });
    const claimed = Array.isArray(claimedRows) ? claimedRows[0] : null;
    if (claimError || !claimed?.claim_token) {
      const { data: job } = await admin.from("bot_jobs")
        .select("status,lease_expires_at,attempt_count,max_attempts,failure_code")
        .eq("id", proposal.bot_job_id).eq("user_id", userId).maybeSingle();
      return json({
        ok: false,
        queued: job?.status === "queued" || job?.status === "working",
        proposal_id: proposalId,
        job_id: proposal.bot_job_id,
        job_status: job?.status || "unknown",
        retry_at: job?.lease_expires_at || null,
        note: job?.failure_code === "max_attempts_exceeded"
          ? "The job reached its retry limit and was marked failed."
          : "The job is not claimable yet. If a worker lease is active, wait until it expires and retry.",
      }, 202);
    }

    const { data: completionData, error: completionError } = await admin.rpc(
      "complete_proposal_task_assignment",
      {
        p_job_id: proposal.bot_job_id,
        p_claim_token: claimed.claim_token,
        p_worker_id: WORKER_ID,
      },
    );
    if (completionError) {
      console.error("Resumed proposal completion failed:", completionError.message);
      return json({
        ok: false, queued: true, proposal_id: proposalId, job_id: proposal.bot_job_id,
        note: "The job remains recoverable. Wait for the worker lease to expire, then retry.",
      }, 202);
    }
    const completion = asRecord(completionData);
    if (completion.ok !== true) {
      const code = String(completion.code || "execution_not_confirmed");
      return json({ ok: false, queued: code === "claim_mismatch", code, proposal_id: proposalId, result: completion },
        code === "claim_mismatch" ? 202 : 409);
    }
    return json({
      ok: true, assigned: true,
      proposal: { id: proposalId, status: "completed" },
      task: { id: completion.task_id, assigned_to: completion.assigned_to },
      job: { id: completion.job_id, status: completion.job_status },
      evidence: completion.evidence,
    });
  }

  if (action === "approve") {
    const proposalId = body.proposal_id;
    if (typeof proposalId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(proposalId)) {
      return json({ error: "Invalid proposal identifier." }, 400);
    }

    const { data: proposalData, error: proposalError } = await admin.from("bot_proposals")
      .select("id,user_id,bot_name,action_type,target_type,target_id,input_payload,task_snapshot,target_version_hash,approval_binding_hash,status,expires_at")
      .eq("id", proposalId).eq("user_id", userId).maybeSingle();
    if (proposalError) return json({ error: "The proposal could not be loaded." }, 500);
    if (!proposalData) return json({ error: "Proposal not found in your owner account." }, 404);
    if (proposalData.status !== "pending") return json({ error: "This proposal is no longer awaiting approval." }, 409);

    const { data: task, error: taskError } = await admin.from("tasks")
      .select(TASK_FIELDS).eq("id", proposalData.target_id).eq("user_id", userId).maybeSingle();
    if (taskError) return json({ error: "The target task could not be rechecked." }, 500);

    // If the task disappeared, deliberately send a nonmatching sentinel hash.
    // SQL then commits stale_invalidated rather than attempting execution.
    const snapshot = task
      ? taskAssignmentSnapshot(task as Record<string, unknown>)
      : null;
    const targetHash = snapshot ? await taskVersionHash(snapshot) : "0".repeat(64);
    const payload = asRecord(proposalData.input_payload);
    const bindingHash = await taskAssignmentBindingHash({
      botName: String(proposalData.bot_name),
      actionType: "task.assign",
      targetType: "task",
      targetId: String(proposalData.target_id),
      assignee: String(payload.assignee ?? ""),
      targetVersionHash: targetHash,
    });

    const { data: queuedData, error: queueError } = await admin.rpc(
      "approve_and_queue_task_assignment_proposal",
      {
        p_user_id: userId,
        p_proposal_id: proposalId,
        p_recomputed_target_hash: targetHash,
        p_recomputed_binding_hash: bindingHash,
      },
    );
    if (queueError) {
      console.error("Approval/queue transition failed:", queueError.message);
      const status = /safe mode/i.test(queueError.message) ? 423
        : /not pending|already been used|approval/i.test(queueError.message) ? 409 : 400;
      return json({ error: queueError.message }, status);
    }

    const queued = asRecord(queuedData);
    if (queued.ok !== true || typeof queued.job_id !== "string") {
      return json({ ok: false, proposal: queued }, 409);
    }

    // Initial Phase 1 worker handoff: claim only this exact approved job.
    // No direct table updates are used for assignment or failure recovery.
    const { data: claimedRows, error: claimError } = await admin.rpc("claim_bot_job_by_id", {
      p_job_id: queued.job_id,
      p_user_id: userId,
      p_worker_id: WORKER_ID,
    });
    const claimed = Array.isArray(claimedRows) ? claimedRows[0] : null;
    if (claimError || !claimed?.claim_token) {
      console.error("Approved job awaits worker claim:", claimError?.message || "No claim returned");
      return json({
        ok: true,
        queued: true,
        proposal_id: proposalId,
        job_id: queued.job_id,
        job_status: "queued",
        note: "Approval was saved. The job remains queued because a worker claim was not confirmed.",
      }, 202);
    }

    const { data: completionData, error: completionError } = await admin.rpc(
      "complete_proposal_task_assignment",
      {
        p_job_id: queued.job_id,
        p_claim_token: claimed.claim_token,
        p_worker_id: WORKER_ID,
      },
    );
    if (completionError) {
      console.error("Proposal worker completion RPC failed:", completionError.message);
      return json({
        ok: false,
        queued: true,
        proposal_id: proposalId,
        job_id: queued.job_id,
        error: "The job was queued and claimed, but completion was not confirmed. Check the Bot Job Center before retrying.",
      }, 500);
    }

    const completion = asRecord(completionData);
    if (completion.ok !== true) {
      const code = String(completion.code || "execution_not_confirmed");
      return json({
        ok: false,
        code,
        proposal_id: proposalId,
        job_id: queued.job_id,
        result: completion,
      }, code === "claim_mismatch" ? 202 : 409);
    }

    return json({
      ok: true,
      assigned: true,
      proposal: { id: proposalId, status: "completed" },
      task: { id: completion.task_id, assigned_to: completion.assigned_to },
      job: { id: completion.job_id, status: completion.job_status },
      evidence: completion.evidence,
    });
  }

  return json({
    error: "Unsupported action. Use action='propose', action='approve', or action='reject'.",
  }, 400);
});
