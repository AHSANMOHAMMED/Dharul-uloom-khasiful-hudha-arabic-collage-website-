-- =============================================================================
-- 0099_branches.sql
-- Branches: a college can run named branches beneath it.
--
-- Each branch is a child organization, so the existing tenant isolation gives
-- it its own admin, accountant, treasurer, students, staff, finance and audit —
-- nothing leaks between branches or between a branch and its parent college.
-- Branches are created only by the platform super admin, and every user is
-- assigned to exactly one college/branch through profiles.org_id.
-- =============================================================================

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Hierarchy column
-- ---------------------------------------------------------------------------
alter table public.organizations
  add column if not exists parent_org_id uuid references public.organizations (id) on delete restrict;

create index if not exists idx_organizations_parent
  on public.organizations (parent_org_id)
  where parent_org_id is not null;

-- ---------------------------------------------------------------------------
-- 2. One level only: a branch cannot be its own parent or contain branches,
--    and only the platform operator may move an existing institution.
-- ---------------------------------------------------------------------------
create or replace function public.tg_organizations_branch_guard()
returns trigger language plpgsql set search_path = public as $$
declare
  v_parent_parent uuid;
begin
  if tg_op = 'UPDATE'
     and new.parent_org_id is distinct from old.parent_org_id
     and current_user in ('anon', 'authenticated')
     and not public.is_super_admin() then
    raise exception 'Only the platform super admin can move an institution' using errcode = '42501';
  end if;

  if new.parent_org_id is null then
    return new;
  end if;

  if new.parent_org_id = new.id then
    raise exception 'A branch cannot be its own parent' using errcode = '22023';
  end if;

  select parent_org_id into v_parent_parent
  from public.organizations where id = new.parent_org_id;

  if not found then
    raise exception 'Parent college not found' using errcode = '22023';
  end if;
  if v_parent_parent is not null then
    raise exception 'Branches can only be created directly under a college' using errcode = '22023';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_organizations_branch_guard on public.organizations;
create trigger trg_organizations_branch_guard
  before insert or update of parent_org_id on public.organizations
  for each row execute function public.tg_organizations_branch_guard();

-- ---------------------------------------------------------------------------
-- 3. Branch users lose access when the parent college is suspended/archived.
-- ---------------------------------------------------------------------------
create or replace function public.current_org_id()
returns uuid language sql stable security definer set search_path = public as $$
  select o.id
  from public.profiles p
  join public.organizations o
    on o.id = case when p.role = 'super_admin' and p.acting_org_id is not null then p.acting_org_id else p.org_id end
  left join public.organizations parent on parent.id = o.parent_org_id
  where p.id = auth.uid()
    and (
      p.role = 'super_admin'
      or (
        o.status in ('trial', 'active')
        and (o.parent_org_id is null or parent.status in ('trial', 'active'))
      )
    );
$$;

-- ---------------------------------------------------------------------------
-- 4. Create a branch (Super Admin only).
--    The branch inherits the parent's currency, timezone, plan, limits,
--    branding and module bundles unless the caller overrides them.
-- ---------------------------------------------------------------------------
create or replace function public.platform_create_branch(
  p_parent uuid,
  p_name_en text,
  p_name_ar text default null,
  p_code text default null,
  p_admin_email text default null,
  p_plan text default null,
  p_max_students int default null,
  p_branding jsonb default null,
  p_features jsonb default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_parent public.organizations;
  v_name text := nullif(btrim(p_name_en), '');
  v_email text := lower(btrim(coalesce(p_admin_email, '')));
  v_base text;
  v_slug text;
  v_code text;
  v_code_base text;
  v_i int := 1;
  v_settings jsonb;
  v_org uuid;
  v_token text;
begin
  if not public.is_super_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_name is null then
    raise exception 'Branch name is required' using errcode = '22023';
  end if;
  if v_email = '' or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'A valid branch admin e-mail is required' using errcode = '22023';
  end if;

  select * into v_parent from public.organizations where id = p_parent for update;
  if not found then
    raise exception 'Parent college not found' using errcode = '22023';
  end if;
  if v_parent.parent_org_id is not null then
    raise exception 'Branches can only be created directly under a college' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles where lower(email) = v_email) then
    raise exception 'This e-mail already has an account — assign its branch under Users & roles instead' using errcode = '22023';
  end if;

  -- Branch URL id: <parent-slug>-<branch-name>, kept unique and within 41 chars.
  v_base := trim(both '-' from regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'));
  if v_base = '' then v_base := 'branch'; end if;
  v_base := trim(both '-' from left(v_parent.slug || '-' || v_base, 41));
  v_slug := v_base;
  while exists (select 1 from public.organizations where slug = v_slug) loop
    v_i := v_i + 1;
    if v_i > 9999 then
      raise exception 'Could not generate a unique branch URL id';
    end if;
    v_slug := left(v_base, 36) || '-' || v_i;
  end loop;

  -- Short code: caller-supplied or derived, always unique and 2-6 characters.
  if nullif(btrim(p_code), '') is not null then
    v_code := upper(btrim(p_code));
    if v_code !~ '^[A-Z0-9]{2,6}$' then
      raise exception 'Code must be 2–6 capital letters or digits' using errcode = '22023';
    end if;
    if exists (select 1 from public.organizations where code = v_code) then
      raise exception 'Code % is already used', v_code using errcode = '22023';
    end if;
  else
    v_code_base := upper(regexp_replace(v_name, '[^a-zA-Z0-9]', '', 'g'));
    if length(v_code_base) < 2 then
      v_code_base := upper(regexp_replace(v_parent.name_en, '[^a-zA-Z0-9]', '', 'g'));
    end if;
    v_code_base := left(coalesce(nullif(v_code_base, ''), 'BR'), 4);
    v_code := v_code_base;
    v_i := 1;
    while exists (select 1 from public.organizations where code = v_code) loop
      v_i := v_i + 1;
      if v_i > 9999 then
        raise exception 'Could not generate a unique branch code';
      end if;
      v_code := left(v_code_base, 6 - length(v_i::text)) || v_i::text;
    end loop;
  end if;

  v_settings := coalesce(v_parent.settings, '{}'::jsonb);
  if p_features is not null and jsonb_typeof(p_features) = 'object' then
    v_settings := jsonb_set(v_settings, '{features}', p_features, true);
  end if;

  insert into public.organizations (
    slug, name_en, name_ar, code, plan, max_students, contact_email, status,
    branding, settings, country, currency, timezone, parent_org_id
  ) values (
    v_slug,
    v_name,
    nullif(btrim(p_name_ar), ''),
    v_code,
    coalesce(nullif(p_plan, ''), v_parent.plan),
    coalesce(p_max_students, v_parent.max_students),
    v_email,
    'active',
    coalesce(p_branding, v_parent.branding, '{}'::jsonb),
    v_settings,
    v_parent.country,
    v_parent.currency,
    v_parent.timezone,
    v_parent.id
  )
  returning id into v_org;

  insert into public.org_invitations (org_id, email, account_type, role, invited_by)
  values (v_org, v_email, 'staff', 'admin', auth.uid())
  returning token into v_token;

  perform public.platform_log(
    auth.uid(), 'create_branch', 'organizations', v_org, v_org,
    jsonb_build_object(
      'parent_org_id', v_parent.id,
      'name_en', v_name,
      'admin_email', v_email
    )
  );

  return jsonb_build_object(
    'org_id', v_org,
    'parent_org_id', v_parent.id,
    'slug', v_slug,
    'code', v_code,
    'admin_invite_token', v_token,
    'admin_email', v_email,
    'branding', coalesce(p_branding, v_parent.branding, '{}'::jsonb),
    'features', coalesce(v_settings -> 'features', '{}'::jsonb)
  );
end;
$$;

grant execute on function public.platform_create_branch(uuid, text, text, text, text, text, int, jsonb, jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Platform overview now returns hierarchy information.
-- ---------------------------------------------------------------------------
drop function if exists public.platform_overview();

create or replace function public.platform_overview()
returns table (
  org_id uuid, slug text, name_en text, code text, status text, plan text, max_students int,
  students bigint, employees bigint, parents bigint, invoiced numeric, collected numeric,
  created_at timestamptz, parent_org_id uuid, parent_name text, branches bigint
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  select o.id, o.slug, o.name_en, o.code, o.status, o.plan, o.max_students,
         (select count(*) from public.profiles p where p.org_id = o.id and p.account_type = 'student'),
         (select count(*) from public.profiles p where p.org_id = o.id and p.account_type in ('tutor', 'staff')),
         (select count(*) from public.profiles p where p.org_id = o.id and p.account_type = 'parent'),
         coalesce((select sum(total_due) from public.student_fees f where f.org_id = o.id), 0)::numeric,
         coalesce((select sum(amount) from public.fee_payments fp where fp.org_id = o.id and fp.status = 'posted'), 0)::numeric,
         o.created_at,
         o.parent_org_id,
         parent.name_en,
         (select count(*) from public.organizations b where b.parent_org_id = o.id)
  from public.organizations o
  left join public.organizations parent on parent.id = o.parent_org_id
  order by coalesce(o.parent_org_id, o.id), o.parent_org_id nulls first, o.name_en;
end;
$$;

grant execute on function public.platform_overview() to authenticated;
