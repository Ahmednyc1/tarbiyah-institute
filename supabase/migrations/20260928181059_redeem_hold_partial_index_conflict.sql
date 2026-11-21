-- redeem hold partial index conflict
--
-- A follow-up applied straight to production with no file in the repo at the
-- time.
-- Applied to production as version 20260928181059; the SQL below is exactly what
-- production recorded (supabase_migrations.schema_migrations). Realigned 21 Nov 2026.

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
    -- The predicate has to be repeated: payments_reference_unique is a PARTIAL
    -- index, and ON CONFLICT will not infer a partial index without it. Left
    -- off, this raises "no unique or exclusion constraint matching" on every
    -- call rather than on a conflict.
    on conflict (reference) where reference is not null do nothing;
  end if;

  update public.seat_holds set enrollment_id = v_enroll where id = p_hold_id;

  return v_enroll;
end;
$$;

revoke execute on function public.redeem_hold(uuid, numeric) from public, anon, authenticated;
grant execute on function public.redeem_hold(uuid, numeric) to service_role;
