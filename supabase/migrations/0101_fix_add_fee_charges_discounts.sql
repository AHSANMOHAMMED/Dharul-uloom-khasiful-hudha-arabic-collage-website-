-- 0090 rewrote add_fee_charges() and lost two behaviours from 0047:
--   * discount lines were inserted with their positive input amount, violating
--     fee_invoice_lines_check (discounts must be negative);
--   * the check that a discount cannot take an invoice below its unpaid
--     balance was removed.
-- It also only read "category_code", while existing callers send "category".
-- Restore all three while keeping 0090's fee-staff authorization.

create or replace function public.add_fee_charges(
  p_student uuid, p_month text, p_lines jsonb, p_due_date date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.current_org_id();
  v_fee uuid;
  v_line jsonb;
  v_cat uuid;
  v_kind text;
  v_code text;
  v_before numeric;
  f record;
begin
  if not public.is_fee_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_student and org_id = v_org and account_type = 'student') then
    raise exception 'Student not found in your organization';
  end if;
  if p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Month must be YYYY-MM';
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'At least one line item is required';
  end if;

  select id into v_fee from public.student_fees
  where student_id = p_student and month = p_month and cancelled_at is null;

  if v_fee is null then
    perform set_config('app.fee_internal', 'on', true);
    insert into public.student_fees (org_id, student_id, month, total_due, paid_amount, status, due_date)
    values (v_org, p_student, p_month, 0, 0, 'unpaid', coalesce(p_due_date, (p_month || '-10')::date))
    returning id into v_fee;
    perform set_config('app.fee_internal', 'off', true);
  end if;

  select coalesce(sum(amount), 0) into v_before
  from public.fee_invoice_lines where fee_id = v_fee;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_kind := coalesce(nullif(v_line ->> 'kind', ''), 'charge');
    v_code := upper(coalesce(nullif(v_line ->> 'category_code', ''), nullif(v_line ->> 'category', ''), ''));
    v_cat := null;
    if v_code <> '' then
      select id into v_cat from public.fee_categories
      where org_id = v_org and code = v_code;
    end if;
    insert into public.fee_invoice_lines (org_id, fee_id, fee_category_id, kind, description, amount)
    values (
      v_org, v_fee, v_cat, v_kind,
      coalesce(nullif(trim(v_line ->> 'description'), ''), 'Fee charge'),
      case
        when v_kind in ('discount', 'waiver', 'cancellation')
          then -abs(round((v_line ->> 'amount')::numeric, 2))
        when v_kind = 'adjustment'
          then round((v_line ->> 'amount')::numeric, 2)
        else abs(round((v_line ->> 'amount')::numeric, 2))
      end
    );
  end loop;

  perform public._fee_recalc(v_fee);

  select f2.*, (select coalesce(sum(amount), 0) from public.fee_invoice_lines where fee_id = f2.id) as net
    into f from public.student_fees f2 where f2.id = v_fee;
  if f.net < v_before and (f.net < 0 or f.net < f.paid_amount) then
    raise exception 'Discount exceeds the outstanding balance of invoice % (balance LKR %)',
      f.invoice_no, greatest(v_before - f.paid_amount, 0);
  end if;
  return v_fee;
end;
$$;
