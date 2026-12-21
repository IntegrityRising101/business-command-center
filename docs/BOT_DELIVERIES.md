# Bot Deliveries folder (under the Owner)

Christina's idea (Dec. 20, 2026): a folder under the Owner where the bots
leave an assignment delivery after it is completed and the approval pass
is done.

## What this slice does

- **Owner Office → 📁 Bot Deliveries** (`src/components/BotDeliveries.jsx`)
  is the owner's delivery folder. It lists a bot assignment only when
  **all three** are true:
  1. `status = 'completed'`
  2. The approval gate passed — approval was not required, or
     `approval_status = 'approved'` (the same gate the worker enforces;
     a required-but-unapproved job never passes)
  3. Boss verification passed — `verified_by = 'Boss Bot'`
- Boss verification jobs (`boss_verify_*`, and Boss Bot itself) are
  checks, not deliveries, and are excluded. Boss cannot verify its own
  work into the folder.
- Deliveries are grouped by bot, newest first, with the result text,
  completion time, and Boss-verification time (America/Chicago).
- Read-only: no edits, deletes, publishing, sending, or spending. If the
  load fails, the panel says so instead of claiming the folder is empty.
- **Document Center** standard folders now include `Owner/Bot Deliveries`
  (private-documents bucket, under Christina's owner prefix), reserving
  the matching file folder. "Create standard folders" creates it;
  existing files are not moved.

No migration and no worker change: the folder reads the existing
`bot_jobs` rows under the owner's existing Row Level Security, the same
way Boss failure alerts and the task-edit approval queue already do.

## Proof plan (after merge approval)

1. Open Owner Office → Bot Deliveries. The Dec. 20 Scout research
   delivery (completed, Boss-verified, nothing published) and the nine
   daily-schedule bot deliveries should be listed under their bots.
2. Confirm nothing queued, failed, unapproved, or unverified appears,
   and no `boss_verify_*` job is listed as a delivery.
3. In Documents, "Create standard folders" adds `Owner/Bot Deliveries`
   without moving existing files.

## Next slice (not in this PR)

Bots writing a delivery **file** (for example a cited research packet)
into `Owner/Bot Deliveries` in private storage. That needs a worker
change with the same three gates checked server-side before any file is
written, a naming rule, and Christina's approval of the exact slice —
bots do not write files yet.
