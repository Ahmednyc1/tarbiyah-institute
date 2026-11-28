-- ============================================================================
-- Tarbiyah Institute — replies to replies, and plainer labels
-- ============================================================================
-- Two requests from the Sheikh and the institute, 28 Nov 2026.
--
-- 1. THREADS. An answer may now reply to another answer, to any depth — the
--    shape of a Reddit thread. `answers.parent_id` names the answer being
--    replied to; NULL means it replies to the question itself, which is what
--    every existing answer becomes. A parent must belong to the same
--    question, enforced by a composite foreign key rather than trusted to the
--    caller.
--
--    DELETING inside a thread: an answer nobody has replied to disappears, as
--    before. One with replies under it is emptied instead — body cleared,
--    author forgotten, `is_deleted` set — and shown as "This reply was
--    deleted", so the conversation beneath it is not orphaned. When the last
--    reply under an emptied answer goes, the empty shell goes too.
--
-- 2. LABELS. Posts are now labelled only 'teacher' (teaches this class) or
--    'student' (enrolled in it, now or before). An administrator who is
--    neither gets no label — the institute found "Admin" on a post too much.
--    Admins keep every power; only the word goes.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- Threads
-- ---------------------------------------------------------------------------

-- The composite key a reply's parent must match: same answer, same question.
alter table public.answers
  add constraint answers_id_question_unique unique (id, question_id);

alter table public.answers
  add column parent_id  uuid,
  add column is_deleted boolean not null default false;

alter table public.answers
  add constraint answers_parent_same_question
  foreign key (parent_id, question_id) references public.answers (id, question_id)
  on delete cascade;

create index answers_parent_idx on public.answers (parent_id);

-- An emptied answer has no body; every other answer must have one.
alter table public.answers drop constraint answers_body_check;
alter table public.answers add constraint answers_body_check check (
  is_deleted or char_length(btrim(body)) between 1 and 5000
);

comment on column public.answers.parent_id is
  'The answer this one replies to; NULL when it replies to the question. Must be in the same question.';
comment on column public.answers.is_deleted is
  'Emptied rather than removed because replies hang off it. Body and author are cleared.';


-- ---------------------------------------------------------------------------
-- Labels
-- ---------------------------------------------------------------------------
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
    ) then 'teacher'
    -- Any enrolment, dropped included: somebody who left still asked as a student.
    when exists (
      select 1 from public.enrollments e join public.students s on s.id = e.student_id
       where e.class_id = p_class_id and s.person_id = p_person_id
    ) then 'student'
    else null
  end;
$$;


-- ---------------------------------------------------------------------------
-- Reading a thread — now with parent_id and is_deleted
-- ---------------------------------------------------------------------------
-- The return type changes, which CREATE OR REPLACE cannot do.
drop function public.question_thread(uuid);

create function public.question_thread(p_question_id uuid)
returns table (
  kind          text,
  id            uuid,
  class_id      uuid,
  parent_id     uuid,
  title         text,
  body          text,
  is_anonymous  boolean,
  is_answered   boolean,
  is_deleted    boolean,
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

  if v_class is null or not app.can_join_discussion(v_class) then
    raise exception 'No such question' using errcode = 'insufficient_privilege';
  end if;

  return query
    select 'question'::text, q.id, q.class_id, null::uuid, q.title, q.body,
           q.is_anonymous, q.is_answered, false,
           q.created_at, q.updated_at,
           case when q.is_anonymous then null else app.display_name(q.author_id) end,
           case when q.is_anonymous or q.author_id is null then null
                else app.discussion_role(q.class_id, q.author_id) end,
           coalesce(q.author_id = v_me, false)
      from public.questions q where q.id = p_question_id
    union all
    select 'answer'::text, a.id, v_class, a.parent_id, null::text,
           case when a.is_deleted then '' else a.body end,
           a.is_anonymous, null::boolean, a.is_deleted,
           a.created_at, a.updated_at,
           case when a.is_anonymous or a.is_deleted then null else app.display_name(a.author_id) end,
           case when a.is_anonymous or a.is_deleted or a.author_id is null then null
                else app.discussion_role(v_class, a.author_id) end,
           coalesce(a.author_id = v_me, false)
      from public.answers a where a.question_id = p_question_id
     order by 1 desc, 10;
end;
$$;

-- The board's answer count ignores emptied shells.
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
           (select count(*)::int from public.answers a where a.question_id = q.id and not a.is_deleted),
           greatest(q.created_at, coalesce((select max(a.created_at) from public.answers a where a.question_id = q.id), q.created_at))
      from public.questions q
     where q.class_id = p_class_id
     order by 12 desc;
end;
$$;


-- ---------------------------------------------------------------------------
-- Replying — to the question, or to an answer
-- ---------------------------------------------------------------------------
-- A new parameter; dropped first so the old three-argument version does not
-- linger beside it. p_parent_id defaults to NULL, so a caller that does not
-- know about threads still posts a top-level answer.
drop function public.post_answer(uuid, text, boolean);

create function public.post_answer(
  p_question_id uuid, p_body text, p_anonymous boolean default false, p_parent_id uuid default null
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

  -- A parent from another question would be refused by the foreign key; this
  -- says so in words, and refuses replying to an emptied shell.
  if p_parent_id is not null and not exists (
    select 1 from public.answers a
     where a.id = p_parent_id and a.question_id = p_question_id and not a.is_deleted
  ) then
    raise exception 'That reply no longer exists' using errcode = 'insufficient_privilege';
  end if;

  insert into public.answers (question_id, parent_id, author_id, body, is_anonymous)
  values (p_question_id, p_parent_id, v_me, btrim(p_body),
          coalesce(p_anonymous, false) and not app.moderates_discussion(v_class))
  returning answers.id into v_id;

  return v_id;
end;
$$;

-- An emptied answer cannot be edited back to life.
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
     and not a.is_deleted
     and a.author_id = app.current_person_id()
     and app.can_join_discussion(q.class_id);

  if not found then
    raise exception 'You can only edit your own answer' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- Remove, or empty when replies hang off it; then sweep away any emptied
-- ancestors that this leaves with nothing beneath them.
create or replace function public.delete_answer(p_answer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parent uuid;
begin
  select a.parent_id into v_parent
    from public.answers a
    join public.questions q on q.id = a.question_id
   where a.id = p_answer_id
     and not a.is_deleted
     and (
       (a.author_id = app.current_person_id() and app.can_join_discussion(q.class_id))
       or app.moderates_discussion(q.class_id)
     );

  if not found then
    raise exception 'You cannot delete that answer' using errcode = 'insufficient_privilege';
  end if;

  if exists (select 1 from public.answers c where c.parent_id = p_answer_id) then
    update public.answers
       set is_deleted = true, body = '', author_id = null, is_anonymous = false
     where id = p_answer_id;
  else
    delete from public.answers where id = p_answer_id;

    -- Walk up: an emptied parent with no replies left has nothing to hold up.
    while v_parent is not null loop
      exit when not exists (select 1 from public.answers p where p.id = v_parent and p.is_deleted)
             or exists (select 1 from public.answers c where c.parent_id = v_parent);
      delete from public.answers where id = v_parent returning parent_id into v_parent;
    end loop;
  end if;
end;
$$;


-- ---------------------------------------------------------------------------
-- Access — the recreated functions start with no grants
-- ---------------------------------------------------------------------------
revoke all on function public.question_thread(uuid)                        from public, anon;
revoke all on function public.post_answer(uuid, text, boolean, uuid)       from public, anon;
grant execute on function public.question_thread(uuid)                     to authenticated;
grant execute on function public.post_answer(uuid, text, boolean, uuid)    to authenticated;
