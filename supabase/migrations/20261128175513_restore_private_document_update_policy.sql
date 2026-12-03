-- Provenance: recovered verbatim from the applied production migration ledger.
-- Original migration version: 20261128175513

drop policy if exists "Users can update their own private documents" on storage.objects;
create policy "Users can update their own private documents"
on storage.objects for update to authenticated
using (
  bucket_id = 'private-documents'
  and (storage.foldername(name))[1] = auth.uid()::text
)
with check (
  bucket_id = 'private-documents'
  and (storage.foldername(name))[1] = auth.uid()::text
);
