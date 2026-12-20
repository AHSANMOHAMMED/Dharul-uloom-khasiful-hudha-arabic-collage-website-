-- =============================================================================
-- 0103_branch_sms_masking_and_outbox.sql
-- Branch-aware SMS masking, display name, and direct outbox flushing:
--   1. _fee_receipt_json(): use nullif(btrim(short_name), '') fallback to name_en,
--      and expose org_id / parent_org_id / resolved sms_sender_id.
--   2. enqueue_user_messages(): honor p_metadata ->> 'org_id' so branch payment
--      receipts queue under the branch's org_id even when a parent belongs to
--      the main college.
--   3. _notify_fee_receipt(): pass org_id in metadata so enqueue_user_messages()
--      and send-outbound always use the receipt's branch org_id.
--   4. claim_org_outbox_batch(): resolve acting_org_id (just like
--      current_org_id()) so main-college admins / super_admins acting in a
--      child branch flush that branch's outbox immediately on payment.
--   5. platform_create_branch(), college_create_branch(), college_update_branch(),
--      college_list_branches(): do not inherit parent's short_name or
--      sms_sender_id into child branches by default; allow configuring
--      branch-level short_name and sms_sender_id directly.
-- =============================================================================

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. _fee_receipt_json — branch short_name / name_en + sender mask fallback
-- ---------------------------------------------------------------------------
create or replace function public._fee_receipt_json(p_receipt uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', r.id, 'receipt_no', r.receipt_no, 'amount', r.amount, 'currency', r.currency,
    'method', r.method, 'reference', r.reference, 'notes', r.notes, 'paid_at', r.paid_at,
    'status', r.status, 'arrears_after', coalesce(r.arrears_after, 0), 'public_token', r.public_token,
    'payer_name', r.payer_name,
    'received_by', (select full_name from public.profiles where id = r.received_by),
    'organization', jsonb_build_object(
      'id', o.id,
      'parent_org_id', o.parent_org_id,
      'name_en', o.name_en, 'name_ar', o.name_ar, 'code', o.code, 'address', o.address,
      'phone', o.contact_phone, 'email', o.contact_email,
      'registration_no', o.settings ->> 'registration_no',
      'logo_url', o.branding ->> 'logo_url',
      'short_name', coalesce(nullif(btrim(o.settings ->> 'short_name'), ''), o.name_en),
      'sms_sender_id', coalesce(
        nullif(btrim(o.settings ->> 'sms_sender_id'), ''),
        nullif(btrim(parent.settings ->> 'sms_sender_id'), '')
      )),
    'student', jsonb_build_object(
      'id', s.id, 'full_name', s.full_name, 'index_number', s.index_number, 'class_number', s.class_number,
      'guardian_name', d.guardian_name,
      'parents', coalesce((select jsonb_agg(p.full_name order by p.full_name)
                           from public.parent_children pc join public.profiles p on p.id = pc.parent_id
                           where pc.child_id = s.id), '[]'::jsonb)),
    'allocations', coalesce((
      select jsonb_agg(jsonb_build_object(
               'invoice_no', f.invoice_no, 'month', f.month,
               'month_label', to_char(to_date(f.month || '-01', 'YYYY-MM-DD'), 'FMMonth YYYY'),
               'invoice_total', f.total_due, 'paid_now', fp.amount,
               'balance_after', coalesce(fp.balance_after, f.total_due - f.paid_amount),
               'status', fp.status,
               'lines', coalesce((select jsonb_agg(jsonb_build_object('description', l.description, 'amount', l.amount)
                                                   order by l.created_at)
                                  from public.fee_invoice_lines l where l.fee_id = f.id), '[]'::jsonb))
             order by f.month)
      from public.fee_payments fp join public.student_fees f on f.id = fp.fee_id
      where fp.receipt_id = r.id), '[]'::jsonb),
    'open_months', coalesce((
      select jsonb_agg(jsonb_build_object('month', f.month, 'balance', f.total_due - f.paid_amount) order by f.month)
      from public.student_fees f where f.student_id = s.id and f.status in ('unpaid', 'partial')), '[]'::jsonb))
  from public.fee_receipts r
  join public.profiles s on s.id = r.student_id
  join public.organizations o on o.id = r.org_id
  left join public.organizations parent on parent.id = o.parent_org_id
  left join public.student_details d on d.profile_id = s.id
  where r.id = p_receipt;
$$;
revoke all on function public._fee_receipt_json(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. enqueue_user_messages — preserve metadata org_id when specified
-- ---------------------------------------------------------------------------
create or replace function public.enqueue_user_messages(
  p_user_id uuid,
  p_subject text,
  p_body text,
  p_metadata jsonb default '{}'::jsonb
)
returns void language plpgsql security definer set search_path = public as $$
declare
  u record;
  v_org_id uuid;
begin
  select id, phone, email, notify_sms, notify_whatsapp, notify_email, org_id
    into u
  from public.profiles
  where id = p_user_id;
  if not found then return; end if;

  v_org_id := coalesce(nullif(btrim(p_metadata ->> 'org_id'), '')::uuid, u.org_id);

  if u.notify_sms and coalesce(u.phone, '') <> '' then
    insert into public.message_outbox (user_id, channel, to_address, subject, body, metadata, org_id)
    values (u.id, 'sms', u.phone, p_subject, p_body, p_metadata, v_org_id);
  end if;
  if u.notify_whatsapp and coalesce(u.phone, '') <> '' then
    insert into public.message_outbox (user_id, channel, to_address, subject, body, metadata, org_id)
    values (u.id, 'whatsapp', u.phone, p_subject, p_body, p_metadata, v_org_id);
  end if;
  if u.notify_email and coalesce(u.email, '') <> '' then
    insert into public.message_outbox (user_id, channel, to_address, subject, body, metadata, org_id)
    values (u.id, 'email', u.email, p_subject, p_body, p_metadata, v_org_id);
  end if;
end;
$$;
revoke all on function public.enqueue_user_messages(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.enqueue_user_messages(uuid, text, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 3. _notify_fee_receipt — include receipt org_id in outbox metadata
-- ---------------------------------------------------------------------------
create or replace function public._notify_fee_receipt(p_receipt uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  j jsonb := public._fee_receipt_json(p_receipt);
  v_org text := j -> 'organization' ->> 'short_name';
  v_student text := j -> 'student' ->> 'full_name';
  v_index text := j -> 'student' ->> 'index_number';
  v_guardian_name text := coalesce(
    nullif(trim(j -> 'student' ->> 'guardian_name'), ''),
    nullif(trim(j -> 'student' -> 'parents' ->> 0), '')
  );
  v_sid uuid := (j -> 'student' ->> 'id')::uuid;
  v_org_id uuid;
  v_recorded_by uuid;
  v_months text;
  v_amount text := public.money_text((j ->> 'amount')::numeric);
  v_method text := replace(j ->> 'method', '_', ' ');
  v_arrears text := public.money_text((j ->> 'arrears_after')::numeric);
  v_receipt_no text := j ->> 'receipt_no';
  v_copy jsonb;
  v_title text;
  v_body text;
  v_data jsonb;
  v_meta jsonb;
  par record;
  fin uuid;
  v_guardian text;
  v_parent_phones int := 0;
  v_locale text;
begin
  select org_id, received_by into v_org_id, v_recorded_by from public.fee_receipts where id = p_receipt;
  select string_agg(format('%s: LKR %s%s', a ->> 'month_label', public.money_text((a ->> 'paid_now')::numeric),
                           case when (a ->> 'balance_after')::numeric > 0
                                then format(' (balance LKR %s)', public.money_text((a ->> 'balance_after')::numeric))
                                else ' (fully paid)' end), '; ')
    into v_months
  from jsonb_array_elements(j -> 'allocations') a;

  v_data := jsonb_build_object(
    'type', 'fee_receipt', 'receipt_id', p_receipt, 'token', j ->> 'public_token',
    'student_id', v_sid, 'guardian_name', v_guardian_name, 'purpose', 'fees',
    'amount', (j ->> 'amount')::numeric, 'receipt_no', v_receipt_no
  );
  v_meta := v_data || jsonb_build_object('org_id', v_org_id, 'attach_receipt', true, 'purpose', 'fees', 'urgent', true);

  -- Student
  v_locale := public.profile_locale(v_sid);
  v_copy := public._fee_receipt_copy(v_locale, v_org, v_student, v_index, v_months, v_amount, v_method, v_arrears, v_receipt_no, v_guardian_name);
  v_title := v_copy ->> 'title';
  v_body := v_copy ->> 'body';
  insert into public.notifications (user_id, title, message, data, link, org_id)
  values (v_sid, v_title, v_body, v_data, '/receipt/' || p_receipt, v_org_id);
  perform public.enqueue_user_messages(v_sid, v_title, v_body, v_meta);

  -- Linked parents / guardians
  for par in
    select p.id, p.phone, p.full_name from public.parent_children pc
    join public.profiles p on p.id = pc.parent_id
    where pc.child_id = v_sid and pc.status = 'active'
  loop
    v_locale := public.profile_locale(par.id);
    v_copy := public._fee_receipt_copy(v_locale, v_org, v_student, v_index, v_months, v_amount, v_method, v_arrears, v_receipt_no, coalesce(nullif(trim(par.full_name), ''), v_guardian_name));
    v_title := v_copy ->> 'title';
    v_body := v_copy ->> 'body';
    insert into public.notifications (user_id, title, message, data, link, org_id)
    values (par.id, v_title, v_body, v_data, '/receipt/' || p_receipt, v_org_id);
    perform public.enqueue_user_messages(par.id, v_title, v_body, v_meta);
    if coalesce(par.phone, '') <> '' then
      v_parent_phones := v_parent_phones + 1;
    end if;
  end loop;

  -- Fallback guardian phone on student_details when no linked parent has a phone
  select guardian_phone into v_guardian from public.student_details where profile_id = v_sid;
  if v_parent_phones = 0 and coalesce(v_guardian, '') <> '' then
    v_copy := public._fee_receipt_copy('en', v_org, v_student, v_index, v_months, v_amount, v_method, v_arrears, v_receipt_no, v_guardian_name);
    insert into public.message_outbox (channel, to_address, subject, body, metadata, org_id)
    values ('sms', v_guardian, v_copy ->> 'title', v_copy ->> 'body', v_meta || jsonb_build_object('recipient', 'guardian_phone'), v_org_id);
  end if;

  -- Staff/Finance copy
  for fin in
    select p.id from public.profiles p
    where p.org_id = v_org_id and p.is_approved
      and (p.role in ('admin', 'super_admin')
           or (p.account_type in ('tutor', 'staff')
               and (p.assigned_tutor_role in ('treasurer', 'accountant', 'principal', 'vice_principal')
                    or p.extra_roles && array['treasurer', 'accountant', 'principal', 'vice_principal'])))
      and p.id is distinct from v_recorded_by
      and p.id <> v_sid
  loop
    v_locale := public.profile_locale(fin);
    v_copy := public._fee_receipt_copy(v_locale, v_org, v_student, v_index, v_months, v_amount, v_method, v_arrears, v_receipt_no, v_guardian_name);
    insert into public.notifications (user_id, title, message, data, link, org_id)
    values (fin,
            case when j ->> 'method' = 'payhere' then 'Online payment received' else 'Payment recorded' end,
            v_copy ->> 'body',
            v_data || jsonb_build_object('audience', 'finance'),
            '/receipt/' || p_receipt, v_org_id);
  end loop;
end;
$$;
revoke all on function public._notify_fee_receipt(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. claim_org_outbox_batch — respect acting_org_id for branch-scoped flush
-- ---------------------------------------------------------------------------
create or replace function public.claim_org_outbox_batch(p_requester uuid, p_limit integer default 50)
returns setof public.message_outbox
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
begin
  select o.id into v_org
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
  where p.id = p_requester
    and p.is_approved
    and (p.role in ('admin', 'super_admin') or p.account_type in ('tutor', 'staff'))
    and (
      p.role = 'super_admin'
      or (
        o.status in ('trial', 'active')
        and (o.parent_org_id is null or parent.status in ('trial', 'active'))
      )
    );

  if v_org is null then
    raise exception 'An approved college staff account is required' using errcode = '42501';
  end if;
  perform public._outbox_close_dead(v_org);
  return query
  update public.message_outbox m
  set status = 'sending', claimed_at = now(),
      attempts = case when m.status = 'blocked' then m.attempts else m.attempts + 1 end
  where m.id in (
    select q.id from public.message_outbox q
    where q.org_id = v_org
      and q.attempts < 5
      and ((q.status = 'pending'
            and (q.attempts = 0 or q.claimed_at is null or q.claimed_at < now() - q.attempts * interval '1 minute'))
        or (q.status = 'blocked' and (q.claimed_at is null or q.claimed_at < now() - interval '30 minutes'))
        or (q.status = 'sending' and q.claimed_at < now() - interval '5 minutes'))
    order by (q.status = 'blocked'), q.created_at
    limit greatest(1, least(coalesce(p_limit, 50), 100))
    for update skip locked
  ) returning m.*;
end;
$$;
revoke all on function public.claim_org_outbox_batch(uuid, int) from public, anon, authenticated;
grant execute on function public.claim_org_outbox_batch(uuid, int) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Branch RPCs — isolate short_name & sms_sender_id per branch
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

  -- Do not copy parent's short_name or sms_sender_id so the branch uses its
  -- own name_en and dynamically falls back to parent's sms_sender_id until set.
  v_settings := coalesce(v_parent.settings, '{}'::jsonb) - 'short_name' - 'sms_sender_id';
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

drop function if exists public.college_list_branches(uuid);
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
  short_name text,
  sms_sender_id text,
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
    nullif(btrim(o.settings ->> 'short_name'), '') as short_name,
    nullif(btrim(o.settings ->> 'sms_sender_id'), '') as sms_sender_id,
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

drop function if exists public.college_create_branch(text, text, text, text, int, uuid);
create or replace function public.college_create_branch(
  p_name_en text,
  p_name_ar text default null,
  p_code text default null,
  p_admin_email text default null,
  p_max_students int default null,
  p_parent uuid default null,
  p_short_name text default null,
  p_sms_sender_id text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_caller public.profiles;
  v_parent_id uuid;
  v_parent public.organizations;
  v_name text := nullif(btrim(p_name_en), '');
  v_email text := lower(btrim(coalesce(p_admin_email, '')));
  v_short_name text := nullif(btrim(p_short_name), '');
  v_sender text := nullif(btrim(p_sms_sender_id), '');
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
  if v_sender is not null and length(v_sender) > 11 then
    raise exception 'SMS sender ID must be at most 11 characters' using errcode = '22023';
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

  v_settings := coalesce(v_parent.settings, '{}'::jsonb) - 'short_name' - 'sms_sender_id';
  if v_short_name is not null then
    v_settings := v_settings || jsonb_build_object('short_name', v_short_name);
  end if;
  if v_sender is not null then
    v_settings := v_settings || jsonb_build_object('sms_sender_id', v_sender);
  end if;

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
      'admin_email', nullif(v_email, ''),
      'short_name', v_short_name,
      'sms_sender_id', v_sender
    )
  );

  return jsonb_build_object(
    'org_id', v_org,
    'parent_org_id', v_parent.id,
    'slug', v_slug,
    'code', v_code,
    'name_en', v_name,
    'short_name', v_short_name,
    'sms_sender_id', v_sender,
    'admin_invite_token', v_token,
    'admin_email', nullif(v_email, '')
  );
end;
$$;
grant execute on function public.college_create_branch(text, text, text, text, int, uuid, text, text) to authenticated;

drop function if exists public.college_update_branch(uuid, text, text, text, int);
create or replace function public.college_update_branch(
  p_branch_id uuid,
  p_name_en text default null,
  p_name_ar text default null,
  p_status text default null,
  p_max_students int default null,
  p_short_name text default null,
  p_sms_sender_id text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_caller public.profiles;
  v_branch public.organizations;
  v_settings jsonb;
  v_short text;
  v_sender text;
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

  v_settings := coalesce(v_branch.settings, '{}'::jsonb);
  if p_short_name is not null then
    v_short := nullif(btrim(p_short_name), '');
    if v_short is null then
      v_settings := v_settings - 'short_name';
    else
      v_settings := v_settings || jsonb_build_object('short_name', v_short);
    end if;
  end if;

  if p_sms_sender_id is not null then
    v_sender := nullif(btrim(p_sms_sender_id), '');
    if v_sender is not null and length(v_sender) > 11 then
      raise exception 'SMS sender ID must be at most 11 characters' using errcode = '22023';
    end if;
    if v_sender is null then
      v_settings := v_settings - 'sms_sender_id';
    else
      v_settings := v_settings || jsonb_build_object('sms_sender_id', v_sender);
    end if;
  end if;

  update public.organizations set
    name_en = coalesce(nullif(btrim(p_name_en), ''), name_en),
    name_ar = case when p_name_ar is not null then nullif(btrim(p_name_ar), '') else name_ar end,
    status = coalesce(p_status, status),
    max_students = case when p_max_students is not null and p_max_students > 0 then p_max_students else max_students end,
    settings = v_settings,
    updated_at = now()
  where id = p_branch_id
  returning * into v_branch;

  perform public.platform_log(
    auth.uid(), 'update_branch', 'organizations', v_branch.id, v_branch.id,
    jsonb_build_object(
      'name_en', v_branch.name_en,
      'status', v_branch.status,
      'max_students', v_branch.max_students,
      'short_name', nullif(btrim(v_branch.settings ->> 'short_name'), ''),
      'sms_sender_id', nullif(btrim(v_branch.settings ->> 'sms_sender_id'), '')
    )
  );

  return jsonb_build_object(
    'org_id', v_branch.id,
    'name_en', v_branch.name_en,
    'name_ar', v_branch.name_ar,
    'status', v_branch.status,
    'max_students', v_branch.max_students,
    'short_name', nullif(btrim(v_branch.settings ->> 'short_name'), ''),
    'sms_sender_id', nullif(btrim(v_branch.settings ->> 'sms_sender_id'), '')
  );
end;
$$;
grant execute on function public.college_update_branch(uuid, text, text, text, int, text, text) to authenticated;
