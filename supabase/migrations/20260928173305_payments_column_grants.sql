-- payments column grants
--
-- A follow-up applied straight to production with no file in the repo at the
-- time.
-- Applied to production as version 20260928173305; the SQL below is exactly what
-- production recorded (supabase_migrations.schema_migrations). Realigned 21 Nov 2026.

revoke update on public.enrollments from authenticated;

grant update (status, amount_due, payment_status, waiver_note,
              final_score, completed_at)
  on public.enrollments to authenticated;
