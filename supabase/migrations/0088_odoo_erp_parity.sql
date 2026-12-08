-- Odoo ERP parity additions:
-- 1. hr_holidays: Prevent overlapping staff leave requests (pending/approved).
-- 2. account: Aged Receivables RPC (per-student 0-30 / 31-60 / 61-90 / 90+ buckets).
-- 3. crm: Structured lost_reason on admissions CRM leads.
-- 4. stock: Reordering rule target max_stock_level on inventory_items.

set search_path = public, extensions, pg_temp;

-- ============================================================================
-- 1) hr_holidays: No overlapping staff leave requests
-- ============================================================================
create or replace function public.tg_staff_leave_no_overlap()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.end_date < new.start_date then
    raise exception 'Leave end date cannot be before start date';
  end if;
  if new.status in ('pending', 'approved') then
    if exists (
      select 1 from public.staff_leave_requests r
      where r.profile_id = new.profile_id
        and r.id is distinct from new.id
        and r.status in ('pending', 'approved')
        and r.start_date <= new.end_date
        and r.end_date >= new.start_date
    ) then
      raise exception 'Leave dates overlap with an existing pending or approved leave request';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_staff_leave_no_overlap on public.staff_leave_requests;
create trigger trg_staff_leave_no_overlap
  before insert or update on public.staff_leave_requests
  for each row execute function public.tg_staff_leave_no_overlap();

-- ============================================================================
-- 2) account: Aged Receivables Report (student-by-student aging buckets)
-- ============================================================================
create or replace function public.aged_receivables(
  p_as_of date default null,
  p_class int default null
)
returns table (
  student_id      uuid,
  index_number    text,
  full_name       text,
  class_number    int,
  not_due         numeric,
  d0_30           numeric,
  d31_60          numeric,
  d61_90          numeric,
  d90_plus        numeric,
  total           numeric,
  oldest_due      date,
  guardian_phone  text
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_org   uuid := public.current_org_id();
  v_as_of date := coalesce(p_as_of, public.org_today());
begin
  if not public.is_finance_viewer() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  with open_fees as (
    select
      f.student_id,
      (f.total_due - f.paid_amount) as bal,
      f.due_date,
      (v_as_of - f.due_date) as days
    from public.student_fees f
    where f.org_id = v_org
      and f.cancelled_at is null
      and f.status in ('unpaid', 'partial')
      and (f.total_due - f.paid_amount) > 0
  )
  select
    p.id as student_id,
    p.index_number,
    p.full_name,
    p.class_number,
    coalesce(sum(o.bal) filter (where o.days < 0), 0) as not_due,
    coalesce(sum(o.bal) filter (where o.days between 0 and 30), 0) as d0_30,
    coalesce(sum(o.bal) filter (where o.days between 31 and 60), 0) as d31_60,
    coalesce(sum(o.bal) filter (where o.days between 61 and 90), 0) as d61_90,
    coalesce(sum(o.bal) filter (where o.days > 90), 0) as d90_plus,
    coalesce(sum(o.bal), 0) as total,
    min(o.due_date) as oldest_due,
    coalesce(gp.phone, sd.guardian_phone, p.phone) as guardian_phone
  from open_fees o
  join public.profiles p on p.id = o.student_id
  left join public.student_details sd on sd.profile_id = p.id
  left join lateral (
    select pr.phone
    from public.parent_children pc
    join public.profiles pr on pr.id = pc.parent_id
    where pc.child_id = p.id and pc.status = 'active'
    order by pc.created_at asc
    limit 1
  ) gp on true
  where (p_class is null or p.class_number = p_class)
  group by p.id, p.index_number, p.full_name, p.class_number, gp.phone, sd.guardian_phone, p.phone
  order by sum(o.bal) desc, p.full_name;
end;
$$;

revoke all on function public.aged_receivables(date, int) from public, anon, authenticated;
grant execute on function public.aged_receivables(date, int) to authenticated;

-- ============================================================================
-- 3) crm: Lost reason tracking on admissions leads
-- ============================================================================
alter table public.admissions
  add column if not exists lost_reason text;

-- ============================================================================
-- 4) stock: Orderpoint target max stock level on inventory_items
-- ============================================================================
alter table public.inventory_items
  add column if not exists max_stock_level numeric(12, 2);
