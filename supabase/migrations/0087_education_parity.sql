-- Education parity additions inspired by frappe/education:
-- 1. Academic term date bounds trigger (term must be within its academic year).
-- 2. student_logs table + RLS for academic/behavioral/achievement/warning logs.
-- 3. report_absent_students RPC (absent students on a date without approved leave).

set search_path = public, extensions, pg_temp;

-- ============================================================================
-- 1) Academic term date validation (term_end >= term_start & within year)
-- ============================================================================
create or replace function public.tg_terms_validate_dates()
returns trigger language plpgsql set search_path = public as $$
declare
  v_year record;
begin
  if new.start_date is not null and new.end_date is not null and new.end_date < new.start_date then
    raise exception 'Term end date cannot be before term start date';
  end if;
  if new.academic_year_id is not null then
    select start_date, end_date, name into v_year
    from public.academic_years where id = new.academic_year_id;
    if found then
      if new.start_date is not null and v_year.start_date is not null and new.start_date < v_year.start_date then
        raise exception 'Term cannot start before academic year % (%)', v_year.name, v_year.start_date;
      end if;
      if new.end_date is not null and v_year.end_date is not null and new.end_date > v_year.end_date then
        raise exception 'Term cannot end after academic year % (%)', v_year.name, v_year.end_date;
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_terms_validate_dates on public.terms;
create trigger trg_terms_validate_dates
  before insert or update on public.terms
  for each row execute function public.tg_terms_validate_dates();

-- ============================================================================
-- 2) Student Log (academic / achievement / general / warning / medical notes)
-- ============================================================================
create table if not exists public.student_logs (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references public.organizations (id) on delete cascade,
  student_id          uuid not null references public.profiles (id) on delete cascade,
  academic_year_id    uuid references public.academic_years (id) on delete set null,
  subject_id          uuid references public.subjects (id) on delete set null,
  log_type            text not null default 'General'
                        check (log_type in ('Academic', 'General', 'Achievement', 'Warning', 'Medical')),
  log_date            date not null default current_date,
  note                text not null check (char_length(trim(note)) > 0),
  visible_to_guardian boolean not null default false,
  created_by          uuid references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists idx_student_logs_student_date
  on public.student_logs (student_id, log_date desc, created_at desc);

drop trigger if exists trg_student_logs_updated_at on public.student_logs;
create trigger trg_student_logs_updated_at
  before update on public.student_logs
  for each row execute function public.tg_set_updated_at();

select public.apply_tenant_scope('student_logs', 'student_id');

alter table public.student_logs enable row level security;

drop policy if exists "student_logs: employee read" on public.student_logs;
create policy "student_logs: employee read" on public.student_logs
  for select to authenticated
  using (org_id = (select public.current_org_id()) and public.is_employee());

drop policy if exists "student_logs: student or guardian read" on public.student_logs;
create policy "student_logs: student or guardian read" on public.student_logs
  for select to authenticated
  using (
    visible_to_guardian = true
    and (
      student_id = auth.uid()
      or public.guardian_may(student_id, 'academics')
    )
  );

drop policy if exists "student_logs: employee write" on public.student_logs;
create policy "student_logs: employee write" on public.student_logs
  for insert to authenticated
  with check (
    org_id = (select public.current_org_id())
    and public.is_employee()
    and (created_by is null or created_by = auth.uid())
  );

drop policy if exists "student_logs: author or academic admin delete" on public.student_logs;
create policy "student_logs: author or academic admin delete" on public.student_logs
  for delete to authenticated
  using (
    org_id = (select public.current_org_id())
    and (public.is_academic_admin() or created_by = auth.uid())
  );

-- ============================================================================
-- 3) Absent Student Report (absent on date, excluding approved leave)
-- ============================================================================
create or replace function public.report_absent_students(
  p_date  date default null,
  p_class int  default null
)
returns table (
  student_id      uuid,
  index_number    text,
  full_name       text,
  class_number    int,
  phone           text,
  guardian_name   text,
  guardian_phone  text,
  guardian_email  text,
  remarks         text
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_org  uuid := public.current_org_id();
  v_date date := coalesce(p_date, public.org_today());
begin
  if not public.is_employee() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    p.id as student_id,
    p.index_number,
    p.full_name,
    p.class_number,
    p.phone,
    coalesce(gp.full_name, sd.guardian_name) as guardian_name,
    coalesce(gp.phone, sd.guardian_phone) as guardian_phone,
    coalesce(gp.email, sd.guardian_email) as guardian_email,
    a.remarks
  from public.attendance a
  join public.profiles p on p.id = a.student_id
  left join public.student_details sd on sd.profile_id = p.id
  left join lateral (
    select pr.full_name, pr.phone, pr.email
    from public.parent_children pc
    join public.profiles pr on pr.id = pc.parent_id
    where pc.child_id = p.id and pc.status = 'active'
    order by pc.created_at asc
    limit 1
  ) gp on true
  where a.org_id = v_org
    and a.date = v_date
    and a.status = 'absent'
    and (p_class is null or p.class_number = p_class)
    and not exists (
      select 1 from public.leave_requests lr
      where lr.student_id = p.id
        and lr.status = 'approved'
        and lr.start_date <= v_date
        and lr.end_date >= v_date
    )
  order by p.class_number nulls last, p.full_name, p.index_number;
end;
$$;

revoke all on function public.report_absent_students(date, int) from public, anon, authenticated;
grant execute on function public.report_absent_students(date, int) to authenticated;
