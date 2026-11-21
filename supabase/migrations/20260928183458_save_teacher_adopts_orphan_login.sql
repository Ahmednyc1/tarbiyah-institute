-- save teacher adopts orphan login
--
-- A follow-up applied straight to production with no file in the repo at the
-- time.
-- Applied to production as version 20260928183458; the SQL below is exactly what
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
  v_rival       uuid;
  v_rival_login uuid;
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

    -- The likeliest mistake: a teacher was added without an address, signed in
    -- with Google anyway, and that sign-in created a bare record holding the
    -- address. Typing it in now would collide with people_email_unique and
    -- leave the admin stuck. Adopt that login instead — but only when the
    -- other record is genuinely empty. A person with enrolments or marks is a
    -- real human, and merging two of those is not a decision to take silently.
    if v_email is not null then
      select id into v_rival
        from public.people
       where lower(email) = lower(v_email) and id <> v_person;

      if v_rival is not null then
        if exists (select 1 from public.students  where person_id = v_rival)
        or exists (select 1 from public.teachers  where person_id = v_rival)
        or exists (select 1 from public.admins    where person_id = v_rival)
        or exists (select 1 from public.seat_holds where person_id = v_rival) then
          raise exception
            '% already belongs to somebody else on file. Open their record instead.', v_email
            using errcode = 'unique_violation';
        end if;

        select auth_user_id into v_rival_login from public.people where id = v_rival;

        -- Delete before assigning: auth_user_id is unique, so the shell has to
        -- let go of the login before this record can take it.
        delete from public.people where id = v_rival;

        if v_rival_login is not null then
          update public.people set auth_user_id = v_rival_login where id = v_person;
        end if;
      end if;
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

grant execute on function public.save_teacher(uuid, text, text, text, text, text, boolean)
  to authenticated;
