-- ============================================================================
-- Tarbiyah Institute — proving an address somebody else typed
-- ============================================================================
-- A person who signs in with Google has already proved their address to
-- Google. A person enrolled at the desk has not proved it to anybody: an admin
-- typed it, and if they typed yusuf@gmial.com then every message the institute
-- ever sends that student goes to a stranger. Nothing in the system would say
-- so. The student simply never hears anything, and the first anyone knows is a
-- complaint weeks later.
--
-- WHY THE FIRST EMAIL MUST BE THIN, and why a second one follows it. Until the
-- address is proved, the recipient might be anybody. So the confirmation
-- message says only that somebody registered this address at the institute and
-- asks whether that is them — no course, no schedule, no money. Once they
-- click, the address is proved and the real welcome can be sent safely.
--
-- THE TOKEN IS STORED HASHED. A link in an inbox is a credential: it confirms
-- an identity on one click. Storing the raw value would mean a leaked database
-- row is a working link. Only the sha256 is kept, so the plaintext exists in
-- exactly two places — the email, and the moment the route checks it.
--
-- TWENTY-FOUR HOURS, and the email says so. Short enough that a stale link in
-- a stranger's inbox stops mattering quickly; short enough that people WILL
-- miss it, which is why the roster shows who has not confirmed and offers to
-- send another.
-- ============================================================================
--
-- Applied to production as version 20261006180703; the SQL below is exactly what
-- production recorded (supabase_migrations.schema_migrations). Realigned 21 Nov 2026.

alter table public.people
  add column email_confirmed_at timestamptz;

comment on column public.people.email_confirmed_at is
  'When this address was proved to reach this person. Set by clicking a confirmation link, or at sign-in for an address Google already verified. Null means unproved, not invalid.';

update public.people
   set email_confirmed_at = now()
 where auth_user_id is not null
   and email is not null;

create table public.email_confirmations (
  id            uuid primary key default gen_random_uuid(),
  person_id     uuid not null references public.people (id) on delete cascade,
  email         text not null,
  token_hash    text not null unique,
  expires_at    timestamptz not null,
  confirmed_at  timestamptz,
  enrollment_id uuid references public.enrollments (id) on delete set null,
  created_at    timestamptz not null default now()
);

comment on table public.email_confirmations is
  'Outstanding and spent "is this really you" links. One row per send, kept after use so "we did write to them" is answerable.';

create index email_confirmations_person_idx on public.email_confirmations (person_id, created_at desc);

create unique index email_confirmations_one_live
  on public.email_confirmations (person_id)
  where confirmed_at is null;

alter table public.email_confirmations enable row level security;

grant select, insert, update on public.email_confirmations to service_role;
grant select on public.email_confirmations to authenticated;

create policy email_confirmations_admin_read on public.email_confirmations
  for select to authenticated
  using (app.is_admin());
