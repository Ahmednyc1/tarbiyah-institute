-- ============================================================================
-- Tarbiyah Institute — messages from staff to students
-- ============================================================================
-- One page to email people, choosing WHO first:
--
--   class         everyone enrolled in one class (dropped left out)
--   institute     every student enrolled in any running class, once each
--   absent        everyone marked absent for one session of one class
--   unpaid        everyone in one class who has not paid in full
--   missing_name  students whose record still has no real last name
--   people        chosen people, one or many
--
-- WHO MAY SEND WHAT — decided here, not on the page:
--   A teacher may email the students of the classes THEY teach: the class,
--   its absentees, its unpaid, its missing names, or chosen students from
--   it. Only an admin may email the whole institute, or anybody at all.
--
-- `message_audience` is the one place that turns a choice into addresses.
-- The page asks it for the preview count and the send asks it again, so
-- what was previewed is what is sent, under the same permission check.
--
-- `messages` records each send — who, to whom, what, how many arrived —
-- so "did anybody tell the absentees?" has an answer that does not depend
-- on somebody's sent folder.
-- ============================================================================

create table public.messages (
  id                uuid primary key default gen_random_uuid(),
  sender_person_id  uuid references public.people (id) on delete set null,
  audience          text not null check (audience in
                      ('class', 'institute', 'absent', 'unpaid', 'missing_name', 'people')),
  class_id          uuid references public.classes (id) on delete set null,
  session_id        uuid references public.class_sessions (id) on delete set null,
  -- "Sciences of the Quran — absent for session 3", frozen at send time so
  -- the history still reads right after a session is renamed or a class ends.
  audience_label    text not null,
  subject           text not null check (char_length(btrim(subject)) between 1 and 200),
  body              text not null check (char_length(btrim(body)) between 1 and 10000),
  recipient_count   integer not null default 0,
  sent_count        integer not null default 0,
  failed_count      integer not null default 0,
  created_at        timestamptz not null default now(),
  finished_at       timestamptz
);

create index messages_created_idx on public.messages (created_at desc);
create index messages_class_idx   on public.messages (class_id, created_at desc);

comment on table public.messages is
  'One row per email sent by staff to a chosen audience. Read and written only through the message functions.';

alter table public.messages enable row level security;


-- ---------------------------------------------------------------------------
-- Who may message whom
-- ---------------------------------------------------------------------------
create or replace function app.can_message_class(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_admin() or app.teaches_class(p_class_id);
$$;

revoke all on function app.can_message_class(uuid) from public, anon;
grant execute on function app.can_message_class(uuid) to authenticated;


-- ---------------------------------------------------------------------------
-- The audience — the one function that turns a choice into addresses
-- ---------------------------------------------------------------------------
create or replace function public.message_audience(
  p_audience   text,
  p_class_id   uuid    default null,
  p_session_id uuid    default null,
  p_person_ids uuid[]  default null
)
returns table (person_id uuid, first_name text, full_name text, email text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin boolean := app.is_admin();
begin
  if app.current_person_id() is null or not (v_admin or app.current_teacher_id() is not null) then
    raise exception 'Only staff can send messages' using errcode = 'insufficient_privilege';
  end if;

  -- Every class-scoped audience needs a class this person may message.
  if p_audience in ('class', 'absent', 'unpaid')
     or (p_audience = 'missing_name' and p_class_id is not null) then
    if p_class_id is null or not app.can_message_class(p_class_id) then
      raise exception 'You cannot message that class' using errcode = 'insufficient_privilege';
    end if;
  end if;

  if p_audience = 'institute' and not v_admin then
    raise exception 'Only an admin can email the whole institute' using errcode = 'insufficient_privilege';
  end if;

  if p_audience = 'missing_name' and p_class_id is null and not v_admin then
    raise exception 'Choose one of your classes' using errcode = 'insufficient_privilege';
  end if;

  if p_audience = 'absent' and (p_session_id is null or not exists (
       select 1 from public.class_sessions s where s.id = p_session_id and s.class_id = p_class_id)) then
    raise exception 'Choose a session of that class' using errcode = 'invalid_parameter_value';
  end if;

  return query
    with chosen as (
      -- class / unpaid / absent / missing_name(class): one class's live roster
      select s.person_id
        from public.enrollments e
        join public.students s on s.id = e.student_id
       where p_audience in ('class', 'unpaid', 'absent', 'missing_name')
         and p_class_id is not null
         and e.class_id = p_class_id
         and e.status <> 'dropped'
         and (p_audience <> 'unpaid' or e.payment_status in ('unpaid', 'partial'))
         and (p_audience <> 'absent' or exists (
               select 1 from public.attendance a
                where a.enrollment_id = e.id and a.session_id = p_session_id and a.status = 'absent'))
      union
      -- institute / missing_name(everywhere): everyone in a running class
      select s.person_id
        from public.enrollments e
        join public.students s on s.id = e.student_id
        join public.classes  c on c.id = e.class_id
       where (p_audience = 'institute' or (p_audience = 'missing_name' and p_class_id is null))
         and e.status <> 'dropped'
         and c.status in ('open', 'in_progress')
      union
      -- people: an admin may pick anybody; a teacher only their own students
      select p.id
        from public.people p
       where p_audience = 'people'
         and p.id = any (coalesce(p_person_ids, '{}'))
         and (v_admin or exists (
               select 1 from public.enrollments e
                 join public.students s on s.id = e.student_id
                where s.person_id = p.id and e.status <> 'dropped'
                  and app.teaches_class(e.class_id)))
    )
    select p.id, p.first_name, app.display_name(p.id), p.email
      from chosen ch
      join public.people p on p.id = ch.person_id
     where p.email is not null
       and (p_audience <> 'missing_name'
            or lower(btrim(p.last_name)) in ('', 'pending')
            or lower(btrim(p.first_name)) in ('', 'pending'))
     order by app.display_name(p.id);
end;
$$;

comment on function public.message_audience(text, uuid, uuid, uuid[]) is
  'The addresses a staff member''s chosen audience resolves to. Checks inside that a teacher only reaches their own classes and only an admin reaches everyone.';


-- People to pick from for the "people" audience.
create or replace function public.message_people_search(p_query text)
returns table (person_id uuid, full_name text, email text, detail text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin boolean := app.is_admin();
  v_term  text := '%' || btrim(coalesce(p_query, '')) || '%';
begin
  if app.current_person_id() is null or not (v_admin or app.current_teacher_id() is not null) then
    raise exception 'Only staff can send messages' using errcode = 'insufficient_privilege';
  end if;

  if char_length(btrim(coalesce(p_query, ''))) < 2 then
    return;
  end if;

  return query
    select p.id, app.display_name(p.id), p.email,
           (select string_agg(distinct co.title, ', ')
              from public.enrollments e
              join public.students s on s.id = e.student_id
              join public.classes c on c.id = e.class_id
              join public.courses co on co.id = c.course_id
             where s.person_id = p.id and e.status <> 'dropped')
      from public.people p
     where p.email is not null
       and (p.first_name ilike v_term or p.last_name ilike v_term or p.email ilike v_term
            or concat_ws(' ', p.first_name, p.last_name) ilike v_term)
       and (v_admin or exists (
             select 1 from public.enrollments e
               join public.students s on s.id = e.student_id
              where s.person_id = p.id and e.status <> 'dropped'
                and app.teaches_class(e.class_id)))
     order by app.display_name(p.id)
     limit 20;
end;
$$;


-- ---------------------------------------------------------------------------
-- Recording a send
-- ---------------------------------------------------------------------------

-- Opens the record before the first email goes, so a send that dies half
-- way is still visible. The audience is re-checked here: the caller cannot
-- record a send they were not allowed to make.
create or replace function public.start_message(
  p_audience        text,
  p_audience_label  text,
  p_subject         text,
  p_body            text,
  p_recipient_count integer,
  -- Optional: "whole institute" and "chosen people" have no class.
  p_class_id        uuid default null,
  p_session_id      uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if app.current_person_id() is null or not (app.is_admin() or app.current_teacher_id() is not null) then
    raise exception 'Only staff can send messages' using errcode = 'insufficient_privilege';
  end if;
  if p_class_id is not null and not app.can_message_class(p_class_id) then
    raise exception 'You cannot message that class' using errcode = 'insufficient_privilege';
  end if;
  if p_audience = 'institute' and not app.is_admin() then
    raise exception 'Only an admin can email the whole institute' using errcode = 'insufficient_privilege';
  end if;

  insert into public.messages (sender_person_id, audience, class_id, session_id, audience_label,
                               subject, body, recipient_count)
  values (app.current_person_id(), p_audience, p_class_id, p_session_id, btrim(p_audience_label),
          btrim(p_subject), btrim(p_body), greatest(coalesce(p_recipient_count, 0), 0))
  returning messages.id into v_id;

  return v_id;
end;
$$;

-- Closes the record with how many arrived. Only the sender may.
create or replace function public.finish_message(p_message_id uuid, p_sent integer, p_failed integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.messages m
     set sent_count = greatest(coalesce(p_sent, 0), 0),
         failed_count = greatest(coalesce(p_failed, 0), 0),
         finished_at = now()
   where m.id = p_message_id
     and m.sender_person_id = app.current_person_id();

  if not found then
    raise exception 'Not your message' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- What has been sent. An admin sees everything; a teacher sees what they
-- sent and anything sent to the classes they teach.
create or replace function public.recent_messages(p_limit integer default 30)
returns table (
  id uuid, sender_name text, audience text, audience_label text, subject text,
  recipient_count integer, sent_count integer, failed_count integer,
  created_at timestamptz, finished_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me    uuid := app.current_person_id();
  v_admin boolean := app.is_admin();
begin
  if v_me is null or not (v_admin or app.current_teacher_id() is not null) then
    raise exception 'Only staff can see messages' using errcode = 'insufficient_privilege';
  end if;

  return query
    select m.id, app.display_name(m.sender_person_id), m.audience, m.audience_label, m.subject,
           m.recipient_count, m.sent_count, m.failed_count, m.created_at, m.finished_at
      from public.messages m
     where v_admin
        or m.sender_person_id = v_me
        or (m.class_id is not null and app.teaches_class(m.class_id))
     order by m.created_at desc
     limit least(greatest(coalesce(p_limit, 30), 1), 100);
end;
$$;


-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
revoke all on function public.message_audience(text, uuid, uuid, uuid[])                   from public, anon;
revoke all on function public.message_people_search(text)                                  from public, anon;
revoke all on function public.start_message(text, text, text, text, integer, uuid, uuid)   from public, anon;
revoke all on function public.finish_message(uuid, integer, integer)                       from public, anon;
revoke all on function public.recent_messages(integer)                                     from public, anon;
grant execute on function public.message_audience(text, uuid, uuid, uuid[])                to authenticated;
grant execute on function public.message_people_search(text)                               to authenticated;
grant execute on function public.start_message(text, text, text, text, integer, uuid, uuid) to authenticated;
grant execute on function public.finish_message(uuid, integer, integer)                    to authenticated;
grant execute on function public.recent_messages(integer)                                  to authenticated;


-- ---------------------------------------------------------------------------
-- The email log learns a new kind
-- ---------------------------------------------------------------------------
alter table public.emails drop constraint emails_kind_check;
alter table public.emails add constraint emails_kind_check check (kind in (
  'enrollment_confirmed',
  'address_confirmation',
  'grades_published',
  'session_published',
  'class_reminder',
  'question_posted',
  'staff_message'      -- written by a teacher or admin from the Messages page
));
