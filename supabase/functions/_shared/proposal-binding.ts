// Shared, deterministic proposal binding helpers for Deno Edge Functions.
// Keep this as the single source of truth for both proposal creation and approval.

export type TaskAssignmentSnapshot = {
  id: string;
  title: string;
  status: string | null;
  assigned_to: string | null;
  approval_required: boolean;
  approval_status: string | null;
  owner_approved_at: string | null;
  owner_approved_by: string | null;
  updated_at: string | null;
};

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

export async function sha256Hex(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(
    typeof value === "string" ? value : canonicalJson(value),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function taskAssignmentSnapshot(row: Record<string, unknown>): TaskAssignmentSnapshot {
  return {
    id: String(row.id),
    title: String(row.title ?? ""),
    status: row.status == null ? null : String(row.status),
    assigned_to: row.assigned_to == null ? null : String(row.assigned_to),
    approval_required: Boolean(row.approval_required),
    approval_status: row.approval_status == null ? null : String(row.approval_status),
    owner_approved_at: row.owner_approved_at == null ? null : String(row.owner_approved_at),
    owner_approved_by: row.owner_approved_by == null ? null : String(row.owner_approved_by),
    updated_at: row.updated_at == null ? null : String(row.updated_at),
  };
}

export async function taskVersionHash(snapshot: TaskAssignmentSnapshot): Promise<string> {
  return await sha256Hex(snapshot);
}

export async function taskAssignmentBindingHash(input: {
  botName: string;
  actionType: "task.assign";
  targetType: "task";
  targetId: string;
  assignee: string;
  targetVersionHash: string;
}): Promise<string> {
  return await sha256Hex({
    action_type: input.actionType,
    assignee: input.assignee,
    bot_name: input.botName,
    target_id: input.targetId,
    target_type: input.targetType,
    target_version_hash: input.targetVersionHash,
  });
}
