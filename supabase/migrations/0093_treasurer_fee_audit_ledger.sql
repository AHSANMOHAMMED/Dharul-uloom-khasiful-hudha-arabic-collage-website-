-- 0093_treasurer_fee_audit_ledger.sql
-- 1. Treasurer / Finance Viewer read access to staff_hr, staff_advances, and fee audit_logs.
-- 2. Automatic last_updated & last_updated_by tracking on student_fees.
-- 3. Dedicated fee_change_audit_logs table + automatic trigger for who changed what.
-- 4. Inline fee ledger update RPC (update_student_fee_inline) + full student ledger RPC (get_student_fee_ledger).
-- 5. Explicit post-payment SMS dispatch RPC (send_fee_receipt_sms).

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Treasurer / Finance Viewer read access to staff_hr & staff_advances
-- ---------------------------------------------------------------------------
drop policy if exists "staff_hr: principal read" on public.staff_hr;
create policy "staff_hr: principal read" on public.staff_hr for select to authenticated
  using (
    org_id = public.current_org_id()
    and (public.has_staff_role(array['principal', 'vice_principal', 'accountant', 'treasurer']) or public.is_finance_viewer())
  );

drop policy if exists "staff_advances: finance read" on public.staff_advances;
create policy "staff_advances: finance read" on public.staff_advances for select to authenticated
  using (
    org_id = public.current_org_id()
    and (public.is_finance_viewer() or public.is_hr_staff())
  );

-- Allow Treasurer / Finance Viewer to read fee-related entries in audit_logs
drop policy if exists "audit_logs: admin read" on public.audit_logs;
create policy "audit_logs: admin read" on public.audit_logs for select to authenticated
  using (
    (org_id = (select public.current_org_id()) and (
      public.is_admin()
      or public.has_staff_role(array['accountant'])
      or (public.is_finance_viewer() and table_name in ('student_fees', 'fee_invoice_lines', 'fee_payments', 'fee_receipts'))
    ))
    or public.is_super_admin()
  );

-- ---------------------------------------------------------------------------
-- 2. Automatic last_updated & last_updated_by on student_fees
-- ---------------------------------------------------------------------------
alter table public.student_fees
  add column if not exists last_updated timestamptz not null default now(),
  add column if not exists last_updated_by uuid references public.profiles (id) on delete set null;

update public.student_fees
set last_updated = coalesce(updated_at, now())
where last_updated is null;

create or replace function public.tg_student_fees_before()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.org_id is null then
      select org_id into new.org_id from public.profiles where id = new.student_id;
    end if;
    new.invoice_no := coalesce(new.invoice_no, public.next_document_number(new.org_id, 'INV'));
    new.due_date   := coalesce(new.due_date, (new.month || '-10')::date);
    new.created_by := coalesce(new.created_by, auth.uid());
    new.updated_at := now();
    new.last_updated := now();
    new.last_updated_by := coalesce(auth.uid(), new.created_by);
    if not public.fee_internal() then
      new.paid_amount := 0;
      new.payments    := '[]'::jsonb;
      new.status      := 'unpaid';
      new.cancelled_at := null;
    end if;
    return new;
  end if;

  new.updated_at := now();
  new.last_updated := now();
  new.last_updated_by := coalesce(auth.uid(), new.last_updated_by, old.last_updated_by);

  if public.fee_internal() then
    return new;
  end if;
  if (new.paid_amount, new.payments, new.status, new.student_id, new.org_id, new.invoice_no, new.month, new.cancelled_at)
     is distinct from
     (old.paid_amount, old.payments, old.status, old.student_id, old.org_id, old.invoice_no, old.month, old.cancelled_at) then
    raise exception 'Fee payments/status are ledger-controlled: use record_fee_payment, reverse_fee_payment, cancel_fee_invoice or waive_fee_balance'
      using errcode = '42501';
  end if;
  if old.cancelled_at is not null and new.total_due is distinct from old.total_due then
    raise exception 'Cancelled invoices cannot be changed';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Fee Change Audit Log table + trigger
-- ---------------------------------------------------------------------------
create table if not exists public.fee_change_audit_logs (
  id          uuid primary key default extensions.gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  student_id  uuid not null references public.profiles (id) on delete cascade,
  fee_id      uuid references public.student_fees (id) on delete set null,
  month       text,
  action      text not null check (action in ('create', 'inline_update', 'charge_added', 'payment', 'reversal', 'concession', 'cancel', 'update')),
  actor_id    uuid references public.profiles (id) on delete set null,
  actor_name  text,
  actor_role  text,
  summary     text,
  changes     jsonb not null default '{}'::jsonb,
  reason      text,
  created_at  timestamptz not null default now()
);

create index if not exists idx_fee_change_audit_student
  on public.fee_change_audit_logs (org_id, student_id, created_at desc);
create index if not exists idx_fee_change_audit_fee
  on public.fee_change_audit_logs (fee_id, created_at desc);

alter table public.fee_change_audit_logs enable row level security;

drop policy if exists "fee_change_audit_logs: read" on public.fee_change_audit_logs;
create policy "fee_change_audit_logs: read" on public.fee_change_audit_logs for select to authenticated
  using (
    (org_id = public.current_org_id() and (public.is_finance_viewer() or public.is_fee_staff()))
    or public.is_super_admin()
  );

create or replace function public._actor_label(p_actor uuid)
returns table(actor_name text, actor_role text) language sql stable security definer set search_path = public as $$
  select
    coalesce(nullif(trim(full_name), ''), email, 'System'),
    coalesce(nullif(assigned_tutor_role, 'none'), role, account_type, 'staff')
  from public.profiles
  where id = p_actor
  limit 1;
$$;

create or replace function public.tg_student_fees_change_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := auth.uid();
  v_name text := 'System';
  v_role text := 'system';
  v_changes jsonb := '{}'::jsonb;
  v_action text := 'update';
  v_parts text[] := '{}'::text[];
begin
  if v_actor is not null then
    select a.actor_name, a.actor_role into v_name, v_role from public._actor_label(v_actor) a;
  end if;

  if tg_op = 'INSERT' then
    v_action := 'create';
    v_changes := jsonb_build_object(
      'total_due', jsonb_build_object('old', null, 'new', new.total_due),
      'due_date', jsonb_build_object('old', null, 'new', new.due_date),
      'status', jsonb_build_object('old', null, 'new', new.status)
    );
    insert into public.fee_change_audit_logs (org_id, student_id, fee_id, month, action, actor_id, actor_name, actor_role, summary, changes)
    values (new.org_id, new.student_id, new.id, new.month, v_action, v_actor, v_name, v_role,
            format('Created invoice %s (%s) for LKR %s', coalesce(new.invoice_no, ''), new.month, new.total_due), v_changes);
    return new;
  end if;

  -- Skip if nothing meaningful changed
  if new.total_due is not distinct from old.total_due
     and new.paid_amount is not distinct from old.paid_amount
     and new.status is not distinct from old.status
     and new.due_date is not distinct from old.due_date
     and new.notes is not distinct from old.notes
     and new.cancelled_at is not distinct from old.cancelled_at then
    return new;
  end if;

  if new.total_due is distinct from old.total_due then
    v_changes := v_changes || jsonb_build_object('total_due', jsonb_build_object('old', old.total_due, 'new', new.total_due));
    v_parts := array_append(v_parts, format('Total due: %s -> %s', old.total_due, new.total_due));
  end if;
  if new.paid_amount is distinct from old.paid_amount then
    v_changes := v_changes || jsonb_build_object('paid_amount', jsonb_build_object('old', old.paid_amount, 'new', new.paid_amount));
    v_parts := array_append(v_parts, format('Paid: %s -> %s', old.paid_amount, new.paid_amount));
    if new.paid_amount > old.paid_amount then
      v_action := 'payment';
    else
      v_action := 'reversal';
    end if;
  end if;
  if new.status is distinct from old.status then
    v_changes := v_changes || jsonb_build_object('status', jsonb_build_object('old', old.status, 'new', new.status));
    v_parts := array_append(v_parts, format('Status: %s -> %s', old.status, new.status));
  end if;
  if new.due_date is distinct from old.due_date then
    v_changes := v_changes || jsonb_build_object('due_date', jsonb_build_object('old', old.due_date, 'new', new.due_date));
    v_parts := array_append(v_parts, format('Due date: %s -> %s', old.due_date, new.due_date));
  end if;
  if new.notes is distinct from old.notes then
    v_changes := v_changes || jsonb_build_object('notes', jsonb_build_object('old', old.notes, 'new', new.notes));
    v_parts := array_append(v_parts, 'Notes updated');
  end if;
  if new.cancelled_at is distinct from old.cancelled_at and new.cancelled_at is not null then
    v_changes := v_changes || jsonb_build_object('cancelled_at', jsonb_build_object('old', old.cancelled_at, 'new', new.cancelled_at));
    v_parts := array_append(v_parts, 'Invoice cancelled');
    v_action := 'cancel';
  end if;

  if coalesce(current_setting('app.fee_audit_source', true), '') = 'inline_update' then
    v_action := 'inline_update';
  end if;

  insert into public.fee_change_audit_logs (
    org_id, student_id, fee_id, month, action, actor_id, actor_name, actor_role, summary, changes, reason
  )
  values (
    new.org_id, new.student_id, new.id, new.month, v_action, v_actor, v_name, v_role,
    array_to_string(v_parts, '; '), v_changes,
    nullif(current_setting('app.fee_audit_reason', true), '')
  );
  return new;
end;
$$;

drop trigger if exists trg_student_fees_change_audit on public.student_fees;
create trigger trg_student_fees_change_audit
  after insert or update on public.student_fees
  for each row execute function public.tg_student_fees_change_audit();

-- ---------------------------------------------------------------------------
-- 4. Inline Fee Ledger Update RPC & Student Fee Ledger RPC
-- ---------------------------------------------------------------------------
create or replace function public.update_student_fee_inline(
  p_fee uuid,
  p_new_total_due numeric default null,
  p_due_date date default null,
  p_notes text default null,
  p_reason text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.current_org_id();
  f record;
  v_new_total numeric;
  v_delta numeric;
  v_actor_name text;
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

  perform set_config('app.fee_audit_source', 'inline_update', true);
  if coalesce(trim(p_reason), '') <> '' then
    perform set_config('app.fee_audit_reason', trim(p_reason), true);
  end if;

  if p_new_total_due is not null then
    v_new_total := round(p_new_total_due, 2);
    if v_new_total < f.paid_amount then
      raise exception 'Total due (LKR %) cannot be less than already paid (LKR %)', v_new_total, f.paid_amount;
    end if;
    v_delta := round(v_new_total - f.total_due, 2);
    if v_delta <> 0 then
      insert into public.fee_invoice_lines (org_id, fee_id, kind, description, amount)
      values (
        v_org,
        f.id,
        case when v_delta > 0 then 'charge' else 'adjustment' end,
        coalesce(nullif(trim(p_reason), ''), 'Inline fee ledger update'),
        v_delta
      );
      perform public._fee_recalc(f.id);
    end if;
  end if;

  if p_due_date is not null or p_notes is not null then
    update public.student_fees
    set due_date = coalesce(p_due_date, due_date),
        notes = case when p_notes is not null then nullif(trim(p_notes), '') else notes end
    where id = f.id;
  end if;

  perform set_config('app.fee_audit_source', '', true);
  perform set_config('app.fee_audit_reason', '', true);

  select * into f from public.student_fees where id = p_fee;
  select a.actor_name into v_actor_name from public._actor_label(f.last_updated_by) a;

  return jsonb_build_object(
    'id', f.id,
    'month', f.month,
    'invoice_no', f.invoice_no,
    'total_due', f.total_due,
    'paid_amount', f.paid_amount,
    'balance', greatest(f.total_due - f.paid_amount, 0),
    'status', f.status,
    'due_date', f.due_date,
    'notes', f.notes,
    'last_updated', f.last_updated,
    'last_updated_by', f.last_updated_by,
    'last_updated_by_name', coalesce(v_actor_name, 'System')
  );
end;
$$;
revoke all on function public.update_student_fee_inline(uuid, numeric, date, text, text) from public, anon;
grant execute on function public.update_student_fee_inline(uuid, numeric, date, text, text) to authenticated;

create or replace function public.get_student_fee_ledger(p_student uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_org uuid := public.current_org_id();
  v_student jsonb;
  v_rows jsonb;
  v_audits jsonb;
  v_due numeric := 0;
  v_paid numeric := 0;
  v_arrears numeric := 0;
begin
  if not (public.is_finance_viewer() or public.is_fee_staff() or public.can_view_student(p_student)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'id', p.id,
    'full_name', p.full_name,
    'email', p.email,
    'phone', p.phone,
    'index_number', p.index_number,
    'class_number', p.class_number,
    'guardian_name', sd.guardian_name,
    'guardian_phone', sd.guardian_phone,
    'admission_no', sd.admission_no
  ) into v_student
  from public.profiles p
  left join public.student_details sd on sd.profile_id = p.id
  where p.id = p_student and p.org_id = v_org;

  if v_student is null then
    raise exception 'Student not found';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', f.id,
      'month', f.month,
      'invoice_no', f.invoice_no,
      'due_date', f.due_date,
      'total_due', f.total_due,
      'paid_amount', f.paid_amount,
      'balance', greatest(f.total_due - f.paid_amount, 0),
      'status', f.status,
      'notes', f.notes,
      'cancelled_at', f.cancelled_at,
      'last_updated', coalesce(f.last_updated, f.updated_at),
      'last_updated_by', f.last_updated_by,
      'last_updated_by_name', coalesce(nullif(trim(ub.full_name), ''), ub.email, 'System')
    ) order by f.month asc, f.due_date asc
  ), '[]'::jsonb)
  into v_rows
  from public.student_fees f
  left join public.profiles ub on ub.id = f.last_updated_by
  where f.student_id = p_student and f.org_id = v_org and f.cancelled_at is null;

  select
    coalesce(sum(total_due), 0),
    coalesce(sum(paid_amount), 0),
    coalesce(sum(greatest(total_due - paid_amount, 0)), 0)
  into v_due, v_paid, v_arrears
  from public.student_fees
  where student_id = p_student and org_id = v_org and cancelled_at is null;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', l.id,
      'fee_id', l.fee_id,
      'month', l.month,
      'action', l.action,
      'actor_id', l.actor_id,
      'actor_name', l.actor_name,
      'actor_role', l.actor_role,
      'summary', l.summary,
      'changes', l.changes,
      'reason', l.reason,
      'created_at', l.created_at
    ) order by l.created_at desc
  ), '[]'::jsonb)
  into v_audits
  from (
    select * from public.fee_change_audit_logs
    where student_id = p_student and org_id = v_org
    order by created_at desc
    limit 200
  ) l;

  return jsonb_build_object(
    'student', v_student,
    'rows', v_rows,
    'audit_logs', v_audits,
    'summary', jsonb_build_object(
      'total_due', v_due,
      'total_paid', v_paid,
      'total_arrears', v_arrears
    )
  );
end;
$$;
revoke all on function public.get_student_fee_ledger(uuid) from public, anon;
grant execute on function public.get_student_fee_ledger(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Explicit post-payment SMS dispatch RPC (only after payment succeeds)
-- ---------------------------------------------------------------------------
create or replace function public.send_fee_receipt_sms(
  p_receipt uuid,
  p_phone text default null,
  p_message text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.current_org_id();
  r record;
  v_phone text;
  v_body text;
  j jsonb;
begin
  if not public.is_fee_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into r from public.fee_receipts where id = p_receipt and org_id = v_org;
  if not found then
    raise exception 'Receipt not found';
  end if;
  if r.status <> 'posted' then
    raise exception 'Cannot send SMS for a reversed receipt';
  end if;

  j := public._fee_receipt_json(p_receipt);
  v_phone := nullif(trim(coalesce(p_phone, '')), '');
  if v_phone is null then
    select coalesce(
      nullif(trim(sd.guardian_phone), ''),
      nullif(trim(p.phone), '')
    ) into v_phone
    from public.profiles p
    left join public.student_details sd on sd.profile_id = p.id
    where p.id = r.student_id;
  end if;

  if v_phone is null then
    raise exception 'No phone number available for SMS';
  end if;

  v_body := nullif(trim(coalesce(p_message, '')), '');
  if v_body is null then
    v_body := format(
      '%s: Payment LKR %s received for %s. Receipt: %s. Arrears left: LKR %s.',
      coalesce(j -> 'organization' ->> 'short_name', 'College'),
      public.money_text(r.amount),
      coalesce(j -> 'student' ->> 'full_name', 'Student'),
      r.receipt_no,
      public.money_text(coalesce(r.arrears_after, 0))
    );
  end if;

  insert into public.message_outbox (channel, to_address, subject, body, metadata, org_id)
  values (
    'sms',
    v_phone,
    format('Fee Receipt %s', r.receipt_no),
    v_body,
    jsonb_build_object(
      'type', 'fee_receipt',
      'receipt_id', r.id,
      'receipt_no', r.receipt_no,
      'student_id', r.student_id,
      'purpose', 'fees',
      'manual_trigger', true
    ),
    v_org
  );

  return jsonb_build_object('ok', true, 'phone', v_phone, 'receipt_no', r.receipt_no);
end;
$$;
revoke all on function public.send_fee_receipt_sms(uuid, text, text) from public, anon;
grant execute on function public.send_fee_receipt_sms(uuid, text, text) to authenticated;
