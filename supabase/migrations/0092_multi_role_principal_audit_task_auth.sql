-- =============================================================================
-- 0092_multi_role_principal_audit_task_auth.sql
-- 1) Multi-role staff support (including 'tutor' and 'admin' in extra_roles)
-- 2) Principal-only 'admin' role assignment/revocation (RPC + trigger guard)
-- 3) Verification gate for all new self-registered joiners + Admin/Principal
--    account creation finalizer (Parent & Staff)
-- 4) Per-staff task-assignment authorization (profiles.can_assign_tasks)
-- 5) Principal audit log access + audit triggers on fee tables
-- =============================================================================

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Profiles schema & role constraints
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists can_assign_tasks boolean not null default false;

alter table public.profiles drop constraint if exists profiles_assigned_tutor_role_check;
alter table public.profiles add constraint profiles_assigned_tutor_role_check
  check (assigned_tutor_role in (
    'none', 'principal', 'vice_principal', 'treasurer', 'accountant', 'hr_manager',
    'librarian', 'admissions_officer', 'warden', 'counselor', 'exam_officer',
    'it_officer', 'store_manager', 'tutor', 'admin'
  ));

alter table public.profiles drop constraint if exists profiles_extra_roles_check;
alter table public.profiles add constraint profiles_extra_roles_check
  check (extra_roles <@ array[
    'principal', 'vice_principal', 'treasurer', 'accountant', 'hr_manager',
    'librarian', 'admissions_officer', 'warden', 'counselor', 'exam_officer',
    'it_officer', 'store_manager', 'tutor', 'admin'
  ]::text[]);

-- ---------------------------------------------------------------------------
-- 2. Role & permission helpers
-- ---------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.mfa_ok() and exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (
        p.role in ('admin', 'super_admin')
        or (
          p.is_approved
          and p.account_type in ('tutor', 'staff')
          and (p.assigned_tutor_role = 'admin' or 'admin' = any(coalesce(p.extra_roles, '{}'::text[])))
        )
      )
  );
$$;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin();
$$;

create or replace function public.has_staff_role(p_roles text[])
returns boolean language sql stable security definer set search_path = public as $$
  select public.mfa_ok() and exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.is_approved
      and (
        p.account_type in ('tutor', 'staff')
        or p.role in ('admin', 'super_admin')
      )
      and (
        p.assigned_tutor_role = any (p_roles)
        or coalesce(p.extra_roles, '{}'::text[]) && p_roles
        or ('tutor' = any (p_roles) and p.account_type = 'tutor')
        or ('admin' = any (p_roles) and p.role in ('admin', 'super_admin'))
        or exists (
          select 1
          from public.duty_assignments da
          join public.duty_roles dr on dr.id = da.duty_role_id
          where da.assignee_id = p.id
            and da.org_id = p.org_id
            and da.status = 'active'
            and dr.code = any (p_roles)
        )
      )
  );
$$;

create or replace function public.is_principal()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin() or public.has_staff_role(array['principal']);
$$;
grant execute on function public.is_principal() to authenticated;

create or replace function public.is_tutor()
returns boolean language sql stable security definer set search_path = public as $$
  select public.mfa_ok() and exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.is_approved
      and (
        p.account_type = 'tutor'
        or (
          p.account_type = 'staff'
          and (p.assigned_tutor_role = 'tutor' or 'tutor' = any(coalesce(p.extra_roles, '{}'::text[])))
        )
      )
  );
$$;

create or replace function public.can_assign_tasks()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_governance_admin()
      or (
        public.mfa_ok()
        and exists (
          select 1 from public.profiles p
          where p.id = auth.uid()
            and p.is_approved
            and p.account_type in ('tutor', 'staff')
            and p.can_assign_tasks = true
        )
      );
$$;
grant execute on function public.can_assign_tasks() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Task board trigger: honor profiles.can_assign_tasks
-- ---------------------------------------------------------------------------
create or replace function public.tg_tasks_guard()
returns trigger language plpgsql set search_path = public as $$
declare
  v_manager boolean := current_user not in ('anon', 'authenticated') or public.can_assign_tasks();
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    if not v_manager and new.assignee_id is distinct from auth.uid() then
      raise exception 'Only authorized staff, the principal, or administrators assign tasks to others' using errcode = '42501';
    end if;
  else
    if not v_manager and old.created_by is distinct from auth.uid() then
      if (new.title, new.description, new.assignee_id, new.priority, new.due_date, new.meeting_id, new.duty_role_id, new.created_by)
         is distinct from
         (old.title, old.description, old.assignee_id, old.priority, old.due_date, old.meeting_id, old.duty_role_id, old.created_by) then
        raise exception 'Only the task owner can edit task details' using errcode = '42501';
      end if;
      if new.status = 'done' and old.status <> 'done' then
        raise exception 'Move the task to Review — the person who assigned it marks it Done' using errcode = '42501';
      end if;
    end if;
  end if;
  if new.status = 'done' and (tg_op = 'INSERT' or old.status <> 'done') then
    new.completed_at := now();
  elsif new.status <> 'done' then
    new.completed_at := null;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop policy if exists "tasks: update" on public.tasks;
create policy "tasks: update" on public.tasks for update to authenticated
  using (public.can_assign_tasks() or assignee_id = auth.uid() or created_by = auth.uid())
  with check (public.can_assign_tasks() or assignee_id = auth.uid() or created_by = auth.uid());

-- ---------------------------------------------------------------------------
-- 4. Profile privilege guard: ONLY Principal or Super Admin can assign/revoke 'admin'
-- ---------------------------------------------------------------------------
create or replace function public.tg_profiles_guard()
returns trigger language plpgsql set search_path = public as $$
declare
  v_old_admin boolean := (old.role = 'admin')
    or (old.assigned_tutor_role = 'admin')
    or ('admin' = any(coalesce(old.extra_roles, '{}'::text[])));
  v_new_admin boolean := (new.role = 'admin')
    or (new.assigned_tutor_role = 'admin')
    or ('admin' = any(coalesce(new.extra_roles, '{}'::text[])));
begin
  -- service_role / SECURITY DEFINER functions / migrations are trusted
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if public.is_super_admin() then
    return new;
  end if;

  if public.is_admin() or public.is_principal() then
    if new.role = 'super_admin' and old.role is distinct from 'super_admin' then
      raise exception 'Only a platform super admin can grant super_admin' using errcode = '42501';
    end if;
    if new.org_id is distinct from old.org_id then
      raise exception 'Users cannot be moved between organizations' using errcode = '42501';
    end if;
    if old.id = auth.uid() and new.role is distinct from old.role then
      raise exception 'You cannot change your own role' using errcode = '42501';
    end if;
    if v_new_admin is distinct from v_old_admin and not public.is_principal() then
      raise exception 'Only the Principal or Super Admin can assign or revoke the admin role' using errcode = '42501';
    end if;
    return new;
  end if;

  if (new.role, new.account_type, new.is_approved, new.assigned_tutor_role, new.extra_roles,
      new.can_assign_tasks, new.index_number, new.class_number, new.org_id, new.email)
     is distinct from
     (old.role, old.account_type, old.is_approved, old.assigned_tutor_role, old.extra_roles,
      old.can_assign_tasks, old.index_number, old.class_number, old.org_id, old.email) then
    raise exception 'Not allowed to change role, approval, task auth, class or organization fields' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Verification gate on signup: all new joiners require approval unless
--    joining via a pre-approved invitation
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  meta        jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_type      text  := coalesce(nullif(meta ->> 'account_type', ''), 'guest');
  v_index     text  := nullif(trim(coalesce(meta ->> 'index_number', '')), '');
  v_token     text  := nullif(trim(coalesce(meta ->> 'invite_token', '')), '');
  v_org       uuid;
  v_class     int;
  v_approved  boolean := false;
  v_role      text := 'user';
  v_assigned  text := 'none';
  v_extra     text[] := '{}'::text[];
  v_inv_id    uuid;
  v_inv_name  text;
  inv         record;
  idx         record;
begin
  if v_type not in ('guest', 'student', 'parent', 'tutor', 'staff') then
    v_type := 'guest';
  end if;

  if v_token is not null then
    select * into inv
    from public.org_invitations
    where token = v_token
      and lower(email) = lower(new.email)
      and accepted_at is null and revoked_at is null and expires_at > now()
    limit 1
    for update;
    if found then
      v_inv_id   := inv.id;
      v_inv_name := inv.full_name;
    end if;
  end if;

  if v_inv_id is not null then
    v_org      := inv.org_id;
    v_type     := inv.account_type;
    v_role     := inv.role;
    v_assigned := inv.assigned_tutor_role;
    v_extra    := coalesce(inv.extra_roles, '{}'::text[]);
    v_approved := coalesce((inv.details ->> 'pre_approve')::boolean, true);
  else
    select id into v_org from public.organizations
    where slug = nullif(meta ->> 'org_slug', '') and status in ('trial', 'active');
    v_org := coalesce(v_org, public.default_org_id());
    v_approved := false;
  end if;

  if v_type = 'student' then
    if v_index is null then
      raise exception 'Index number is required for student accounts';
    end if;
    select * into idx from public.valid_index_numbers where index_number = v_index for update;
    if not found or idx.is_registered then
      raise exception 'Invalid or already registered index number';
    end if;
    v_org   := idx.org_id;
    v_class := idx.class_number;
    if v_inv_id is null then
      v_approved := false;
    end if;
  else
    v_index := null;
  end if;

  insert into public.profiles (id, email, full_name, account_type, is_approved, index_number,
                               class_number, phone, org_id, role, assigned_tutor_role, extra_roles)
  values (
    new.id,
    new.email,
    coalesce(nullif(meta ->> 'full_name', ''), v_inv_name, ''),
    v_type,
    v_approved,
    v_index,
    v_class,
    nullif(meta ->> 'phone', ''),
    v_org,
    v_role,
    v_assigned,
    v_extra
  )
  on conflict (id) do nothing;

  if v_inv_id is not null then
    update public.org_invitations set accepted_at = now(), accepted_by = new.id where id = v_inv_id;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Account approval RPC (Admin, Principal, or Vice Principal)
-- ---------------------------------------------------------------------------
create or replace function public.approve_account(p_profile_id uuid, p_approve boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  target record;
begin
  select * into target from public.profiles where id = p_profile_id;
  if not found or (target.org_id <> public.current_org_id() and not public.is_super_admin()) then
    raise exception 'Account not found';
  end if;
  if not (public.is_admin()
          or (public.has_staff_role(array['principal', 'vice_principal'])
              and target.role <> 'super_admin')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.profiles set is_approved = p_approve, updated_at = now() where id = p_profile_id;
  insert into public.activation_events (profile_id, event_type, summary, details, org_id)
  values (p_profile_id, case when p_approve then 'approved' else 'rejected' end,
          format('%s %s', coalesce(target.full_name, target.email), case when p_approve then 'approved' else 'rejected' end),
          jsonb_build_object('by', auth.uid()), target.org_id);
  if p_approve then
    perform public.notify_profile_activated(p_profile_id);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
grant execute on function public.approve_account(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Admin/Principal user creation finalizer (Parent & Staff)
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

  -- Auto-confirm email on auth.users so admin-created accounts can log in right away
  begin
    update auth.users
    set email_confirmed_at = coalesce(email_confirmed_at, now())
    where id = p_user_id;
  exception when insufficient_privilege then
    null;
  end;

  v_role := case when v_wants_admin then 'admin' else 'user' end;

  update public.profiles set
    org_id = v_caller.org_id,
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
grant execute on function public.admin_finalize_created_user(uuid, text, text, text, text, text[], boolean, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Multi-role assignment RPC (Principal-only for 'admin' role)
-- ---------------------------------------------------------------------------
create or replace function public.set_staff_roles(
  p_profile_id uuid,
  p_assigned_tutor_role text default null,
  p_extra_roles text[] default null,
  p_grant_admin boolean default null
) returns public.profiles
language plpgsql security definer set search_path = public as $$
declare
  v_target public.profiles;
  v_updated public.profiles;
  v_assigned text;
  v_extra text[];
  v_old_admin boolean;
  v_new_admin boolean;
  v_next_role text;
begin
  if not (public.is_admin() or public.is_principal()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_target from public.profiles where id = p_profile_id for update;
  if not found or (v_target.org_id <> public.current_org_id() and not public.is_super_admin()) then
    raise exception 'Staff profile not found' using errcode = 'P0002';
  end if;

  v_assigned := coalesce(nullif(btrim(p_assigned_tutor_role), ''), v_target.assigned_tutor_role, 'none');
  v_extra := coalesce(p_extra_roles, v_target.extra_roles, '{}'::text[]);

  if p_grant_admin is true and not ('admin' = any(v_extra)) then
    v_extra := array_append(v_extra, 'admin');
  elsif p_grant_admin is false then
    v_extra := array_remove(v_extra, 'admin');
    if v_assigned = 'admin' then v_assigned := 'none'; end if;
  end if;

  v_old_admin := (v_target.role = 'admin')
    or (v_target.assigned_tutor_role = 'admin')
    or ('admin' = any(coalesce(v_target.extra_roles, '{}'::text[])));
  v_new_admin := (v_assigned = 'admin')
    or ('admin' = any(v_extra))
    or (p_grant_admin is true)
    or (p_grant_admin is null and v_target.role = 'admin' and p_extra_roles is null);

  if v_new_admin is distinct from v_old_admin and not public.is_principal() then
    raise exception 'Only the Principal or Super Admin can assign or revoke the admin role' using errcode = '42501';
  end if;

  v_next_role := case
    when v_target.role = 'super_admin' then 'super_admin'
    when v_new_admin then 'admin'
    when v_target.role = 'admin' and not v_new_admin then 'user'
    else v_target.role
  end;

  update public.profiles set
    assigned_tutor_role = v_assigned,
    extra_roles = v_extra,
    role = v_next_role,
    updated_at = now()
  where id = p_profile_id
  returning * into v_updated;

  return v_updated;
end;
$$;
grant execute on function public.set_staff_roles(uuid, text, text[], boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Task-assignment authorization RPC
-- ---------------------------------------------------------------------------
create or replace function public.set_task_assignment_auth(
  p_profile_id uuid,
  p_can_assign boolean
) returns public.profiles
language plpgsql security definer set search_path = public as $$
declare
  v_target public.profiles;
  v_updated public.profiles;
begin
  if not (public.is_admin() or public.is_principal()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_target from public.profiles where id = p_profile_id for update;
  if not found or (v_target.org_id <> public.current_org_id() and not public.is_super_admin()) then
    raise exception 'Staff profile not found' using errcode = 'P0002';
  end if;

  update public.profiles set
    can_assign_tasks = coalesce(p_can_assign, false),
    updated_at = now()
  where id = p_profile_id
  returning * into v_updated;

  return v_updated;
end;
$$;
grant execute on function public.set_task_assignment_auth(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Audit log: Principal read access + fee/task audit triggers
-- ---------------------------------------------------------------------------
drop policy if exists "audit_logs: admin read" on public.audit_logs;
create policy "audit_logs: admin read" on public.audit_logs for select to authenticated
  using (
    (org_id = (select public.current_org_id())
      and (public.is_admin() or public.has_staff_role(array['principal', 'vice_principal', 'accountant', 'treasurer'])))
    or public.is_super_admin()
  );

do $$
declare
  t text;
begin
  foreach t in array array['fee_payments', 'fee_structures', 'student_fee_concessions', 'tasks', 'duty_assignments']
  loop
    if to_regclass('public.' || t) is not null then
      perform public.attach_audit(t);
    end if;
  end loop;
end $$;
