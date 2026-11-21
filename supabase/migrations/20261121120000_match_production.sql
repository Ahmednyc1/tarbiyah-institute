-- ============================================================================
-- Tarbiyah Institute — the functions production actually runs
-- ============================================================================
-- Between 6 and 8 October five functions were changed on production by
-- running SQL directly, without recording a migration. The site has used
-- these versions ever since; the files that came before this one describe
-- older drafts. Copied verbatim from production on 21 Nov 2026 with
-- pg_get_functiondef, together with exactly the EXECUTE grants production
-- has.
--
-- Recorded in production's history without being re-run: production already
-- has all of this. (It only ever runs on a fresh copy, which is why it may
-- drop and recreate.)
-- ============================================================================


-- Who has a mark on one assignment, for "your mark is up".
-- Dropped first: the older draft returned different columns, which
-- CREATE OR REPLACE cannot change.
drop function if exists public.assignment_marked_recipients(uuid);
CREATE OR REPLACE FUNCTION public.assignment_marked_recipients(p_assignment_id uuid)
 RETURNS TABLE(person_id uuid, first_name text, email text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_class uuid;
begin
  select a.class_id into v_class from public.assignments a where a.id = p_assignment_id;
  if v_class is null then
    return;
  end if;

  if not (app.teaches_class(v_class) or app.is_admin()) then
    raise exception 'You do not teach that class'
      using errcode = 'insufficient_privilege';
  end if;

  return query
    select p.id, p.first_name, p.email
      from public.student_grades sg
      join public.enrollments e on e.id = sg.enrollment_id
      join public.students    s on s.id = e.student_id
      join public.people      p on p.id = s.person_id
     where sg.assignment_id = p_assignment_id
       and sg.score is not null
       and e.status <> 'dropped'
       and p.email is not null
     order by p.first_name;
end;
$function$;

comment on function public.assignment_marked_recipients(uuid) is
  'Addresses of the students who actually have a mark on one assignment. Narrower than the roster on purpose: publishing is not marking. Checks inside that the caller teaches the class.';

revoke all on function public.assignment_marked_recipients(uuid) from public, anon;
grant execute on function public.assignment_marked_recipients(uuid) to authenticated, service_role;


-- Spending an address-confirmation link.
CREATE OR REPLACE FUNCTION public.confirm_email(p_token_hash text)
 RETURNS TABLE(person_id uuid, enrollment_id uuid, outcome text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c record;
begin
  select * into c from public.email_confirmations
   where token_hash = p_token_hash
   for update;

  if c is null then
    return query select null::uuid, null::uuid, 'unknown'::text;
    return;
  end if;

  -- Already spent. Reported as success rather than an error: somebody who
  -- clicks their own link twice has done nothing wrong, and the address is
  -- confirmed either way.
  if c.confirmed_at is not null then
    return query select c.person_id, c.enrollment_id, 'already'::text;
    return;
  end if;

  if c.expires_at <= now() then
    return query select c.person_id, c.enrollment_id, 'expired'::text;
    return;
  end if;

  -- The address is only proved if it is still the address we wrote to. An
  -- admin correcting a typo in the meantime means this link proves nothing
  -- about the current one.
  if not exists (
    select 1 from public.people p
     where p.id = c.person_id and lower(p.email) = lower(c.email)
  ) then
    return query select c.person_id, c.enrollment_id, 'changed'::text;
    return;
  end if;

  update public.email_confirmations set confirmed_at = now() where id = c.id;
  update public.people set email_confirmed_at = now() where id = c.person_id;

  return query select c.person_id, c.enrollment_id, 'confirmed'::text;
end;
$function$;

comment on function public.confirm_email(text) is
  'Spends a confirmation link. Service key only — it is reached by a public route with no session, and the token hash is the whole of the authorisation.';

revoke all on function public.confirm_email(text) from public, anon, authenticated;
grant execute on function public.confirm_email(text) to service_role;


-- What a receipt or confirmation email needs about one enrollment.
-- Dropped first: the older draft returned different columns, which
-- CREATE OR REPLACE cannot change.
drop function if exists public.enrollment_email_context(uuid);
CREATE OR REPLACE FUNCTION public.enrollment_email_context(p_enrollment_id uuid)
 RETURNS TABLE(person_id uuid, first_name text, full_name text, email text, course_code text, course_title text, term text, meeting_schedule text, location text, start_date date, amount_due numeric, amount_paid numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    p.id,
    p.first_name,
    trim(both ' ' from concat_ws(' ', p.title, p.first_name, p.last_name)),
    p.email,
    co.code,
    co.title,
    cl.term,
    cl.meeting_schedule,
    cl.location,
    cl.start_date,
    e.amount_due,
    e.amount_paid
  from public.enrollments e
  join public.students s  on s.id  = e.student_id
  join public.people   p  on p.id  = s.person_id
  join public.classes  cl on cl.id = e.class_id
  join public.courses  co on co.id = cl.course_id
  where e.id = p_enrollment_id;
$function$;

comment on function public.enrollment_email_context(uuid) is
  'The student-and-course details a notification email needs, for one enrollment. Service key only — it reads across people and classes, which the webhook is otherwise and deliberately unable to do.';

revoke all on function public.enrollment_email_context(uuid) from public, anon, authenticated;
grant execute on function public.enrollment_email_context(uuid) to service_role;


-- Issuing an "is this you?" link for an address an admin typed.
CREATE OR REPLACE FUNCTION public.issue_email_confirmation(p_person_id uuid, p_token_hash text, p_enrollment_id uuid DEFAULT NULL::uuid, p_hours integer DEFAULT 24)
 RETURNS TABLE(email text, first_name text, expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_email text;
  v_first text;
  v_expires timestamptz;
begin
  if not app.is_admin() then
    raise exception 'Only an administrator may send a confirmation'
      using errcode = 'insufficient_privilege';
  end if;

  if p_hours < 1 or p_hours > 336 then
    raise exception 'A confirmation link must last between 1 hour and 14 days'
      using errcode = 'invalid_parameter_value';
  end if;

  select p.email, p.first_name into v_email, v_first
    from public.people p where p.id = p_person_id;

  if v_email is null then
    raise exception 'That person has no email address on file'
      using errcode = 'invalid_parameter_value';
  end if;

  -- A resend supersedes. Removed rather than kept so an older link sitting in
  -- an inbox cannot still work; the `emails` table is where "we wrote to them"
  -- is recorded, so nothing auditable is lost.
  delete from public.email_confirmations c
   where c.person_id = p_person_id and c.confirmed_at is null;

  v_expires := now() + make_interval(hours => p_hours);

  insert into public.email_confirmations (person_id, email, token_hash, expires_at, enrollment_id)
  values (p_person_id, v_email, p_token_hash, v_expires, p_enrollment_id);

  return query select v_email, v_first, v_expires;
end;
$function$;

comment on function public.issue_email_confirmation(uuid, text, uuid, integer) is
  'Records a pending "is this you" link and returns what the email needs. Admins only; the raw token never reaches the database.';

revoke all on function public.issue_email_confirmation(uuid, text, uuid, integer) from public, anon;
grant execute on function public.issue_email_confirmation(uuid, text, uuid, integer) to authenticated, service_role;


-- Everyone with a published, uncancelled session tomorrow, for the reminder.
-- Dropped first: the older draft returned different columns, which
-- CREATE OR REPLACE cannot change.
drop function if exists public.sessions_due_tomorrow();
CREATE OR REPLACE FUNCTION public.sessions_due_tomorrow()
 RETURNS TABLE(session_id uuid, class_id uuid, session_number integer, meets_on date, starts_at time without time zone, session_title text, location text, course_code text, course_title text, person_id uuid, first_name text, email text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    s.id, cl.id, s.session_number, s.meets_on, s.starts_at, s.title,
    cl.location, co.code, co.title,
    p.id, p.first_name, p.email
  from public.class_sessions s
  join public.classes     cl on cl.id = s.class_id
  join public.courses     co on co.id = cl.course_id
  join public.enrollments e  on e.class_id = cl.id
  join public.students    st on st.id = e.student_id
  join public.people      p  on p.id = st.person_id
  where
    s.meets_on = ((now() at time zone 'America/New_York')::date + 1)
    and s.is_published
    and not s.is_cancelled
    and cl.status in ('open', 'in_progress')
    and e.status <> 'dropped'
    and p.email is not null
  order by co.code, s.session_number, p.first_name;
$function$;

comment on function public.sessions_due_tomorrow() is
  'One row per student who has a published, uncancelled session tomorrow. Service key only — the caller is a scheduled job with no user behind it.';

revoke all on function public.sessions_due_tomorrow() from public, anon, authenticated;
grant execute on function public.sessions_due_tomorrow() to service_role;
