-- Smoke test for 0099_branches.sql.
-- Creates a branch as the platform super admin, checks the hierarchy, admin
-- invite and audit entry, then accepts the invite and checks tenant isolation
-- for the branch admin and branch staff finance access. The whole test is
-- rolled back.
-- Run after supabase/tests/rls_erp_test.sql (needs its tst.* helpers and fixtures):
--   psql "$TEST_DATABASE_URL" -X -f supabase/tests/logic_branches_test.sql
-- Last line: passed | failed.
\set QUIET on
set client_min_messages = warning;
begin;
\o /dev/null

-- Keep this run's assertions isolated even though the transaction rolls back.
truncate tst.results;

select tst.login('00000000-0000-0000-0000-000000000099'); -- platform super admin

create temp table branch_create on commit drop as
select public.platform_create_branch(
  public.default_org_id(),
  'Smoke Branch',
  'فرع تجريبي',
  'SMK1',
  'branch-smoke@t.lk'
) as result;

create temp table branch_row on commit drop as
select (result ->> 'org_id')::uuid as org_id,
       (result ->> 'parent_org_id')::uuid as parent_org_id,
       result
from branch_create;

select tst.ok(
  (select org_id is not null and parent_org_id = public.default_org_id() from branch_row),
  'branch creation returns a child organization'
);

select tst.ok(
  (select o.parent_org_id = b.parent_org_id
          and o.status = 'active'
          and o.currency = (select currency from public.organizations where id = b.parent_org_id)
     from public.organizations o
     join branch_row b on o.id = b.org_id),
  'branch is stored under the parent with inherited settings'
);

select tst.ok(
  (select count(*) = 1
     from public.org_invitations i
     join branch_row b on i.org_id = b.org_id
    where lower(i.email) = 'branch-smoke@t.lk'
      and i.role = 'admin'),
  'branch admin invitation is created'
);

select tst.ok(
  (select count(*) = 1
     from public.audit_logs l
     join branch_row b on l.record_id = b.org_id::text
    where l.table_name = 'organizations'
      and l.new_data ->> 'source' = 'create_branch'),
  'branch creation is audited'
);

select tst.ok(
  (select count(*) = 1
     from public.platform_overview() v
     join branch_row b on v.org_id = b.org_id
    where v.parent_org_id = b.parent_org_id),
  'platform overview exposes the branch hierarchy'
);

-- Accept the invitation as the branch admin, then prove the tenant boundaries.
select tst.logout();
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
select '00000000-0000-0000-0000-000000000060', 'branch-smoke@t.lk',
       jsonb_build_object('account_type', 'guest', 'invite_token', i.token), now()
  from public.org_invitations i
  join branch_row b on i.org_id = b.org_id
 where lower(i.email) = 'branch-smoke@t.lk';

insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000061', 'branch-staff@t.lk',
   '{"account_type":"guest"}', now()),
  ('00000000-0000-0000-0000-000000000062', 'branch-student@t.lk',
   '{"account_type":"guest"}', now());

update public.profiles p
   set org_id = b.org_id,
       account_type = 'staff',
       full_name = 'Branch Accountant',
       role = 'user',
       assigned_tutor_role = 'accountant',
       is_approved = true
  from branch_row b
 where p.id = '00000000-0000-0000-0000-000000000061';

update public.profiles p
   set org_id = b.org_id,
       account_type = 'student',
       full_name = 'Branch Student',
       is_approved = true
  from branch_row b
 where p.id = '00000000-0000-0000-0000-000000000062';

insert into public.student_fees (org_id, student_id, month, total_due)
select b.org_id, '00000000-0000-0000-0000-000000000062', '2099-01', 1234.00
  from branch_row b;

select tst.ok(
  (select p.role = 'admin' and p.is_approved and p.org_id = b.org_id
     from public.profiles p
     join branch_row b on p.org_id = b.org_id
    where p.id = '00000000-0000-0000-0000-000000000060'),
  'branch admin invite creates an approved admin inside the branch'
);

select tst.ok(
  (select p.account_type = 'staff' and p.is_approved and p.org_id = b.org_id
     from public.profiles p
     join branch_row b on p.org_id = b.org_id
    where p.id = '00000000-0000-0000-0000-000000000061'),
  'branch staff fixture is approved inside the branch'
);

select tst.login('00000000-0000-0000-0000-000000000060');

select tst.ok(
  (select public.current_org_id() = b.org_id from branch_row b),
  'branch admin resolves to the branch tenant'
);
select tst.ok(
  (select count(*) = 0 from public.profiles where org_id = public.default_org_id()),
  'branch admin cannot see main college users'
);
select tst.ok(
  (select count(*) > 0 and bool_and(org_id = (select org_id from branch_row)) from public.profiles),
  'branch admin sees only its own branch directory'
);
select tst.ok(
  (select count(*) = 0 from public.student_fees where org_id = public.default_org_id()),
  'branch admin cannot see main college fees'
);
select tst.ok(
  (select count(*) > 0 from public.accounts),
  'branch admin has the branch chart of accounts'
);

select tst.login('00000000-0000-0000-0000-000000000061');

select tst.ok(public.is_fee_staff(), 'branch staff has fee access');
select tst.ok(
  (select count(*) = 1
          and bool_and(org_id = (select org_id from branch_row))
     from public.student_fees),
  'branch staff sees only its own branch finance data'
);

select tst.logout();

\o
\echo '----- branch smoke test -----'
select case when ok then 'PASS' else 'FAIL' end as result, name, left(detail, 110) as detail
from tst.results order by id;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from tst.results;
rollback;
