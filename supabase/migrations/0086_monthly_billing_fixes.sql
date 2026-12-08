-- Monthly billing & fee statement logical fixes:
-- 1. Clamp due_day in _generate_monthly_invoices_legacy to the last day of p_month
--    so due_day 29..31 never fails on February or 30-day months.
-- 2. Exclude cancelled invoices in student_fee_statement.total_outstanding
--    consistently with student_arrears.

set search_path = public, extensions, pg_temp;

create or replace function public._generate_monthly_invoices_legacy(
  p_month text default to_char(now() at time zone 'Asia/Colombo', 'YYYY-MM'),
  p_org uuid default null,
  p_default_tuition numeric default null,
  p_limit int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
  v_year uuid;
  s record;
  st record;
  x record;
  c record;
  v_fee uuid;
  v_any boolean;
  v_billable boolean;
  v_base numeric;
  v_room numeric;
  v_disc numeric;
  v_total numeric;
  v_generated int := 0;
  v_skipped int := 0;
  v_no_fee int := 0;
  v_amount_total numeric := 0;
  v_tuition record;
  v_due_day int;
  v_due_date date;
  v_last_day int;
  v_arrears numeric;
  v_org_name text;
  v_remaining int := 0;
begin
  if public.is_privileged_caller() then
    v_org := coalesce(p_org, public.default_org_id());
  else
    if not public.is_finance_staff() then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    v_org := public.current_org_id();
  end if;
  if p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Month must be YYYY-MM';
  end if;

  select id into v_year from public.academic_years where org_id = v_org and is_current;
  select coalesce(settings ->> 'short_name', name_en) into v_org_name from public.organizations where id = v_org;
  select * into v_tuition from public.fee_categories where org_id = v_org and code = 'TUITION';
  select min(fs.due_day) into v_due_day
  from public.fee_structures fs
  where fs.org_id = v_org and fs.is_active and fs.frequency = 'monthly';

  v_last_day := extract(day from ((p_month || '-01')::date + interval '1 month' - interval '1 day'))::int;
  v_due_date := ((p_month || '-01')::date + (least(greatest(coalesce(v_due_day, 10), 1), v_last_day) - 1));

  for s in
    select p.id, p.class_number, p.full_name
    from public.profiles p
    left join public.student_details d on d.profile_id = p.id
    where p.org_id = v_org and p.account_type = 'student' and p.is_approved
      and coalesce(d.status, 'active') = 'active'
    order by p.id
  loop
    if exists (select 1 from public.student_fees where student_id = s.id and month = p_month and cancelled_at is null) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    select count(*) > 0, coalesce(bool_or(z.amount > 0), false) into v_any, v_billable
    from (select distinct on (fs.fee_category_id) fs.amount
          from public.fee_structures fs
          join public.fee_categories fc on fc.id = fs.fee_category_id and fc.is_active
          where fs.org_id = v_org and fs.is_active and fs.frequency = 'monthly'
            and (fs.class_number is null or fs.class_number = s.class_number)
            and (fs.academic_year_id is null or fs.academic_year_id = v_year)
          order by fs.fee_category_id, fs.class_number nulls last, fs.academic_year_id nulls last) z;
    v_billable := v_billable
      or (not v_any and coalesce(p_default_tuition, v_tuition.default_amount, 0) > 0)
      or exists (select 1 from public.fee_extra_lines(s.id, p_month) e where e.amount > 0);
    if not v_billable then
      v_no_fee := v_no_fee + 1;
      continue;
    end if;

    if p_limit is not null and v_generated >= p_limit then
      v_remaining := v_remaining + 1;
      continue;
    end if;

    perform set_config('app.fee_internal', 'on', true);
    insert into public.student_fees (org_id, student_id, month, total_due, paid_amount, status, due_date)
    values (v_org, s.id, p_month, 0, 0, 'unpaid', v_due_date)
    returning id into v_fee;
    perform set_config('app.fee_internal', 'off', true);

    v_any := false;
    perform set_config('app.fee_bulk', 'on', true);
    for st in
      select distinct on (fs.fee_category_id) fs.fee_category_id, fs.amount, fc.name
      from public.fee_structures fs
      join public.fee_categories fc on fc.id = fs.fee_category_id and fc.is_active
      where fs.org_id = v_org and fs.is_active and fs.frequency = 'monthly'
        and (fs.class_number is null or fs.class_number = s.class_number)
        and (fs.academic_year_id is null or fs.academic_year_id = v_year)
      order by fs.fee_category_id, fs.class_number nulls last, fs.academic_year_id nulls last
    loop
      v_any := true;
      if st.amount > 0 then
        insert into public.fee_invoice_lines (org_id, fee_id, fee_category_id, kind, description, amount)
        values (v_org, v_fee, st.fee_category_id, 'charge', format('%s %s', st.name, p_month), st.amount);
      end if;
    end loop;

    if not v_any and coalesce(p_default_tuition, v_tuition.default_amount, 0) > 0 then
      insert into public.fee_invoice_lines (org_id, fee_id, fee_category_id, kind, description, amount)
      values (v_org, v_fee, v_tuition.id, 'charge', format('Tuition %s', p_month),
              coalesce(p_default_tuition, v_tuition.default_amount));
    end if;

    for x in select * from public.fee_extra_lines(s.id, p_month) loop
      if x.amount is not null and x.amount > 0 then
        insert into public.fee_invoice_lines (org_id, fee_id, fee_category_id, kind, description, amount)
        values (v_org, v_fee, (select id from public.fee_categories where org_id = v_org and code = x.category_code),
                'charge', x.description, x.amount);
      end if;
    end loop;

    for c in
      select * from public.student_fee_concessions
      where student_id = s.id and is_active
        and valid_from <= ((p_month || '-01')::date + interval '1 month' - interval '1 day')::date
        and (valid_to is null or valid_to >= (p_month || '-01')::date)
      order by created_at, id
    loop
      select coalesce(sum(amount) filter (where kind = 'charge'), 0), coalesce(sum(amount), 0)
        into v_base, v_room
      from public.fee_invoice_lines
      where fee_id = v_fee
        and (c.fee_category_id is null or fee_category_id = c.fee_category_id);
      v_disc := case when c.kind = 'percent' then round(v_base * c.value / 100, 2) else c.value end;
      v_disc := least(v_disc, greatest(v_room, 0),
                      greatest((select coalesce(sum(amount), 0) from public.fee_invoice_lines where fee_id = v_fee), 0));
      if v_disc > 0 then
        insert into public.fee_invoice_lines (org_id, fee_id, fee_category_id, kind, description, amount)
        values (v_org, v_fee, c.fee_category_id, 'discount', format('Concession: %s', c.reason), -v_disc);
      end if;
    end loop;

    perform set_config('app.fee_bulk', 'off', true);
    perform public._post_invoice_lines_journal(v_fee);
    perform public._fee_recalc(v_fee);
    select total_due into v_total from public.student_fees where id = v_fee;
    v_generated := v_generated + 1;
    v_amount_total := v_amount_total + v_total;

    if v_total > 0 then
      select coalesce(sum(total_due - paid_amount), 0) into v_arrears
      from public.student_fees
      where student_id = s.id and id <> v_fee and status in ('unpaid', 'partial') and cancelled_at is null;
      perform public._notify_monthly_fee_invoice(
        s.id, v_fee, p_month, v_total, v_arrears, v_org, coalesce(v_org_name, 'College'), s.full_name);
    end if;
  end loop;

  return jsonb_build_object('month', p_month, 'generated', v_generated, 'skipped', v_skipped,
                            'no_fee', v_no_fee,
                            'remaining', v_remaining, 'total_amount', v_amount_total,
                            'message', format('Generated %s invoice(s) for %s. Skipped %s (already existed). %s student(s) have no billable fee.',
                                              v_generated, p_month, v_skipped, v_no_fee));
end;
$$;
revoke all on function public._generate_monthly_invoices_legacy(text, uuid, numeric, int) from public, anon, authenticated;
grant execute on function public._generate_monthly_invoices_legacy(text, uuid, numeric, int) to service_role;

create or replace function public.student_fee_statement(p_student uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := public._org_local_date((select org_id from public.profiles where id = p_student));
begin
  if not (
    p_student = auth.uid()
    or public.guardian_may(p_student, 'fees')
    or public.is_finance_viewer()
    or public.has_active_break_glass('read_finance')
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'student', (select jsonb_build_object('id', id, 'full_name', full_name, 'index_number', index_number, 'class_number', class_number)
                from public.profiles where id = p_student),
    'invoices', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'invoice_no', f.invoice_no, 'month', f.month, 'due_date', f.due_date,
        'total_due', f.total_due, 'paid_amount', f.paid_amount, 'balance', f.total_due - f.paid_amount,
        'status', f.status,
        'overdue', f.status in ('unpaid', 'partial') and f.due_date < v_today,
        'lines', coalesce((select jsonb_agg(jsonb_build_object('kind', l.kind, 'description', l.description, 'amount', l.amount) order by l.created_at)
                           from public.fee_invoice_lines l where l.fee_id = f.id), '[]'::jsonb),
        'payments', coalesce((select jsonb_agg(jsonb_build_object('receipt_no', p.receipt_no, 'amount', p.amount, 'method', p.method,
                                                                  'paid_at', p.paid_at, 'status', p.status) order by p.paid_at)
                              from public.fee_payments p where p.fee_id = f.id), '[]'::jsonb)
      ) order by f.month desc)
      from public.student_fees f where f.student_id = p_student), '[]'::jsonb),
    'total_outstanding', coalesce((select sum(total_due - paid_amount) from public.student_fees
                                   where student_id = p_student and status in ('unpaid', 'partial') and cancelled_at is null), 0)
  );
end;
$$;
