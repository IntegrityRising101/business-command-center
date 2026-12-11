import { describe, expect, it } from "vitest";
import {
  buildProposalDecisionUpdate,
  canExecuteApprovedProposal,
} from "./botProposalWorkflow.js";

const pending = {
  id: "proposal-1",
  user_id: "owner-1",
  status: "pending",
  action_type: "assign_task",
  job_id: "job-1",
  target_task_id: "task-1",
};

describe("owner-approved bot proposal workflow", () => {
  it("allows the owner to approve a pending proposal", () => {
    const update = buildProposalDecisionUpdate(pending, "approved", "owner-1");
    expect(update).toMatchObject({
      status: "approved",
      decided_by: "owner-1",
      decision_reason: "Approved by owner in Business Command Center.",
    });
    expect(Number.isNaN(Date.parse(update.decided_at))).toBe(false);
    expect(canExecuteApprovedProposal({ ...pending, ...update }, "owner-1")).toBe(true);
  });

  it("allows the owner to reject a pending proposal without making it executable", () => {
    const update = buildProposalDecisionUpdate(pending, "rejected", "owner-1");
    expect(update.status).toBe("rejected");
    expect(canExecuteApprovedProposal({ ...pending, ...update }, "owner-1")).toBe(false);
  });

  it("rejects a decision from a different user", () => {
    expect(buildProposalDecisionUpdate(pending, "approved", "intruder")).toBeNull();
    expect(canExecuteApprovedProposal({ ...pending, status: "approved" }, "intruder")).toBe(false);
  });

  it("refuses stale or already-decided proposals", () => {
    expect(buildProposalDecisionUpdate({ ...pending, status: "rejected" }, "approved", "owner-1")).toBeNull();
    expect(buildProposalDecisionUpdate({ ...pending, status: "approved" }, "rejected", "owner-1")).toBeNull();
  });

  it("fails closed for invalid decisions and incomplete approved proposals", () => {
    expect(buildProposalDecisionUpdate(pending, "execute", "owner-1")).toBeNull();
    expect(canExecuteApprovedProposal({ ...pending, status: "approved", job_id: null }, "owner-1")).toBe(false);
    expect(canExecuteApprovedProposal({ ...pending, status: "approved", target_task_id: null }, "owner-1")).toBe(false);
    expect(canExecuteApprovedProposal({ ...pending, status: "approved", action_type: "delete_task" }, "owner-1")).toBe(false);
    expect(canExecuteApprovedProposal({ ...pending, status: "pending" }, "owner-1")).toBe(false);
  });
});
