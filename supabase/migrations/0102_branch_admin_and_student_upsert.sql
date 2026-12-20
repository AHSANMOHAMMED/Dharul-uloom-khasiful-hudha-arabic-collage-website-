-- =============================================================================
-- 0102_branch_admin_and_student_upsert.sql
-- 1) Multi-branch administration for college admins/principals & super_admin:
--    - current_org_id() and set_acting_org() allow college admins/principals
--      to switch into any branch of their college and back to the college.
--    - college_list_branches(), college_create_branch(), college_update_branch()
--      let authorized college admins create & manage branches under their college.
-- 2) Student administration & branch assignment:
--    - admin_finalize_created_user() assigns new users to current_org_id()
--      (respecting the selected branch).
--    - upsert_student_details_admin() atomically updates student profile,
--      guardian, academic class/index, admission, and optional branch org_id.
-- =============================================================================

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. current_org_id() — allow college admin/principal acting_org_id on own branch
-- ---------------------------------------------------------------------------
create or replace function public.current_org_id()
returns uuid language sql stable security definer set search_path = public as $$
  select o.id
  from public.profiles p
  join public.organizations o
    on o.id = case
      when p.role = 'super_admin' and p.acting_org_id is not null then p.acting_org_id
      when p.acting_org_id is not null
           and (
             p.role = 'admin'
             or (
               p.is_approved
               and p.account_type in ('tutor', 'staff')
               and (
                 p.assigned_tutor_role in ('admin', 'principal')
                 or coalesce(p.extra_roles, '{}'::text[]) && array['admin', 'principal']
               )
             )
           )
           and exists (
             select 1 from public.organizations b
             where b.id = p.acting_org_id and b.parent_org_id = p.org_id
           )
      then p.acting_org_id
      else p.org_id
    end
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
-- 2. set_acting_org(p_org) — super_admin (any org) or college admin/principal (own branches)
-- ---------------------------------------------------------------------------
create or replace function public.set_acting_org(p_org uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_caller public.profiles;
  v_home_parent uuid;
  v_target public.organizations;
  v_effective uuid;
begin
  select * into v_caller from public.profiles where id = auth.uid();
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if public.is_super_admin() then
    if p_org is not null and not exists (select 1 from public.organizations where id = p_org) then
      raise exception 'Organization not found' using errcode = '22023';
    end if;
    update public.profiles set acting_org_id = p_org where id = auth.uid();
    v_effective := coalesce(p_org, v_caller.org_id);
  elsif public.is_admin() or public.is_principal() then
    select parent_org_id into v_home_parent from public.organizations where id = v_caller.org_id;
    if v_home_parent is not null then
      -- Branch-level admin cannot scope outside their own branch
      if p_org is not null and p_org <> v_caller.org_id then
        raise exception 'Branch administrators can only manage their assigned branch' using errcode = '42501';
      end if;
      update public.profiles set acting_org_id = null where id = auth.uid();
      v_effective := v_caller.org_id;
    elsif p_org is null or p_org = v_caller.org_id then
      update public.profiles set acting_org_id = null where id = auth.uid();
      v_effective := v_caller.org_id;
    else
      select * into v_target from public.organizations where id = p_org;
      if not found or v_target.parent_org_id is distinct from v_caller.org_id then
        raise exception 'You can only switch to branches of your own college' using errcode = '42501';
      end if;
      update public.profiles set acting_org_id = p_org where id = auth.uid();
      v_effective := p_org;
    end if;
  else
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return (
    select jsonb_build_object(
      'acting_org_id', case when v_effective = v_caller.org_id and not public.is_super_admin() then null else p_org end,
      'effective_org_id', o.id,
      'name_en', o.name_en,
      'name_ar', o.name_ar,
      'slug', o.slug,
      'code', o.code,
      'parent_org_id', o.parent_org_id
    )
    from public.organizations o
    where o.id = v_effective
  );
end;
$$;
grant execute on function public.set_acting_org(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. college_list_branches — list caller's college & its branches
-- ---------------------------------------------------------------------------
create or replace function public.college_list_branches(p_college uuid default null)
returns table (
  org_id uuid,
  parent_org_id uuid,
  slug text,
  name_en text,
  name_ar text,
  code text,
  status text,
  plan text,
  max_students int,
  contact_email text,
  students bigint,
  employees bigint,
  is_acting boolean,
  created_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_caller public.profiles;
  v_root uuid;
  v_effective uuid;
begin
  if not (public.is_super_admin() or public.is_admin() or public.is_principal()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_caller from public.profiles where id = auth.uid();
  v_effective := coalesce(public.current_org_id(), v_caller.org_id);

  if public.is_super_admin() then
    v_root := coalesce(p_college, v_effective);
    select coalesce(o.parent_org_id, o.id) into v_root
    from public.organizations o where o.id = v_root;
  else
    v_root := v_caller.org_id;
  end if;

  return query
  select
    o.id as org_id,
    o.parent_org_id,
    o.slug,
    o.name_en,
    o.name_ar,
    o.code,
    o.status,
    o.plan,
    o.max_students,
    o.contact_email,
    (select count(*) from public.profiles p where p.org_id = o.id and p.account_type = 'student') as students,
    (select count(*) from public.profiles p where p.org_id = o.id and p.account_type in ('tutor', 'staff')) as employees,
    (o.id = v_effective) as is_acting,
    o.created_at
  from public.organizations o
  where o.id = v_root or o.parent_org_id = v_root
  order by o.parent_org_id nulls first, o.name_en;
end;
$$;
grant execute on function public.college_list_branches(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. college_create_branch — college admin/principal or super_admin
-- ---------------------------------------------------------------------------
create or replace function public.college_create_branch(
  p_name_en text,
  p_name_ar text default null,
  p_code text default null,
  p_admin_email text default null,
  p_max_students int default null,
  p_parent uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_caller public.profiles;
  v_parent_id uuid;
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
  v_token text := null;
begin
  if not (public.is_super_admin() or public.is_admin() or public.is_principal()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_name is null then
    raise exception 'Branch name is required' using errcode = '22023';
  end if;

  select * into v_caller from public.profiles where id = auth.uid();

  if public.is_super_admin() then
    v_parent_id := coalesce(p_parent, v_caller.acting_org_id, v_caller.org_id);
  else
    if p_parent is not null and p_parent <> v_caller.org_id then
      raise exception 'You can only create branches under your own college' using errcode = '42501';
    end if;
    v_parent_id := v_caller.org_id;
  end if;

  select * into v_parent from public.organizations where id = v_parent_id for update;
  if not found then
    raise exception 'Parent college not found' using errcode = '22023';
  end if;
  if v_parent.parent_org_id is not null then
    raise exception 'Branches can only be created directly under a college' using errcode = '22023';
  end if;

  if v_email <> '' then
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'Invalid branch admin e-mail' using errcode = '22023';
    end if;
    if exists (select 1 from public.profiles where lower(email) = v_email) then
      raise exception 'This e-mail already has an account — assign its role under Users & roles instead' using errcode = '22023';
    end if;
  end if;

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

  if nullif(btrim(p_code), '') is not null then
    v_code := upper(btrim(p_code));
    if v_code !~ '^[A-Z0-9]{2,6}$' then
      raise exception 'Code must be 2-6 capital letters or digits' using errcode = '22023';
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

  insert into public.organizations (
    slug, name_en, name_ar, code, plan, max_students, contact_email, status,
    branding, settings, country, currency, timezone, parent_org_id
  ) values (
    v_slug,
    v_name,
    nullif(btrim(p_name_ar), ''),
    v_code,
    v_parent.plan,
    coalesce(p_max_students, v_parent.max_students),
    coalesce(nullif(v_email, ''), v_parent.contact_email),
    'active',
    coalesce(v_parent.branding, '{}'::jsonb),
    v_settings,
    v_parent.country,
    v_parent.currency,
    v_parent.timezone,
    v_parent.id
  )
  returning id into v_org;

  if v_email <> '' then
    insert into public.org_invitations (org_id, email, account_type, role, invited_by)
    values (v_org, v_email, 'staff', 'admin', auth.uid())
    returning token into v_token;
  end if;

  perform public.platform_log(
    auth.uid(), 'create_branch', 'organizations', v_org, v_org,
    jsonb_build_object(
      'parent_org_id', v_parent.id,
      'name_en', v_name,
      'admin_email', nullif(v_email, '')
    )
  );

  return jsonb_build_object(
    'org_id', v_org,
    'parent_org_id', v_parent.id,
    'slug', v_slug,
    'code', v_code,
    'name_en', v_name,
    'admin_invite_token', v_token,
    'admin_email', nullif(v_email, '')
  );
end;
$$;
grant execute on function public.college_create_branch(text, text, text, text, int, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. college_update_branch — update branch name, status, or student cap
-- ---------------------------------------------------------------------------
create or replace function public.college_update_branch(
  p_branch_id uuid,
  p_name_en text default null,
  p_name_ar text default null,
  p_status text default null,
  p_max_students int default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_caller public.profiles;
  v_branch public.organizations;
begin
  if not (public.is_super_admin() or public.is_admin() or public.is_principal()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_caller from public.profiles where id = auth.uid();
  select * into v_branch from public.organizations where id = p_branch_id for update;
  if not found or v_branch.parent_org_id is null then
    raise exception 'Branch not found' using errcode = '22023';
  end if;

  if not public.is_super_admin() and v_branch.parent_org_id is distinct from v_caller.org_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_status is not null and p_status not in ('trial', 'active', 'suspended', 'archived') then
    raise exception 'Invalid status' using errcode = '22023';
  end if;

  update public.organizations set
    name_en = coalesce(nullif(btrim(p_name_en), ''), name_en),
    name_ar = case when p_name_ar is not null then nullif(btrim(p_name_ar), '') else name_ar end,
    status = coalesce(p_status, status),
    max_students = case when p_max_students is not null and p_max_students > 0 then p_max_students else max_students end,
    updated_at = now()
  where id = p_branch_id
  returning * into v_branch;

  perform public.platform_log(
    auth.uid(), 'update_branch', 'organizations', v_branch.id, v_branch.id,
    jsonb_build_object('name_en', v_branch.name_en, 'status', v_branch.status, 'max_students', v_branch.max_students)
  );

  return jsonb_build_object(
    'org_id', v_branch.id,
    'name_en', v_branch.name_en,
    'name_ar', v_branch.name_ar,
    'status', v_branch.status,
    'max_students', v_branch.max_students
  );
end;
$$;
grant execute on function public.college_update_branch(uuid, text, text, text, int) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. admin_finalize_created_user — assign new users to current_org_id()
-- ---------------------------------------------------------------------------
create or replace function public.admin_finalize_created_user(
  p_user_id uuid,
  p_account_type text,
  p_full_name text,
  p_phone text default null,
  p_assigned_tutor_role text default 'none',
  p_extra_roles text[] default '{}'::text[],
  p_is_approved boolean default true,
  p_can_assign_tasks boolean default false
) returns public.profiles
language plpgsql security definer set search_path = public as $$
declare
  v_caller public.profiles;
  v_target public.profiles;
  v_org uuid;
  v_extra text[] := coalesce(p_extra_roles, '{}'::text[]);
  v_assigned text := coalesce(nullif(btrim(p_assigned_tutor_role), ''), 'none');
  v_wants_admin boolean := (v_assigned = 'admin') or ('admin' = any(v_extra));
  v_role text;
begin
  if not (public.is_admin() or public.is_principal()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_account_type not in ('parent', 'staff', 'tutor', 'student') then
    raise exception 'Invalid account_type' using errcode = '22023';
  end if;
  if v_wants_admin and not public.is_principal() then
    raise exception 'Only the Principal or Super Admin can assign the admin role' using errcode = '42501';
  end if;

  select * into v_caller from public.profiles where id = auth.uid();
  v_org := coalesce(public.current_org_id(), v_caller.org_id);

  begin
    update auth.users
    set email_confirmed_at = coalesce(email_confirmed_at, now())
    where id = p_user_id;
  exception when insufficient_privilege then
    null;
  end;

  v_role := case when v_wants_admin then 'admin' else 'user' end;

  update public.profiles set
    org_id = v_org,
    account_type = p_account_type,
    full_name = coalesce(nullif(btrim(p_full_name), ''), full_name),
    phone = coalesce(nullif(btrim(p_phone), ''), phone),
    role = case when role = 'super_admin' then role else v_role end,
    assigned_tutor_role = case when p_account_type in ('staff', 'tutor') then v_assigned else 'none' end,
    extra_roles = case when p_account_type in ('staff', 'tutor') then v_extra else '{}'::text[] end,
    is_approved = coalesce(p_is_approved, true),
    can_assign_tasks = case when p_account_type in ('staff', 'tutor') then coalesce(p_can_assign_tasks, false) else false end,
    updated_at = now()
  where id = p_user_id
  returning * into v_target;

  if not found then
    raise exception 'Created user profile not found' using errcode = 'P0002';
  end if;

  insert into public.audit_logs (org_id, table_name, record_id, action, actor_id, actor_role, new_data)
  values (
    v_target.org_id,
    'profiles',
    v_target.id::text,
    'INSERT',
    auth.uid(),
    case when public.is_principal() then 'principal' else coalesce(v_caller.role, 'admin') end,
    jsonb_build_object(
      'source', 'admin_create_user',
      'org_id', v_target.org_id,
      'email', v_target.email,
      'full_name', v_target.full_name,
      'account_type', v_target.account_type,
      'is_approved', v_target.is_approved,
      'assigned_tutor_role', v_target.assigned_tutor_role,
      'extra_roles', v_target.extra_roles,
      'can_assign_tasks', v_target.can_assign_tasks
    )
  );

  return v_target;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. upsert_student_details_admin — atomic student profile + details + branch
-- ---------------------------------------------------------------------------
create or replace function public.upsert_student_details_admin(
  p_profile_id uuid,
  p_full_name text default null,
  p_phone text default null,
  p_index_number text default null,
  p_class_number int default null,
  p_is_approved boolean default null,
  p_branch_id uuid default null,
  p_admission_no text default null,
  p_admission_date date default null,
  p_date_of_birth date default null,
  p_gender text default null,
  p_nationality text default null,
  p_national_id text default null,
  p_address text default null,
  p_city text default null,
  p_guardian_name text default null,
  p_guardian_relationship text default null,
  p_guardian_phone text default null,
  p_guardian_email text default null,
  p_emergency_contact text default null,
  p_blood_group text default null,
  p_medical_notes text default null,
  p_previous_school text default null,
  p_status text default null,
  p_status_reason text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_caller public.profiles;
  v_student public.profiles;
  v_current_org uuid := public.current_org_id();
  v_target_org uuid;
  v_caller_home_parent uuid;
  v_target_parent uuid;
begin
  if not (
    public.is_super_admin()
    or public.is_admin()
    or public.is_principal()
    or public.has_staff_role(array['vice_principal', 'admissions_officer', 'exam_officer', 'counselor'])
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_caller from public.profiles where id = auth.uid();
  select * into v_student from public.profiles where id = p_profile_id for update;
  if not found or v_student.account_type <> 'student' then
    raise exception 'Student not found' using errcode = 'P0002';
  end if;

  -- Tenant check: student must belong to current_org_id() or caller's college family
  if not public.is_super_admin() then
    select parent_org_id into v_caller_home_parent from public.organizations where id = v_caller.org_id;
    select parent_org_id into v_target_parent from public.organizations where id = v_student.org_id;
    if v_student.org_id <> v_current_org
       and not (
         (public.is_admin() or public.is_principal())
         and v_caller_home_parent is null
         and (v_student.org_id = v_caller.org_id or v_target_parent = v_caller.org_id)
       ) then
      raise exception 'Student belongs to another institution' using errcode = '42501';
    end if;
  end if;

  -- Optional branch reassignment
  v_target_org := v_student.org_id;
  if p_branch_id is not null and p_branch_id <> v_student.org_id then
    if not (public.is_super_admin() or public.is_admin() or public.is_principal()) then
      raise exception 'Only administrators can reassign student branch' using errcode = '42501';
    end if;
    if not public.is_super_admin() then
      select parent_org_id into v_caller_home_parent from public.organizations where id = v_caller.org_id;
      select parent_org_id into v_target_parent from public.organizations where id = p_branch_id;
      if v_caller_home_parent is not null
         or (p_branch_id is distinct from v_caller.org_id and v_target_parent is distinct from v_caller.org_id) then
        raise exception 'Target branch must belong to your college' using errcode = '42501';
      end if;
    elsif not exists (select 1 from public.organizations where id = p_branch_id) then
      raise exception 'Target branch not found' using errcode = '22023';
    end if;
    v_target_org := p_branch_id;
  end if;

  update public.profiles set
    org_id = v_target_org,
    full_name = coalesce(nullif(btrim(p_full_name), ''), full_name),
    phone = case when p_phone is not null then nullif(btrim(p_phone), '') else phone end,
    index_number = case when p_index_number is not null then nullif(btrim(p_index_number), '') else index_number end,
    class_number = coalesce(p_class_number, class_number),
    is_approved = coalesce(p_is_approved, is_approved),
    updated_at = now()
  where id = p_profile_id;

  insert into public.student_details (
    profile_id, org_id, admission_no, admission_date, date_of_birth, gender,
    nationality, national_id, address, city, guardian_name, guardian_relationship,
    guardian_phone, guardian_email, emergency_contact, blood_group, medical_notes,
    previous_school, status, status_reason
  ) values (
    p_profile_id,
    v_target_org,
    nullif(btrim(p_admission_no), ''),
    p_admission_date,
    p_date_of_birth,
    nullif(btrim(p_gender), ''),
    coalesce(nullif(btrim(p_nationality), ''), 'Sri Lankan'),
    nullif(btrim(p_national_id), ''),
    nullif(btrim(p_address), ''),
    nullif(btrim(p_city), ''),
    nullif(btrim(p_guardian_name), ''),
    nullif(btrim(p_guardian_relationship), ''),
    nullif(btrim(p_guardian_phone), ''),
    nullif(btrim(p_guardian_email), ''),
    nullif(btrim(p_emergency_contact), ''),
    nullif(btrim(p_blood_group), ''),
    nullif(btrim(p_medical_notes), ''),
    nullif(btrim(p_previous_school), ''),
    coalesce(nullif(btrim(p_status), ''), 'active'),
    nullif(btrim(p_status_reason), '')
  )
  on conflict (profile_id) do update set
    org_id = v_target_org,
    admission_no = case when p_admission_no is not null then nullif(btrim(p_admission_no), '') else student_details.admission_no end,
    admission_date = coalesce(p_admission_date, student_details.admission_date),
    date_of_birth = coalesce(p_date_of_birth, student_details.date_of_birth),
    gender = case when p_gender is not null then nullif(btrim(p_gender), '') else student_details.gender end,
    nationality = case when p_nationality is not null then nullif(btrim(p_nationality), '') else student_details.nationality end,
    national_id = case when p_national_id is not null then nullif(btrim(p_national_id), '') else student_details.national_id end,
    address = case when p_address is not null then nullif(btrim(p_address), '') else student_details.address end,
    city = case when p_city is not null then nullif(btrim(p_city), '') else student_details.city end,
    guardian_name = case when p_guardian_name is not null then nullif(btrim(p_guardian_name), '') else student_details.guardian_name end,
    guardian_relationship = case when p_guardian_relationship is not null then nullif(btrim(p_guardian_relationship), '') else student_details.guardian_relationship end,
    guardian_phone = case when p_guardian_phone is not null then nullif(btrim(p_guardian_phone), '') else student_details.guardian_phone end,
    guardian_email = case when p_guardian_email is not null then nullif(btrim(p_guardian_email), '') else student_details.guardian_email end,
    emergency_contact = case when p_emergency_contact is not null then nullif(btrim(p_emergency_contact), '') else student_details.emergency_contact end,
    blood_group = case when p_blood_group is not null then nullif(btrim(p_blood_group), '') else student_details.blood_group end,
    medical_notes = case when p_medical_notes is not null then nullif(btrim(p_medical_notes), '') else student_details.medical_notes end,
    previous_school = case when p_previous_school is not null then nullif(btrim(p_previous_school), '') else student_details.previous_school end,
    updated_at = now();

  return jsonb_build_object(
    'ok', true,
    'profile_id', p_profile_id,
    'org_id', v_target_org
  );
end;
$$;
grant execute on function public.upsert_student_details_admin(
  uuid, text, text, text, int, boolean, uuid,
  text, date, date, text, text, text, text, text,
  text, text, text, text, text, text, text, text, text, text
) to authenticated;
