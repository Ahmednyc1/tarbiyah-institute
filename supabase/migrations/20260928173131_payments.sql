-- ============================================================================
-- Tarbiyah Institute — one row per payment
-- ============================================================================
-- enrollments.amount_paid records how much a student has paid. It does not
-- record *which payments* made up that figure, so nothing in this database
-- could ever be matched against a line in Stripe or a deposit on a bank
-- statement. The finance manager reconciles the two monthly and asked for
-- exactly that: every deposit itemised by source, with a reference she can
-- follow back.
--
-- So: a row per payment. Two $25 payments are two rows, not one row edited
-- twice — they landed on different days and probably in different payouts, and
-- collapsing them loses the very thing she needs.
--
-- amount_paid STAYS on the enrolment. Every screen reads it and nothing has to
-- change. But the application may no longer write it: the UPDATE privilege on
-- that one column is revoked below, and a trigger recalculates it from the
-- payments instead. It is a cache the database maintains, not a second version
-- of the truth that somebody has to remember to keep in step.
--
-- Refunds are negative amounts. The masjid's policy is that there are none,
-- but duplicate charges, card disputes and mistakes at the desk all happen,
-- and the alternative — deleting the row — is how books stop balancing.
-- ============================================================================
--
-- Applied to production as version 20260928173131; the SQL below is exactly what
-- production recorded (supabase_migrations.schema_migrations). Realigned 21 Nov 2026.

create table public.payments (
  id            uuid primary key default gen_random_uuid(),
  enrollment_id uuid not null references public.enrollments (id) on delete cascade,
  amount        numeric(10,2) not null check (amount <> 0),
  method        text not null check (method in ('card','cash','transfer','other')),
  paid_at       timestamptz not null default now(),
  reference     text,
  note          text,
  recorded_by   uuid references public.people (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index payments_enrollment_idx on public.payments (enrollment_id);
create index payments_paid_at_idx    on public.payments (paid_at);

create unique index payments_reference_unique
  on public.payments (reference) where reference is not null;

create trigger set_updated_at before update on public.payments
  for each row execute function extensions.moddatetime(updated_at);

comment on table public.payments is
  'One row per payment or refund. The authoritative record of money received; '
  'enrollments.amount_paid is derived from it.';

create or replace function app.recalc_enrollment_paid(p_enrollment uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total numeric(10,2);
begin
  if p_enrollment is null then
    return;
  end if;

  select coalesce(sum(amount), 0) into v_total
    from public.payments
   where enrollment_id = p_enrollment;

  if v_total < 0 then
    raise exception
      'Refunds for this enrolment come to % more than was ever paid', abs(v_total)
      using errcode = 'check_violation';
  end if;

  update public.enrollments
     set amount_paid = v_total
   where id = p_enrollment
     and amount_paid is distinct from v_total;
end;
$$;

create or replace function app.payments_sync_enrollment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform app.recalc_enrollment_paid(new.enrollment_id);
  elsif tg_op = 'DELETE' then
    perform app.recalc_enrollment_paid(old.enrollment_id);
  else
    perform app.recalc_enrollment_paid(old.enrollment_id);
    if new.enrollment_id is distinct from old.enrollment_id then
      perform app.recalc_enrollment_paid(new.enrollment_id);
    end if;
  end if;

  return null;
end;
$$;

create trigger payments_sync_enrollment
  after insert or update or delete on public.payments
  for each row execute function app.payments_sync_enrollment();

insert into public.payments (enrollment_id, amount, method, paid_at, note)
select id, amount_paid, 'other', enrolled_at,
       'Opening balance — recorded before individual payments were kept'
  from public.enrollments
 where amount_paid > 0;

revoke update (amount_paid) on public.enrollments from authenticated;

alter table public.payments enable row level security;

grant select, insert, update, delete on public.payments to authenticated;
grant select, insert, update, delete on public.payments to service_role;

create policy payments_admin_all on public.payments
  for all to anon, authenticated
  using (app.is_admin()) with check (app.is_admin());

create policy payments_read_own on public.payments
  for select to anon, authenticated
  using (
    exists (
      select 1 from public.enrollments e
       where e.id = payments.enrollment_id
         and e.student_id = app.current_student_id()
    )
  );

create or replace function public.redeem_hold(
  p_hold_id     uuid,
  p_amount_paid numeric default 0
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hold     record;
  v_student  uuid;
  v_fee      numeric;
  v_existing uuid;
  v_enroll   uuid;
begin
  select * into v_hold from public.seat_holds where id = p_hold_id for update;

  if v_hold is null then
    raise exception 'No such hold' using errcode = 'invalid_parameter_value';
  end if;

  if v_hold.enrollment_id is not null then
    return v_hold.enrollment_id;
  end if;

  select id into v_student from public.students where person_id = v_hold.person_id;
  if v_student is null then
    insert into public.students (person_id) values (v_hold.person_id)
    returning id into v_student;
  end if;

  select registration_fee into v_fee from public.classes where id = v_hold.class_id;

  update public.seat_holds
     set released_at = now(), release_reason = 'paid'
   where id = p_hold_id;

  select id into v_existing
    from public.enrollments
   where class_id = v_hold.class_id
     and student_id = v_student;

  if v_existing is null then
    insert into public.enrollments (class_id, student_id, amount_due)
    values (v_hold.class_id, v_student, coalesce(v_fee, 0))
    returning id into v_enroll;
  else
    update public.enrollments
       set status       = 'enrolled',
           amount_due   = coalesce(v_fee, amount_due),
           completed_at = null
     where id = v_existing
    returning id into v_enroll;
  end if;

  if p_amount_paid <> 0 then
    insert into public.payments (enrollment_id, amount, method, paid_at, reference, note)
    values (v_enroll, p_amount_paid, 'card', now(), v_hold.stripe_session_id,
            'Online registration')
    on conflict (reference) do nothing;
  end if;

  update public.seat_holds set enrollment_id = v_enroll where id = p_hold_id;

  return v_enroll;
end;
$$;

revoke execute on function public.redeem_hold(uuid, numeric) from public, anon, authenticated;
grant execute on function public.redeem_hold(uuid, numeric) to service_role;

comment on function public.redeem_hold is
  'Turns a paid hold into an enrollment, reactivating a dropped one rather than '
  'inserting a duplicate, and records the payment against it. Callable only '
  'with the service key.';
