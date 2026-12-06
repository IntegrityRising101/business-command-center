-- Remove table-level privileges that bypass row-level security or are not
-- required by the browser-facing roles. RLS does not constrain TRUNCATE.
--
-- Keep authenticated SELECT/INSERT/UPDATE/DELETE grants intact; existing RLS
-- policies continue to scope those operations to permitted owner records.
-- Trusted server-side execution remains separately controlled.

REVOKE ALL PRIVILEGES ON TABLE public.bot_jobs FROM anon;

REVOKE TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.bot_jobs
  FROM authenticated;
