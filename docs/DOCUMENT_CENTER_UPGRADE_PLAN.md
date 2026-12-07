# Document Center Upgrade Plan

Status: Design proposal on `feature/document-center-upgrade`  
Scope: Upgrade the existing BCC Document & Media Center. This document does not authorize production changes, database migrations, storage moves, renames, deletions, sharing, or deployment.

## 1. Existing implementation reviewed

The current Documents page in `src/App.jsx`:
- Uses the existing private Supabase Storage bucket, `private-documents`.
- Stores each user's files beneath that user's authenticated UID path.
- Supports uploads, folder listing, search, previews, downloads, folder creation, and owner-selected moves.
- Suggests upload destinations from filenames and MIME types; it does not inspect file contents.
- Currently uses older folder labels and does not have a dedicated document metadata/review database.

The existing private bucket and per-user storage path policy must be preserved. Do not expose storage paths, signed URLs, or file metadata across users.

## 2. Approved folder taxonomy

Use these six top-level business folders:

1. `01_Executive_And_Legal` — registration, compliance, governance, and owner approvals.
2. `02_Execution_Bot_And_Safety` — technical specifications, execution records, error handling, audits, and safety checklists.
3. `03_Book_Publishing` — manuscripts, covers, formatting, ISBN, and publishing checklists.
4. `04_Academy_And_Workbooks` — courses, workbooks, worksheets, and student packets.
5. `05_Operations_And_Workflows` — logs, task reports, dashboards, and procedures.
6. `06_Marketing_And_Merch` — social calendars, artwork, merchandise, and promotional copy.

Use `99_Inbox_For_Review` for files whose destination is uncertain or requires owner review.

The special file `Execution_Bot_Safety_Spec.md` belongs in `02_Execution_Bot_And_Safety`.

Filename convention:
`[YYYY-MM-DD]_[ProjectCode]_[Descriptive_Title]_[VersionOrStatus].[ext]`

## 3. Proposed document metadata

Add a dedicated `document_records` table only after schema review and separate implementation approval. Proposed fields:

- `id`: UUID primary key.
- `user_id`: authenticated owner; required and used in every row-level security policy.
- `storage_bucket`: defaults to `private-documents`.
- `storage_path`: exact object path; unique per user and bucket.
- `original_name`: user-facing filename.
- `display_name`: optional normalized display label; never silently renames the stored object.
- `folder_key`: one of the approved folder keys, or `99_Inbox_For_Review`.
- `mime_type`, `byte_size`: upload metadata only.
- `classification_status`: `suggested`, `needs_review`, or `owner_confirmed`.
- `suggested_folder_key`: optional Doc Bot suggestion.
- `classification_reason`: brief rule-based explanation, not document contents.
- `uploaded_at`, `created_at`, `updated_at`: timestamps.
- `reviewed_at`, `reviewed_by`: nullable owner review details.

Do not store document contents, extracted text, AI embeddings, public URLs, or long-lived signed URLs in this table.

## 4. Owner review and action queue

A separate `document_action_requests` table is proposed for actions that change an existing file or its access. Each request should record:

- Owner/user ID and document record ID.
- Action type: `move`, `rename`, `delete`, or `share`.
- Current and proposed values (such as source/destination folder or new name).
- Status: `pending`, `approved`, `rejected`, `completed`, or `failed`.
- Requested, reviewed, and completed timestamps.
- Reviewer identity and a result/error summary.

Rules:
- Doc Bot may classify and recommend; it cannot approve its own requests.
- Owner approval must be explicit and recorded before move, rename, delete, or sharing.
- Execution must re-check that the requester owns the record and that the approval matches the exact pending action.
- A failed storage operation remains visible as failed; never mark it completed without Supabase confirmation.
- Keep an append-only audit history for review decisions and action outcomes.
- No automatic bulk moves or automatic deletion.

## 5. RLS and storage security requirements

- Enable RLS on every new metadata and action table.
- Authenticated users may read only rows where `user_id = auth.uid()`.
- Do not grant anonymous access.
- Do not allow clients to approve or execute actions for another user.
- Restrict inserts and updates to owner-scoped records and validated state transitions.
- Keep the existing private bucket and per-user object path isolation.
- Do not weaken existing storage policies to make folder navigation easier.
- Review indexes, foreign keys, grants, and policy behavior before any migration is applied.

## 6. Safe rollout sequence

1. Complete this design review.
2. Inspect the current Documents component and extract its document logic into a focused component without changing behavior.
3. Implement the approved folder taxonomy for new uploads and display; preserve existing folder paths.
4. Add and test metadata tables and RLS in a non-production environment only.
5. Add a review queue that previews the proposed action and requires owner confirmation.
6. Test upload, classification, review, move, rename, download, preview, and privacy boundaries with test files.
7. Produce an inventory and proposed mapping for legacy folders. Do not move legacy files automatically.
8. Present the diff, test results, and migration plan for owner review.
9. Merge or deploy only after separate explicit owner approval.

## 7. Acceptance checks

- Existing files remain in their current paths until individually approved for a move.
- New uploads use the approved folder keys or the review inbox.
- Uncertain classifications are clearly marked for review.
- Search, preview, and download continue to work.
- Every move, rename, delete, or share requires owner approval for that exact action.
- Cross-user metadata access and cross-user storage access are denied.
- No public bucket, public URL, third-party AI content inspection, or unapproved integration is introduced.
- No production migration, merge, or deployment occurs as part of this design phase.

## 8. Out of scope

- Moving, renaming, deleting, or sharing any existing file.
- Changing storage bucket visibility or storage policies.
- Reading document contents for classification.
- Connecting Google Drive or other external storage providers.
- Applying database migrations to production.
- Merging or deploying this branch.
