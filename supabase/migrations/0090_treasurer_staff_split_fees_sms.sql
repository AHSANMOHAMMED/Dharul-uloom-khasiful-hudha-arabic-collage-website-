-- 0090_treasurer_staff_split_fees_sms.sql
-- 1. Staff & Treasurer permissions (is_fee_staff) to create, edit, and collect monthly fees.
-- 2. edit_fee_invoice RPC for editing due_date, notes, and amount adjustments on open invoices.
-- 3. Split-arrears payment allocation (p_allocations jsonb) in receive_student_payment.
-- 4. Guardian name + PDF receipt link in fee receipt notifications / SMS payload.
-- 5. Allow finance/fee staff (Treasurer, Accountant, Admin, Staff) to configure SMS Sender ID mask.

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Fee Staff helper (Treasurer, Accountant, Admin, or approved Staff)
-- ---------------------------------------------------------------------------
create or replace function public.is_fee_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_finance_staff()
      or exists (
        select 1 from public.profiles
        where id = auth.uid() and account_type = 'staff' and is_approved
      );
$$;
revoke all on function public.is_fee_staff() from public;
grant execute on function public.is_fee_staff() to authenticated, service_role;

-- Update RLS policies so Treasurer & approved Staff can create, edit, and collect fees
drop policy if exists "fee_categories: finance write" on public.fee_categories;
create policy "fee_categories: finance write" on public.fee_categories for all to authenticated
  using (public.is_fee_staff()) with check (public.is_fee_staff());

drop policy if exists "fee_structures: finance write" on public.fee_structures;
create policy "fee_structures: finance write" on public.fee_structures for all to authenticated
  using (public.is_fee_staff()) with check (public.is_fee_staff());

drop policy if exists "fee_lines: read" on public.fee_invoice_lines;
create policy "fee_lines: read" on public.fee_invoice_lines for select to authenticated
  using (public.is_finance_viewer() or public.is_fee_staff()
         or exists (select 1 from public.student_fees f
                    where f.id = fee_id and (f.student_id = auth.uid() or public.is_parent_of(f.student_id))));

drop policy if exists "fee_lines: finance add" on public.fee_invoice_lines;
create policy "fee_lines: finance add" on public.fee_invoice_lines for insert to authenticated
  with check (public.is_fee_staff());

drop policy if exists "fee_payments: read" on public.fee_payments;
create policy "fee_payments: read" on public.fee_payments for select to authenticated
  using (student_id = auth.uid() or public.is_parent_of(student_id) or public.is_finance_viewer() or public.is_fee_staff());

drop policy if exists "fees: finance insert" on public.student_fees;
create policy "fees: finance insert" on public.student_fees for insert to authenticated
  with check (public.is_fee_staff());

drop policy if exists "fees: finance update" on public.student_fees;
create policy "fees: finance update" on public.student_fees for update to authenticated
  using (public.is_fee_staff()) with check (public.is_fee_staff());

drop policy if exists "fees: finance view" on public.student_fees;
create policy "fees: finance view" on public.student_fees for select to authenticated
  using (public.is_finance_viewer() or public.is_fee_staff());

drop policy if exists "fee_receipts: read" on public.fee_receipts;
create policy "fee_receipts: read" on public.fee_receipts for select to authenticated
  using (student_id = auth.uid() or public.is_parent_of(student_id) or public.is_finance_viewer() or public.is_fee_staff());

-- Allow fee staff in fee_receipt_details and add_fee_charges
create or replace function public.fee_receipt_details(p_receipt uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_student uuid;
begin
  select student_id into v_student from public.fee_receipts where id = p_receipt;
  if v_student is null or not (public.can_view_student(v_student) or public.is_finance_viewer() or public.is_fee_staff()) then
    raise exception 'Receipt not found';
  end if;
  return public._fee_receipt_json(p_receipt);
end;
$$;

create or replace function public.add_fee_charges(
  p_student uuid, p_month text, p_lines jsonb, p_due_date date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.current_org_id();
  v_fee uuid;
  v_line jsonb;
  v_cat uuid;
begin
  if not public.is_fee_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_student and org_id = v_org and account_type = 'student') then
    raise exception 'Student not found in your organization';
  end if;
  if p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Month must be YYYY-MM';
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'At least one line item is required';
  end if;

  select id into v_fee from public.student_fees
  where student_id = p_student and month = p_month and cancelled_at is null;

  if v_fee is null then
    perform set_config('app.fee_internal', 'on', true);
    insert into public.student_fees (org_id, student_id, month, total_due, paid_amount, status, due_date)
    values (v_org, p_student, p_month, 0, 0, 'unpaid', coalesce(p_due_date, (p_month || '-10')::date))
    returning id into v_fee;
    perform set_config('app.fee_internal', 'off', true);
  end if;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_cat := null;
    if coalesce(v_line ->> 'category_code', '') <> '' then
      select id into v_cat from public.fee_categories
      where org_id = v_org and code = upper(v_line ->> 'category_code');
    end if;
    insert into public.fee_invoice_lines (org_id, fee_id, fee_category_id, kind, description, amount)
    values (
      v_org, v_fee, v_cat,
      coalesce(nullif(v_line ->> 'kind', ''), 'charge'),
      coalesce(nullif(trim(v_line ->> 'description'), ''), 'Fee charge'),
      round((v_line ->> 'amount')::numeric, 2)
    );
  end loop;
  return v_fee;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Edit monthly fee invoice (due_date, notes, and ledger-safe adjustment)
-- ---------------------------------------------------------------------------
create or replace function public.edit_fee_invoice(
  p_fee uuid,
  p_due_date date default null,
  p_notes text default null,
  p_adjustment_amount numeric default null,
  p_adjustment_reason text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.current_org_id();
  f record;
  v_delta numeric := round(coalesce(p_adjustment_amount, 0), 2);
  v_new_total numeric;
begin
  if not public.is_fee_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into f from public.student_fees where id = p_fee and org_id = v_org for update;
  if not found then
    raise exception 'Invoice not found';
  end if;
  if f.cancelled_at is not null then
    raise exception 'Cancelled invoices cannot be edited';
  end if;

  if p_due_date is not null or p_notes is not null then
    perform set_config('app.fee_internal', 'on', true);
    update public.student_fees
    set due_date = coalesce(p_due_date, due_date),
        notes = coalesce(p_notes, notes)
    where id = p_fee;
    perform set_config('app.fee_internal', 'off', true);
  end if;

  if v_delta <> 0 then
    v_new_total := round(f.total_due + v_delta, 2);
    if v_new_total < f.paid_amount then
      raise exception 'Adjusted total (%) cannot be less than already paid (%)', v_new_total, f.paid_amount;
    end if;
    if coalesce(trim(p_adjustment_reason), '') = '' then
      raise exception 'A reason is required when adjusting the invoice amount';
    end if;
    insert into public.fee_invoice_lines (org_id, fee_id, kind, description, amount)
    values (v_org, p_fee, 'adjustment', trim(p_adjustment_reason), v_delta);
  end if;

  select * into f from public.student_fees where id = p_fee;
  return to_jsonb(f);
end;
$$;
revoke all on function public.edit_fee_invoice(uuid, date, text, numeric, text) from public, anon;
grant execute on function public.edit_fee_invoice(uuid, date, text, numeric, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Split-arrears payment allocation in receive_student_payment
-- ---------------------------------------------------------------------------
drop function if exists public.receive_student_payment(uuid, numeric, text, text, text, timestamptz, uuid, text, text);

create or replace function public.receive_student_payment(
  p_student uuid,
  p_amount numeric,
  p_method text default 'cash',
  p_reference text default null,
  p_notes text default null,
  p_paid_at timestamptz default now(),
  p_fee uuid default null,
  p_payer_name text default null,
  p_idempotency_key text default null,
  p_allocations jsonb default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_existing uuid;
  v_org uuid := public.current_org_id();
  v_amount numeric := round(p_amount, 2);
  v_out numeric;
  v_rid uuid;
  v_receipt text;
  v_left numeric;
  v_take numeric;
  v_alloc jsonb;
  v_alloc_fee uuid;
  v_alloc_amt numeric;
  v_alloc_sum numeric := 0;
  v_seen uuid[] := '{}'::uuid[];
  f record;
begin
  if not public.is_fee_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_method = 'payhere' then
    raise exception 'Gateway payments are settled automatically';
  end if;
  if not exists (select 1 from public.profiles where id = p_student and org_id = v_org and account_type = 'student') then
    raise exception 'Student not found';
  end if;
  if v_amount is null or v_amount <= 0 then
    raise exception 'Amount must be positive';
  end if;
  if p_idempotency_key is not null then
    perform pg_advisory_xact_lock(hashtextextended(v_org::text || p_idempotency_key, 0));
    select id into v_existing from public.fee_receipts where org_id = v_org and idempotency_key = p_idempotency_key;
    if v_existing is not null then
      return public._fee_receipt_json(v_existing) || jsonb_build_object('duplicate', true);
    end if;
  end if;

  select coalesce(sum(total_due - paid_amount), 0) into v_out
  from public.student_fees
  where student_id = p_student and status in ('unpaid', 'partial') and cancelled_at is null;
  if v_amount > v_out then
    raise exception 'Amount LKR % exceeds the total outstanding LKR %', v_amount, v_out;
  end if;

  -- Validate explicit split allocations if provided
  if p_allocations is not null and jsonb_typeof(p_allocations) = 'array' and jsonb_array_length(p_allocations) > 0 then
    for v_alloc in select * from jsonb_array_elements(p_allocations) loop
      v_alloc_fee := (v_alloc ->> 'fee_id')::uuid;
      v_alloc_amt := round((v_alloc ->> 'amount')::numeric, 2);
      if v_alloc_fee is null or v_alloc_amt is null or v_alloc_amt <= 0 then
        raise exception 'Each split allocation requires a valid fee_id and positive amount';
      end if;
      if v_alloc_fee = any(v_seen) then
        raise exception 'Duplicate month/invoice in split allocations';
      end if;
      v_seen := array_append(v_seen, v_alloc_fee);

      select id, total_due, paid_amount into f
      from public.student_fees
      where id = v_alloc_fee and student_id = p_student and org_id = v_org
        and status in ('unpaid', 'partial') and cancelled_at is null;
      if not found then
        raise exception 'Selected invoice is not open for this student';
      end if;
      if v_alloc_amt > round(f.total_due - f.paid_amount, 2) then
        raise exception 'Allocation LKR % exceeds remaining balance LKR %', v_alloc_amt, round(f.total_due - f.paid_amount, 2);
      end if;
      v_alloc_sum := round(v_alloc_sum + v_alloc_amt, 2);
    end loop;
    if v_alloc_sum <> v_amount then
      raise exception 'Split allocations total (LKR %) must match payment amount (LKR %)', v_alloc_sum, v_amount;
    end if;
  end if;

  v_receipt := public.next_document_number(v_org, 'RCP');
  insert into public.fee_receipts (org_id, receipt_no, student_id, amount, method, reference, notes, payer_name,
                                   paid_at, received_by, idempotency_key)
  values (v_org, v_receipt, p_student, v_amount, coalesce(p_method, 'cash'), p_reference, p_notes, p_payer_name,
          coalesce(p_paid_at, now()), auth.uid(), p_idempotency_key)
  returning id into v_rid;

  if p_allocations is not null and jsonb_typeof(p_allocations) = 'array' and jsonb_array_length(p_allocations) > 0 then
    for v_alloc in select * from jsonb_array_elements(p_allocations) loop
      v_alloc_fee := (v_alloc ->> 'fee_id')::uuid;
      v_alloc_amt := round((v_alloc ->> 'amount')::numeric, 2);
      perform public._post_fee_payment(v_alloc_fee, v_alloc_amt, coalesce(p_method, 'cash'), p_reference, p_notes,
                                       p_paid_at, null, false, null, v_rid);
    end loop;
  else
    v_left := v_amount;
    for f in
      select id, total_due, paid_amount from public.student_fees
      where student_id = p_student and status in ('unpaid', 'partial') and cancelled_at is null
      order by (id = p_fee) desc nulls last, month, due_date
    loop
      exit when v_left <= 0;
      v_take := least(v_left, f.total_due - f.paid_amount);
      if v_take > 0 then
        perform public._post_fee_payment(f.id, v_take, coalesce(p_method, 'cash'), p_reference, p_notes,
                                         p_paid_at, null, false, null, v_rid);
        v_left := v_left - v_take;
      end if;
    end loop;
  end if;

  perform public._notify_fee_receipt(v_rid);
  return public._fee_receipt_json(v_rid);
end;
$$;
revoke all on function public.receive_student_payment(uuid, numeric, text, text, text, timestamptz, uuid, text, text, jsonb) from public, anon;
grant execute on function public.receive_student_payment(uuid, numeric, text, text, text, timestamptz, uuid, text, text, jsonb) to authenticated;

create or replace function public.record_fee_payment(
  p_fee uuid, p_amount numeric, p_method text default 'cash', p_reference text default null,
  p_notes text default null, p_paid_at timestamptz default now())
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  p record;
  f record;
begin
  if not public.is_fee_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_method = 'payhere' then
    raise exception 'Gateway payments are settled automatically';
  end if;
  if not exists (select 1 from public.student_fees where id = p_fee and org_id = public.current_org_id()) then
    raise exception 'Invoice not found';
  end if;
  v_id := public._post_fee_payment(p_fee, p_amount, coalesce(p_method, 'cash'), p_reference, p_notes, p_paid_at);
  select * into p from public.fee_payments where id = v_id;
  select * into f from public.student_fees where id = p_fee;
  perform public._notify_fee_receipt(p.receipt_id);
  return jsonb_build_object('payment_id', v_id, 'receipt_id', p.receipt_id, 'receipt_no', p.receipt_no,
                            'paid_amount', f.paid_amount, 'total_due', f.total_due,
                            'balance', f.total_due - f.paid_amount, 'status', f.status,
                            'public_token', (select public_token from public.fee_receipts where id = p.receipt_id));
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Guardian name in fee receipt SMS / notification copy
-- ---------------------------------------------------------------------------
create or replace function public._fee_receipt_copy(
  p_locale text,
  p_org text,
  p_student text,
  p_index text,
  p_months text,
  p_amount text,
  p_method text,
  p_arrears text,
  p_receipt_no text,
  p_guardian text default null
) returns jsonb language plpgsql immutable set search_path = public as $$
declare
  loc text := coalesce(nullif(trim(p_locale), ''), 'en');
  idx text := case when coalesce(p_index, '') <> '' then format(' (%s)', p_index) else '' end;
  g_en text := case when coalesce(trim(p_guardian), '') <> '' then format(' Guardian: %s.', trim(p_guardian)) else '' end;
  g_ta text := case when coalesce(trim(p_guardian), '') <> '' then format(' பாதுகாவலர்: %s.', trim(p_guardian)) else '' end;
  g_ar text := case when coalesce(trim(p_guardian), '') <> '' then format(' ولي الأمر: %s.', trim(p_guardian)) else '' end;
  title text;
  body text;
begin
  if loc = 'ta' then
    title := 'கட்டணம் பெறப்பட்டது';
    body := format(
      '%s: %s%s க்கான கட்டணம் பெறப்பட்டது.%s %s. மொத்தம் LKR %s (%s). தற்போதைய நிலுவை LKR %s. பற்றுச்சீட்டு %s.',
      coalesce(p_org, 'Madrasa'), p_student, idx, g_ta, coalesce(p_months, ''), p_amount, p_method, p_arrears, p_receipt_no
    );
  elsif loc = 'ar' then
    title := 'تم استلام الدفعة';
    body := format(
      '%s: تم استلام دفعة لـ %s%s.%s %s. الإجمالي LKR %s عبر %s. المتأخرات الآن LKR %s. إيصال %s.',
      coalesce(p_org, 'Madrasa'), p_student, idx, g_ar, coalesce(p_months, ''), p_amount, p_method, p_arrears, p_receipt_no
    );
  else
    title := 'Payment received';
    body := format(
      '%s: Payment received for %s%s.%s %s. Total LKR %s by %s. Total arrears now LKR %s. Receipt %s.',
      coalesce(p_org, 'College'), p_student, idx, g_en, coalesce(p_months, ''), p_amount, p_method, p_arrears, p_receipt_no
    );
  end if;
  return jsonb_build_object('title', title, 'body', body);
end;
$$;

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
    values (fin, v_copy ->> 'title', v_copy ->> 'body', v_data, '/receipt/' || p_receipt, v_org_id);
  end loop;
end;
$$;
revoke all on function public._notify_fee_receipt(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Allow Treasurer & Fee Staff to configure org SMS sender ID / masking
-- ---------------------------------------------------------------------------
create or replace function public.set_org_sms_sender(p_sender text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.current_org_id();
  v_settings jsonb;
  v_sender text := nullif(trim(p_sender), '');
begin
  if not (public.is_admin() or public.is_super_admin() or public.is_fee_staff()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_sender is not null and length(v_sender) > 11 then
    raise exception 'SMS sender ID must be at most 11 characters';
  end if;
  select settings into v_settings from public.organizations where id = v_org for update;
  v_settings := coalesce(v_settings, '{}'::jsonb);
  if v_sender is null then
    v_settings := v_settings - 'sms_sender_id';
  else
    v_settings := v_settings || jsonb_build_object('sms_sender_id', v_sender);
  end if;
  update public.organizations set settings = v_settings where id = v_org;
end;
$$;
revoke all on function public.set_org_sms_sender(text) from public, anon;
grant execute on function public.set_org_sms_sender(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Allow is_fee_staff() in monthly invoice generation & fee reporting RPCs
-- ---------------------------------------------------------------------------
create or replace function public._generate_monthly_invoices_legacy(
  p_month text default to_char(now() at time zone 'Asia/Colombo', 'YYYY-MM'),
  p_org uuid default null,
  p_default_tuition numeric default null,
  p_limit int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
  v_year uuid;
  s record;
  st record;
  x record;
  c record;
  v_fee uuid;
  v_any boolean;
  v_billable boolean;
  v_base numeric;
  v_room numeric;
  v_disc numeric;
  v_total numeric;
  v_generated int := 0;
  v_skipped int := 0;
  v_no_fee int := 0;
  v_amount_total numeric := 0;
  v_tuition record;
  v_due_day int;
  v_due_date date;
  v_last_day int;
  v_arrears numeric;
  v_org_name text;
  v_remaining int := 0;
begin
  if public.is_privileged_caller() then
    v_org := coalesce(p_org, public.default_org_id());
  else
    if not public.is_fee_staff() then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    v_org := public.current_org_id();
  end if;
  if p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Month must be YYYY-MM';
  end if;

  select id into v_year from public.academic_years where org_id = v_org and is_current;
  select coalesce(settings ->> 'short_name', name_en) into v_org_name from public.organizations where id = v_org;
  select * into v_tuition from public.fee_categories where org_id = v_org and code = 'TUITION';
  select min(fs.due_day) into v_due_day
  from public.fee_structures fs
  where fs.org_id = v_org and fs.is_active and fs.frequency = 'monthly';

  v_last_day := extract(day from ((p_month || '-01')::date + interval '1 month' - interval '1 day'))::int;
  v_due_date := ((p_month || '-01')::date + (least(greatest(coalesce(v_due_day, 10), 1), v_last_day) - 1));

  for s in
    select p.id, p.class_number, p.full_name
    from public.profiles p
    left join public.student_details d on d.profile_id = p.id
    where p.org_id = v_org and p.account_type = 'student' and p.is_approved
      and coalesce(d.status, 'active') = 'active'
    order by p.id
  loop
    if exists (select 1 from public.student_fees where student_id = s.id and month = p_month and cancelled_at is null) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    select count(*) > 0, coalesce(bool_or(z.amount > 0), false) into v_any, v_billable
    from (select distinct on (fs.fee_category_id) fs.amount
          from public.fee_structures fs
          join public.fee_categories fc on fc.id = fs.fee_category_id and fc.is_active
          where fs.org_id = v_org and fs.is_active and fs.frequency = 'monthly'
            and (fs.class_number is null or fs.class_number = s.class_number)
            and (fs.academic_year_id is null or fs.academic_year_id = v_year)
          order by fs.fee_category_id, fs.class_number nulls last, fs.academic_year_id nulls last) z;
    v_billable := v_billable
      or (not v_any and coalesce(p_default_tuition, v_tuition.default_amount, 0) > 0)
      or exists (select 1 from public.fee_extra_lines(s.id, p_month) e where e.amount > 0);
    if not v_billable then
      v_no_fee := v_no_fee + 1;
      continue;
    end if;

    if p_limit is not null and v_generated >= p_limit then
      v_remaining := v_remaining + 1;
      continue;
    end if;

    perform set_config('app.fee_internal', 'on', true);
    insert into public.student_fees (org_id, student_id, month, total_due, paid_amount, status, due_date)
    values (v_org, s.id, p_month, 0, 0, 'unpaid', v_due_date)
    returning id into v_fee;
    perform set_config('app.fee_internal', 'off', true);

    v_any := false;
    perform set_config('app.fee_bulk', 'on', true);
    for st in
      select distinct on (fs.fee_category_id) fs.fee_category_id, fs.amount, fc.name
      from public.fee_structures fs
      join public.fee_categories fc on fc.id = fs.fee_category_id and fc.is_active
      where fs.org_id = v_org and fs.is_active and fs.frequency = 'monthly'
        and (fs.class_number is null or fs.class_number = s.class_number)
        and (fs.academic_year_id is null or fs.academic_year_id = v_year)
      order by fs.fee_category_id, fs.class_number nulls last, fs.academic_year_id nulls last
    loop
      v_any := true;
      if st.amount > 0 then
        insert into public.fee_invoice_lines (org_id, fee_id, fee_category_id, kind, description, amount)
        values (v_org, v_fee, st.fee_category_id, 'charge', format('%s %s', st.name, p_month), st.amount);
      end if;
    end loop;

    if not v_any and coalesce(p_default_tuition, v_tuition.default_amount, 0) > 0 then
      insert into public.fee_invoice_lines (org_id, fee_id, fee_category_id, kind, description, amount)
      values (v_org, v_fee, v_tuition.id, 'charge', format('Tuition %s', p_month),
              coalesce(p_default_tuition, v_tuition.default_amount));
    end if;

    for x in select * from public.fee_extra_lines(s.id, p_month) loop
      if x.amount is not null and x.amount > 0 then
        insert into public.fee_invoice_lines (org_id, fee_id, fee_category_id, kind, description, amount)
        values (v_org, v_fee, (select id from public.fee_categories where org_id = v_org and code = x.category_code),
                'charge', x.description, x.amount);
      end if;
    end loop;

    for c in
      select * from public.student_fee_concessions
      where student_id = s.id and is_active
        and valid_from <= ((p_month || '-01')::date + interval '1 month' - interval '1 day')::date
        and (valid_to is null or valid_to >= (p_month || '-01')::date)
      order by created_at, id
    loop
      select coalesce(sum(amount) filter (where kind = 'charge'), 0), coalesce(sum(amount), 0)
        into v_base, v_room
      from public.fee_invoice_lines
      where fee_id = v_fee
        and (c.fee_category_id is null or fee_category_id = c.fee_category_id);
      v_disc := case when c.kind = 'percent' then round(v_base * c.value / 100, 2) else c.value end;
      v_disc := least(v_disc, greatest(v_room, 0),
                      greatest((select coalesce(sum(amount), 0) from public.fee_invoice_lines where fee_id = v_fee), 0));
      if v_disc > 0 then
        insert into public.fee_invoice_lines (org_id, fee_id, fee_category_id, kind, description, amount)
        values (v_org, v_fee, c.fee_category_id, 'discount', format('Concession: %s', c.reason), -v_disc);
      end if;
    end loop;

    perform set_config('app.fee_bulk', 'off', true);
    perform public._post_invoice_lines_journal(v_fee);
    perform public._fee_recalc(v_fee);
    select total_due into v_total from public.student_fees where id = v_fee;
    v_generated := v_generated + 1;
    v_amount_total := v_amount_total + v_total;

    if v_total > 0 then
      select coalesce(sum(total_due - paid_amount), 0) into v_arrears
      from public.student_fees
      where student_id = s.id and id <> v_fee and status in ('unpaid', 'partial') and cancelled_at is null;
      perform public._notify_monthly_fee_invoice(
        s.id, v_fee, p_month, v_total, v_arrears, v_org, coalesce(v_org_name, 'College'), s.full_name);
    end if;
  end loop;

  return jsonb_build_object('month', p_month, 'generated', v_generated, 'skipped', v_skipped,
                            'no_fee', v_no_fee,
                            'remaining', v_remaining, 'total_amount', v_amount_total,
                            'message', format('Generated %s invoice(s) for %s. Skipped %s (already existed). %s student(s) have no billable fee.',
                                              v_generated, p_month, v_skipped, v_no_fee));
end;
$$;
revoke all on function public._generate_monthly_invoices_legacy(text, uuid, numeric, int) from public, anon, authenticated;
grant execute on function public._generate_monthly_invoices_legacy(text, uuid, numeric, int) to service_role;

create or replace function public.generate_monthly_invoices(
  p_month text default to_char(now() at time zone 'Asia/Colombo', 'YYYY-MM'),
  p_org uuid default null,
  p_default_tuition numeric default null,
  p_limit int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
  v_result jsonb;
  v_removed int := 0;
  v_fee record;
begin
  v_org := case when public.is_privileged_caller() then coalesce(p_org, public.default_org_id())
                else public.current_org_id() end;
  if public.is_privileged_caller() or public.is_fee_staff() then
    for v_fee in
      select f.id from public.student_fees f
      where f.org_id = v_org and f.month = p_month and f.cancelled_at is null
        and f.status in ('unpaid', 'completed')
        and coalesce(f.total_due, 0) <= 0 and coalesce(f.paid_amount, 0) = 0
        and not exists (select 1 from public.fee_payments p where p.fee_id = f.id)
        and not exists (select 1 from public.fee_invoice_lines l where l.fee_id = f.id)
    loop
      perform set_config('app.fee_internal', 'on', true);
      delete from public.student_fees where id = v_fee.id;
      perform set_config('app.fee_internal', 'off', true);
      v_removed := v_removed + 1;
    end loop;
  end if;
  v_result := public._generate_monthly_invoices_legacy(p_month, p_org, p_default_tuition, p_limit);
  return v_result || jsonb_build_object('zero_value_removed', v_removed);
end;
$$;
revoke all on function public.generate_monthly_invoices(text, uuid, numeric, int) from public, anon, authenticated;
grant execute on function public.generate_monthly_invoices(text, uuid, numeric, int) to authenticated, service_role;
