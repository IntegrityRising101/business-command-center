# Execution Bot Safety Test Plan

This folder tracks the automated safety tests for the Business Command Center execution engine.

## Test 1 — Owner approval gate

**Expected backend behavior:** `request_bot_task_assignment` must reject a task whose approval flag is true unless the task has a valid owner approval. The worker claim and completion functions must independently enforce the approval state.

**Important:** The current backend rejects an unapproved assignment at the database RPC boundary. It does not currently create a `Needs Approval` job or a blocked-attempt audit event. Tests must assert the behavior that is actually implemented; do not manufacture a status or audit event in the test.

## Test 2 — Isolated sandbox assignment

Use only a disposable local Supabase/PostgreSQL database or a dedicated staging project. Never point this test at production.

The test should create a uniquely named task owned by a dedicated test user, invoke the same server-side assignment RPC used by the Edge Function, verify the assignment result and lifecycle audit event, then roll back or delete only the test fixture. It must also verify that a second owner's task cannot be read or modified.

The current action capability is `assign_task`. The existing worker does not implement arbitrary task-note or task-status writes, so this test must not claim to validate those operations.

## Test 3 — Dependency security scan

The workflow at `.github/workflows/dependency-security.yml` runs `npm audit --audit-level=high` for dependency changes and manual dispatches.

## Required schema reconciliation before Tests 1 and 2 can run

The repository currently contains the assignment and audit functions, but its tracked migration history does not contain a complete canonical definition of the `bot_jobs` table and all task approval columns referenced by the execution functions (including `approval_status`, `owner_approved_by`, and `owner_approved_at`). The root `supabase/schema.sql` also does not define those approval columns.

Before adding runnable database integration tests, capture the actual deployed table definitions and convert them into reviewed, versioned migrations. Then run the tests against a fresh local Supabase reset and a separate staging project. Do not use production credentials or disable the Emergency Stop to make tests pass.
