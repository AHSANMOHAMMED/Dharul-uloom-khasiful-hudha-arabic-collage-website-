-- =============================================================================
-- supabase/tests/rls_erp_test.sql
-- End-to-end security + ERP workflow tests. Run against a scratch database
-- AFTER all migrations (never production):
--   psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_erp_test.sql
-- Prints PASS/FAIL lines; the final block raises if any test failed.
-- =============================================================================

\set QUIET on
set client_min_messages = notice;

create schema if not exists tst;
grant usage on schema tst to anon, authenticated, service_role;
create table if not exists tst.results (id serial, ok boolean, name text, detail text);
truncate tst.results;
grant all on tst.results to anon, authenticated, service_role;
grant usage, select on all sequences in schema tst to anon, authenticated, service_role;

create or replace function tst.login(p uuid) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false);
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p)::text, false);
  execute 'set role authenticated';
end $$;
create or replace function tst.as_anon() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.jwt.claims', '{"role":"anon"}', false);
  execute 'set role anon';
end $$;
create or replace function tst.as_service() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  execute 'set role service_role';
end $$;
create or replace function tst.logout() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.jwt.claims', '', false);
end $$;
create or replace function tst.ok(c boolean, n text, d text default null) returns void language plpgsql as $$
begin
  insert into tst.results (ok, name, detail) values (coalesce(c, false), n, d);
  raise notice '% %', case when coalesce(c, false) then 'PASS' else 'FAIL' end, n;
end $$;
create or replace function tst.fails(p_sql text, n text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform tst.ok(false, n, 'expected an error');
exception when others then
  perform tst.ok(true, n, sqlerrm);
end $$;
create or replace function tst.succeeds(p_sql text, n text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform tst.ok(true, n);
exception when others then
  perform tst.ok(false, n, sqlerrm);
  raise notice '   -> %', sqlerrm;
end $$;
grant execute on all functions in schema tst to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Fixtures (as postgres)
-- ---------------------------------------------------------------------------
select tst.logout();
insert into public.organizations (id, slug, name_en, code) values
  ('0b000000-0000-0000-0000-000000000000', 'other-college', 'Other College', 'OC') on conflict do nothing;

insert into public.valid_index_numbers (index_number, student_name, class_number) values
  ('T-S1', 'Student One', 3), ('T-S2', 'Student Two', 3), ('T-S3', 'Student Three', 4)
on conflict do nothing;
insert into public.valid_index_numbers (index_number, student_name, class_number, org_id) values
  ('OC-S1', 'Other Student', 1, '0b000000-0000-0000-0000-000000000000') on conflict do nothing;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000001', 'admin@t.lk',     '{"account_type":"staff","full_name":"Admin"}'),
  ('00000000-0000-0000-0000-000000000002', 'principal@t.lk', '{"account_type":"tutor","full_name":"Principal"}'),
  ('00000000-0000-0000-0000-000000000003', 'treasurer@t.lk', '{"account_type":"tutor","full_name":"Treasurer"}'),
  ('00000000-0000-0000-0000-000000000004', 'accountant@t.lk','{"account_type":"staff","full_name":"Accountant"}'),
  ('00000000-0000-0000-0000-000000000005', 'hr@t.lk',        '{"account_type":"staff","full_name":"HR"}'),
  ('00000000-0000-0000-0000-000000000006', 'tutor1@t.lk',    '{"account_type":"tutor","full_name":"Tutor One"}'),
  ('00000000-0000-0000-0000-000000000007', 'tutor2@t.lk',    '{"account_type":"tutor","full_name":"Tutor Unapproved","role":"admin"}'),
  ('00000000-0000-0000-0000-000000000008', 's1@t.lk',        '{"account_type":"student","index_number":"T-S1","full_name":"Student One"}'),
  ('00000000-0000-0000-0000-000000000009', 's2@t.lk',        '{"account_type":"student","index_number":"T-S2","full_name":"Student Two"}'),
  ('00000000-0000-0000-0000-000000000010', 'p1@t.lk',        '{"account_type":"parent","full_name":"Parent One","phone":"0771234567"}'),
  ('00000000-0000-0000-0000-000000000011', 'p2@t.lk',        '{"account_type":"parent","full_name":"Parent Two"}'),
  ('00000000-0000-0000-0000-000000000012', 'lib@t.lk',       '{"account_type":"staff","full_name":"Librarian"}'),
  ('00000000-0000-0000-0000-000000000013', 'ocadmin@t.lk',   '{"account_type":"staff","org_slug":"other-college"}'),
  ('00000000-0000-0000-0000-000000000014', 'ocs1@t.lk',      '{"account_type":"student","index_number":"OC-S1"}'),
  ('00000000-0000-0000-0000-000000000015', 'hacker@t.lk',    '{"account_type":"super_admin"}'),
  ('00000000-0000-0000-0000-000000000016', 'warden@t.lk',    '{"account_type":"staff","full_name":"Warden"}'),
  ('00000000-0000-0000-0000-000000000099', 'root@t.lk',      '{"account_type":"staff","full_name":"Platform Root"}')
on conflict do nothing;

update public.profiles set role = 'admin', is_approved = true where id in ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000013');
update public.profiles set role = 'super_admin', is_approved = true where id = '00000000-0000-0000-0000-000000000099';
update public.profiles set role = 'librarian', is_approved = true where id = '00000000-0000-0000-0000-000000000012';
update public.profiles set is_approved = true, assigned_tutor_role = 'principal' where id = '00000000-0000-0000-0000-000000000002';
update public.profiles set is_approved = true, assigned_tutor_role = 'treasurer' where id = '00000000-0000-0000-0000-000000000003';
update public.profiles set is_approved = true, assigned_tutor_role = 'accountant' where id = '00000000-0000-0000-0000-000000000004';
update public.profiles set is_approved = true, assigned_tutor_role = 'hr_manager' where id = '00000000-0000-0000-0000-000000000005';
update public.profiles set is_approved = true, assigned_tutor_role = 'warden' where id = '00000000-0000-0000-0000-000000000016';
update public.profiles set is_approved = true where id in ('00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000014');
insert into public.parent_children (parent_id, child_id) values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000008');
insert into public.attendance (student_id, date, status) values ('00000000-0000-0000-0000-000000000008', current_date, 'present');

-- ---------------------------------------------------------------------------
-- 1. Signup hardening
-- ---------------------------------------------------------------------------
select tst.ok((select role = 'user' and not is_approved from public.profiles where id = '00000000-0000-0000-0000-000000000007'),
              'signup ignores role=admin metadata; tutor unapproved');
select tst.ok((select account_type = 'guest' and role = 'user' from public.profiles where id = '00000000-0000-0000-0000-000000000015'),
              'signup with account_type=super_admin becomes guest');
select tst.ok((select class_number = 3 and index_number = 'T-S1' from public.profiles where id = '00000000-0000-0000-0000-000000000008'),
              'student class taken from index record');
select tst.ok((select org_id = '0b000000-0000-0000-0000-000000000000' from public.profiles where id = '00000000-0000-0000-0000-000000000014'),
              'student org taken from index record');
select tst.fails($$insert into auth.users (id, email, raw_user_meta_data) values (gen_random_uuid(), 'bad@t.lk', '{"account_type":"student","index_number":"NOPE"}')$$,
                 'student signup with unknown index rejected');
select tst.fails($$insert into auth.users (id, email, raw_user_meta_data) values (gen_random_uuid(), 'dup@t.lk', '{"account_type":"student","index_number":"T-S1"}')$$,
                 'student signup with already-registered index rejected');

-- invitation onboarding
insert into public.org_invitations (org_id, email, account_type, role, assigned_tutor_role)
values (public.default_org_id(), 'invited@t.lk', 'staff', 'user', 'accountant');
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-000000000020', 'Invited@t.lk', '{"account_type":"guest"}');
select tst.ok((select account_type = 'guest' and assigned_tutor_role = 'none' from public.profiles where id = '00000000-0000-0000-0000-000000000020'),
              'org invitation NOT applied before e-mail is confirmed');
update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-000000000020';
select tst.ok((select account_type = 'staff' and assigned_tutor_role = 'accountant' and is_approved from public.profiles where id = '00000000-0000-0000-0000-000000000020'),
              'org invitation applies role + approval once e-mail is confirmed');

-- invitation hijack: auto-confirmed signup with the invited e-mail but no token
insert into public.org_invitations (org_id, email, account_type, role)
values (public.default_org_id(), 'principal@t.lk', 'staff', 'admin');
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
values ('00000000-0000-0000-0000-000000000040', 'principal@t.lk', '{"account_type":"guest"}', now());
select tst.ok((select role = 'user' from public.profiles where id = '00000000-0000-0000-0000-000000000040'),
              'org invitation cannot be hijacked by signing up first without the token');
delete from public.profiles where id = '00000000-0000-0000-0000-000000000040';
delete from auth.users where id = '00000000-0000-0000-0000-000000000040';
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
values ('00000000-0000-0000-0000-000000000041', 'principal@t.lk',
        jsonb_build_object('account_type', 'guest', 'invite_token',
          (select token from public.org_invitations where email = 'principal@t.lk')), now());
select tst.ok((select role = 'admin' and is_approved from public.profiles where id = '00000000-0000-0000-0000-000000000041'),
              'org invitation applies on signup with the matching invite token');

-- ---------------------------------------------------------------------------
-- 2. Privilege escalation
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000008');
select tst.fails($$update public.profiles set role = 'admin' where id = auth.uid()$$, 'student cannot self-promote to admin');
select tst.fails($$update public.profiles set is_approved = true, class_number = 7 where id = auth.uid()$$, 'student cannot change class');
select tst.succeeds($$update public.profiles set full_name = 'Student One A', phone = '0770000000' where id = auth.uid()$$, 'student can edit own name/phone');
select tst.fails($$select public.enqueue_user_messages(auth.uid(), 'x', 'spam')$$, 'student cannot call enqueue_user_messages');
select tst.fails($$select public.notify_payment_received('00000000-0000-0000-0000-000000000009', 1)$$, 'student cannot forge payment notifications');
select tst.fails($$select public._notify_profile_activated(auth.uid())$$, 'internal notify function not exposed');
select tst.fails($$select public.post_journal(public.current_org_id(), current_date, 'x', 'manual', null, '[]')$$, 'post_journal not exposed');

select tst.login('00000000-0000-0000-0000-000000000012'); -- librarian
select tst.fails($$update public.profiles set role = 'admin' where id = auth.uid()$$, 'librarian cannot self-promote');
select tst.ok((select count(*) = 0 from public.student_fees), 'librarian cannot read fees');
select tst.succeeds($$insert into public.authors (name_ar) values ('مؤلف')$$, 'librarian can still write catalog');

select tst.login('00000000-0000-0000-0000-000000000001'); -- admin
select tst.fails($$update public.profiles set role = 'super_admin' where id = '00000000-0000-0000-0000-000000000006'$$, 'admin cannot grant super_admin');
select tst.succeeds($$update public.profiles set extra_roles = array['counselor'] where id = '00000000-0000-0000-0000-000000000006'$$, 'admin can assign staff roles');
select tst.fails($$update public.organizations set plan = 'enterprise' where id = public.current_org_id()$$, 'admin cannot change own subscription plan');
select tst.succeeds($$update public.organizations set name_ar = 'دار العلوم' where id = public.current_org_id()$$, 'admin can edit own org branding');
update public.organizations set name_en = 'hijack' where slug = 'other-college';
select tst.logout();
select tst.ok((select name_en <> 'hijack' from public.organizations where slug = 'other-college'), 'admin cannot edit another org');

-- ---------------------------------------------------------------------------
-- 3. Unapproved staff & tenant isolation
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000007'); -- unapproved tutor
select tst.ok((select count(*) = 0 from public.attendance), 'unapproved tutor cannot read attendance');
select tst.fails($$insert into public.attendance (student_id, status) values ('00000000-0000-0000-0000-000000000009', 'absent')$$, 'unapproved tutor cannot mark attendance');

select tst.login('00000000-0000-0000-0000-000000000006'); -- approved tutor
select tst.ok((select count(*) >= 1 from public.attendance), 'approved tutor reads attendance');
select tst.ok((select count(*) >= 2 from public.profiles where account_type = 'student'), 'tutor can read student directory');
select tst.ok((select count(*) = 0 from public.profiles where org_id = '0b000000-0000-0000-0000-000000000000'), 'tutor cannot see other org profiles');

select tst.login('00000000-0000-0000-0000-000000000013'); -- other-org admin
select tst.ok((select count(*) = 0 from public.attendance), 'other org admin sees no attendance of college A');
select tst.ok((select count(*) = 0 from public.profiles where org_id = public.default_org_id()), 'other org admin sees no college A profiles');
select tst.fails($$insert into public.student_fees (student_id, month, total_due) values ('00000000-0000-0000-0000-000000000008', '2026-01', 10)$$,
                 'other org admin cannot bill college A student');
select tst.ok((select count(*) = 0 from public.accounts where org_id = public.default_org_id()), 'other org cannot read college A chart of accounts');
select tst.ok((select count(*) > 10 from public.accounts), 'new org got its own seeded chart of accounts');

-- ---------------------------------------------------------------------------
-- 4. Parent linking
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000011'); -- parent 2
select tst.fails($$insert into public.parent_children (parent_id, child_id) values (auth.uid(), '00000000-0000-0000-0000-000000000009')$$,
                 'parent cannot self-link arbitrary student');
select tst.ok((select count(*) = 0 from public.student_results), 'unlinked parent sees no results');
select tst.ok((select (public.request_child_link('T-S2') ->> 'status') = 'pending'), 'unverified link request is queued');
select tst.login('00000000-0000-0000-0000-000000000002'); -- principal (admissions staff)
select tst.succeeds($$select public.review_child_link((select id from public.parent_link_requests where child_index = 'T-S2'), true)$$,
                    'principal approves parent link');
select tst.login('00000000-0000-0000-0000-000000000011');
select tst.ok((select count(*) = 1 from public.parent_children where parent_id = auth.uid()), 'parent linked after approval');

-- auto-verified link via admission contact
select tst.logout();
insert into public.admissions (student_name, date_of_birth, age, parent_name, phone, address, course, enrolled_index, pipeline_stage, status)
values ('Student One', current_date - interval '10 years', 10, 'Parent One', '077-123-4567', 'Kalpitiya', 'quran', 'T-S1', 'enrolled', 'enrolled');
delete from public.parent_children where parent_id = '00000000-0000-0000-0000-000000000010';
-- profile phone alone (user-editable, unverified) must not auto-link
update public.profiles set phone = '0771234567' where id = '00000000-0000-0000-0000-000000000010';
update auth.users set phone = '0771234567', phone_confirmed_at = null where id = '00000000-0000-0000-0000-000000000010';
select tst.login('00000000-0000-0000-0000-000000000010');
select tst.ok((select (public.request_child_link('T-S1') ->> 'status') = 'pending'), 'unverified phone does not auto-link a child');
select tst.logout();
delete from public.parent_link_requests where parent_id = '00000000-0000-0000-0000-000000000010' and child_index = 'T-S1';
update auth.users set phone_confirmed_at = now() where id = '00000000-0000-0000-0000-000000000010';
select tst.login('00000000-0000-0000-0000-000000000010');
select tst.ok((select (public.request_child_link('T-S1') ->> 'status') = 'linked'), 'parent with verified matching admission phone is auto-linked');

-- ---------------------------------------------------------------------------
-- 5. LMS grading guard
-- ---------------------------------------------------------------------------
select tst.logout();
insert into public.lms_assignments (id, tutor_id, class_number, title) values
  ('a0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000006', 3, 'Homework');
select tst.login('00000000-0000-0000-0000-000000000008');
select tst.succeeds($$insert into public.lms_submissions (assignment_id, student_id, content, grade) values ('a0000000-0000-0000-0000-000000000001', auth.uid(), 'my work', 'A+')$$,
                    'student submits work');
select tst.ok((select grade is null from public.lms_submissions where student_id = auth.uid()), 'self-assigned grade stripped on insert');
select tst.fails($$update public.lms_submissions set grade = 'A+' where student_id = auth.uid()$$, 'student cannot grade own submission');
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.succeeds($$update public.lms_submissions set grade = 'B', feedback = 'Good' where assignment_id = 'a0000000-0000-0000-0000-000000000001'$$, 'tutor grades submission');

-- ---------------------------------------------------------------------------
-- 6. Student finance
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000004'); -- accountant
insert into public.fee_structures (fee_category_id, class_number, amount)
select id, 3, 2500 from public.fee_categories where code = 'TUITION';
insert into public.student_fee_concessions (student_id, kind, value, reason, valid_from)
values ('00000000-0000-0000-0000-000000000009', 'percent', 50, 'Orphan scholarship', '2026-11-01');

select tst.login('00000000-0000-0000-0000-000000000003'); -- treasurer
select tst.ok((select (public.generate_monthly_invoices('2026-11') ->> 'generated')::int >= 2), 'treasurer generates monthly invoices');
select tst.ok((select (public.generate_monthly_invoices('2026-11') ->> 'generated')::int = 0), 'invoice generation is idempotent');
select tst.ok((select total_due = 2500 from public.student_fees where student_id = '00000000-0000-0000-0000-000000000008' and month = '2026-11'),
              'class fee structure applied');
select tst.ok((select total_due = 1250 from public.student_fees where student_id = '00000000-0000-0000-0000-000000000009' and month = '2026-11'),
              '50% concession applied');
select tst.fails($$update public.student_fees set paid_amount = 2500, status = 'completed' where student_id = '00000000-0000-0000-0000-000000000008'$$,
                 'direct paid_amount edit blocked');
select tst.ok((select (public.record_fee_payment((select id from public.student_fees where student_id = '00000000-0000-0000-0000-000000000008' and month = '2026-11'), 1000, 'cash') ->> 'status') = 'partial'),
              'partial cash payment recorded');
select tst.fails($$select public.record_fee_payment((select id from public.student_fees where student_id = '00000000-0000-0000-0000-000000000008' and month = '2026-11'), 99999, 'cash')$$,
                 'overpayment rejected');
select tst.fails($$select public.reverse_fee_payment((select id from public.fee_payments limit 1), 'oops')$$, 'treasurer cannot reverse receipts');
delete from public.fee_payments;
select tst.ok((select count(*) >= 1 from public.fee_payments), 'payments cannot be deleted (RLS filters delete)');
select tst.fails($$insert into public.fee_payments (fee_id, student_id, amount, receipt_no) select id, student_id, 5, 'X' from public.student_fees limit 1$$,
                 'payments cannot be inserted directly');
select tst.succeeds($$update public.student_fees set total_due = 3000 where student_id = '00000000-0000-0000-0000-000000000008' and month = '2026-11'$$,
                    'treasurer adjusts invoice total (creates adjustment line)');
select tst.ok((select count(*) = 2 from public.fee_invoice_lines l join public.student_fees f on f.id = l.fee_id
               where f.student_id = '00000000-0000-0000-0000-000000000008' and f.month = '2026-11'), 'adjustment line created');

select tst.login('00000000-0000-0000-0000-000000000008'); -- student
select tst.ok((select count(*) = 1 from public.fee_payments), 'student sees own receipts only');
select tst.ok((select (public.student_fee_statement(auth.uid()) ->> 'total_outstanding')::numeric = 2000), 'student statement outstanding = 2000');
select tst.fails($$select public.student_fee_statement('00000000-0000-0000-0000-000000000009')$$, 'student cannot read classmate statement');
select tst.login('00000000-0000-0000-0000-000000000010'); -- parent of S1
select tst.ok((select count(*) >= 1 from public.student_fees where student_id = '00000000-0000-0000-0000-000000000008'), 'parent sees child invoice');

select tst.login('00000000-0000-0000-0000-000000000004'); -- accountant reverses
select tst.succeeds($$select public.reverse_fee_payment((select id from public.fee_payments where student_id = '00000000-0000-0000-0000-000000000008' and status = 'posted' and amount = 1000 order by created_at desc limit 1), 'Bounced cheque')$$,
                    'accountant reverses receipt');
select tst.ok((select status = 'unpaid' and paid_amount = 0 from public.student_fees where student_id = '00000000-0000-0000-0000-000000000008' and month = '2026-11'),
              'invoice back to unpaid after reversal');

-- PayHere settlement (service role, idempotent)
select tst.logout();
insert into public.payment_transactions (student_id, fee_id, payer_id, amount, gateway_order_id)
select student_id, id, '00000000-0000-0000-0000-000000000010', total_due - paid_amount, 'KH-TEST-ORDER-1'
from public.student_fees where student_id = '00000000-0000-0000-0000-000000000008' and month = '2026-11';
insert into public.payment_transactions (student_id, fee_id, payer_id, amount, gateway_order_id)
select student_id, id, '00000000-0000-0000-0000-000000000009', 1250, 'KH-TEST-ORDER-2'
from public.student_fees where student_id = '00000000-0000-0000-0000-000000000009' and month = '2026-11';
select tst.login('00000000-0000-0000-0000-000000000010');
select tst.fails($$select public.apply_gateway_payment('KH-TEST-ORDER-1', 'P1', 3000, 'LKR', '2')$$, 'end users cannot settle gateway payments');
select tst.as_service();
select tst.ok((select (public.apply_gateway_payment('KH-TEST-ORDER-1', 'PH-1', 3000, 'LKR', '2') ->> 'ok')::boolean), 'gateway settlement applied');
select tst.ok((select (public.apply_gateway_payment('KH-TEST-ORDER-1', 'PH-1', 3000, 'LKR', '2') ->> 'duplicate')::boolean), 'duplicate webhook is a no-op');
select tst.ok((select (public.apply_gateway_payment('KH-TEST-ORDER-2', 'PH-2', 1.00, 'LKR', '2') ->> 'error') = 'amount_mismatch'), 'tampered amount rejected');
select tst.logout();
select tst.ok((select status = 'completed' and paid_amount = 3000 from public.student_fees where student_id = '00000000-0000-0000-0000-000000000008' and month = '2026-11'),
              'invoice completed once (no double credit)');
select tst.ok((select count(*) = 1 from public.fee_payments where method = 'payhere' and student_id = '00000000-0000-0000-0000-000000000008'), 'exactly one gateway receipt');

-- ---------------------------------------------------------------------------
-- 7. Accounting
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000004');
select tst.fails($$select public.create_journal_entry(current_date, 'unbalanced', '[{"code":"1000","debit":100},{"code":"3000","credit":90}]')$$,
                 'unbalanced journal rejected');
select tst.succeeds($$select public.create_journal_entry(current_date, 'Opening cash', '[{"code":"1000","debit":50000},{"code":"3000","credit":50000}]')$$,
                    'balanced opening journal posted');
select tst.fails($$update public.journal_lines set debit = 1 where entry_id = (select id from public.journal_entries where description = 'Opening cash')$$,
                 'posted journal lines immutable');
delete from public.journal_entries where description = 'Opening cash';
select tst.ok((select count(*) = 1 from public.journal_entries where description = 'Opening cash'), 'posted journal cannot be deleted');
select tst.logout();
select tst.fails($$delete from public.journal_entries where description = 'Opening cash'$$, 'posted journal delete blocked even for service role');
select tst.login('00000000-0000-0000-0000-000000000004');

select tst.login('00000000-0000-0000-0000-000000000006'); -- tutor submits expense claim
select tst.succeeds($$insert into public.expenses (account_id, payee, description, amount) values ((select id from public.accounts where code = '5500'), 'Book shop', 'Arabic readers', 4500)$$,
                    'employee submits expense');
select tst.fails($$update public.expenses set status = 'approved' where payee = 'Book shop'$$, 'employee cannot self-approve via update');
select tst.login('00000000-0000-0000-0000-000000000004');
select tst.succeeds($$select public.approve_expense((select id from public.expenses where payee = 'Book shop'), true)$$, 'accountant approves expense');
select tst.login('00000000-0000-0000-0000-000000000003');
select tst.succeeds($$select public.pay_expense((select id from public.expenses where payee = 'Book shop'), '1000', 'Cash voucher 1')$$, 'treasurer pays expense');
select tst.ok((select (public.record_donation(10000, 'zakat', 'cash', 'Brother A') ->> 'receipt_no') like 'KH-DON-%'), 'zakat donation recorded');
select tst.ok((select (public.balance_sheet() ->> 'balanced')::boolean), 'balance sheet balances');
select tst.ok((select (public.income_statement('2000-01-01', '2100-01-01') ->> 'total_income')::numeric > 0), 'income statement has income');

-- ---------------------------------------------------------------------------
-- 8. Payroll & HR
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000005'); -- HR
select tst.succeeds($$insert into public.staff_salary_profiles (profile_id, basic_salary, components, effective_from) values
  ('00000000-0000-0000-0000-000000000006', 40000, '[{"code":"TRAVEL","amount":3000},{"code":"WELFARE","amount":500}]', '2026-11-01'),
  ('00000000-0000-0000-0000-000000000002', 60000, '[]', '2026-11-01')$$, 'HR creates salary profiles');
select tst.login('00000000-0000-0000-0000-000000000004');
select tst.succeeds($$select public.issue_staff_advance('00000000-0000-0000-0000-000000000006', 6000, 2000, 'Medical', '1000')$$, 'accountant issues advance');
select tst.logout();
update public.staff_advances set issued_on = '2026-11-05' where profile_id = '00000000-0000-0000-0000-000000000006';
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.succeeds($$insert into public.staff_leave_requests (leave_type_id, start_date, end_date, days, reason)
  values ((select id from public.staff_leave_types where code = 'NOPAY'), '2026-11-10', '2026-11-11', 2, 'Personal')$$, 'tutor requests no-pay leave');
select tst.fails($$select public.review_staff_leave((select id from public.staff_leave_requests limit 1), true)$$, 'tutor cannot approve own leave');
select tst.login('00000000-0000-0000-0000-000000000005');
select tst.succeeds($$select public.review_staff_leave((select id from public.staff_leave_requests limit 1), true)$$, 'HR approves leave');
select tst.ok((select (public.generate_payroll('2026-11') ->> 'staff_count')::int = 2), 'payroll generated for 2 staff');
-- EPF (0028) is charged on basic + EPF-eligible allowances (TRAVEL) less unpaid leave.
select tst.ok((select net = 40000 + 3000 - round(40000/26.0*2, 2) - 500 - round((40000 + 3000 - round(40000/26.0*2, 2)) * 0.08, 2) - 2000
               from public.payslips where staff_id = '00000000-0000-0000-0000-000000000006'), 'tutor net pay = basic+allow-unpaid-EPF-welfare-advance');
select tst.fails($$select public.approve_payroll((select id from public.payroll_runs where period = '2026-11'))$$, 'HR (preparer) cannot approve payroll');
select tst.login('00000000-0000-0000-0000-000000000004');
select tst.succeeds($$select public.approve_payroll((select id from public.payroll_runs where period = '2026-11'))$$, 'accountant approves payroll');
select tst.login('00000000-0000-0000-0000-000000000003');
select tst.succeeds($$select public.pay_payroll((select id from public.payroll_runs where period = '2026-11'), '1000', 'Cash salaries')$$, 'treasurer pays payroll');
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.ok((select count(*) = 1 from public.payslips), 'tutor sees only own payslip');
select tst.ok((select status = 'paid' from public.tutor_salaries where month = '2026-11'), 'legacy tutor_salaries synced');
select tst.ok((select recovered_amount = 2000 from public.staff_advances), 'advance recovery applied');
select tst.ok((select count(*) = 0 from public.staff_salary_profiles where profile_id <> auth.uid()), 'tutor cannot see colleague salaries');

-- ---------------------------------------------------------------------------
-- 9. Academics
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000002'); -- principal
select tst.succeeds($$insert into public.subjects (code, name_en, category) values ('ARB', 'Arabic Grammar', 'arabic'), ('QRN', 'Quran', 'quran')$$, 'principal creates subjects');
select tst.succeeds($$insert into public.exams (id, name, class_number, status) values ('e0000000-0000-0000-0000-000000000001', 'Term 1', 3, 'marking')$$, 'principal creates exam');
-- 0028: marks must match a configured exam paper, and a tutor must be assigned to the subject.
select tst.succeeds($$insert into public.exam_subjects (exam_id, subject_id, max_marks)
  select 'e0000000-0000-0000-0000-000000000001', id, 100 from public.subjects where code in ('ARB', 'QRN') and org_id = public.current_org_id()$$,
  'principal configures exam papers');
select tst.succeeds($$insert into public.class_subjects (class_number, subject_id, tutor_id)
  select 3, id, '00000000-0000-0000-0000-000000000006' from public.subjects where code in ('ARB', 'QRN') and org_id = public.current_org_id()$$,
  'principal assigns tutor to class subjects');
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.succeeds($$insert into public.student_results (student_id, exam_id, subject_id, marks_obtained, max_marks)
  select s.id, 'e0000000-0000-0000-0000-000000000001', sub.id, case when sub.code = 'ARB' then 88 else 52 end, 100
  from public.profiles s, public.subjects sub where s.account_type = 'student' and s.class_number = 3 and s.org_id = public.current_org_id()$$, 'tutor enters marks');
select tst.fails($$insert into public.student_results (student_id, exam_id, subject_id, marks_obtained, max_marks) values ('00000000-0000-0000-0000-000000000008', 'e0000000-0000-0000-0000-000000000001', null, 120, 100)$$,
                 'marks above maximum rejected');
select tst.login('00000000-0000-0000-0000-000000000008');
select tst.ok((select count(*) = 0 from public.student_results where exam_id is not null), 'student cannot see unpublished results');
select tst.login('00000000-0000-0000-0000-000000000002');
update public.exams set status = 'published', published_at = now() where id = 'e0000000-0000-0000-0000-000000000001';
select tst.login('00000000-0000-0000-0000-000000000008');
select tst.ok((select count(*) = 2 from public.student_results where exam_id is not null), 'student sees published results');
select tst.ok((select grade = 'A+' from public.student_results where marks_obtained = 88 and student_id = auth.uid()), 'grade computed from scale');
select tst.ok((select (public.student_report_card(auth.uid(), 'e0000000-0000-0000-0000-000000000001') ->> 'rank') is not null), 'report card with rank');
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.fails($$update public.student_results set marks_obtained = 99 where exam_id = 'e0000000-0000-0000-0000-000000000001'$$, 'tutor cannot change published marks');
-- Later sections expect tutor 1 to have no class-3 assignment.
select tst.logout();
delete from public.class_subjects where tutor_id = '00000000-0000-0000-0000-000000000006';

-- ---------------------------------------------------------------------------
-- 10. Certificates, hostel, discipline
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000002');
select tst.succeeds($$select public.issue_certificate('00000000-0000-0000-0000-000000000008', 'character', 'Character Certificate')$$, 'principal issues certificate');
select tst.logout();
create table if not exists tst.kv (k text primary key, v text);
grant all on tst.kv to anon;
insert into tst.kv values ('cert', (select verification_code from public.certificates limit 1)) on conflict (k) do update set v = excluded.v;
select tst.as_anon();
select tst.ok((select count(*) = 0 from public.certificates), 'anon cannot read certificates table');
select tst.ok((select (public.verify_certificate((select v from tst.kv where k = 'cert')) ->> 'valid')::boolean), 'anon verifies certificate by code');
select tst.ok((select (public.verify_certificate('NOT-A-CODE') ->> 'valid')::boolean = false), 'unknown certificate code invalid');

select tst.login('00000000-0000-0000-0000-000000000016'); -- warden
select tst.succeeds($$insert into public.hostels (id, name) values ('b0000000-0000-0000-0000-000000000001', 'Boys Hostel')$$, 'warden creates hostel');
select tst.succeeds($$insert into public.hostel_rooms (id, hostel_id, room_no, capacity, monthly_fee) values ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', '101', 1, 3000)$$, 'warden creates room');
select tst.succeeds($$insert into public.hostel_allocations (student_id, room_id, start_date) values ('00000000-0000-0000-0000-000000000008', 'c0000000-0000-0000-0000-000000000001', '2026-11-01')$$, 'student allocated');
select tst.fails($$insert into public.hostel_allocations (student_id, room_id) values ('00000000-0000-0000-0000-000000000009', 'c0000000-0000-0000-0000-000000000001')$$, 'room capacity enforced');
select tst.login('00000000-0000-0000-0000-000000000003');
select public.generate_monthly_invoices('2026-12');
select tst.ok((select total_due = 5500 from public.student_fees where student_id = '00000000-0000-0000-0000-000000000008' and month = '2026-12'), 'hostel fee billed with tuition');

select tst.login('00000000-0000-0000-0000-000000000006');
select tst.succeeds($$insert into public.discipline_incidents (student_id, severity, description) values ('00000000-0000-0000-0000-000000000008', 'major', 'Fight')$$, 'tutor reports incident');
select tst.login('00000000-0000-0000-0000-000000000010');
select tst.ok((select count(*) >= 1 from public.notifications where title like 'Important%'), 'parent notified of major incident');

-- ---------------------------------------------------------------------------
-- 11. SaaS platform
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000001');
select tst.fails($$select public.create_organization('new-school', 'New School', 'NS', 'ns@t.lk')$$, 'org admin cannot create tenants');
select tst.login('00000000-0000-0000-0000-000000000099');
select tst.ok((select public.create_organization('new-school', 'New School', 'NS', 'ns@t.lk', null, 'standard', 1) ->> 'admin_invite_token') is not null,
              'super admin creates tenant with admin invite');
select tst.ok((select count(*) >= 3 from public.platform_overview()), 'platform overview lists tenants');

-- Branches: a college is the container; a branch is a separate tenant with its
-- own admin, staff, students, finance and chart of accounts.
select tst.ok(
  (select public.platform_create_branch(
     (select id from public.organizations where slug = 'new-school'),
     'Colombo Branch', 'فرع كولومبو', null, 'branch@t.lk'
   ) ->> 'parent_org_id') is not null,
  'super admin creates a branch under a college'
);
select tst.ok(
  (select count(*) = 1 from public.organizations
   where parent_org_id = (select id from public.organizations where slug = 'new-school')),
  'branch is stored under its college'
);
select tst.fails(
  $$select public.platform_create_branch((select id from public.organizations where parent_org_id is not null limit 1), 'Nested', null, null, 'nested@t.lk')$$,
  'a branch cannot contain another branch'
);

select tst.logout();
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
values ('00000000-0000-0000-0000-000000000050', 'branch@t.lk',
        jsonb_build_object('account_type', 'guest', 'invite_token',
          (select token from public.org_invitations where lower(email) = 'branch@t.lk')), now());
select tst.ok(
  (select p.role = 'admin' and p.is_approved and o.parent_org_id is not null
   from public.profiles p join public.organizations o on o.id = p.org_id
   where p.id = '00000000-0000-0000-0000-000000000050'),
  'branch admin invite creates an approved admin inside the branch'
);
select tst.login('00000000-0000-0000-0000-000000000050');
select tst.ok((select count(*) = 0 from public.profiles where org_id = public.default_org_id()),
              'branch admin cannot see the main college users');
select tst.ok((select count(*) = 0 from public.student_fees), 'branch admin cannot see the main college fees');
select tst.ok((select count(*) > 10 from public.accounts), 'branch got its own chart of accounts');

select tst.login('00000000-0000-0000-0000-000000000099');
select tst.fails(
  $$select public.platform_create_branch((select id from public.organizations where slug = 'new-school'), 'No Admin', null, null, null)$$,
  'branch creation requires an admin e-mail'
);
select public.set_organization_status((select id from public.organizations where slug = 'new-school'), 'suspended');
select tst.login('00000000-0000-0000-0000-000000000050');
select tst.ok((select count(*) = 1 from public.profiles), 'suspending the college locks its branches');
select tst.login('00000000-0000-0000-0000-000000000099');
select public.set_organization_status((select id from public.organizations where slug = 'new-school'), 'active');

select tst.login('00000000-0000-0000-0000-000000000001');
select tst.ok((select (public.org_dashboard_stats() ->> 'students')::int >= 2), 'admin dashboard KPIs');

-- suspension locks tenant data
select tst.login('00000000-0000-0000-0000-000000000099');
select public.set_organization_status('0b000000-0000-0000-0000-000000000000', 'suspended');
select tst.login('00000000-0000-0000-0000-000000000014');
select tst.ok((select count(*) = 1 from public.profiles), 'suspended-org user sees only own profile');
select tst.ok((select count(*) = 0 from public.notifications), 'suspended-org data locked');

-- ---------------------------------------------------------------------------
-- 11b. Finance hardening (review findings)
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000004'); -- accountant
select tst.fails($$select public.reverse_journal_entry((select id from public.journal_entries where source = 'fee_payment' and reversed_by is null limit 1), 'tamper')$$,
                 'sub-ledger journal cannot be reversed manually');
select tst.fails($$select public.reverse_donation((select id from public.donations limit 1), '')$$, 'donation reversal requires a reason');
select tst.fails($$select public.issue_staff_advance('00000000-0000-0000-0000-000000000006', 100, 50, 'x', '5100')$$, 'advance must be paid from cash/bank');
select tst.ok((select count(*) >= 1 and bool_or(description = 'Opening balance')
               from public.account_ledger((select id from public.accounts where code = '1000'), current_date + 1, null)), 'ledger shows opening balance row');
select tst.ok((select running_balance from public.account_ledger((select id from public.accounts where code = '1000'), current_date + 1, null) limit 1)
              = (select balance from public.trial_balance(null, current_date) where code = '1000'), 'ledger opening = balance to date');
select tst.login('00000000-0000-0000-0000-000000000003'); -- treasurer
select tst.succeeds($$select public.cancel_fee_invoice((select id from public.student_fees where student_id = '00000000-0000-0000-0000-000000000009' and month = '2026-12'), 'billing error')$$,
                    'cancel unpaid invoice');
select tst.ok((select (public.generate_monthly_invoices('2026-12') ->> 'generated')::int = 1), 'cancelled month can be re-billed');
select tst.ok((select count(*) = 2 from public.student_fees where student_id = '00000000-0000-0000-0000-000000000009' and month = '2026-12'), 'cancelled + new invoice coexist');

select tst.login('00000000-0000-0000-0000-000000000011'); -- parent 2 (linked to S2 only)
select tst.fails($$insert into public.leave_requests (student_id, parent_id, start_date, end_date, reason) values ('00000000-0000-0000-0000-000000000008', auth.uid(), current_date, current_date, 'x')$$,
                 'parent cannot file leave for an unlinked student');
select tst.succeeds($$insert into public.leave_requests (student_id, parent_id, start_date, end_date, reason) values ('00000000-0000-0000-0000-000000000009', auth.uid(), current_date, current_date, 'Fever')$$,
                    'parent files leave for linked child');
select tst.login('00000000-0000-0000-0000-000000000004');
select tst.ok((select public.org_today() between current_date - 1 and current_date + 1), 'org_today resolves in org timezone');
select tst.login('00000000-0000-0000-0000-000000000002'); -- principal
select tst.fails($$select public.enroll_admission((select id from public.admissions limit 1), 'T-S1', 3)$$, 'enrol rejects an already-registered index');

-- tutors limited to their classes once teachers are assigned
select tst.login('00000000-0000-0000-0000-000000000002'); -- principal assigns class 3 Arabic to themself
insert into public.class_subjects (class_number, subject_id, tutor_id)
values (3, (select id from public.subjects where code = 'ARB'), '00000000-0000-0000-0000-000000000002');
select tst.login('00000000-0000-0000-0000-000000000006'); -- tutor 1, not assigned to class 3
select tst.fails($$insert into public.attendance (student_id, date, status) values ('00000000-0000-0000-0000-000000000009', current_date - 3, 'present')$$,
                 'unassigned tutor cannot mark attendance once class has teachers');
select tst.ok((select count(*) >= 1 from public.attendance), 'unassigned tutor can still read attendance');
select tst.login('00000000-0000-0000-0000-000000000002');
insert into public.class_subjects (class_number, subject_id, tutor_id)
values (3, (select id from public.subjects where code = 'QRN'), '00000000-0000-0000-0000-000000000006');
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.succeeds($$insert into public.attendance (student_id, date, status) values ('00000000-0000-0000-0000-000000000009', current_date - 3, 'present')$$,
                    'assigned tutor marks attendance');

-- native push fan-out
select tst.login('00000000-0000-0000-0000-000000000008');
select tst.succeeds($$select public.register_push_token('ExponentPushToken[test-device-1]', 'android')$$, 'student registers device for push');
select tst.fails($$select public.register_push_token('not-a-token', 'android')$$, 'invalid push token rejected');
select tst.login('00000000-0000-0000-0000-000000000006');
insert into public.notifications (user_id, title, message) values ('00000000-0000-0000-0000-000000000008', 'Test push', 'Hello');
select tst.logout();
select tst.ok((select count(*) = 1 from public.message_outbox where channel = 'push' and to_address = 'ExponentPushToken[test-device-1]' and subject = 'Test push'),
              'notification fanned out to device push');

-- ---------------------------------------------------------------------------
-- 11c. Receipts, arrears (oldest month first), notifications, dictionary
-- ---------------------------------------------------------------------------
select tst.logout();
update public.student_details set guardian_phone = '0779998888' where profile_id = '00000000-0000-0000-0000-000000000009';
insert into public.student_details (profile_id, guardian_phone) values ('00000000-0000-0000-0000-000000000009', '0779998888')
  on conflict (profile_id) do update set guardian_phone = excluded.guardian_phone;
create table if not exists tst.r (k text primary key, v jsonb);
grant all on tst.r to authenticated, anon;
select tst.login('00000000-0000-0000-0000-000000000003'); -- treasurer
select tst.ok((select (public.student_arrears('00000000-0000-0000-0000-000000000009') ->> 'total')::numeric = 2500), 'student arrears = 2 open months (2,500)');
select tst.fails($$select public.receive_student_payment('00000000-0000-0000-0000-000000000009', 9999, 'cash')$$, 'payment above total arrears rejected');
insert into tst.r values ('rcpt', public.receive_student_payment('00000000-0000-0000-0000-000000000009', 1500, 'cash', null, 'Counter payment', now(), null, 'Mother'));
select tst.ok((select jsonb_array_length(v -> 'allocations') = 2 from tst.r where k = 'rcpt'), 'one receipt split over two months');
select tst.ok((select (v -> 'allocations' -> 0 ->> 'month') = '2026-11' and (v -> 'allocations' -> 0 ->> 'balance_after')::numeric = 0 from tst.r where k = 'rcpt'),
              'oldest month (Nov) settled first');
select tst.ok((select (v -> 'allocations' -> 1 ->> 'balance_after')::numeric = 1000 from tst.r where k = 'rcpt'), 'Dec balance 1,000 carried as arrears');
select tst.ok((select (v ->> 'arrears_after')::numeric = 1000 from tst.r where k = 'rcpt'), 'receipt snapshots total arrears');
select tst.ok((select count(*) = 1 from public.fee_receipts where receipt_no = (select v ->> 'receipt_no' from tst.r where k = 'rcpt')), 'single receipt number');
select tst.login('00000000-0000-0000-0000-000000000011'); -- parent of S2
select tst.ok((select count(*) >= 1 from public.notifications where data ->> 'type' = 'fee_receipt' and message like '%Student Two%' and message like '%November 2026%' and message like '%arrears%'),
              'parent notified with student name, month and arrears');
select tst.logout();
select tst.ok((select count(*) >= 1 from public.message_outbox where channel = 'email' and metadata ->> 'attach_receipt' = 'true'), 'e-mail queued with receipt PDF flag');
select tst.ok((select count(*) = 1 from public.message_outbox where channel = 'sms' and to_address = '0779998888' and body like '%Student Two%'),
              'guardian phone SMS when parent account has no phone');
select tst.as_anon();
select tst.ok((select (public.fee_receipt_by_token((select v ->> 'public_token' from tst.r where k = 'rcpt')) ->> 'receipt_no') is not null), 'receipt opens by secret link');
select tst.ok((select public.fee_receipt_by_token('short') is null), 'invalid receipt token returns nothing');
select tst.ok((select count(*) = 0 from public.fee_receipts), 'anon cannot list receipts');
select tst.login('00000000-0000-0000-0000-000000000003');
insert into tst.r values ('idem1', public.receive_student_payment('00000000-0000-0000-0000-000000000009', 100, 'cash', null, null, now(), null, null, 'counter-req-42'));
insert into tst.r values ('idem2', public.receive_student_payment('00000000-0000-0000-0000-000000000009', 100, 'cash', null, null, now(), null, null, 'counter-req-42'));
select tst.ok((select (a.v ->> 'receipt_no') = (b.v ->> 'receipt_no') and (b.v ->> 'duplicate')::boolean
               from tst.r a, tst.r b where a.k = 'idem1' and b.k = 'idem2'), 'retried payment returns the same receipt (no double charge)');
select tst.ok((select (v ->> 'payer_name') = 'Mother' from tst.r where k = 'rcpt'), 'receipt JSON includes payer name');
select tst.login('00000000-0000-0000-0000-000000000004');
select tst.succeeds($$select public.reverse_fee_receipt((select (v ->> 'id')::uuid from tst.r where k = 'idem1'), 'test cleanup')$$, 'reverse idempotency test receipt');
select tst.login('00000000-0000-0000-0000-000000000004');
select tst.succeeds($$select public.reverse_fee_receipt((select (v ->> 'id')::uuid from tst.r where k = 'rcpt'), 'Wrong student')$$, 'accountant reverses whole receipt');
select tst.ok((select status = 'reversed' from public.fee_receipts where id = (select (v ->> 'id')::uuid from tst.r where k = 'rcpt')), 'receipt marked reversed');
select tst.ok((select (public.student_arrears('00000000-0000-0000-0000-000000000009') ->> 'total')::numeric = 2500), 'arrears restored after reversal');

-- dictionary
select tst.as_anon();
select tst.ok((select public.arabic_normalize('أَكْتُبُ') = 'اكتب'), 'Arabic normalisation strips tashkeel, unifies alef');
select tst.ok((select (public.lookup_arabic_word('وَالْكِتَابِ') -> 'results' -> 0 ->> 'tamil') like '%நூல்%'), 'clitic+article stripped: والكتاب → كتاب');
select tst.ok((select (public.lookup_arabic_word('بالمدرسة') -> 'results' -> 0 ->> 'english') = 'school'), 'بالمدرسة → مدرسة');
select tst.ok((select (public.lookup_arabic_word('الصلاة') -> 'results' -> 0 ->> 'match') in ('exact', 'stem')), 'الصلاة found');
select tst.login('00000000-0000-0000-0000-000000000012'); -- librarian
select tst.succeeds($$insert into public.dictionary_entries (arabic, tamil, english, root, part_of_speech, verified) values ('مُحَدِّث', 'ஹதீஸ் கலை அறிஞர்', 'hadith scholar', 'حدث', 'noun', true)$$, 'librarian adds verified entry');
select tst.fails($$insert into public.dictionary_entries (arabic, tamil, source) values ('تجربة', 'சோதனை', 'ai')$$, 'clients cannot forge AI entries');
select tst.login('00000000-0000-0000-0000-000000000008');
select tst.fails($$insert into public.dictionary_entries (arabic, tamil) values ('x', 'y')$$, 'students cannot edit dictionary');
select tst.logout();
select tst.ok((select setconfig::text like '%statement_timeout=8s%' from pg_db_role_setting where setrole = 'authenticated'::regrole), 'authenticated statement_timeout 8s');

select tst.as_service();
select tst.ok((select count(*) > 0 from public.claim_outbox_batch(500)), 'worker claims pending outbox rows');
select tst.ok((select count(*) = 0 from public.claim_outbox_batch(500)), 'claimed rows are not handed to a second worker');
select tst.login('00000000-0000-0000-0000-000000000001');
select tst.fails($$select * from public.claim_outbox_batch(5)$$, 'end users cannot claim the outbox');

-- ---------------------------------------------------------------------------
-- 11d. Governance: duties per year, petty cash, mashoora tasks, admissions DOB
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000002'); -- principal
select tst.succeeds($$insert into public.mashoora_meetings (id, title, meeting_type, meeting_date) values ('f0000000-0000-0000-0000-000000000001', 'Annual mashoora 2026', 'annual', '2026-01-05')$$,
                    'principal records annual mashoora');
select tst.succeeds($$select public.assign_duty((select id from public.duty_roles where code = 'FOOD'), '00000000-0000-0000-0000-000000000006', '2026-01-06', 'f0000000-0000-0000-0000-000000000001')$$,
                    'mashoora assigns FOOD duty to tutor 1');
select tst.ok((select count(*) = 1 from public.petty_cash_funds f join public.duty_roles r on r.id = f.duty_role_id where r.code = 'FOOD'), 'petty cash fund opened for the duty');
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.fails($$select public.assign_duty((select id from public.duty_roles where code = 'CLEANING'), auth.uid())$$, 'lecturer cannot assign duties');
select tst.fails($$insert into public.duty_assignments (duty_role_id, assignee_id) values ((select id from public.duty_roles where code = 'CLEANING'), auth.uid())$$, 'duty assignments only via RPC');
select tst.ok((select public.has_duty('FOOD')), 'tutor 1 holds FOOD duty');

select tst.login('00000000-0000-0000-0000-000000000003'); -- treasurer tops up
select tst.succeeds($$select public.petty_cash_topup((select f.id from public.petty_cash_funds f join public.duty_roles r on r.id = f.duty_role_id where r.code = 'FOOD'), 8000, '1000', 'January float')$$,
                    'treasurer tops up FOOD petty cash');
select tst.fails($$select public.petty_cash_topup((select f.id from public.petty_cash_funds f join public.duty_roles r on r.id = f.duty_role_id where r.code = 'FOOD'), 5000, '1000')$$,
                 'top-up above fund limit rejected');
select tst.login('00000000-0000-0000-0000-000000000006'); -- holder spends
select tst.succeeds($$select public.petty_cash_spend((select f.id from public.petty_cash_funds f join public.duty_roles r on r.id = f.duty_role_id where r.code = 'FOOD'), 3500,
  (select id from public.accounts where code = '5400'), 'Rice and vegetables', 'Kalpitiya market')$$, 'duty holder records petty cash spend');
select tst.fails($$select public.petty_cash_spend((select f.id from public.petty_cash_funds f join public.duty_roles r on r.id = f.duty_role_id where r.code = 'FOOD'), 99999,
  (select id from public.accounts where code = '5400'), 'Too much')$$, 'spend above available petty cash rejected');
select tst.login('00000000-0000-0000-0000-000000000009');
select tst.fails($$select public.petty_cash_spend((select f.id from public.petty_cash_funds f join public.duty_roles r on r.id = f.duty_role_id where r.code = 'FOOD'), 10,
  (select id from public.accounts where code = '5400'), 'x')$$, 'non-holder cannot spend petty cash');
select tst.login('00000000-0000-0000-0000-000000000004'); -- accountant approves
select tst.succeeds($$select public.review_petty_cash((select id from public.petty_cash_entries where entry_type = 'expense' and status = 'submitted' limit 1), true)$$, 'accountant approves spend');
select tst.ok((select (public.petty_cash_balance(f.id) ->> 'posted_balance')::numeric = 4500
               from public.petty_cash_funds f join public.duty_roles r on r.id = f.duty_role_id where r.code = 'FOOD'), 'petty cash balance 8,000 - 3,500 = 4,500');

select tst.login('00000000-0000-0000-0000-000000000009');
select tst.ok((select public.petty_cash_balance(f.id) is null from public.petty_cash_funds f limit 1) is not false, 'students cannot read petty cash balances');
-- year end: duty moves to the principal, history keeps tutor 1's spending
select tst.login('00000000-0000-0000-0000-000000000002');
select tst.succeeds($$select public.assign_duty((select id from public.duty_roles where code = 'FOOD'), '00000000-0000-0000-0000-000000000002', '2027-01-04')$$, 'next year duty handed over');
insert into tst.r values ('hist', public.duty_history((select id from public.duty_roles where code = 'FOOD')));
select tst.ok((select jsonb_array_length(v -> 'assignments') = 2 from tst.r where k = 'hist'), 'duty history keeps both holders');
select tst.ok((select (a ->> 'petty_spent')::numeric = 3500 and a ->> 'status' = 'ended' and a ->> 'meeting' = 'Annual mashoora 2026'
               from tst.r, jsonb_array_elements(v -> 'assignments') a where k = 'hist' and a ->> 'assignee_id' = '00000000-0000-0000-0000-000000000006'),
              'previous holder''s petty cash spending and mashoora decision preserved');
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.ok((select not public.has_duty('FOOD')), 'old holder lost the duty');

-- task board
select tst.login('00000000-0000-0000-0000-000000000002');
select tst.ok((select public.create_meeting_tasks('f0000000-0000-0000-0000-000000000001',
  '[{"title":"Fix hall lights","assignee_id":"00000000-0000-0000-0000-000000000006","priority":"high","due_date":"2026-01-12"}]') = 1), 'mashoora creates weekly task');
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.succeeds($$update public.tasks set status = 'in_progress' where title = 'Fix hall lights'$$, 'assignee moves card to in progress');
select tst.fails($$update public.tasks set status = 'done' where title = 'Fix hall lights'$$, 'assignee cannot self-close a task');
select tst.fails($$update public.tasks set title = 'Something else' where title = 'Fix hall lights'$$, 'assignee cannot rewrite task');
select tst.succeeds($$update public.tasks set status = 'review' where title = 'Fix hall lights'$$, 'assignee sends task to review');
select tst.fails($$insert into public.tasks (title, assignee_id) values ('x', '00000000-0000-0000-0000-000000000002')$$, 'lecturer cannot assign tasks to others');
select tst.succeeds($$insert into public.tasks (title, assignee_id) values ('My own note', auth.uid())$$, 'lecturer adds own task');
select tst.login('00000000-0000-0000-0000-000000000002');
select tst.ok((select count(*) >= 1 from public.notifications where title = 'Task ready for review'), 'assigner notified for review');
select tst.succeeds($$update public.tasks set status = 'done' where title = 'Fix hall lights'$$, 'principal marks task done');
select tst.ok((select completed_at is not null from public.tasks where title = 'Fix hall lights'), 'completion time recorded');
select tst.ok((select count(*) >= 4 from public.task_events where task_id = (select id from public.tasks where title = 'Fix hall lights')), 'task history recorded');

-- admissions: date of birth → age, limits, guest applications into CRM
select tst.as_anon();
select tst.ok((select (public.submit_public_admission('Yusuf Rahman', (current_date - interval '12 years 2 months')::date, 'Rahman Ali', '077 123 4568', 'Kalpitiya', 'quran') ->> 'age')::int = 12),
              'guest application: age computed from DOB');
select tst.fails($$select public.submit_public_admission('Yusuf Rahman', (current_date - interval '12 years')::date, 'Rahman Ali', '0771234568', 'Kalpitiya', 'quran')$$, 'duplicate guest application blocked');
select tst.fails($$select public.submit_public_admission('Tiny Tot', (current_date - interval '2 years')::date, 'Parent', '0771112223', 'x', 'quran')$$, 'too young rejected');
select tst.fails($$select public.submit_public_admission('Future Kid', (current_date + 10)::date, 'Parent', '0771112224', 'x', 'quran')$$, 'future DOB rejected');
select tst.fails($$select public.submit_public_admission('Bad Phone', (current_date - interval '10 years')::date, 'Parent', '12345', 'x', 'quran')$$, 'invalid phone rejected');
select tst.login('00000000-0000-0000-0000-000000000002');
select tst.ok((select count(*) = 1 from public.admissions where student_name = 'Yusuf Rahman' and pipeline_stage = 'submitted' and source = 'website'), 'guest application in CRM pipeline');
select tst.ok((select count(*) >= 1 from public.notifications where title = 'New admission application'), 'admissions staff notified');

-- super admin acts inside another institution
select tst.login('00000000-0000-0000-0000-000000000099');
select public.set_acting_org('0b000000-0000-0000-0000-000000000000');
select tst.ok((select public.current_org_id() = '0b000000-0000-0000-0000-000000000000'), 'super admin acts as another institution');
select tst.ok((select count(*) >= 10 from public.duty_roles), 'super admin manages that institution''s duties');
select public.set_acting_org(null);
select tst.login('00000000-0000-0000-0000-000000000001');
select tst.fails($$select public.set_acting_org('0b000000-0000-0000-0000-000000000000')$$, 'org admin cannot switch institutions');
select tst.fails($$update public.profiles set acting_org_id = '0b000000-0000-0000-0000-000000000000' where id = auth.uid()$$, 'acting org only via RPC');

-- ---------------------------------------------------------------------------
-- 11e. Finance operations, activities, analytics (0025)
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000004'); -- accountant
select tst.ok((select count(*) >= 1 from public.notifications where title = 'Online payment received' and data ->> 'audience' = 'finance'),
              'finance staff notified of online (PayHere) payment');
select tst.login('00000000-0000-0000-0000-000000000003'); -- treasurer
select tst.ok((select (public.send_fee_reminder('00000000-0000-0000-0000-000000000009', 'Thank you') ->> 'ok')::boolean), 'treasurer sends fee reminder from phone');
select tst.fails($$select public.send_fee_reminder('00000000-0000-0000-0000-000000000009')$$, 'second reminder within 20 hours blocked');
select tst.ok((select (public.send_overdue_reminders(0) ->> 'sent') is not null), 'bulk overdue reminders run');
select tst.ok((select count(*) >= 1 from public.student_message_log('00000000-0000-0000-0000-000000000009')), 'student message log lists SMS/e-mail/push');
select tst.ok((select (public.resend_receipt((select id from public.fee_receipts where student_id = '00000000-0000-0000-0000-000000000009' limit 1)) ->> 'ok')::boolean),
              'receipt copy re-sent to family');
select tst.ok((select public.finance_today() ? 'collected' and public.finance_today() ? 'latest'), 'today''s collection summary');
select tst.login('00000000-0000-0000-0000-000000000009');
select tst.fails($$select public.send_fee_reminder('00000000-0000-0000-0000-000000000009')$$, 'students cannot send reminders');
select tst.fails($$select * from public.student_message_log('00000000-0000-0000-0000-000000000009')$$, 'students cannot read the message log');

-- activities with several responsible lecturers
select tst.login('00000000-0000-0000-0000-000000000002'); -- principal
insert into public.activities (id, title, category, starts_at, budget)
values ('a1000000-0000-0000-0000-000000000001', 'Annual Quran competition', 'event', now() + interval '10 days', 25000);
select tst.ok((select public.assign_activity_staff('a1000000-0000-0000-0000-000000000001',
  '[{"profile_id":"00000000-0000-0000-0000-000000000006","role":"lead","responsibilities":"Judging panel"},
    {"profile_id":"00000000-0000-0000-0000-000000000005","role":"helper","responsibilities":"Registration desk"}]') = 2),
  'two lecturers assigned to one activity');
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.ok((select jsonb_array_length(public.my_responsibilities() -> 'activities') = 1
               and (public.my_responsibilities() -> 'activities' -> 0 ->> 'role') = 'lead'
               and jsonb_array_length(public.my_responsibilities() -> 'activities' -> 0 -> 'team') = 2), 'assignee sees activity, role and team');
select tst.ok((select count(*) >= 1 from public.notifications where title = 'New responsibility'), 'assignee notified (push)');
select tst.fails($$select public.respond_activity('a1000000-0000-0000-0000-000000000001', 'declined')$$, 'declining needs a reason');
select tst.succeeds($$select public.respond_activity('a1000000-0000-0000-0000-000000000001', 'accepted')$$, 'assignee accepts');
select tst.fails($$select public.assign_activity_staff('a1000000-0000-0000-0000-000000000001', '[]')$$, 'lecturer cannot assign activity staff');
select tst.login('00000000-0000-0000-0000-000000000003');
select tst.fails($$select public.respond_activity('a1000000-0000-0000-0000-000000000001', 'accepted')$$, 'non-assignee cannot respond');

-- analytics: totals must agree with the ledger
select tst.login('00000000-0000-0000-0000-000000000004');
insert into tst.r values ('fa', public.finance_analytics(12));
select tst.ok((select jsonb_array_length(v -> 'months') = 12 from tst.r where k = 'fa'), '12-month finance trend');
select tst.ok((select (v -> 'aging' ->> 'total')::numeric = (select sum(total_due - paid_amount) from public.student_fees
               where status in ('unpaid', 'partial') and cancelled_at is null and org_id = public.current_org_id())
               and (v -> 'aging' ->> 'total')::numeric = (v -> 'aging' ->> 'not_due')::numeric + (v -> 'aging' ->> 'd0_30')::numeric
                  + (v -> 'aging' ->> 'd31_60')::numeric + (v -> 'aging' ->> 'd61_90')::numeric + (v -> 'aging' ->> 'd90_plus')::numeric
               from tst.r where k = 'fa'), 'arrears ageing buckets add up to total outstanding');
select tst.ok((select (select sum((m ->> 'cash_received')::numeric) from jsonb_array_elements(v -> 'months') m)
               = (select coalesce(sum(amount), 0) from public.fee_payments where status = 'posted' and org_id = public.current_org_id()
                  and (paid_at at time zone 'Asia/Colombo') >= date_trunc('month', public.org_today()) - interval '11 months')
               from tst.r where k = 'fa'), 'monthly cash received sums to the payment ledger');
select tst.login('00000000-0000-0000-0000-000000000002');
select tst.ok((select public.academic_analytics() ? 'attendance_by_month' and public.academic_analytics() ? 'admissions_funnel'), 'academic analytics');
select tst.login('00000000-0000-0000-0000-000000000009');
select tst.fails($$select public.finance_analytics()$$, 'students cannot read finance analytics');

-- outbox retry limit and scholarship invoices survive clean-up
select tst.logout();
insert into public.message_outbox (channel, to_address, body, status, attempts) values ('sms', '0770000001', 'retry test', 'pending', 5);
select tst.as_service();
select tst.ok((select count(*) = 0 from public.claim_outbox_batch(500) where to_address = '0770000001'), 'messages stop retrying after 5 attempts');
select tst.login('00000000-0000-0000-0000-000000000004');
insert into public.student_fee_concessions (student_id, kind, value, reason) values ('00000000-0000-0000-0000-000000000008', 'percent', 100, 'Full scholarship');
select tst.login('00000000-0000-0000-0000-000000000003');
select public.generate_monthly_invoices('2027-05');
select tst.ok((select count(*) = 1 from public.student_fees where student_id = '00000000-0000-0000-0000-000000000008' and month = '2027-05' and total_due = 0),
              '100% scholarship invoice kept (ledger lines exist)');

-- ---------------------------------------------------------------------------
-- 12. Global ledger integrity
-- ---------------------------------------------------------------------------
select tst.logout();
select tst.ok((select bool_and(d = c) from (select e.id, sum(l.debit) d, sum(l.credit) c from public.journal_entries e
               join public.journal_lines l on l.entry_id = e.id where e.status = 'posted' group by e.id) x), 'every posted entry is balanced');
select tst.ok((select sum(debit) = sum(credit) from public.journal_lines), 'ledger debits = credits');
select tst.ok((select bool_and(f.total_due = coalesce((select sum(amount) from public.fee_invoice_lines l where l.fee_id = f.id), 0))
               from public.student_fees f), 'invoice totals equal their lines');
select tst.ok((select bool_and(f.paid_amount = coalesce((select sum(amount) from public.fee_payments p where p.fee_id = f.id and p.status = 'posted'), 0))
               from public.student_fees f), 'invoice paid amounts equal posted receipts');
select tst.ok((select count(*) > 0 from public.audit_logs where table_name = 'fee_payments'), 'audit log captures financial changes');

-- ---------------------------------------------------------------------------
-- 13. Two-factor authentication (0026)
-- ---------------------------------------------------------------------------
create or replace function tst.login_aal(p uuid, p_aal text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', p::text, false);
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p, 'aal', p_aal)::text, false);
  execute 'set role authenticated';
end $$;
grant execute on function tst.login_aal(uuid, text) to authenticated;

-- Baseline: no factor, requirement off -> password session keeps working.
select tst.login('00000000-0000-0000-0000-000000000001');
select tst.ok(public.is_admin(), 'mfa: admin without factor keeps access at aal1');
select tst.ok((public.my_mfa_status() ->> 'ok')::boolean, 'mfa: status ok without factor');

-- Admin and treasurer enrol a verified factor.
select tst.logout();
insert into auth.mfa_factors (user_id, status) values
  ('00000000-0000-0000-0000-000000000001', 'verified'),
  ('00000000-0000-0000-0000-000000000003', 'verified'),
  ('00000000-0000-0000-0000-000000000006', 'unverified');

select tst.login('00000000-0000-0000-0000-000000000001');
select tst.ok(not public.is_admin(), 'mfa: enrolled admin at aal1 is not admin');
select tst.ok((select count(*) = 0 from public.student_fees), 'mfa: enrolled admin at aal1 reads no fees');
select tst.ok((select count(*) = 1 from public.profiles), 'mfa: enrolled admin at aal1 sees only own profile');
update public.organizations set name_en = 'mfa-hijack' where id = public.default_org_id();
select tst.logout();
select tst.ok((select name_en <> 'mfa-hijack' from public.organizations where id = public.default_org_id()),
              'mfa: enrolled admin at aal1 cannot write org');

select tst.login('00000000-0000-0000-0000-000000000003');
select tst.fails($$select public.generate_monthly_invoices('2027-09')$$, 'mfa: enrolled treasurer at aal1 cannot run billing RPC');

select tst.login_aal('00000000-0000-0000-0000-000000000003', 'aal2');
select tst.succeeds($$select public.generate_monthly_invoices('2027-09')$$, 'mfa: treasurer at aal2 runs billing RPC');

select tst.login_aal('00000000-0000-0000-0000-000000000001', 'aal2');
select tst.ok(public.is_admin(), 'mfa: admin at aal2 is admin');
select tst.ok((select count(*) > 1 from public.profiles), 'mfa: admin at aal2 sees org profiles');

-- An unverified factor does not trigger the gate.
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.ok(public.is_tutor(), 'mfa: unverified factor does not lock tutor out');

-- Requiring 2FA for staff needs an aal2 session.
select tst.logout();
delete from auth.mfa_factors where user_id = '00000000-0000-0000-0000-000000000001';
select tst.login('00000000-0000-0000-0000-000000000001');
select tst.fails($$update public.organizations set require_mfa_for_staff = true where id = public.default_org_id()$$,
                 'mfa: cannot require 2FA from an aal1 session');
select tst.login_aal('00000000-0000-0000-0000-000000000001', 'aal2');
select tst.succeeds($$update public.organizations set require_mfa_for_staff = true where id = public.default_org_id()$$,
                    'mfa: admin at aal2 can require 2FA for staff');

-- With the requirement on: privileged staff without 2FA are locked out, others unaffected.
select tst.login('00000000-0000-0000-0000-000000000004');
select tst.ok((public.my_mfa_status() ->> 'required')::boolean, 'mfa: accountant is required to use 2FA');
select tst.ok(not public.is_accountant(), 'mfa: accountant without 2FA loses finance role');
select tst.ok((select count(*) = 0 from public.journal_entries), 'mfa: accountant without 2FA reads no journals');
select tst.ok((select count(*) = 1 from public.profiles where id = auth.uid()), 'mfa: locked-out user can still read own profile');
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.ok(public.is_tutor(), 'mfa: ordinary tutor unaffected by staff requirement');
select tst.login('00000000-0000-0000-0000-000000000008');
select tst.ok((select count(*) >= 1 from public.attendance), 'mfa: student unaffected by staff requirement');
select tst.login('00000000-0000-0000-0000-000000000013');
select tst.ok(public.is_admin(), 'mfa: other org admin unaffected by this org requirement');

-- Clean up so later sections (if any) run with the default policy.
select tst.logout();
update public.organizations set require_mfa_for_staff = false;
delete from auth.mfa_factors;

-- ---------------------------------------------------------------------------
-- 14. Bulk import + reports (0027)
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000008');
select tst.fails($$select public.import_students('[]'::jsonb, false)$$, 'import: student cannot import students');
select tst.fails($$select public.import_staff('[]'::jsonb, false)$$, 'import: student cannot import staff');

select tst.login('00000000-0000-0000-0000-000000000001');
create temp table imp as select public.import_students($j$[
  {"index_number":"T-N1","full_name":"New Student","class_number":"2","date_of_birth":"2014-03-05","gender":"M","guardian_name":"Abdullah","phone":"0770000001"},
  {"index_number":"T-S1","full_name":"Student One Renamed","class_number":3,"guardian_name":"Updated Guardian"},
  {"index_number":"T-N2","full_name":"Bad Class","class_number":"9"},
  {"index_number":"T-N1","full_name":"Duplicate","class_number":1},
  {"index_number":"T-N3","full_name":"Bad Date","class_number":1,"date_of_birth":"05/03/2014"},
  {"index_number":"OC-S1","full_name":"Other org","class_number":1}
]$j$::jsonb, true) as r;
select tst.ok((select (r ->> 'errors')::int = 4 and not (r ->> 'committed')::boolean from imp), 'import: invalid rows reported, nothing committed',
              (select r::text from imp));
select tst.ok(not exists (select 1 from public.valid_index_numbers where index_number = 'T-N1'), 'import: all-or-nothing when any row is invalid');
select tst.ok((select r -> 'rows' -> 1 ->> 'action' = 'update' and r -> 'rows' -> 0 ->> 'action' = 'create' from imp), 'import: create vs update detected');
drop table imp;

create temp table imp as select public.import_students($j$[
  {"index_number":"T-N1","full_name":"New Student","class_number":"2","date_of_birth":"2014-03-05","gender":"M","guardian_name":"Abdullah","phone":"0770000001"},
  {"index_number":"T-S1","full_name":"Student One","class_number":3,"guardian_name":"Updated Guardian"}
]$j$::jsonb, true) as r;
select tst.ok((select (r ->> 'committed')::boolean and (r ->> 'created')::int = 1 and (r ->> 'updated')::int = 1 from imp), 'import: valid file commits',
              (select r::text from imp));
drop table imp;
select tst.ok((select class_number = 2 and details ->> 'guardian_name' = 'Abdullah' from public.valid_index_numbers where index_number = 'T-N1'),
              'import: new student pre-seeded with details');
select tst.ok((select guardian_name = 'Updated Guardian' from public.student_details where profile_id = '00000000-0000-0000-0000-000000000008'),
              'import: existing student details updated');

-- The student registers with the imported index number: details are applied.
select tst.logout();
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000030', 'n1@t.lk', '{"account_type":"student","index_number":"T-N1","full_name":"New Student"}');
select tst.ok((select d.date_of_birth = '2014-03-05' and d.gender = 'male' and d.guardian_name = 'Abdullah' and p.phone = '0770000001'
               from public.student_details d join public.profiles p on p.id = d.profile_id
               where d.profile_id = '00000000-0000-0000-0000-000000000030'),
              'import: details applied when the student signs up');

-- Staff import by HR.
select tst.login('00000000-0000-0000-0000-000000000005');
create temp table imp as select public.import_staff($j$[
  {"email":"New.Teacher@t.lk","full_name":"New Teacher","account_type":"tutor","department":"Hifz","job_title":"Ustadh","employee_no":"E-100","employment_start":"2026-01-10"},
  {"email":"tutor1@t.lk","full_name":"Tutor One","department":"Arabic","staff_role":"treasurer"},
  {"email":"bad","full_name":"x","account_type":"guest"}
]$j$::jsonb, false) as r;
select tst.ok((select (r ->> 'errors')::int = 1 and r -> 'rows' -> 1 -> 'warnings' ->> 0 like 'role not changed%' from imp),
              'import staff: dry run validates and warns on role change', (select r::text from imp));
drop table imp;
create temp table imp as select public.import_staff($j$[
  {"email":"New.Teacher@t.lk","full_name":"New Teacher","account_type":"tutor","department":"Hifz","job_title":"Ustadh","employee_no":"E-100","employment_start":"2026-01-10"},
  {"email":"tutor1@t.lk","full_name":"Tutor One","department":"Arabic","staff_role":"treasurer"}
]$j$::jsonb, true) as r;
select tst.ok((select (r ->> 'committed')::boolean from imp), 'import staff: commits', (select r::text from imp));
drop table imp;
select tst.logout();
select tst.ok((select department = 'Arabic' from public.staff_hr where profile_id = '00000000-0000-0000-0000-000000000006'),
              'import staff: existing staff HR record updated');
select tst.ok((select assigned_tutor_role = 'none' from public.profiles where id = '00000000-0000-0000-0000-000000000006'),
              'import staff: role of existing account unchanged');
select tst.ok((select account_type = 'tutor' and details ->> 'department' = 'Hifz' from public.org_invitations where lower(email) = 'new.teacher@t.lk'),
              'import staff: invitation created for new staff');
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000031', 'new.teacher@t.lk', '{"account_type":"guest","full_name":"New Teacher"}');
update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-000000000031';
select tst.ok((select h.department = 'Hifz' and h.employee_no = 'E-100' and p.account_type = 'tutor' and p.is_approved
               from public.staff_hr h join public.profiles p on p.id = h.profile_id
               where h.profile_id = '00000000-0000-0000-0000-000000000031'),
              'import staff: HR details applied on sign-up');

-- Exam marks import (security invoker: RLS on student_results applies).
insert into public.subjects (id, org_id, code, name_en) values
  ('0c000000-0000-0000-0000-000000000001', public.default_org_id(), 'QUR', 'Quran');
insert into public.exams (id, org_id, name, class_number, status) values
  ('0d000000-0000-0000-0000-000000000001', public.default_org_id(), 'Term 1 Test', 3, 'marking');
insert into public.exam_subjects (org_id, exam_id, subject_id, max_marks) values
  (public.default_org_id(), '0d000000-0000-0000-0000-000000000001', '0c000000-0000-0000-0000-000000000001', 50);
select tst.login('00000000-0000-0000-0000-000000000001');
create temp table imp as select public.import_exam_marks('0d000000-0000-0000-0000-000000000001', $j$[
  {"index_number":"T-S1","subject_code":"qur","marks":"42"},
  {"index_number":"T-S2","subject_code":"QUR","marks":60},
  {"index_number":"NOPE","subject_code":"XYZ","marks":"a"}
]$j$::jsonb, false) as r;
select tst.ok((select (r ->> 'errors')::int = 2 from imp), 'marks import: over-max, unknown student/subject rejected', (select r::text from imp));
drop table imp;
select tst.ok((select (public.import_exam_marks('0d000000-0000-0000-0000-000000000001',
               '[{"index_number":"T-S1","subject_code":"QUR","marks":42}]'::jsonb, true) ->> 'committed')::boolean),
              'marks import: commits');
select tst.ok((select marks_obtained = 42 and max_marks = 50 and grade <> '' from public.student_results
               where exam_id = '0d000000-0000-0000-0000-000000000001' and student_id = '00000000-0000-0000-0000-000000000008'),
              'marks import: result stored with computed grade');

-- Reports respect RLS / tenancy.
select tst.ok((select count(*) >= 3 from public.report_student_roster()), 'report: admin sees student roster');
select tst.ok((select count(*) = 1 from public.report_exam_results('0d000000-0000-0000-0000-000000000001')), 'report: exam results');
select tst.succeeds($$select * from public.report_fee_summary('2026-01', '2027-12')$$, 'report: fee summary runs');
select tst.succeeds($$select * from public.report_attendance_summary(current_date - 30, current_date)$$, 'report: attendance summary runs');
select tst.ok((select count(*) >= 5 from public.report_staff_directory()), 'report: staff directory');
select tst.login('00000000-0000-0000-0000-000000000013');
select tst.ok((select count(*) = 0 from public.report_student_roster() where index_number like 'T-%'), 'report: other org admin sees none of our students');
select tst.login('00000000-0000-0000-0000-000000000008');
select tst.ok((select count(*) = 0 from public.report_fee_summary('2026-01', '2027-12') where index_number <> 'T-S1'),
              'report: student sees only own fees');

-- ---------------------------------------------------------------------------
-- 15. Documents & exam papers (0031)
-- ---------------------------------------------------------------------------
select tst.logout();
update public.profiles set extra_roles = array['it_officer'] where id = '00000000-0000-0000-0000-000000000016'; -- warden doubles as IT officer
insert into public.subjects (id, org_id, code, name_en) values
  ('0c000000-0000-0000-0000-000000000002', public.default_org_id(), 'FQH', 'Fiqh');
insert into public.exam_subjects (org_id, exam_id, subject_id, max_marks) values
  (public.default_org_id(), '0d000000-0000-0000-0000-000000000001', '0c000000-0000-0000-0000-000000000002', 100);

-- Ordinary documents: owner, sharing, server-managed fields, versions.
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.succeeds($$insert into public.documents (id, title, kind, body_html) values
  ('0e000000-0000-0000-0000-000000000001', 'Letter to parents', 'letter', '<p>Assalamu alaikum</p>')$$, 'docs: tutor creates a letter');
select tst.ok((select ref_no like 'DUKH/%' and version = 1 from public.documents where id = '0e000000-0000-0000-0000-000000000001'), 'docs: reference number assigned');
-- The app inserts with RETURNING (PostgREST select=id); that must pass the read policy too (0037).
select tst.succeeds($$insert into public.documents (title, kind, body_html) values ('Returning check', 'notice', '<p>x</p>') returning id$$,
                    'docs: insert … returning works for the creator');
select tst.fails($$insert into public.documents (title, kind) values ('Sneaky paper', 'exam_paper')$$, 'docs: exam papers cannot be created directly');
update public.documents set body_html = '<p>Assalamu alaikum, dear parents</p>', owner_id = '00000000-0000-0000-0000-000000000001'
  where id = '0e000000-0000-0000-0000-000000000001';
select tst.ok((select version = 2 and owner_id = '00000000-0000-0000-0000-000000000006' from public.documents where id = '0e000000-0000-0000-0000-000000000001'),
              'docs: edit bumps version; owner cannot be changed');
select tst.ok((select count(*) = 1 from public.document_versions where document_id = '0e000000-0000-0000-0000-000000000001'), 'docs: previous version kept');
select tst.login('00000000-0000-0000-0000-000000000004');
select tst.ok((select count(*) = 0 from public.documents where id = '0e000000-0000-0000-0000-000000000001'), 'docs: unshared letter hidden from colleagues');
select tst.login('00000000-0000-0000-0000-000000000006');
update public.documents set share_roles = array['accountant'] where id = '0e000000-0000-0000-0000-000000000001';
select tst.login('00000000-0000-0000-0000-000000000004');
select tst.ok((select count(*) = 1 from public.documents where id = '0e000000-0000-0000-0000-000000000001'), 'docs: shared with a role becomes visible');
select tst.login('00000000-0000-0000-0000-000000000008');
select tst.ok((select count(*) = 0 from public.documents), 'docs: students see no staff documents');

-- Exam paper workflow.
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.fails($$select public.assign_exam_paper('0d000000-0000-0000-0000-000000000001', '0c000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000006')$$,
                 'paper: tutor cannot assign exam papers');
select tst.login('00000000-0000-0000-0000-000000000002'); -- principal = academic admin
create temp table paper as select public.assign_exam_paper('0d000000-0000-0000-0000-000000000001', '0c000000-0000-0000-0000-000000000002',
  '00000000-0000-0000-0000-000000000006', current_date + 7, 'Answer all questions', 120, 100) as id;
grant select on paper to authenticated;
select tst.ok((select status = 'assigned' from public.exam_papers where id = (select id from paper)), 'paper: assigned');
select tst.fails($$select public.assign_exam_paper('0d000000-0000-0000-0000-000000000001', '0c000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000006')$$,
                 'paper: only one paper per exam subject');

select tst.login('00000000-0000-0000-0000-000000000016'); -- IT officer
select tst.ok((select count(*) = 0 from public.exam_papers), 'paper: IT cannot see a paper before it is submitted');
select tst.login('00000000-0000-0000-0000-000000000004'); -- accountant
select tst.ok((select count(*) = 0 from public.documents where kind = 'exam_paper'), 'paper: other staff never see exam papers');

select tst.login('00000000-0000-0000-0000-000000000006'); -- examiner
update public.documents set body_html = body_html || '<p>Q1. Define wudu.</p>', share_roles = array['all_staff']
  where id = (select document_id from public.exam_papers where id = (select id from paper));
select tst.ok((select status = 'drafting' from public.exam_papers where id = (select id from paper)), 'paper: first save moves to drafting');
select tst.ok((select share_roles = '{}' from public.documents where id = (select document_id from public.exam_papers where id = (select id from paper))),
              'paper: exam papers cannot be shared');
select tst.succeeds($$select public.exam_paper_transition((select id from paper), 'submit')$$, 'paper: examiner submits');
update public.documents set body_html = '<p>changed after submit</p>'
  where id = (select document_id from public.exam_papers where id = (select id from paper));
select tst.ok((select body_html not like '%changed after submit%' from public.documents where id = (select document_id from public.exam_papers where id = (select id from paper))),
              'paper: examiner cannot edit after submitting');
select tst.fails($$select public.exam_paper_transition((select id from paper), 'approve')$$, 'paper: examiner cannot approve');

select tst.login('00000000-0000-0000-0000-000000000016'); -- IT officer
select tst.ok((select count(*) = 1 from public.exam_papers), 'paper: IT sees submitted paper');
select tst.succeeds($$select public.exam_paper_transition((select id from paper), 'start_review')$$, 'paper: IT starts review');
select tst.succeeds($$update public.documents set body_html = body_html || '<p>Formatted by IT</p>'
  where id = (select document_id from public.exam_papers where id = (select id from paper))$$, 'paper: IT formats during review');
select tst.fails($$select public.exam_paper_transition((select id from paper), 'return')$$, 'paper: returning requires a note');
select tst.fails($$select public.exam_paper_transition((select id from paper), 'approve')$$, 'paper: IT cannot approve');

select tst.login('00000000-0000-0000-0000-000000000002'); -- principal
select tst.ok((select public.exam_paper_transition((select id from paper), 'approve') = 'approved'), 'paper: principal approves');
select tst.ok((select locked and status = 'final' from public.documents where id = (select document_id from public.exam_papers where id = (select id from paper))),
              'paper: approval locks the document');
select tst.login('00000000-0000-0000-0000-000000000016');
update public.documents set body_html = '<p>tampered</p>' where id = (select document_id from public.exam_papers where id = (select id from paper));
select tst.ok((select body_html not like '%tampered%' from public.documents where id = (select document_id from public.exam_papers where id = (select id from paper))),
              'paper: locked paper cannot be edited by IT');
select tst.succeeds($$select public.open_document((select document_id from public.exam_papers where id = (select id from paper)), 'printed')$$, 'paper: IT opens for printing');
select tst.succeeds($$select public.exam_paper_transition((select id from paper), 'printed')$$, 'paper: printing recorded');
select tst.login('00000000-0000-0000-0000-000000000004');
select tst.fails($$select public.open_document((select document_id from public.exam_papers where id = (select id from paper)))$$, 'paper: open_document refuses other staff');
select tst.login('00000000-0000-0000-0000-000000000002');
select tst.ok((select count(*) >= 6 from public.exam_paper_events where paper_id = (select id from paper)), 'paper: full audit trail kept');
select tst.ok((select count(*) >= 1 from public.exam_paper_events where paper_id = (select id from paper) and action = 'printed'
               and actor_id = '00000000-0000-0000-0000-000000000016'), 'paper: who opened it for printing is logged');
select tst.succeeds($$select public.exam_paper_transition((select id from paper), 'release')$$, 'paper: released after the exam');
select tst.login('00000000-0000-0000-0000-000000000004');
select tst.ok((select count(*) = 1 from public.documents where kind = 'exam_paper'), 'paper: released paper readable by staff');
select tst.logout();
select tst.ok((select count(*) >= 1 from public.notifications where user_id = '00000000-0000-0000-0000-000000000006' and title = 'Exam paper assigned'),
              'paper: examiner was notified of the assignment');
drop table paper;

-- ---------------------------------------------------------------------------
-- 16. Cheques & daily reminders (0032)
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000003'); -- treasurer
create temp table fee as select id from public.student_fees
  where student_id = '00000000-0000-0000-0000-000000000009' and month = '2027-09';
grant select on fee to authenticated;
select tst.succeeds($$select public.record_fee_payment((select id from fee), 100, 'cheque', 'CHQ-555')$$, 'cheque: fee paid by cheque');
select tst.succeeds($$select public.record_fee_payment((select id from fee), 50, 'cheque', 'CHQ-555')$$, 'cheque: same cheque pays more');
select tst.ok((select count(*) = 1 and sum(amount) = 150 and max(cardinality(fee_payment_ids)) = 2 from public.cheques where cheque_no = 'CHQ-555'),
              'cheque: one register entry for the cheque');
update public.cheques set bank_name = 'BOC', branch = 'Kalpitiya', cheque_date = current_date + 10, status = 'cleared' where cheque_no = 'CHQ-555';
select tst.ok((select status = 'pending' and bank_name = 'BOC' from public.cheques where cheque_no = 'CHQ-555'),
              'cheque: details editable, status only via the workflow');
select tst.fails($$select public.update_cheque_status((select id from public.cheques where cheque_no = 'CHQ-555'), 'deposited')$$,
                 'cheque: post-dated cheque cannot be deposited early');
select tst.fails($$select public.update_cheque_status((select id from public.cheques where cheque_no = 'CHQ-555'), 'bounced')$$,
                 'cheque: bounce needs a reason');
update public.cheques set cheque_date = current_date where cheque_no = 'CHQ-555';
select tst.succeeds($$select public.update_cheque_status((select id from public.cheques where cheque_no = 'CHQ-555'), 'deposited')$$, 'cheque: deposited');
select tst.login('00000000-0000-0000-0000-000000000004'); -- accountant
select tst.ok((select (public.update_cheque_status((select id from public.cheques where cheque_no = 'CHQ-555'), 'bounced', null, 'Insufficient funds')
               ->> 'receipt_reversed')::boolean), 'cheque: bounce reverses the receipts');
select tst.ok((select count(*) = 2 from public.fee_payments where id = any ((select fee_payment_ids from public.cheques where cheque_no = 'CHQ-555')::uuid[])
               and status = 'reversed'), 'cheque: both linked receipts reversed');
select tst.ok((select count(*) = 2 from public.cheque_events where cheque_id = (select id from public.cheques where cheque_no = 'CHQ-555')),
              'cheque: status history kept');
select tst.fails($$select public.update_cheque_status((select id from public.cheques where cheque_no = 'CHQ-555'), 'cleared')$$,
                 'cheque: bounced cheque cannot be marked cleared');
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.ok((select count(*) = 0 from public.cheques), 'cheque: non-finance staff see no cheques');
select tst.fails($$select public.update_cheque_status((select id from public.cheques limit 1), 'cancelled', null, 'x')$$, 'cheque: non-finance cannot change status');
drop table fee;

-- Issued, maturing cheque + tasks for reminders.
select tst.login('00000000-0000-0000-0000-000000000003');
select tst.succeeds($$insert into public.cheques (direction, cheque_no, bank_name, amount, cheque_date, party_name, purpose)
  values ('issued', '000123', 'BOC', 25000, current_date + 1, 'Book supplier', 'Library books')$$, 'cheque: treasurer records issued cheque');
select tst.logout();
insert into public.tasks (org_id, title, assignee_id, due_date, created_by) values
  (public.default_org_id(), 'Prepare exam hall', '00000000-0000-0000-0000-000000000006', public.org_today() + 1, '00000000-0000-0000-0000-000000000002'),
  (public.default_org_id(), 'Submit attendance', '00000000-0000-0000-0000-000000000006', public.org_today() - 2, '00000000-0000-0000-0000-000000000002');
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.fails($$select public.run_daily_reminders()$$, 'reminders: tutor cannot run the job');
select tst.as_service();
create temp table rem as select public.run_daily_reminders() as r;
select tst.ok((select (r ->> 'tasks_due')::int >= 1 and (r ->> 'tasks_overdue')::int >= 1 and (r ->> 'cheques')::int >= 1 from rem),
              'reminders: due, overdue and cheque reminders sent', (select r::text from rem));
select tst.ok((select (public.run_daily_reminders() ->> 'tasks_due')::int = 0), 'reminders: not repeated the same day');
drop table rem;
select tst.logout();
select tst.ok((select count(*) >= 1 from public.notifications where user_id = '00000000-0000-0000-0000-000000000006' and title = 'Task due tomorrow'),
              'reminders: assignee notified of task due tomorrow');
select tst.ok((select count(*) >= 1 from public.notifications where user_id = '00000000-0000-0000-0000-000000000002' and title = 'Task overdue'),
              'reminders: creator notified of overdue task');
select tst.ok((select count(*) >= 1 from public.notifications where user_id = '00000000-0000-0000-0000-000000000003' and title = 'Issued cheque maturing'),
              'reminders: treasurer warned about maturing issued cheque');

-- ---------------------------------------------------------------------------
-- 17. Library compatibility + class tutors (0035)
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000012'); -- librarian
select tst.succeeds($$insert into public.books (shamela_id, title_ar, author, categories, cover_url, drive_preview_url, language)
  values (880001, 'كتاب التجربة', 'الإمام النووي', array['حديث'], 'covers/x.jpg', 'https://drive.google.com/file/d/x/preview', 'ar')$$,
  'library: librarian saves a book with author/categories/cover');
select tst.as_anon();
select tst.ok((select count(*) = 1 and bool_and(author = 'الإمام النووي' and 'حديث' = any (categories) and cover_url = 'covers/x.jpg')
               from public.search_books('', null, 'حديث', null, 10, 0) where title_ar = 'كتاب التجربة'),
              'library: search filters by category name and returns author/cover');
select tst.ok((select count(*) >= 1 from public.search_books('', null, null, 'النووي', 10, 0)), 'library: search filters by author name');
select tst.ok((select count(*) = 0 from public.search_books('', null, 'no-such-category', null, 10, 0)), 'library: unknown category returns nothing');

select tst.login('00000000-0000-0000-0000-000000000008'); -- student, class 3
select tst.ok((select count(*) >= 1 from public.my_class_tutors()), 'class tutors: student sees their class tutors');
select tst.login('00000000-0000-0000-0000-000000000010'); -- parent of student 8
select tst.ok((select count(*) >= 1 from public.my_class_tutors('00000000-0000-0000-0000-000000000008')), 'class tutors: linked parent sees child''s tutors');
select tst.login('00000000-0000-0000-0000-000000000011'); -- unlinked parent
select tst.fails($$select * from public.my_class_tutors('00000000-0000-0000-0000-000000000008')$$, 'class tutors: unlinked parent refused');

-- ---------------------------------------------------------------------------
-- 18. Platform operator tools (0035 user control + 0038 institutions/health/broadcast)
-- ---------------------------------------------------------------------------
select tst.ok((select count(*) = 0 from pg_class c join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
                 and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'mfa: enforced')),
              'mfa: every RLS table carries the two-step-verification policy');
select tst.login('00000000-0000-0000-0000-000000000001'); -- college admin
select tst.fails($$select public.platform_update_user('00000000-0000-0000-0000-000000000006', p_assigned_tutor_role => 'treasurer')$$, 'platform: college admin cannot use platform tools');
select tst.fails($$select public.platform_health()$$, 'platform: college admin cannot read platform health');
select tst.fails($$select public.platform_broadcast('x', 'y', 'admins')$$, 'platform: college admin cannot broadcast platform-wide');
select tst.fails($$select public.platform_update_org(public.default_org_id(), '{"name_en":"x"}')$$, 'platform: college admin cannot edit institutions');

select tst.login('00000000-0000-0000-0000-000000000099'); -- super admin
select tst.succeeds($$select public.platform_update_user('00000000-0000-0000-0000-000000000006', p_assigned_tutor_role => 'exam_officer')$$, 'platform: super admin changes a staff role');
select tst.ok((select assigned_tutor_role = 'exam_officer' from public.profiles where id = '00000000-0000-0000-0000-000000000006'), 'platform: role change applied');
select tst.succeeds($$select public.platform_update_org('0b000000-0000-0000-0000-000000000000', '{"contact_phone":"0321234567","timezone":"Asia/Colombo","admission_min_age":5}')$$, 'platform: super admin edits institution details');
select tst.ok((select contact_phone = '0321234567' and settings ->> 'admission_min_age' = '5' from public.organizations where id = '0b000000-0000-0000-0000-000000000000'), 'platform: institution details saved');
select tst.fails($$select public.platform_update_org('0b000000-0000-0000-0000-000000000000', '{"slug":"hijack"}')$$, 'platform: non-editable org field rejected');
select tst.fails($$select public.platform_update_org('0b000000-0000-0000-0000-000000000000', '{"timezone":"Mars/Base"}')$$, 'platform: invalid time zone rejected');
select tst.succeeds($$select public.platform_invite_admin('0b000000-0000-0000-0000-000000000000', 'second.admin@oc.lk', 'Second Admin')$$, 'platform: invite an institution admin');
select tst.ok((select count(*) = 1 from public.platform_org_invitations('0b000000-0000-0000-0000-000000000000') where email = 'second.admin@oc.lk' and role = 'admin'), 'platform: invitation listed');
select tst.fails($$select public.platform_invite_admin('0b000000-0000-0000-0000-000000000000', 'admin@t.lk')$$, 'platform: existing account cannot be re-invited');
select tst.succeeds($$select public.platform_revoke_invitation((select id from public.platform_org_invitations('0b000000-0000-0000-0000-000000000000') where email = 'second.admin@oc.lk'))$$, 'platform: revoke invitation');
select tst.ok((select (public.platform_health() -> 'colleges') is not null), 'platform: health report');
select tst.ok((select public.platform_broadcast('Maintenance', 'Sunday 2am', 'admins') >= 1), 'platform: broadcast to college admins');
select tst.ok((select count(*) >= 3 from public.platform_audit_feed(null, null, 200)
               where new_data ->> 'source' in ('platform_update_org', 'invite_admin', 'revoke_invitation', 'platform_broadcast')),
              'platform: operator actions appear in the audit feed');
select tst.succeeds($$select public.platform_update_user('00000000-0000-0000-0000-000000000006', p_assigned_tutor_role => 'none')$$, 'platform: restore staff role');

-- ---------------------------------------------------------------------------
-- 19. P0 gap closure (0040–0044): storage, period lock, lifecycle, guardians,
--     result corrections, fee adjustments, hostel leave
-- ---------------------------------------------------------------------------

-- Storage: private books bucket is staff-read only. Prefer privilege denial;
-- if SELECT is allowed, assert zero visible rows for non-staff.
select tst.login('00000000-0000-0000-0000-000000000008'); -- student
do $$
declare
  n int;
begin
  begin
    select count(*) into n from storage.objects where bucket_id = 'books';
    perform tst.ok(n = 0, 'storage: student lists zero private books objects');
  exception when insufficient_privilege then
    perform tst.ok(true, 'storage: student denied storage.objects privilege');
  end;
end $$;
select tst.login('00000000-0000-0000-0000-000000000010'); -- parent
do $$
declare
  n int;
begin
  begin
    select count(*) into n from storage.objects where bucket_id = 'books';
    perform tst.ok(n = 0, 'storage: parent lists zero private books objects');
  exception when insufficient_privilege then
    perform tst.ok(true, 'storage: parent denied storage.objects privilege');
  end;
end $$;

-- Period lock blocks posting journals dated on/before the lock date.
select tst.login('00000000-0000-0000-0000-000000000004'); -- accountant
select tst.succeeds($$select public.set_books_lock_date(current_date)$$, 'period lock: accountant sets books_locked_until');
select tst.fails($$
  select public.create_journal_entry(current_date, 'Should fail under lock',
    '[{"code":"1000","debit":10},{"code":"3000","credit":10}]'::jsonb, true)
$$, 'period lock: cannot post journal on locked date');
select tst.succeeds($$select public.set_books_lock_date(null)$$, 'period lock: clear lock for remaining tests');

-- Ensure student_details row exists for lifecycle tests.
select tst.as_service();
insert into public.student_details (profile_id, org_id, status)
values ('00000000-0000-0000-0000-000000000008', public.default_org_id(), 'active')
on conflict (profile_id) do update set status = 'active';

select tst.login('00000000-0000-0000-0000-000000000002'); -- principal
select tst.succeeds($$select public.transition_student_status('00000000-0000-0000-0000-000000000008', 'suspended', 'Disciplinary review', '{}'::jsonb)$$,
                    'lifecycle: principal suspends student');
select tst.ok((select status = 'suspended' from public.student_details where profile_id = '00000000-0000-0000-0000-000000000008'),
              'lifecycle: status persisted');
select tst.ok((select count(*) >= 1 from public.student_lifecycle_events
               where student_id = '00000000-0000-0000-0000-000000000008' and to_status = 'suspended'),
              'lifecycle: event recorded');
select tst.succeeds($$select public.transition_student_status('00000000-0000-0000-0000-000000000008', 'active', 'Restored', '{}'::jsonb)$$,
                    'lifecycle: restore to active');

-- Guardian unlink revokes parent visibility of results.
select tst.succeeds($$select public.unlink_child('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000008', 'Custody change')$$,
                    'guardian: principal unlinks parent');
select tst.login('00000000-0000-0000-0000-000000000010');
select tst.ok((select count(*) = 0 from public.student_results where student_id = '00000000-0000-0000-0000-000000000008'),
              'guardian: revoked parent sees no child results');
-- Direct parent_children writes are blocked by RLS; restore via service role for later suite steps.
select tst.as_service();
select tst.succeeds($$
  update public.parent_children
  set status = 'active', revoked_at = null, revoke_reason = null, revoked_by = null, verified_at = coalesce(verified_at, now())
  where parent_id = '00000000-0000-0000-0000-000000000010'
    and child_id = '00000000-0000-0000-0000-000000000008'
$$, 'guardian: restore active link for remaining suite');

-- 0069: permission JSON gates fee/results reads for active guardians.
select tst.as_service();
update public.parent_children
   set permissions = '{"fees":false,"results":false,"attendance":true,"leave":true}'::jsonb
 where parent_id = '00000000-0000-0000-0000-000000000010'
   and child_id = '00000000-0000-0000-0000-000000000008';
select tst.login('00000000-0000-0000-0000-000000000010');
select tst.ok((select count(*) = 0 from public.student_fees where student_id = '00000000-0000-0000-0000-000000000008'),
              'guardian: fees=false hides child invoices');
select tst.fails($$select public.student_arrears('00000000-0000-0000-0000-000000000008')$$,
                 'guardian: fees=false blocks arrears RPC');
select tst.ok((select count(*) = 0 from public.student_results where student_id = '00000000-0000-0000-0000-000000000008'),
              'guardian: results=false hides child results');
select tst.as_service();
update public.parent_children
   set permissions = '{"fees":true,"results":true,"attendance":true,"leave":true}'::jsonb
 where parent_id = '00000000-0000-0000-0000-000000000010'
   and child_id = '00000000-0000-0000-0000-000000000008';
select tst.login('00000000-0000-0000-0000-000000000010');
select tst.ok((select count(*) >= 1 from public.student_fees where student_id = '00000000-0000-0000-0000-000000000008'),
              'guardian: fees=true restores invoice read');

-- Published result requires correction RPC (direct update blocked).
select tst.login('00000000-0000-0000-0000-000000000002');
update public.exams set status = 'published', published_at = now() where id = 'e0000000-0000-0000-0000-000000000001';
select tst.fails($$
  update public.student_results set marks_obtained = marks_obtained + 1
  where exam_id = 'e0000000-0000-0000-0000-000000000001' and student_id = '00000000-0000-0000-0000-000000000008'
$$, 'results: direct edit blocked after publish');
select tst.succeeds($$
  select public.apply_result_correction(
    public.request_result_correction(
      (select id from public.student_results where exam_id = 'e0000000-0000-0000-0000-000000000001' and student_id = '00000000-0000-0000-0000-000000000008' limit 1),
      55, 'Script recheck'),
    true)
$$, 'results: audited correction applied');

-- 0052: 0028 safeguards still apply after 0042 (subject must be an exam paper; tutors cannot touch published exams).
select tst.as_service();
insert into public.subjects (org_id, code, name_en, category) values (public.default_org_id(), 'HAD', 'Hadith', 'arabic') on conflict do nothing;
select tst.login('00000000-0000-0000-0000-000000000002');
do $$ begin
  insert into public.student_results (student_id, exam_id, subject_id, marks_obtained, max_marks)
  values ('00000000-0000-0000-0000-000000000008', 'e0000000-0000-0000-0000-000000000001',
          (select id from public.subjects where code = 'HAD' and org_id = public.default_org_id()), 10, 100);
  perform tst.ok(false, 'results: subject outside the exam papers rejected', 'insert succeeded');
exception when others then
  perform tst.ok(sqlerrm like '%not part of this exam%', 'results: subject outside the exam papers rejected', sqlerrm);
end $$;
select tst.login('00000000-0000-0000-0000-000000000006'); -- tutor
do $$ begin
  insert into public.student_results (student_id, exam_id, subject_id, marks_obtained, max_marks)
  values ('00000000-0000-0000-0000-000000000009', 'e0000000-0000-0000-0000-000000000001',
          (select id from public.subjects where code = 'QRN' and org_id = public.current_org_id()), 10, 100);
  perform tst.ok(false, 'results: tutor cannot add marks to a published exam', 'insert succeeded');
exception when others then
  perform tst.ok(sqlerrm like '%academic administrator%' or sqlerrm like '%not enrolled%', 'results: tutor cannot add marks to a published exam', sqlerrm);
end $$;

-- Fee credit adjustment (credit the same invoice that received the new charge).
select tst.login('00000000-0000-0000-0000-000000000004'); -- accountant
select tst.succeeds($$
  select public.credit_fee_invoice(
    public.add_fee_charges(
      '00000000-0000-0000-0000-000000000008',
      to_char(current_date, 'YYYY-MM'),
      '[{"category":"OTHER","description":"P0 credit test charge","amount":25}]'::jsonb),
    5, 'Goodwill credit')
$$, 'fees: credit_fee_invoice posts adjustment');
select tst.ok((select count(*) >= 1 from public.fee_adjustments where kind = 'credit'),
              'fees: fee_adjustments row recorded');

-- Hostel overnight leave (ensure active allocation on capacity room).
select tst.as_service();
update public.hostel_rooms set capacity = 4 where id = 'c0000000-0000-0000-0000-000000000001';
insert into public.hostel_allocations (org_id, student_id, room_id, bed_no, status)
select public.default_org_id(), '00000000-0000-0000-0000-000000000008', 'c0000000-0000-0000-0000-000000000001', 'A', 'active'
where not exists (
  select 1 from public.hostel_allocations
  where student_id = '00000000-0000-0000-0000-000000000008' and status = 'active'
);
select tst.login('00000000-0000-0000-0000-000000000016');
select tst.succeeds($$
  select public.approve_hostel_leave(
    '00000000-0000-0000-0000-000000000008',
    now() - interval '1 hour',
    now() + interval '2 hours',
    'Family visit',
    'Kalpitiya')
$$, 'hostel: warden approves overnight leave');
select tst.succeeds($$
  select public.mark_hostel_leave_return(
    (select id from public.hostel_leave_passes where student_id = '00000000-0000-0000-0000-000000000008' order by created_at desc limit 1))
$$, 'hostel: mark leave returned');

select tst.logout();
-- ---------------------------------------------------------------------------
-- 20. Finance Hub document logic (0040_finance_hub_logic) + later local sections
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000003'); -- treasurer
select tst.fails($$select public.create_finance_document('bill', 'external', null, '  ', null, null, null, '[{"description":"Hall","qty":1,"unit_amount":100}]')$$, 'fhub: party name required');
select tst.fails($$select public.create_finance_document('bill', 'external', null, 'X', null, null, null, '[{"description":"Hall","qty":0,"unit_amount":100}]')$$, 'fhub: zero quantity rejected');
select tst.fails($$select public.create_finance_document('bill', 'external', null, 'X', null, null, null, '[{"description":"Hall","qty":1,"unit_amount":-5}]')$$, 'fhub: negative amount rejected');
create temp table fh_bill as select (public.create_finance_document('bill', 'external', null, 'Hall Hire Co', '0771234567', null, null,
  '[{"line_type":"item","description":"Hall hire","qty":2,"unit_amount":1500},{"line_type":"food","description":"Lunch","qty":10,"unit_amount":250},{"description":"  "}]')).id;
select tst.ok((select total = 5500 and status = 'draft' from public.finance_documents where id = (select id from fh_bill)), 'fhub: draft totals lines, blank lines skipped');
select tst.fails($$select public.record_finance_document_payment((select id from fh_bill), 100)$$, 'fhub: no payment on a draft');
select tst.succeeds($$select public.issue_finance_document((select id from fh_bill))$$, 'fhub: issue bill');
select tst.ok((select doc_number ~ '-BIL-\d{4}-\d{6}$' and status = 'issued' from public.finance_documents where id = (select id from fh_bill)), 'fhub: bill numbered from the document sequence');
select tst.fails($$select public.record_finance_document_payment((select id from fh_bill), 6000)$$, 'fhub: overpayment rejected');
select tst.fails($$select public.record_finance_document_payment((select id from fh_bill), 500, 'cheque')$$, 'fhub: cheque needs a number');
create temp table fh_pay as select public.record_finance_document_payment((select id from fh_bill), 2000, 'cash') r;
select tst.ok((select (r ->> 'balance')::numeric = 3500 and r ->> 'status' = 'issued' and r ->> 'receipt_no' ~ '-FRC-' from fh_pay), 'fhub: part payment leaves balance');
select tst.ok((select sum(debit) = 2000 and sum(credit) = 2000 from public.journal_lines where entry_id = (select (r ->> 'journal_entry_id')::uuid from fh_pay)), 'fhub: payment journal balances');
select tst.ok((select count(*) = 2 from public.journal_lines jl join public.accounts a on a.id = jl.account_id
               where jl.entry_id = (select (r ->> 'journal_entry_id')::uuid from fh_pay) and a.code in ('4900', '4140') and jl.credit > 0), 'fhub: income split by line type');
select tst.fails($$select public.amend_finance_document((select id from fh_bill), null, null, '[{"description":"Hall","qty":1,"unit_amount":1000}]', 'discount')$$, 'fhub: amend cannot go below amount paid');
select tst.fails($$select public.void_finance_document((select id from fh_bill), 'mistake')$$, 'fhub: cannot void with payments standing');
select tst.succeeds($$select public.record_finance_document_payment((select id from fh_bill), 3500, 'bank_transfer', 'TRX-1')$$, 'fhub: settle balance');
select tst.ok((select status = 'paid' and paid_amount = 5500 from public.finance_documents where id = (select id from fh_bill)), 'fhub: fully paid bill marked paid');
select tst.succeeds($$select public.reverse_finance_document_payment((select id from public.finance_document_payments where reference = 'TRX-1'), 'bounced')$$, 'fhub: reverse a payment');
select tst.ok((select status = 'issued' and paid_amount = 2000 from public.finance_documents where id = (select id from fh_bill)), 'fhub: reversal restores balance');
select tst.ok((select count(*) = 1 from public.journal_entries where reversal_of = (select journal_entry_id from public.finance_document_payments where reference = 'TRX-1')), 'fhub: reversal posts a reversing journal');

create temp table fh_q as select (public.create_finance_document('quotation', 'external', null, 'Visitor', null, null, null,
  '[{"description":"Books","qty":3,"unit_amount":400}]', current_date + 14)).id;
select tst.fails($$select public.convert_quotation_to_bill((select id from fh_q))$$, 'fhub: draft quotation cannot be converted');
select tst.succeeds($$select public.issue_finance_document((select id from fh_q))$$, 'fhub: issue quotation');
select tst.succeeds($$select public.convert_quotation_to_bill((select id from fh_q))$$, 'fhub: convert quotation');
select tst.fails($$select public.convert_quotation_to_bill((select id from fh_q))$$, 'fhub: quotation converted only once');
select tst.ok((select (public.finance_document_by_token(public_token) -> 'organization' ->> 'name_en') is not null
                      and public.finance_document_by_token(public_token) ->> 'valid_until' is not null
               from public.finance_documents where id = (select id from fh_q)), 'fhub: public view has organisation and validity');

create temp table fh_d as select (public.create_finance_document('sadaqah', 'donor', null, 'Brother A', null, null, null,
  '[{"line_type":"sadaqah","description":"Sadaqah","qty":1,"unit_amount":750}]')).id;
select tst.succeeds($$select public.issue_finance_document((select id from fh_d), 'bank_transfer', 'DEP-9')$$, 'fhub: issue sadaqah');
select tst.ok((select f.status = 'paid' and dn.amount = 750 and dn.method = 'bank_transfer' and dn.fund_type = 'sadaqah' and f.doc_number = dn.receipt_no
               from public.finance_documents f join public.donations dn on dn.id = f.donation_id where f.id = (select id from fh_d)), 'fhub: sadaqah recorded in donations ledger with method');
select tst.fails($$select public.amend_finance_document((select id from fh_d), null, null, '[{"description":"Sadaqah","qty":1,"unit_amount":10}]', 'typo')$$, 'fhub: recorded donation amount locked');
select tst.succeeds($$select public.void_finance_document((select id from fh_d), 'duplicate')$$, 'fhub: void donation document');
select tst.ok((select dn.status = 'reversed' from public.donations dn join public.finance_documents f on f.donation_id = dn.id where f.id = (select id from fh_d)), 'fhub: void reverses the donation');
select tst.fails($$select public.amend_finance_document((select id from fh_d), 'New name', null, null, 'x')$$, 'fhub: void document cannot be amended');

select tst.fails($$select public.queue_finance_doc_share((select id from fh_bill), 'sms', '12')$$, 'fhub: share needs a valid phone');
create temp table fh_share as select public.queue_finance_doc_share((select id from fh_bill), 'sms', '077 123 4567', null, 'https://college.example/') id;
select tst.logout();
select tst.ok((select body like '%https://college.example/b/%' and to_address = '0771234567' from public.message_outbox
               where id = (select id from fh_share)), 'fhub: share message has an absolute link');
select tst.login('00000000-0000-0000-0000-000000000003'); -- treasurer
select tst.fails($$select public.create_billing_job('donation_drive')$$, 'fhub: unsupported billing job rejected');
select tst.fails($$select public.create_billing_job('monthly_fees', '2999-01')$$, 'fhub: billing far ahead rejected');

select tst.login('00000000-0000-0000-0000-000000000006'); -- tutor
select tst.ok((select count(*) = 0 from public.finance_document_payments), 'fhub: tutors see no finance payments');
select tst.fails($$select public.record_finance_document_payment((select id from fh_bill), 1)$$, 'fhub: tutor cannot take payments');

-- ---------------------------------------------------------------------------
-- Security hardening: tenant storage, index lookup, chat claim, AI quota
-- ---------------------------------------------------------------------------
select tst.logout();
insert into storage.objects (bucket_id, name, owner) values
  ('staff-docs', '00000000-0000-0000-0000-000000000006/contract.pdf', '00000000-0000-0000-0000-000000000001'),
  ('petty-cash', '00000000-0000-0000-0000-000000000006/receipt.jpg',  '00000000-0000-0000-0000-000000000006'),
  ('gallery',    'college-a-photo.jpg',                               '00000000-0000-0000-0000-000000000001');
select tst.login('00000000-0000-0000-0000-000000000001'); -- college A admin
select tst.ok((select count(*) = 1 from storage.objects where bucket_id = 'staff-docs'), 'storage: own-org admin reads staff docs');
select tst.login('00000000-0000-0000-0000-000000000013'); -- other-org admin
select tst.ok((select count(*) = 0 from storage.objects where bucket_id = 'staff-docs'), 'storage: other org cannot read staff docs');
select tst.ok((select count(*) = 0 from storage.objects where bucket_id = 'petty-cash'), 'storage: other org cannot read petty-cash receipts');
with d as (delete from storage.objects where bucket_id = 'gallery' and name = 'college-a-photo.jpg' returning 1)
select tst.ok((select count(*) = 0 from d), 'storage: other org cannot delete college A gallery files');
select tst.login('00000000-0000-0000-0000-000000000003'); -- treasurer (finance viewer, college A)
select tst.ok((select count(*) = 1 from storage.objects where bucket_id = 'petty-cash'), 'storage: own-org finance reads petty-cash receipts');

select tst.as_anon();
select tst.ok((select public.verify_student_index('T-S1') ->> 'name') is null, 'index check does not reveal student name');
select tst.ok((select (public.verify_student_index('NO-SUCH') ->> 'valid')::boolean = false), 'index check rejects unknown index');

select tst.login('00000000-0000-0000-0000-000000000008'); -- student
select tst.fails($$select * from public.claim_chat_outbox(gen_random_uuid(), auth.uid())$$, 'chat outbox claim not callable by end users');
select tst.fails($$select public.consume_ai_quota(auth.uid(), 'translate-word')$$, 'AI quota RPC not callable by end users');
select tst.logout();
select tst.ok((select public.consume_ai_quota('00000000-0000-0000-0000-000000000006', 'translate-word', 2, 10)), 'AI quota: first call allowed');
select tst.ok((select public.consume_ai_quota('00000000-0000-0000-0000-000000000006', 'translate-word', 2, 10)), 'AI quota: second call allowed');
select tst.ok((select not public.consume_ai_quota('00000000-0000-0000-0000-000000000006', 'translate-word', 2, 10)), 'AI quota: over the hourly limit is refused');
select tst.ok((select not public.consume_ai_quota('00000000-0000-0000-0000-000000000007', 'translate-word')), 'AI quota: unapproved account refused');

-- ---------------------------------------------------------------------------
-- PayHere checkout hygiene (0054): expire stale pending + realloc/overpay audit
-- ---------------------------------------------------------------------------
select tst.as_service();
insert into public.payment_transactions (student_id, fee_id, payer_id, amount, gateway_order_id, status, created_at)
select student_id, id, '00000000-0000-0000-0000-000000000010', 10, 'KH-STALE-PENDING', 'pending', now() - interval '8 hours'
from public.student_fees where student_id = '00000000-0000-0000-0000-000000000009' and month = '2026-11'
limit 1;
select tst.ok((select public.expire_stale_payment_checkouts(6) >= 1), 'payments: expire_stale_payment_checkouts cancels old pending');
select tst.ok((select status = 'cancelled' from public.payment_transactions where gateway_order_id = 'KH-STALE-PENDING'),
              'payments: stale pending marked cancelled');

insert into public.payment_transactions (student_id, fee_id, payer_id, amount, gateway_order_id, status)
select student_id, id, '00000000-0000-0000-0000-000000000010',
       greatest(total_due - paid_amount, 1), 'KH-OVERPAY-1', 'pending'
from public.student_fees where student_id = '00000000-0000-0000-0000-000000000009' and month = '2026-11'
limit 1;
select set_config('app.fee_internal', 'on', false);
update public.student_fees
set paid_amount = greatest(total_due - 1, 0), status = 'partial'
where student_id = '00000000-0000-0000-0000-000000000009' and month = '2026-11';
select set_config('app.fee_internal', 'off', false);
select tst.ok((
  select (public.apply_gateway_payment(
    'KH-OVERPAY-1', 'PH-OVER',
    (select amount from public.payment_transactions where gateway_order_id = 'KH-OVERPAY-1'),
    'LKR', '2') ->> 'overpay')::boolean
), 'payments: gateway overpay flagged when balance shrank');
select tst.ok((
  select coalesce((metadata ->> 'overpay')::boolean, false)
  from public.payment_transactions where gateway_order_id = 'KH-OVERPAY-1'
), 'payments: overpay stamped on payment_transactions.metadata');

-- ---------------------------------------------------------------------------
-- P0/P1 MVPs: hostel rollcall, appeals, break-glass, bank recon, APIT, offline
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000006'); -- tutor
select tst.fails($$select public.decide_break_glass(gen_random_uuid(), true)$$, 'break-glass: tutor cannot approve');
select tst.fails($$select public.add_bank_statement_line(current_date, 100)$$, 'bank recon: tutor cannot add lines');
select tst.fails($$select public.upsert_payroll_tax_table(current_date, '[]'::jsonb)$$, 'apit: tutor cannot upsert tax tables');

select tst.login('00000000-0000-0000-0000-000000000001'); -- admin
select tst.ok((select public.request_break_glass('drill access for audit', 'read_student_records') is not null),
              'break-glass: staff can request');
select tst.login('00000000-0000-0000-0000-000000000006'); -- tutor
select tst.ok((select not public.has_active_break_glass('read_finance')),
              'break-glass: tutor has no active finance grant by default');

select tst.login('00000000-0000-0000-0000-000000000003'); -- treasurer
select tst.ok((select public.add_bank_statement_line(current_date, 2500.00, 'REF-TEST', 'pgTAP') is not null),
              'bank recon: finance can add unmatched line');
select tst.ok((select count(*) >= 1 from public.bank_statement_lines where status = 'unmatched'),
              'bank recon: unmatched visible to finance');

select tst.login('00000000-0000-0000-0000-000000000008'); -- student
select tst.ok((select count(*) = 0 from public.lms_quiz_questions),
              'lms: students cannot read quiz questions (answer keys) via table RLS');
select tst.ok((select count(*) = 0 from public.platform_job_runs),
              'jobs: students cannot read platform job runs');

select tst.login('00000000-0000-0000-0000-000000000001'); -- admin
select tst.ok((select public.mark_overdue_library_loans() >= 0), 'library: staff can mark overdue in own org');

select tst.login('00000000-0000-0000-0000-000000000006'); -- tutor
select tst.ok((
  select (public.apply_offline_attendance_draft(
    'pgtap-device', 'pgtap-key-1',
    jsonb_build_object(
      'student_id', '00000000-0000-0000-0000-000000000008',
      'date', current_date::text,
      'status', 'present'
    )
  ) ->> 'status') in ('applied', 'duplicate')
), 'offline: attendance draft applies idempotently');
select tst.ok((
  select (public.apply_offline_attendance_draft(
    'pgtap-device', 'pgtap-key-1',
    jsonb_build_object(
      'student_id', '00000000-0000-0000-0000-000000000008',
      'date', current_date::text,
      'status', 'present'
    )
  ) ->> 'status') = 'duplicate'
), 'offline: duplicate idempotency key returns duplicate');
select tst.login('00000000-0000-0000-0000-000000000008'); -- student
select tst.fails($$select public.mark_overdue_library_loans()$$, 'library: student cannot mark overdue');

-- ---------------------------------------------------------------------------
-- 20. AuthZ proof expansion (0067–0073): lifecycle, break-glass elevation,
--     guardian_may, cross-tenant transition denial
-- ---------------------------------------------------------------------------

-- Lifecycle: only principal/admin may transition; invalid edges rejected.
select tst.login('00000000-0000-0000-0000-000000000008'); -- student
select tst.fails($$select public.transition_student_status('00000000-0000-0000-0000-000000000008', 'withdrawn', 'self exit', '{}'::jsonb)$$,
                 'lifecycle: student cannot self-transition');
select tst.login('00000000-0000-0000-0000-000000000006'); -- tutor
select tst.fails($$select public.transition_student_status('00000000-0000-0000-0000-000000000008', 'suspended', 'tutor attempt', '{}'::jsonb)$$,
                 'lifecycle: tutor cannot transition');
select tst.login('00000000-0000-0000-0000-000000000013'); -- other-college admin
select tst.fails($$select public.transition_student_status('00000000-0000-0000-0000-000000000008', 'suspended', 'cross tenant', '{}'::jsonb)$$,
                 'lifecycle: other-org admin cannot transition college A student');

select tst.as_service();
update public.student_details
   set status = 'active', status_reason = null
 where profile_id = '00000000-0000-0000-0000-000000000008';
select tst.login('00000000-0000-0000-0000-000000000002'); -- principal
select tst.succeeds($$select public.transition_student_status('00000000-0000-0000-0000-000000000008', 'graduated', 'Completed programme', '{}'::jsonb)$$,
                    'lifecycle: principal graduates student');
select tst.fails($$select public.transition_student_status('00000000-0000-0000-0000-000000000008', 'suspended', 'illegal from graduated', '{}'::jsonb)$$,
                 'lifecycle: graduated→suspended rejected');
select tst.fails($$select public.transition_student_status('00000000-0000-0000-0000-000000000008', 'active', 'illegal reverse', '{}'::jsonb)$$,
                 'lifecycle: graduated→active rejected (only alumni→active)');
-- 0073 allows alumni→active only; graduated may not reverse. Reset for remaining suite via service.
select tst.as_service();
update public.student_details
   set status = 'active', status_reason = 'test reset'
 where profile_id = '00000000-0000-0000-0000-000000000008';
select tst.login('00000000-0000-0000-0000-000000000002');
select tst.succeeds($$select public.transition_student_status('00000000-0000-0000-0000-000000000008', 'alumni', 'Marked alumni', '{}'::jsonb)$$,
                    'lifecycle: active→alumni allowed');
select tst.succeeds($$select public.transition_student_status('00000000-0000-0000-0000-000000000008', 'active', 'Re-enrol', '{}'::jsonb)$$,
                    'lifecycle: alumni→active re-enrolment');

-- Break-glass: MFA-gated approve elevates finance SELECT for requester.
select tst.login('00000000-0000-0000-0000-000000000006'); -- tutor
select tst.ok((
  select public.request_break_glass('pgTAP finance elevation', 'read_finance') is not null
), 'break-glass: tutor requests read_finance');
select tst.login_aal('00000000-0000-0000-0000-000000000001', 'aal2'); -- admin aal2
select tst.succeeds($$
  select public.decide_break_glass(
    (select id from public.break_glass_requests
      where requester_id = '00000000-0000-0000-0000-000000000006'
        and scope = 'read_finance' and status = 'pending'
      order by created_at desc limit 1),
    true, 1, 'pgTAP approve')
$$, 'break-glass: admin aal2 can approve');
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.ok(public.has_active_break_glass('read_finance'),
              'break-glass: tutor has active finance grant after approval');
select tst.ok((select count(*) >= 1 from public.student_fees
               where student_id = '00000000-0000-0000-0000-000000000008'),
              'break-glass: elevated SELECT reaches student_fees');
select tst.as_service();
update public.break_glass_requests
   set status = 'expired', expires_at = now() - interval '1 minute'
 where requester_id = '00000000-0000-0000-0000-000000000006'
   and scope = 'read_finance'
   and status = 'approved';
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.ok((select not public.has_active_break_glass('read_finance')),
              'break-glass: expired grant no longer active');

-- guardian_may helper mirrors permission JSON (0069).
select tst.as_service();
update public.parent_children
   set permissions = '{"fees":false,"results":true,"attendance":true,"leave":true}'::jsonb,
       status = 'active'
 where parent_id = '00000000-0000-0000-0000-000000000010'
   and child_id = '00000000-0000-0000-0000-000000000008';
select tst.login('00000000-0000-0000-0000-000000000010');
select tst.ok((select not public.guardian_may('00000000-0000-0000-0000-000000000008', 'fees')),
              'guardian_may: fees=false returns false');
select tst.ok(public.guardian_may('00000000-0000-0000-0000-000000000008', 'results'),
              'guardian_may: results=true returns true');
select tst.login('00000000-0000-0000-0000-000000000011'); -- unlinked parent
select tst.ok((select not public.guardian_may('00000000-0000-0000-0000-000000000008', 'fees')),
              'guardian_may: unlinked parent denied');
select tst.as_service();
update public.parent_children
   set permissions = '{"fees":true,"results":true,"attendance":true,"leave":true}'::jsonb
 where parent_id = '00000000-0000-0000-0000-000000000010'
   and child_id = '00000000-0000-0000-0000-000000000008';

-- Storage: student cannot list staff-docs / petty-cash private objects.
select tst.login('00000000-0000-0000-0000-000000000008');
do $$
declare
  n int;
begin
  begin
    select count(*) into n from storage.objects where bucket_id = 'staff-docs';
    perform tst.ok(n = 0, 'storage: student lists zero staff-docs');
  exception when insufficient_privilege then
    perform tst.ok(true, 'storage: student denied staff-docs privilege');
  end;
  begin
    select count(*) into n from storage.objects where bucket_id = 'petty-cash';
    perform tst.ok(n = 0, 'storage: student lists zero petty-cash');
  exception when insufficient_privilege then
    perform tst.ok(true, 'storage: student denied petty-cash privilege');
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 21. P0/P1 logic hardening (0074): admissions, fee lines, attendance session,
--     bank import AuthZ, offline conflict, library renew, APIT compute
-- ---------------------------------------------------------------------------
select tst.login('00000000-0000-0000-0000-000000000008'); -- student
select tst.fails($$select public.transition_admission_stage(gen_random_uuid(), 'interview', 'nope')$$,
                 'admissions: student cannot transition stage');
select tst.fails($$select public.import_bank_statement_lines('[]'::jsonb)$$,
                 'bank: student cannot import statement lines');
select tst.fails($$select public.save_class_attendance_session(3, current_date, '[]'::jsonb, null)$$,
                 'attendance: student cannot save class session');
select tst.fails($$
  insert into public.fee_invoice_lines (org_id, fee_id, kind, description, amount)
  values (public.current_org_id(),
          (select id from public.student_fees where student_id = '00000000-0000-0000-0000-000000000008' limit 1),
          'charge', 'direct insert', 1)
$$, 'fees: direct fee_invoice_lines insert denied for student');

select tst.login('00000000-0000-0000-0000-000000000006'); -- tutor
select tst.fails($$select public.transition_admission_stage(gen_random_uuid(), 'accepted', 'tutor')$$,
                 'admissions: tutor without admissions staff cannot transition');

-- Offline conflict: seed server attendance then apply differing draft
select tst.as_service();
insert into public.attendance (student_id, date, status, marked_by, org_id)
values ('00000000-0000-0000-0000-000000000009', current_date - 3, 'present',
        '00000000-0000-0000-0000-000000000006', public.default_org_id())
on conflict (student_id, date) do update set status = 'present';
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.ok((
  select (public.apply_offline_attendance_draft(
    'pgtap-conflict-device', 'pgtap-conflict-key',
    jsonb_build_object(
      'student_id', '00000000-0000-0000-0000-000000000009',
      'date', (current_date - 3)::text,
      'status', 'absent'
    )
  ) ->> 'status') = 'conflict'
), 'offline: differing draft returns conflict');

-- Library renew AuthZ
select tst.login('00000000-0000-0000-0000-000000000008');
select tst.fails($$select public.renew_library_loan(gen_random_uuid(), null)$$,
                 'library: student cannot renew');
select tst.fails($$select public.mark_library_loan_lost(gen_random_uuid(), 'x')$$,
                 'library: student cannot mark lost');

-- Hostel escalation AuthZ
select tst.login('00000000-0000-0000-0000-000000000006');
select tst.fails($$select public.log_hostel_rollcall_escalation(gen_random_uuid(), '00000000-0000-0000-0000-000000000008', 'phone', 'attempted', null)$$,
                 'hostel: tutor cannot log escalation without warden/admin');

-- APIT compute (service/security definer; call as admin after upsert)
select tst.login_aal('00000000-0000-0000-0000-000000000001', 'aal2');
select tst.succeeds($$
  select public.upsert_payroll_tax_table(
    current_date,
    '[{"up_to":100000,"rate":0},{"up_to":null,"rate":6}]'::jsonb,
    'APIT-pgTAP')
$$, 'apit: admin can upsert tax table');
select tst.as_service();
select tst.ok((
  select public.compute_apit_amount(public.default_org_id(), current_date, 150000) > 0
), 'apit: taxable above first bracket yields tax');
select tst.ok((
  select public.compute_apit_amount(public.default_org_id(), current_date, 50000) = 0
), 'apit: income inside zero band is zero');

-- Fee line insert denied for finance via RLS (must use RPC) — accountant
select tst.login('00000000-0000-0000-0000-000000000004');
select tst.fails($$
  insert into public.fee_invoice_lines (org_id, fee_id, kind, description, amount)
  values (public.current_org_id(),
          (select id from public.student_fees limit 1),
          'charge', 'bypass', 5)
$$, 'fees: accountant cannot direct-insert invoice lines');

-- ---------------------------------------------------------------------------
-- 22. Kitchen inventory & meals (0081): store staff access and tenant isolation
-- ---------------------------------------------------------------------------
select tst.logout();
insert into public.inventory_items (
  id, org_id, name, category, unit, current_stock, min_stock_level, unit_cost
)
values (
  'd0000000-0000-0000-0000-000000000001',
  public.default_org_id(),
  'pgTAP Rice',
  'grains',
  'kg',
  10,
  2,
  100
)
on conflict (id) do update
set current_stock = excluded.current_stock,
    min_stock_level = excluded.min_stock_level,
    unit_cost = excluded.unit_cost,
    is_active = true;

select tst.login('00000000-0000-0000-0000-000000000001'); -- admin
select tst.succeeds($$update public.profiles
  set extra_roles = array['store_manager']
  where id = '00000000-0000-0000-0000-000000000016'$$,
  'roles: admin can assign store_manager as an additional duty');
select tst.succeeds($$update public.profiles
  set assigned_tutor_role = 'store_manager'
  where id = '00000000-0000-0000-0000-000000000016'$$,
  'roles: store_manager is accepted as the primary staff duty');
select tst.succeeds($$update public.profiles
  set assigned_tutor_role = 'warden'
  where id = '00000000-0000-0000-0000-000000000016'$$,
  'roles: admin can restore the warden duty after role validation');

select tst.logout();
update public.organizations
   set require_mfa_for_staff = true
 where id = public.default_org_id();
insert into auth.mfa_factors (user_id, status)
values ('00000000-0000-0000-0000-000000000016', 'verified');
select tst.login('00000000-0000-0000-0000-000000000016'); -- warden / store manager, aal1
select tst.ok(public.mfa_required() and not public.mfa_ok() and not public.is_store_staff(),
              'roles: store manager is MFA-gated when the tenant requires staff MFA');
select tst.fails($$select public.record_inventory_purchase(
  'd0000000-0000-0000-0000-000000000001', 1, 'kg', 100, 100,
  null, null, 'cash', false, null
)$$, 'inventory: store manager cannot bypass the MFA gate');

select tst.login_aal('00000000-0000-0000-0000-000000000016', 'aal2');
select tst.ok(public.mfa_ok() and public.is_store_staff(),
              'roles: store manager gains inventory access with aal2');

select tst.login('00000000-0000-0000-0000-000000000008'); -- student
select tst.ok((select count(*) = 0 from public.inventory_items),
              'inventory: student cannot read store items');
select tst.ok((select count(*) = 0 from public.daily_meals),
              'meals: student cannot read staff meal planning');
select tst.fails($$select public.record_inventory_purchase(
  'd0000000-0000-0000-0000-000000000001', 1, 'kg', 100, 100,
  null, null, 'cash', false, null
)$$, 'inventory: student cannot record purchases');
select tst.fails($$select public.issue_inventory_to_kitchen(
  'd0000000-0000-0000-0000-000000000001', 1, 'kg', current_date,
  'lunch', null, null
)$$, 'inventory: student cannot issue stock');

select tst.login('00000000-0000-0000-0000-000000000013'); -- other-college admin
select tst.ok((select count(*) = 0 from public.inventory_items),
              'inventory: other tenant cannot read store items');
select tst.fails($$select public.record_inventory_purchase(
  'd0000000-0000-0000-0000-000000000001', 1, 'kg', 100, 100,
  null, null, 'cash', false, null
)$$, 'inventory: other tenant cannot purchase into this store');

select tst.login_aal('00000000-0000-0000-0000-000000000016', 'aal2'); -- warden / store manager
select tst.ok((select count(*) = 1 from public.inventory_items where name = 'pgTAP Rice'),
              'inventory: approved warden can read store items');
select tst.succeeds($$select public.record_inventory_purchase(
  'd0000000-0000-0000-0000-000000000001', 2, 'kg', 150, 300,
  'Test Supplier', 'TEST-INV-1', 'cash', false, 'pgTAP purchase'
)$$, 'inventory: warden records purchase through RPC');
select tst.ok((
  select current_stock = 12
  from public.inventory_items
  where id = 'd0000000-0000-0000-0000-000000000001'
), 'inventory: purchase updates stock atomically');
select tst.succeeds($$select public.issue_inventory_to_kitchen(
  'd0000000-0000-0000-0000-000000000001', 2, 'kg', current_date,
  'lunch', 'Kitchen', 'pgTAP issue'
)$$, 'inventory: warden issues stock through RPC');
select tst.ok((
  select current_stock = 10
  from public.inventory_items
  where id = 'd0000000-0000-0000-0000-000000000001'
), 'inventory: kitchen issue decrements stock atomically');
select tst.fails($$select public.issue_inventory_to_kitchen(
  'd0000000-0000-0000-0000-000000000001', 20, 'kg', current_date,
  'lunch', 'Kitchen', 'excess issue'
)$$, 'inventory: issue cannot reduce stock below zero');
select tst.ok((
  select current_stock = 10
  from public.inventory_items
  where id = 'd0000000-0000-0000-0000-000000000001'
), 'inventory: rejected issue leaves stock unchanged');
select tst.succeeds($$insert into public.daily_meals (
  org_id, meal_date, meal_type, menu_items, expected_count
) values (
  public.default_org_id(), current_date, 'dinner', 'Rice and dhal', 20
)$$, 'meals: warden can schedule a meal');
select tst.fails($$insert into public.inventory_movements (
  org_id, item_id, movement_type, quantity, unit, base_quantity
) values (
  public.default_org_id(), 'd0000000-0000-0000-0000-000000000001',
  'adjustment', 1, 'kg', 1
)$$, 'inventory: movement log writes must use guarded RPCs');

select tst.login('00000000-0000-0000-0000-000000000008'); -- student
select tst.ok((select count(*) = 0 from public.inventory_movements),
              'inventory: student cannot read movement history');
select tst.ok((select count(*) = 0 from public.daily_meals),
              'meals: student cannot read scheduled meals');

select tst.logout();
update public.organizations
   set require_mfa_for_staff = false
 where id = public.default_org_id();
delete from auth.mfa_factors
 where user_id = '00000000-0000-0000-0000-000000000016';

-- ---------------------------------------------------------------------------
select tst.logout();
\echo '-----------------------------------------------'
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from tst.results;
select name, detail from tst.results where not ok;
do $$ begin
  if exists (select 1 from tst.results where not ok) then
    raise exception 'RLS/ERP tests failed';
  end if;
end $$;
