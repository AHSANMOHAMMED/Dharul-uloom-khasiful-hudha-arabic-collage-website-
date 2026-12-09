-- Fix open_treasurer_shift / close_treasurer_shift audit_logs column names
-- and action check constraint ('INSERT' / 'UPDATE'), and fix get_current_shift_summary()
-- when no closed shift exists yet or when no open shift exists.

create or replace function public.get_current_shift_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_org uuid := public.current_org_id();
  v_open public.treasurer_shifts;
  v_opened_by_name text;
  v_last_closed public.treasurer_shifts;
  v_calc jsonb := '{}'::jsonb;
  v_expected numeric := 0;
  v_history jsonb;
begin
  if not (public.is_finance_viewer() or public.is_fee_staff() or public.is_admin() or public.is_principal()) then
    raise exception 'Not authorized';
  end if;

  select s.*
  into v_open
  from public.treasurer_shifts s
  where s.org_id = v_org and s.status = 'open'
  order by s.opened_at desc
  limit 1;

  if v_open.id is not null then
    select p.full_name into v_opened_by_name
    from public.profiles p
    where p.id = v_open.opened_by;

    v_calc := public._compute_shift_totals(v_org, v_open.opened_at, now());
    v_expected := round(
      coalesce(v_open.opening_float, 0)
      + coalesce((v_calc->>'cash_collections')::numeric, 0)
      + coalesce((v_calc->>'other_cash_in')::numeric, 0)
      - coalesce((v_calc->>'expenses_cash_out')::numeric, 0)
      - coalesce((v_calc->>'purchases_cash_out')::numeric, 0),
      2
    );
  end if;

  select s.*
  into v_last_closed
  from public.treasurer_shifts s
  where s.org_id = v_org and s.status = 'closed'
  order by s.closed_at desc
  limit 1;

  select coalesce(jsonb_agg(row_to_json(h)), '[]'::jsonb)
  into v_history
  from (
    select s.*, op.full_name as opened_by_name, cl.full_name as closed_by_name
    from public.treasurer_shifts s
    left join public.profiles op on op.id = s.opened_by
    left join public.profiles cl on cl.id = s.closed_by
    where s.org_id = v_org
    order by s.opened_at desc
    limit 20
  ) h;

  return jsonb_build_object(
    'open_shift', case
      when v_open.id is not null then
        to_jsonb(v_open) || jsonb_build_object(
          'opened_by_name', v_opened_by_name,
          'live', v_calc,
          'expected_cash', v_expected
        )
      else null
    end,
    'suggested_opening_float', coalesce(v_last_closed.carried_forward, 0),
    'history', v_history
  );
end;
$$;

grant execute on function public.get_current_shift_summary() to authenticated, service_role;

create or replace function public.open_treasurer_shift(p_opening_float numeric default 0, p_notes text default null)
returns public.treasurer_shifts
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.current_org_id();
  v_existing uuid;
  v_row public.treasurer_shifts;
  v_actor_role text;
begin
  if not (public.is_finance_staff() or public.is_fee_staff() or public.is_admin()) then
    raise exception 'Not authorized to open shift';
  end if;

  select id into v_existing from public.treasurer_shifts where org_id = v_org and status = 'open' limit 1;
  if v_existing is not null then
    raise exception 'An open shift already exists. Close the current shift first.';
  end if;

  insert into public.treasurer_shifts (org_id, opened_by, opening_float, expected_cash, notes)
  values (v_org, auth.uid(), greatest(0, coalesce(p_opening_float, 0)), greatest(0, coalesce(p_opening_float, 0)), nullif(trim(p_notes), ''))
  returning * into v_row;

  select role into v_actor_role from public.profiles where id = auth.uid();

  insert into public.audit_logs (org_id, table_name, record_id, action, actor_id, actor_role, new_data)
  values (v_org, 'treasurer_shifts', v_row.id::text, 'INSERT', auth.uid(), coalesce(v_actor_role, 'treasurer'), to_jsonb(v_row));

  return v_row;
end;
$$;

grant execute on function public.open_treasurer_shift(numeric, text) to authenticated, service_role;

create or replace function public.close_treasurer_shift(
  p_actual_cash numeric,
  p_cashout_amount numeric default 0,
  p_notes text default null
)
returns public.treasurer_shifts
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.current_org_id();
  v_open public.treasurer_shifts;
  v_calc jsonb;
  v_expected numeric;
  v_actual numeric := greatest(0, coalesce(p_actual_cash, 0));
  v_cashout numeric := greatest(0, coalesce(p_cashout_amount, 0));
  v_carried numeric;
  v_variance numeric;
  v_closed public.treasurer_shifts;
  v_actor_role text;
begin
  if not (public.is_finance_staff() or public.is_fee_staff() or public.is_admin()) then
    raise exception 'Not authorized to close shift';
  end if;

  select * into v_open
  from public.treasurer_shifts
  where org_id = v_org and status = 'open'
  order by opened_at desc
  limit 1;

  if not found then
    raise exception 'No open shift found';
  end if;

  v_calc := public._compute_shift_totals(v_org, v_open.opened_at, now());
  v_expected := round(
    coalesce(v_open.opening_float, 0)
    + coalesce((v_calc->>'cash_collections')::numeric, 0)
    + coalesce((v_calc->>'other_cash_in')::numeric, 0)
    - coalesce((v_calc->>'expenses_cash_out')::numeric, 0)
    - coalesce((v_calc->>'purchases_cash_out')::numeric, 0),
    2
  );
  v_variance := round(v_actual - v_expected, 2);
  v_carried := round(v_actual - v_cashout, 2);

  update public.treasurer_shifts
  set
    status = 'closed',
    closed_by = auth.uid(),
    closed_at = now(),
    cash_collections = coalesce((v_calc->>'cash_collections')::numeric, 0),
    non_cash_collections = coalesce((v_calc->>'non_cash_collections')::numeric, 0),
    other_cash_in = coalesce((v_calc->>'other_cash_in')::numeric, 0),
    expenses_cash_out = coalesce((v_calc->>'expenses_cash_out')::numeric, 0),
    purchases_cash_out = coalesce((v_calc->>'purchases_cash_out')::numeric, 0),
    expected_cash = v_expected,
    actual_cash = v_actual,
    cashout_amount = v_cashout,
    carried_forward = v_carried,
    variance = v_variance,
    receipt_count = coalesce((v_calc->>'receipt_count')::int, 0),
    expense_count = coalesce((v_calc->>'expense_count')::int, 0),
    summary = v_calc,
    notes = coalesce(nullif(trim(p_notes), ''), notes)
  where id = v_open.id
  returning * into v_closed;

  select role into v_actor_role from public.profiles where id = auth.uid();

  insert into public.audit_logs (org_id, table_name, record_id, action, actor_id, actor_role, old_data, new_data)
  values (v_org, 'treasurer_shifts', v_closed.id::text, 'UPDATE', auth.uid(), coalesce(v_actor_role, 'treasurer'), to_jsonb(v_open), to_jsonb(v_closed));

  return v_closed;
end;
$$;

grant execute on function public.close_treasurer_shift(numeric, numeric, text) to authenticated, service_role;
