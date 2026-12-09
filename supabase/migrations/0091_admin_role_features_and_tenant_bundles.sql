-- =============================================================================
-- 0091_admin_role_features_and_tenant_bundles.sql
-- 1) Per-organization role-based feature overrides managed by College Admins
--    (and Super Admins), enforced in my_features() while respecting tenant
--    module bundle disables.
-- 2) Multi-tenant college creation with custom branding + per-tenant module
--    feature bundles, plus Super Admin branding/module updates.
-- =============================================================================

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Expand platform_default_features() with portal/module keys used in UI
-- ---------------------------------------------------------------------------
create or replace function public.platform_default_features()
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'public_site', true,
    'admissions_form', true,
    'library', true,
    'library_reader', true,
    'registrations', true,
    'student_portal', true,
    'parent_portal', true,
    'staff_portal', true,
    'mobile_app', true,
    'messaging', true,
    'payments', true,
    'tasks', true,
    'self_service', true,
    'duties', true,
    'erp', true,
    'erp_dashboard', true,
    'erp_analytics', true,
    'erp_reports', true,
    'erp_import', true,
    'erp_documents', true,
    'erp_tasks', true,
    'erp_students', true,
    'erp_academics', true,
    'erp_crm', true,
    'erp_library', true,
    'erp_admissions', true,
    'erp_fees', true,
    'erp_accounting', true,
    'erp_cheques', true,
    'erp_expenses', true,
    'erp_donations', true,
    'erp_payroll', true,
    'erp_hr', true,
    'erp_hostel', true,
    'erp_inventory', true,
    'erp_welfare', true,
    'erp_certificates', true,
    'erp_duties', true,
    'erp_activities', true,
    'erp_mashoora', true,
    'erp_pettycash', true,
    'erp_audit', true,
    'erp_billing_jobs', true,
    'erp_quotations', true,
    'erp_finance_hub', true
  );
$$;

-- ---------------------------------------------------------------------------
-- 2. Per-organization role feature overrides (managed by College Admin)
-- ---------------------------------------------------------------------------
create table if not exists public.org_role_feature_overrides (
  org_id      uuid not null references public.organizations(id) on delete cascade,
  role_key    text not null,
  feature_key text not null,
  enabled     boolean not null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.profiles(id),
  primary key (org_id, role_key, feature_key)
);

create index if not exists idx_org_role_feature_overrides_org_role
  on public.org_role_feature_overrides (org_id, role_key);

alter table public.org_role_feature_overrides enable row level security;

drop policy if exists "org_role_feature_overrides: read" on public.org_role_feature_overrides;
create policy "org_role_feature_overrides: read"
  on public.org_role_feature_overrides for select to authenticated
  using (org_id = public.current_org_id() or public.is_super_admin());

drop policy if exists "org_role_feature_overrides: admin write" on public.org_role_feature_overrides;
create policy "org_role_feature_overrides: admin write"
  on public.org_role_feature_overrides for all to authenticated
  using (public.is_super_admin() or (public.is_admin() and org_id = public.current_org_id()))
  with check (public.is_super_admin() or (public.is_admin() and org_id = public.current_org_id()));

create or replace function public.resolve_org_role_feature_overlay(p_org uuid, p_roles text[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  r record;
  out jsonb := '{}'::jsonb;
begin
  if p_org is null or p_roles is null or array_length(p_roles, 1) is null then
    return out;
  end if;
  for r in
    select feature_key, bool_or(enabled) as enabled
    from public.org_role_feature_overrides
    where org_id = p_org and role_key = any (p_roles)
    group by feature_key
  loop
    out := out || jsonb_build_object(r.feature_key, r.enabled);
  end loop;
  return out;
end;
$$;

-- Update my_features() so:
--   1. Org-level disabled features in organizations.settings->'features' CANNOT be
--      re-enabled by global role templates or org-role overrides (each tenant only
--      sees its enabled modules).
--   2. Per-college Admin role overrides (org_role_feature_overrides) apply on top
--      of global role_feature_templates.
--   3. Per-user overrides (user_feature_overrides) apply last.
create or replace function public.my_features()
returns jsonb language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_org uuid;
  v_global jsonb;
  v_defaults jsonb := public.platform_default_features();
  me public.profiles%rowtype;
  v_base jsonb;
  v_org_features jsonb := '{}'::jsonb;
  v_out jsonb;
  r record;
begin
  if auth.uid() is null then
    return v_defaults;
  end if;
  select * into me from public.profiles where id = auth.uid();
  begin
    v_org := public.current_org_id();
  exception when others then
    v_org := null;
  end;
  if v_org is not null then
    v_base := public.resolve_org_features(v_org);
    select coalesce(settings -> 'features', '{}'::jsonb) into v_org_features
    from public.organizations where id = v_org;
  else
    select coalesce(features, '{}'::jsonb) into v_global from public.platform_settings where id = 1;
    v_base := v_defaults || coalesce(v_global, '{}'::jsonb);
  end if;
  if me.id is null then
    return v_base;
  end if;

  v_out := v_base
    || public.resolve_role_feature_overlay(public.role_keys_for_profile(me))
    || public.resolve_org_role_feature_overlay(v_org, public.role_keys_for_profile(me));

  -- Clamp any module explicitly disabled for this college tenant
  for r in
    select key
    from jsonb_each_text(coalesce(v_org_features, '{}'::jsonb))
    where value = 'false'
  loop
    v_out := v_out || jsonb_build_object(r.key, false);
  end loop;

  return v_out || public.resolve_user_feature_overlay(me.id);
end;
$$;

-- Admin RPCs for per-college role feature toggles
create or replace function public.admin_list_role_features(p_role text default null, p_org uuid default null)
returns table(role_key text, feature_key text, enabled boolean, is_override boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  v_org uuid;
begin
  if not (public.is_super_admin() or public.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_org := case when public.is_super_admin() and p_org is not null then p_org else public.current_org_id() end;

  return query
  with merged as (
    select
      coalesce(o.role_key, g.role_key) as role_key,
      coalesce(o.feature_key, g.feature_key) as feature_key,
      coalesce(o.enabled, g.enabled) as enabled,
      (o.feature_key is not null) as is_override
    from (
      select t.role_key, t.feature_key, t.enabled
      from public.role_feature_templates t
      where p_role is null or t.role_key = p_role
    ) g
    full outer join (
      select r.role_key, r.feature_key, r.enabled
      from public.org_role_feature_overrides r
      where r.org_id = v_org and (p_role is null or r.role_key = p_role)
    ) o using (role_key, feature_key)
  )
  select m.role_key, m.feature_key, m.enabled, m.is_override
  from merged m
  order by m.role_key, m.feature_key;
end;
$$;

create or replace function public.admin_set_role_feature(p_role text, p_key text, p_enabled boolean, p_org uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
begin
  if not (public.is_super_admin() or public.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not (public.platform_default_features() ? p_key) then
    raise exception 'Unknown feature %', p_key using errcode = '22023';
  end if;
  v_org := case when public.is_super_admin() and p_org is not null then p_org else public.current_org_id() end;
  if v_org is null then
    raise exception 'No active organization context' using errcode = '22023';
  end if;

  insert into public.org_role_feature_overrides (org_id, role_key, feature_key, enabled, updated_at, updated_by)
  values (v_org, p_role, p_key, p_enabled, now(), auth.uid())
  on conflict (org_id, role_key, feature_key) do update
    set enabled = excluded.enabled, updated_at = now(), updated_by = auth.uid();
end;
$$;

create or replace function public.admin_clear_role_feature(p_role text, p_key text, p_org uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
begin
  if not (public.is_super_admin() or public.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_org := case when public.is_super_admin() and p_org is not null then p_org else public.current_org_id() end;
  delete from public.org_role_feature_overrides
  where org_id = v_org and role_key = p_role and feature_key = p_key;
end;
$$;

grant execute on function public.admin_list_role_features(text, uuid) to authenticated;
grant execute on function public.admin_set_role_feature(text, text, boolean, uuid) to authenticated;
grant execute on function public.admin_clear_role_feature(text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Multi-tenant college creation with branding + per-tenant module bundles
-- ---------------------------------------------------------------------------
drop function if exists public.create_organization(text, text, text, text, text, text, int);

create or replace function public.create_organization(
  p_slug text,
  p_name_en text,
  p_code text,
  p_admin_email text,
  p_name_ar text default null,
  p_plan text default 'standard',
  p_max_students int default null,
  p_branding jsonb default '{}'::jsonb,
  p_features jsonb default '{}'::jsonb
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
  v_token text;
  v_settings jsonb := '{}'::jsonb;
begin
  if not public.is_super_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_slug !~ '^[a-z0-9][a-z0-9-]{2,40}$' then
    raise exception 'Slug must be 3-41 chars: lowercase letters, digits, hyphens';
  end if;
  if p_features is not null and jsonb_typeof(p_features) = 'object' and p_features <> '{}'::jsonb then
    v_settings := jsonb_build_object('features', p_features);
  end if;

  insert into public.organizations (
    slug, name_en, name_ar, code, plan, max_students, contact_email, status, branding, settings
  )
  values (
    p_slug, p_name_en, p_name_ar, upper(p_code), p_plan, p_max_students,
    lower(p_admin_email), 'active', coalesce(p_branding, '{}'::jsonb), v_settings
  )
  returning id into v_org;

  insert into public.org_invitations (org_id, email, account_type, role, invited_by)
  values (v_org, lower(p_admin_email), 'staff', 'admin', auth.uid())
  returning token into v_token;

  return jsonb_build_object(
    'org_id', v_org,
    'slug', p_slug,
    'admin_invite_token', v_token,
    'branding', coalesce(p_branding, '{}'::jsonb),
    'features', coalesce(p_features, '{}'::jsonb)
  );
end;
$$;

grant execute on function public.create_organization(text, text, text, text, text, text, int, jsonb, jsonb) to authenticated;

-- Allow Super Admin to update a tenant's branding and module bundle in one call
create or replace function public.platform_set_org_bundle(
  p_org uuid,
  p_branding jsonb default null,
  p_features jsonb default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_row public.organizations%rowtype;
begin
  if not public.is_super_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_row from public.organizations where id = p_org for update;
  if not found then
    raise exception 'Institution not found';
  end if;

  update public.organizations
  set
    branding = case when p_branding is not null then coalesce(branding, '{}'::jsonb) || p_branding else branding end,
    settings = case when p_features is not null then jsonb_set(coalesce(settings, '{}'::jsonb), '{features}', p_features, true) else settings end,
    updated_at = now()
  where id = p_org
  returning * into v_row;

  return jsonb_build_object(
    'org_id', v_row.id,
    'branding', v_row.branding,
    'features', coalesce(v_row.settings -> 'features', '{}'::jsonb),
    'effective_features', public.resolve_org_features(v_row.id)
  );
end;
$$;

grant execute on function public.platform_set_org_bundle(uuid, jsonb, jsonb) to authenticated;
