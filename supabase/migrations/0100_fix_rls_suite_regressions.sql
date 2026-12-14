-- Fix regressions found by the RLS/ERP suite.
--
-- 1. 0090's is_fee_staff() treated every approved staff account as fee staff,
--    including librarians. Library staff use is_library_staff(), not finance.
-- 2. 0090 added a 10-argument _fee_receipt_copy() with a default while the
--    9-argument version from 0070 still existed, making 9-argument calls
--    ambiguous. Drop the obsolete overload.
-- 3. 0090's _notify_fee_receipt() replaced the finance title/audience marker
--    with the generic receipt copy, so finance staff stopped receiving the
--    "Online payment received" notification.
-- 4. Tables created after 0038's bulk sweep were left without the mandatory
--    two-step-verification policy.
-- 5. 0090 re-added the direct fee-line INSERT policy that 0074 removed;
--    invoice lines must only be written through SECURITY DEFINER RPCs.

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Fee staff excludes library staff
-- ---------------------------------------------------------------------------
create or replace function public.is_fee_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_finance_staff()
      or exists (
        select 1 from public.profiles
        where id = auth.uid()
          and account_type = 'staff'
          and is_approved
          and not public.is_library_staff()
      );
$$;
revoke all on function public.is_fee_staff() from public;
grant execute on function public.is_fee_staff() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Remove the obsolete 9-argument receipt-copy overload
-- ---------------------------------------------------------------------------
drop function if exists public._fee_receipt_copy(
  text, text, text, text, text, text, text, text, text
);

-- ---------------------------------------------------------------------------
-- 3. Restore finance audience and titles on receipt notifications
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
  v_meta := v_data || jsonb_build_object('attach_receipt', true, 'purpose', 'fees', 'urgent', true);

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
-- 4. MFA policy on tables added after the 0038 sweep
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'student_logs', 'dictionary', 'org_role_feature_overrides',
    'fee_change_audit_logs', 'treasurer_shifts'
  ] loop
    if to_regclass('public.' || t) is not null then
      perform public.apply_mfa_policy(to_regclass('public.' || t));
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Fee lines are RPC-only again
-- ---------------------------------------------------------------------------
drop policy if exists "fee_lines: finance add" on public.fee_invoice_lines;
