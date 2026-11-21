-- class sessions times ordered
--
-- A follow-up applied straight to production with no file in the repo at the
-- time.
-- Applied to production as version 20260929201534; the SQL below is exactly what
-- production recorded (supabase_migrations.schema_migrations). Realigned 21 Nov 2026.

alter table public.class_sessions
  add constraint class_sessions_times_ordered
  check (starts_at is null or ends_at is null or ends_at > starts_at);
