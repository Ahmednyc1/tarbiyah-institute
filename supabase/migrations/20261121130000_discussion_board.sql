-- ============================================================================
-- Tarbiyah Institute — a discussion board for each class
-- ============================================================================
-- Students ask, classmates and the Sheikh answer. One board per CLASS (one
-- run of a course), not per course: next year's students should not land in
-- this year's discussion, and "who may see it" is the class roster — the
-- same boundary as sessions, grades and attendance.
--
-- WHO
--   Enrolled (not dropped) students, the class's teacher, and admins may read
--   and post. Anybody else sees nothing — not that a board exists.
--   An author may edit and delete their own posts. The teacher and admins may
--   delete anything in the class, and mark any question answered.
--
-- ANONYMOUS, FULLY
--   A student may post anonymously. Nobody on the site can then see who wrote
--   it — not classmates, not the Sheikh, not admins. Only the author sees
--   that it is theirs, so they can still edit or delete it.
--
--   Row-level security can hide rows but not one column of a row, so the
--   tables are not readable by the API roles at all. Everything goes through
--   the SECURITY DEFINER functions below, which return author_name and
--   author_role as NULL for an anonymous post. author_id is stored — it is
--   what lets the author edit their own post — and is never returned.
--   Somebody with direct access to the database (the Supabase dashboard) can
--   still see it; the institute decided that is acceptable on 21 Nov 2026.
--
-- LABELS
--   Each non-anonymous post carries the author's role in THIS class:
--   'instructor' (teaches it), 'admin', or 'student'. Staff never post
--   anonymously — an anonymous "Instructor" answer would be a contradiction,
--   and a staff answer carries weight because it is signed.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.questions (
  id            uuid primary key default gen_random_uuid(),
  class_id      uuid not null references public.classes (id) on delete cascade,
  -- SET NULL: a person removed from the system leaves their question behind,
  -- shown as from a former member rather than taking the thread with them.
  author_id     uuid references public.people (id) on delete set null,
  title         text not null check (char_length(btrim(title)) between 3 and 200),
  body          text not null check (char_length(btrim(body)) between 1 and 5000),
  is_anonymous  boolean not null default false,
  is_answered   boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.answers (
  id            uuid primary key default gen_random_uuid(),
  question_id   uuid not null references public.questions (id) on delete cascade,
  author_id     uuid references public.people (id) on delete set null,
  body          text not null check (char_length(btrim(body)) between 1 and 5000),
  is_anonymous  boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index questions_class_idx  on public.questions (class_id, created_at desc);
create index questions_author_idx on public.questions (author_id);
create index answers_question_idx on public.answers (question_id, created_at);
create index answers_author_idx   on public.answers (author_id);

create trigger set_updated_at before update on public.questions
  for each row execute function extensions.moddatetime(updated_at);
create trigger set_updated_at before update on public.answers
  for each row execute function extensions.moddatetime(updated_at);

comment on table public.questions is
  'A question on one class''s discussion board. Read and written only through the discussion functions, which hide the author of an anonymous post.';
comment on table public.answers is
  'An answer to a question. Same access rules as questions.';

-- On, with no policies: the API roles hold no grants on these tables anyway
-- (see secure_default_privileges), and this is the second lock.
alter table public.questions enable row level security;
alter table public.answers   enable row level security;


-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- May the signed-in person read and post on this class's board?
create or replace function app.can_join_discussion(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_admin() or app.teaches_class(p_class_id) or app.is_enrolled(p_class_id);
$$;

-- May the signed-in person moderate this class's board?
create or replace function app.moderates_discussion(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_admin() or app.teaches_class(p_class_id);
$$;

-- What to call somebody in this class: instructor, admin or student.
-- Instructor wins: the Sheikh is an admin too, but in his own class he
-- answers as its teacher.
create or replace function app.discussion_role(p_class_id uuid, p_person_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (
      select 1 from public.classes c join public.teachers t on t.id = c.teacher_id
       where c.id = p_class_id and t.person_id = p_person_id
    ) then 'instructor'
    when exists (select 1 from public.admins a where a.person_id = p_person_id) then 'admin'
    else 'student'
  end;
$$;

-- "Sh Mohammad Badawy", "Aisha" — the 'Pending' placeholder never shown.
-- Mirrors lib/names.ts.
create or replace function app.display_name(p_person_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(concat_ws(' ',
           nullif(btrim(p.title), ''),
           case when lower(btrim(p.first_name)) in ('', 'pending') then null else btrim(p.first_name) end,
           case when lower(btrim(p.last_name))  in ('', 'pending') then null else btrim(p.last_name)  end
         ), '')
    from public.people p where p.id = p_person_id;
$$;

revoke all on function app.can_join_discussion(uuid)      from public, anon;
revoke all on function app.moderates_discussion(uuid)     from public, anon;
revoke all on function app.discussion_role(uuid, uuid)    from public, anon, authenticated;
revoke all on function app.display_name(uuid)             from public, anon, authenticated;
grant execute on function app.can_join_discussion(uuid)   to authenticated;
grant execute on function app.moderates_discussion(uuid)  to authenticated;


-- ---------------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------------

-- Every question on one board, newest activity first.
create or replace function public.class_questions(p_class_id uuid)
returns table (
  id            uuid,
  title         text,
  body          text,
  is_anonymous  boolean,
  is_answered   boolean,
  created_at    timestamptz,
  updated_at    timestamptz,
  author_name   text,
  author_role   text,
  is_mine       boolean,
  answer_count  integer,
  last_activity timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := app.current_person_id();
begin
  if not app.can_join_discussion(p_class_id) then
    raise exception 'You are not in that class' using errcode = 'insufficient_privilege';
  end if;

  return query
    select q.id, q.title, q.body, q.is_anonymous, q.is_answered, q.created_at, q.updated_at,
           case when q.is_anonymous then null else app.display_name(q.author_id) end,
           case when q.is_anonymous or q.author_id is null then null
                else app.discussion_role(q.class_id, q.author_id) end,
           coalesce(q.author_id = v_me, false),
           (select count(*)::int from public.answers a where a.question_id = q.id),
           greatest(q.created_at, coalesce((select max(a.created_at) from public.answers a where a.question_id = q.id), q.created_at))
      from public.questions q
     where q.class_id = p_class_id
     order by 12 desc;
end;
$$;

-- One question and its answers: the question first, then answers oldest first.
create or replace function public.question_thread(p_question_id uuid)
returns table (
  kind          text,
  id            uuid,
  class_id      uuid,
  title         text,
  body          text,
  is_anonymous  boolean,
  is_answered   boolean,
  created_at    timestamptz,
  updated_at    timestamptz,
  author_name   text,
  author_role   text,
  is_mine       boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me    uuid := app.current_person_id();
  v_class uuid;
begin
  select q.class_id into v_class from public.questions q where q.id = p_question_id;

  -- Missing and forbidden look the same from outside, on purpose.
  if v_class is null or not app.can_join_discussion(v_class) then
    raise exception 'No such question' using errcode = 'insufficient_privilege';
  end if;

  return query
    select 'question'::text, q.id, q.class_id, q.title, q.body, q.is_anonymous, q.is_answered,
           q.created_at, q.updated_at,
           case when q.is_anonymous then null else app.display_name(q.author_id) end,
           case when q.is_anonymous or q.author_id is null then null
                else app.discussion_role(q.class_id, q.author_id) end,
           coalesce(q.author_id = v_me, false)
      from public.questions q where q.id = p_question_id
    union all
    select 'answer'::text, a.id, v_class, null::text, a.body, a.is_anonymous, null::boolean,
           a.created_at, a.updated_at,
           case when a.is_anonymous then null else app.display_name(a.author_id) end,
           case when a.is_anonymous or a.author_id is null then null
                else app.discussion_role(v_class, a.author_id) end,
           coalesce(a.author_id = v_me, false)
      from public.answers a where a.question_id = p_question_id
     order by 1 desc, 8;   -- 'question' sorts before 'answer' descending; answers by time
end;
$$;


-- ---------------------------------------------------------------------------
-- Writing
-- ---------------------------------------------------------------------------

create or replace function public.post_question(
  p_class_id uuid, p_title text, p_body text, p_anonymous boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := app.current_person_id();
  v_id uuid;
begin
  if v_me is null or not app.can_join_discussion(p_class_id) then
    raise exception 'You are not in that class' using errcode = 'insufficient_privilege';
  end if;

  insert into public.questions (class_id, author_id, title, body, is_anonymous)
  values (p_class_id, v_me, btrim(p_title), btrim(p_body),
          -- Staff always sign their posts.
          coalesce(p_anonymous, false) and not app.moderates_discussion(p_class_id))
  returning questions.id into v_id;

  return v_id;
end;
$$;

create or replace function public.post_answer(
  p_question_id uuid, p_body text, p_anonymous boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := app.current_person_id();
  v_class uuid;
  v_id    uuid;
begin
  select q.class_id into v_class from public.questions q where q.id = p_question_id;

  if v_me is null or v_class is null or not app.can_join_discussion(v_class) then
    raise exception 'No such question' using errcode = 'insufficient_privilege';
  end if;

  insert into public.answers (question_id, author_id, body, is_anonymous)
  values (p_question_id, v_me, btrim(p_body),
          coalesce(p_anonymous, false) and not app.moderates_discussion(v_class))
  returning answers.id into v_id;

  return v_id;
end;
$$;

-- Only the author edits — moderators delete, they do not rewrite somebody
-- else's words. Anonymity is not changeable after posting: un-ticking it
-- later would reveal who asked.
create or replace function public.edit_question(p_question_id uuid, p_title text, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.questions q
     set title = btrim(p_title), body = btrim(p_body)
   where q.id = p_question_id
     and q.author_id = app.current_person_id()
     and app.can_join_discussion(q.class_id);

  if not found then
    raise exception 'You can only edit your own question' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

create or replace function public.edit_answer(p_answer_id uuid, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.answers a
     set body = btrim(p_body)
    from public.questions q
   where a.id = p_answer_id
     and q.id = a.question_id
     and a.author_id = app.current_person_id()
     and app.can_join_discussion(q.class_id);

  if not found then
    raise exception 'You can only edit your own answer' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- The author, the class's teacher, or an admin. Deleting a question takes its
-- answers with it.
create or replace function public.delete_question(p_question_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.questions q
   where q.id = p_question_id
     and (
       (q.author_id = app.current_person_id() and app.can_join_discussion(q.class_id))
       or app.moderates_discussion(q.class_id)
     );

  if not found then
    raise exception 'You cannot delete that question' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

create or replace function public.delete_answer(p_answer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.answers a
   using public.questions q
   where a.id = p_answer_id
     and q.id = a.question_id
     and (
       (a.author_id = app.current_person_id() and app.can_join_discussion(q.class_id))
       or app.moderates_discussion(q.class_id)
     );

  if not found then
    raise exception 'You cannot delete that answer' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- The asker, the teacher, or an admin may say "this is answered".
create or replace function public.set_question_answered(p_question_id uuid, p_answered boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.questions q
     set is_answered = coalesce(p_answered, false)
   where q.id = p_question_id
     and (
       (q.author_id = app.current_person_id() and app.can_join_discussion(q.class_id))
       or app.moderates_discussion(q.class_id)
     );

  if not found then
    raise exception 'You cannot change that question' using errcode = 'insufficient_privilege';
  end if;
end;
$$;


-- ---------------------------------------------------------------------------
-- Telling the Sheikh
-- ---------------------------------------------------------------------------

-- What the "new question" email to the teacher needs. Service key only: it
-- reads the teacher's address, which students must not be able to ask for.
-- The asker's name is NULL for an anonymous question — the email must not be
-- the one place anonymity leaks.
create or replace function public.question_notification_context(p_question_id uuid)
returns table (
  teacher_person_id uuid,
  teacher_first_name text,
  teacher_email text,
  class_id uuid,
  course_code text,
  course_title text,
  title text,
  body text,
  asker_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select tp.id, tp.first_name, tp.email,
         c.id, co.code, co.title,
         q.title, q.body,
         case when q.is_anonymous then null else app.display_name(q.author_id) end
    from public.questions q
    join public.classes  c  on c.id  = q.class_id
    join public.courses  co on co.id = c.course_id
    join public.teachers t  on t.id  = c.teacher_id
    join public.people   tp on tp.id = t.person_id
   where q.id = p_question_id;
$$;


-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
revoke all on function public.class_questions(uuid)                       from public, anon;
revoke all on function public.question_thread(uuid)                       from public, anon;
revoke all on function public.post_question(uuid, text, text, boolean)    from public, anon;
revoke all on function public.post_answer(uuid, text, boolean)            from public, anon;
revoke all on function public.edit_question(uuid, text, text)             from public, anon;
revoke all on function public.edit_answer(uuid, text)                     from public, anon;
revoke all on function public.delete_question(uuid)                       from public, anon;
revoke all on function public.delete_answer(uuid)                         from public, anon;
revoke all on function public.set_question_answered(uuid, boolean)        from public, anon;
revoke all on function public.question_notification_context(uuid)         from public, anon, authenticated;

grant execute on function public.class_questions(uuid)                    to authenticated;
grant execute on function public.question_thread(uuid)                    to authenticated;
grant execute on function public.post_question(uuid, text, text, boolean) to authenticated;
grant execute on function public.post_answer(uuid, text, boolean)         to authenticated;
grant execute on function public.edit_question(uuid, text, text)          to authenticated;
grant execute on function public.edit_answer(uuid, text)                  to authenticated;
grant execute on function public.delete_question(uuid)                    to authenticated;
grant execute on function public.delete_answer(uuid)                      to authenticated;
grant execute on function public.set_question_answered(uuid, boolean)     to authenticated;
grant execute on function public.question_notification_context(uuid)      to service_role;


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
  'question_posted'     -- a student asked; the teacher is told
));
