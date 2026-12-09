-- Daily Treasurer Shift Open/Close with full calculation & audit snapshot
-- + Bulk Store Inventory import RPC.

create table if not exists public.treasurer_shifts (
  id                   uuid primary key default gen_random_uuid(),
  org_id               uuid not null,
  opened_by            uuid not null references public.profiles(id) on delete restrict,
  closed_by            uuid references public.profiles(id) on delete set null,
  status               text not null default 'open' check (status in ('open', 'closed')),
  opened_at            timestamptz not null default now(),
  closed_at            timestamptz,
  opening_float        numeric(12,2) not null default 0,
  cash_collections     numeric(12,2) not null default 0,
  non_cash_collections numeric(12,2) not null default 0,
  other_cash_in        numeric(12,2) not null default 0,
  expenses_cash_out    numeric(12,2) not null default 0,
  purchases_cash_out   numeric(12,2) not null default 0,
  expected_cash        numeric(12,2) not null default 0,
  actual_cash          numeric(12,2),
  cashout_amount       numeric(12,2) not null default 0,
  carried_forward      numeric(12,2) not null default 0,
  variance             numeric(12,2) not null default 0,
  receipt_count        int not null default 0,
  expense_count        int not null default 0,
  summary              jsonb not null default '{}'::jsonb,
  notes                text,
  created_at           timestamptz not null default now()
);

create index if not exists idx_treasurer_shifts_org_status
  on public.treasurer_shifts (org_id, status, opened_at desc);

alter table public.treasurer_shifts enable row level security;

drop policy if exists "treasurer_shifts: finance read" on public.treasurer_shifts;
create policy "treasurer_shifts: finance read" on public.treasurer_shifts
  for select to authenticated
  using (
    org_id = public.current_org_id()
    and (public.is_finance_viewer() or public.is_fee_staff() or public.is_admin() or public.is_principal())
  );

drop policy if exists "treasurer_shifts: finance write" on public.treasurer_shifts;
create policy "treasurer_shifts: finance write" on public.treasurer_shifts
  for all to authenticated
  using (
    org_id = public.current_org_id()
    and (public.is_finance_staff() or public.is_fee_staff() or public.is_admin())
  )
  with check (
    org_id = public.current_org_id()
    and (public.is_finance_staff() or public.is_fee_staff() or public.is_admin())
  );

create or replace function public._compute_shift_totals(p_org uuid, p_since timestamptz, p_until timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cash_fee numeric := 0;
  v_non_cash_fee numeric := 0;
  v_receipt_cnt int := 0;
  v_donations_cash numeric := 0;
  v_expenses_out numeric := 0;
  v_expense_cnt int := 0;
  v_purchases_out numeric := 0;
begin
  -- Fee receipts
  begin
    select
      coalesce(sum(case when lower(coalesce(payment_method, 'cash')) = 'cash' then amount else 0 end), 0),
      coalesce(sum(case when lower(coalesce(payment_method, 'cash')) <> 'cash' then amount else 0 end), 0),
      count(*)
    into v_cash_fee, v_non_cash_fee, v_receipt_cnt
    from public.fee_receipts
    where org_id = p_org
      and reversed_at is null
      and created_at >= p_since
      and created_at <= p_until;
  exception when undefined_table then
    null;
  end;

  -- Donations (cash)
  begin
    select coalesce(sum(amount), 0)
    into v_donations_cash
    from public.donations
    where org_id = p_org
      and lower(coalesce(payment_method, 'cash')) = 'cash'
      and created_at >= p_since
      and created_at <= p_until;
  exception when undefined_table then
    null;
  end;

  -- Expenses (approved / paid)
  begin
    select coalesce(sum(amount), 0), count(*)
    into v_expenses_out, v_expense_cnt
    from public.expenses
    where org_id = p_org
      and status in ('approved', 'paid')
      and created_at >= p_since
      and created_at <= p_until;
  exception when undefined_table then
    null;
  end;

  -- Store / Meals purchases
  begin
    select coalesce(sum(coalesce(total_cost, quantity * unit_cost, 0)), 0)
    into v_purchases_out
    from public.inventory_movements
    where org_id = p_org
      and movement_type = 'purchase'
      and created_at >= p_since
      and created_at <= p_until;
  exception when undefined_table or undefined_column then
    null;
  end;

  return jsonb_build_object(
    'cash_collections', round(v_cash_fee, 2),
    'non_cash_collections', round(v_non_cash_fee, 2),
    'other_cash_in', round(v_donations_cash, 2),
    'expenses_cash_out', round(v_expenses_out, 2),
    'purchases_cash_out', round(v_purchases_out, 2),
    'receipt_count', v_receipt_cnt,
    'expense_count', v_expense_cnt
  );
end;
$$;

create or replace function public.get_current_shift_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_org uuid := public.current_org_id();
  v_open record;
  v_last_closed record;
  v_calc jsonb;
  v_expected numeric := 0;
  v_history jsonb;
begin
  if not (public.is_finance_viewer() or public.is_fee_staff() or public.is_admin() or public.is_principal()) then
    raise exception 'Not authorized';
  end if;

  select s.*, p.full_name as opened_by_name
  into v_open
  from public.treasurer_shifts s
  left join public.profiles p on p.id = s.opened_by
  where s.org_id = v_org and s.status = 'open'
  order by s.opened_at desc
  limit 1;

  select s.*
  into v_last_closed
  from public.treasurer_shifts s
  where s.org_id = v_org and s.status = 'closed'
  order by s.closed_at desc
  limit 1;

  if found and v_open.id is not null then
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
    'open_shift', case when v_open.id is not null then to_jsonb(v_open) || jsonb_build_object('live', v_calc, 'expected_cash', v_expected) else null end,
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

  insert into public.audit_logs (org_id, actor_id, action, entity_table, entity_id, after_data)
  values (v_org, auth.uid(), 'shift_opened', 'treasurer_shifts', v_row.id::text, to_jsonb(v_row));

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

  insert into public.audit_logs (org_id, actor_id, action, entity_table, entity_id, before_data, after_data)
  values (v_org, auth.uid(), 'shift_closed', 'treasurer_shifts', v_closed.id::text, to_jsonb(v_open), to_jsonb(v_closed));

  return v_closed;
end;
$$;

grant execute on function public.close_treasurer_shift(numeric, numeric, text) to authenticated, service_role;

create or replace function public.import_inventory_items(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.current_org_id();
  v_row jsonb;
  v_inserted int := 0;
  v_updated int := 0;
  v_errors jsonb := '[]'::jsonb;
  v_name text;
  v_existing uuid;
begin
  if not (public.is_admin() or public.is_store_staff() or public.is_finance_staff()) then
    raise exception 'Not authorized to import store inventory';
  end if;

  for v_row in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb))
  loop
    v_name := trim(coalesce(v_row->>'name', ''));
    if v_name = '' then
      v_errors := v_errors || jsonb_build_object('row', v_row, 'error', 'Missing item name');
      continue;
    end if;

    select id into v_existing
    from public.inventory_items
    where org_id = v_org and lower(name) = lower(v_name)
    limit 1;

    if v_existing is not null then
      update public.inventory_items
      set
        category = coalesce(nullif(trim(v_row->>'category'), ''), category),
        unit = coalesce(nullif(trim(v_row->>'unit'), ''), unit),
        current_stock = coalesce(nullif(v_row->>'current_stock', '')::numeric, current_stock),
        min_stock = coalesce(nullif(v_row->>'min_stock', '')::numeric, min_stock),
        avg_cost = coalesce(nullif(v_row->>'avg_cost', '')::numeric, avg_cost),
        supplier_name = coalesce(nullif(trim(v_row->>'supplier_name'), ''), supplier_name),
        is_active = true
      where id = v_existing;
      v_updated := v_updated + 1;
    else
      insert into public.inventory_items (
        org_id, name, category, unit, current_stock, min_stock, avg_cost, supplier_name, is_active
      )
      values (
        v_org,
        v_name,
        coalesce(nullif(trim(v_row->>'category'), ''), 'other'),
        coalesce(nullif(trim(v_row->>'unit'), ''), 'kg'),
        coalesce(nullif(v_row->>'current_stock', '')::numeric, 0),
        coalesce(nullif(v_row->>'min_stock', '')::numeric, 0),
        coalesce(nullif(v_row->>'avg_cost', '')::numeric, 0),
        nullif(trim(v_row->>'supplier_name'), ''),
        true
      );
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'inserted', v_inserted,
    'updated', v_updated,
    'errors', v_errors
  );
end;
$$;

grant execute on function public.import_inventory_items(jsonb) to authenticated, service_role;
