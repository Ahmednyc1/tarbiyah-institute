-- attendance cannot cross classes
--
-- A follow-up applied straight to production with no file in the repo at the
-- time.
-- Applied to production as version 20260929201636; the SQL below is exactly what
-- production recorded (supabase_migrations.schema_migrations). Realigned 21 Nov 2026.

alter table public.class_sessions
  add constraint class_sessions_id_class_unique unique (id, class_id);

alter table public.attendance add column class_id uuid;

update public.attendance a
   set class_id = (select cs.class_id from public.class_sessions cs where cs.id = a.session_id);

alter table public.attendance alter column class_id set not null;

alter table public.attendance drop constraint if exists attendance_enrollment_id_fkey;
alter table public.attendance drop constraint if exists attendance_session_id_fkey;

alter table public.attendance
  add constraint attendance_enrollment_fk
  foreign key (enrollment_id, class_id)
  references public.enrollments (id, class_id) on delete cascade;

alter table public.attendance
  add constraint attendance_session_fk
  foreign key (session_id, class_id)
  references public.class_sessions (id, class_id) on delete cascade;

comment on column public.attendance.class_id is
  'Redundant with the session''s class by design: it lets both foreign keys '
  'agree on one class, so a register can never cross courses.';
