-- recalc locks enrollment
--
-- A follow-up applied straight to production with no file in the repo at the
-- time.
-- Applied to production as version 20260928181147; the SQL below is exactly what
-- production recorded (supabase_migrations.schema_migrations). Realigned 21 Nov 2026.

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

  -- Lock the enrolment before totalling it. Without this, two payments landing
  -- together — a Stripe webhook and somebody at the desk — each compute their
  -- sum before the other commits, and the second write silently discards the
  -- first. Taking the row lock first makes the second transaction wait and then
  -- re-read, so it counts both. Same reason hold_seat locks the class.
  perform 1 from public.enrollments where id = p_enrollment for update;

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
