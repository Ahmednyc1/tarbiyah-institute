-- ============================================================================
-- Tarbiyah Institute — a record of every email the institute sends
-- ============================================================================
-- Resend keeps its own log, and it is better than this one for deliverability:
-- bounces, opens, the actual SMTP conversation. This table answers a different
-- question, the one the institute actually gets asked:
--
--   "Did Yusuf ever get his receipt?"
--
-- That has to be answerable from the admin screen by somebody who does not have
-- a Resend login — Sh Badawy, the finance manager — and it has to stay
-- answerable if the institute ever moves to another provider. Resend's log is
-- theirs; this one is ours.
--
-- It records the ATTEMPT, not just the success. A row with status 'failed' and
-- the provider's error is the whole point: a missing row and a failed row mean
-- very different things when somebody is asking why they heard nothing.
-- ============================================================================
--
-- Applied to production as version 20261006165834; the SQL below is exactly what
-- production recorded (supabase_migrations.schema_migrations). Realigned 21 Nov 2026.

create table public.emails (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in (
                 'enrollment_confirmed',
                 'address_confirmation',
                 'grades_published',
                 'session_published',
                 'class_reminder'
               )),
  to_address   text not null,
  subject      text not null,
  person_id    uuid references public.people  (id) on delete set null,
  class_id     uuid references public.classes (id) on delete set null,
  provider_id  text,
  status       text not null check (status in ('sent', 'failed')),
  error        text,
  created_at   timestamptz not null default now()
);

comment on table public.emails is
  'One row per email the institute attempted to send, successful or not. Ours rather than the provider''s, so it survives changing provider.';

create index emails_person_idx  on public.emails (person_id, created_at desc);
create index emails_class_idx   on public.emails (class_id, created_at desc);
create index emails_recent_idx  on public.emails (created_at desc);

alter table public.emails enable row level security;

grant select, insert on public.emails to service_role;
grant select on public.emails to authenticated;

create policy emails_admin_read on public.emails
  for select to authenticated
  using (app.is_admin());
