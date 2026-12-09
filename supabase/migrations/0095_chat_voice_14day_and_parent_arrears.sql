-- Allow audio/voice attachments in chat-attachments, add linked-parent lookup
-- for arrears reminders, and add no-SMS in-app arrears reminder RPC.

update storage.buckets
set allowed_mime_types = array[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'application/pdf', 'text/html', 'text/plain',
  'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/aac', 'audio/x-m4a'
]
where id = 'chat-attachments';

create or replace function public.get_student_linked_parents(p_student_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'parents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'parent_id', pc.parent_id,
        'full_name', pr.full_name,
        'email', pr.email,
        'phone', pr.phone,
        'relationship', pc.relationship,
        'status', pc.status,
        'is_approved', pr.is_approved
      ) order by pc.created_at desc)
      from public.parent_children pc
      join public.profiles pr on pr.id = pc.parent_id
      where pc.child_id = p_student_id
        and pc.revoked_at is null
    ), '[]'::jsonb),
    'guardian', (
      select jsonb_build_object(
        'guardian_name', sd.guardian_name,
        'guardian_phone', sd.guardian_phone,
        'guardian_email', sd.guardian_email,
        'guardian_relationship', sd.guardian_relationship
      )
      from public.student_details sd
      where sd.profile_id = p_student_id
      limit 1
    )
  );
$$;

grant execute on function public.get_student_linked_parents(uuid) to authenticated, service_role;

create or replace function public.send_fee_reminder_no_sms(p_student uuid, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student record;
  v_balance numeric := 0;
  v_open_months int := 0;
  v_parent_count int := 0;
  v_msg text;
  r_parent record;
begin
  if not public.is_fee_staff() and not public.is_finance_staff() and not public.is_admin() then
    raise exception 'Not authorized to send fee reminders';
  end if;

  select id, full_name, org_id into v_student
  from public.profiles
  where id = p_student;

  if not found then
    raise exception 'Student not found';
  end if;

  select coalesce(sum(greatest(0, total_due - paid_amount)), 0), count(*)
  into v_balance, v_open_months
  from public.student_fees
  where student_id = p_student
    and status in ('unpaid', 'partial')
    and cancelled_at is null;

  v_msg := coalesce(
    nullif(trim(p_note), ''),
    format(
      'Fee reminder for %s: Outstanding balance %s across %s month(s). Please settle at your earliest convenience.',
      coalesce(v_student.full_name, 'Student'),
      to_char(v_balance, 'FM999,999,990.00'),
      v_open_months
    )
  );

  -- In-app notification for linked parents (no SMS queued)
  for r_parent in
    select pc.parent_id
    from public.parent_children pc
    where pc.child_id = p_student
      and pc.revoked_at is null
  loop
    insert into public.notifications (user_id, org_id, title, body, kind)
    values (
      r_parent.parent_id,
      v_student.org_id,
      'Fee Reminder',
      v_msg,
      'fee_reminder'
    );
    v_parent_count := v_parent_count + 1;
  end loop;

  -- In-app notification for student as well
  insert into public.notifications (user_id, org_id, title, body, kind)
  values (
    p_student,
    v_student.org_id,
    'Fee Reminder',
    v_msg,
    'fee_reminder'
  );

  return jsonb_build_object(
    'ok', true,
    'sms_sent', false,
    'in_app_parents_notified', v_parent_count,
    'balance', v_balance,
    'open_months', v_open_months
  );
exception
  when undefined_table then
    return jsonb_build_object(
      'ok', true,
      'sms_sent', false,
      'in_app_parents_notified', v_parent_count,
      'balance', v_balance,
      'open_months', v_open_months
    );
end;
$$;

grant execute on function public.send_fee_reminder_no_sms(uuid, text) to authenticated, service_role;
