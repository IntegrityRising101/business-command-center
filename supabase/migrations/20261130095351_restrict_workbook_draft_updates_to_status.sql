-- Provenance: recovered verbatim from the applied production migration ledger.
-- Original migration version: 20261130095351

REVOKE UPDATE ON public.workbook_drafts FROM authenticated;
GRANT UPDATE (status) ON public.workbook_drafts TO authenticated;
