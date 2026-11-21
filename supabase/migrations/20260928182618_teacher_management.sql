-- ============================================================================
-- Tarbiyah Institute — adding a teacher without opening a SQL editor
-- ============================================================================
-- Sh Badawy is the only teacher because adding one has meant somebody writing
-- INSERT by hand. This gives the institute a form instead.
--
-- Two rows per teacher, as for a student: a `people` row for the human and a
-- `teachers` row for the role. save_teacher writes both in one transaction so a
-- half-made teacher cannot exist.
--
-- The email is the important field. handle_auth_user_confirmed claims a person
-- record by address, so recording it means the teacher signs in with Google and
-- arrives at their own gradebook — no second step, and nobody to ask.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Is this person actually somebody, or a shell left by a sign-in?
-- ---------------------------------------------------------------------------
-- save_teacher runs as the caller so RLS decides what it may write, and
-- `authenticated` is deliberately denied the admins table entirely. This one
-- question needs to see it, so it is elevated — and it only ever answers
-- true or false about a person id. It lives in `app`, which PostgREST does
-- not expose, so it is unreachable from the API.
--
-- Applied to production as version 20260928182618; the SQL below is exactly what
-- production recorded (supabase_migrations.schema_migrations). Realigned 21 Nov 2026.

create or replace function public.save_teacher(
  p_teacher_id uuid   default null,
  p_title      text   default null,
  p_first_name text   default null,
  p_last_name  text   default null,
  p_email      text   default null,
  p_bio        text   default null,
  p_is_active  boolean default true
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_person  uuid;
  v_teacher uuid := p_teacher_id;
  v_first   text := nullif(trim(p_first_name), '');
  v_last    text := nullif(trim(p_last_name), '');
  v_email   text := nullif(trim(p_email), '');
  v_title   text := nullif(trim(p_title), '');
  v_bio     text := nullif(trim(p_bio), '');
begin
  if v_first is null or v_last is null then
    raise exception 'A first and last name are required'
      using errcode = 'invalid_parameter_value';
  end if;

  if v_teacher is null then
    if v_email is not null then
      select id into v_person from public.people where lower(email) = lower(v_email);
    end if;

    if v_person is null then
      insert into public.people (title, first_name, last_name, email)
      values (v_title, v_first, v_last, v_email)
      returning id into v_person;
    end if;

    if exists (select 1 from public.teachers where person_id = v_person) then
      raise exception 'That person is already a teacher'
        using errcode = 'unique_violation';
    end if;

    insert into public.teachers (person_id, bio, is_active)
    values (v_person, v_bio, p_is_active)
    returning id into v_teacher;
  else
    select person_id into v_person from public.teachers where id = v_teacher;
    if v_person is null then
      raise exception 'No such teacher' using errcode = 'invalid_parameter_value';
    end if;

    update public.people
       set title      = v_title,
           first_name = v_first,
           last_name  = v_last,
           email      = coalesce(v_email, email)
     where id = v_person;

    update public.teachers
       set bio = v_bio, is_active = p_is_active
     where id = v_teacher;
  end if;

  return v_teacher;
end;
$$;

comment on function public.save_teacher is
  'Creates or updates a teacher and the person behind them in one transaction. '
  'An email already on file attaches the role to that person instead of '
  'duplicating them.';

grant execute on function public.save_teacher(uuid, text, text, text, text, text, boolean)
  to authenticated;

alter view public.teacher_directory set (security_invoker = off);

alter policy people_read_active_teachers on public.people to anon;

comment on view public.teacher_directory is
  'Instructor profiles for the catalogue. Runs elevated because signed-in '
  'users are no longer permitted the underlying people row. Display columns '
  'ONLY — never add email, phone or date_of_birth here.';
