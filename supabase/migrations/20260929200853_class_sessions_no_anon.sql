-- class sessions no anon
--
-- A follow-up applied straight to production with no file in the repo at the
-- time.
-- Applied to production as version 20260929200853; the SQL below is exactly what
-- production recorded (supabase_migrations.schema_migrations). Realigned 21 Nov 2026.

revoke all on public.class_sessions from anon;

drop policy if exists class_sessions_admin_all on public.class_sessions;
create policy class_sessions_admin_all on public.class_sessions
  for all to authenticated
  using (app.is_admin()) with check (app.is_admin());

drop policy if exists class_sessions_manage_own_class on public.class_sessions;
create policy class_sessions_manage_own_class on public.class_sessions
  for all to authenticated
  using (app.teaches_class(class_id))
  with check (app.teaches_class(class_id));

drop policy if exists class_sessions_read_enrolled on public.class_sessions;
create policy class_sessions_read_enrolled on public.class_sessions
  for select to authenticated
  using (
    is_published
    and exists (
      select 1
        from public.enrollments e
       where e.class_id = class_sessions.class_id
         and e.student_id = app.current_student_id()
         and e.status <> 'dropped'
    )
  );
