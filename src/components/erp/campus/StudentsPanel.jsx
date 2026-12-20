import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { AsyncView, Badge, Button, Card, Field, Input, Modal, PageHeader, Select, StatusBadge, Table, Tabs, useAsync, useLang } from '../ui';
import { downloadCsv, formatMoney, queryAll, rpc } from '../../../lib/erp/rpc';
import { createOrgUserAccount, listCollegeBranches } from '../../../lib/orgApi';
import { useTenant } from '../../../context/TenantContext';
import { toast } from 'react-toastify';
import { useUrlState } from '../../../lib/useTabParam';
import { ClassSelect } from './common';
import StudentDetail from './StudentDetail';
import StudentEnrolment from './StudentEnrolment';
import { ApprovalsTab, IndexNumbersTab, ParentLinksTab } from './StudentAdminTabs';
import ParentArrearsRemindModal from '../finance/ParentArrearsRemindModal';

function compareIndexNo(a, b) {
  const sa = String(a || '').trim();
  const sb = String(b || '').trim();
  if (!sa && !sb) return 0;
  if (!sa) return 1;
  if (!sb) return -1;
  return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: 'base' });
}

const EMPTY_NEW_STUDENT = {
  full_name: '',
  email: '',
  password: '',
  index_number: '',
  class_number: '',
  phone: '',
  admission_no: '',
  admission_date: '',
  date_of_birth: '',
  gender: '',
  nationality: 'Sri Lankan',
  address: '',
  city: '',
  guardian_name: '',
  guardian_relationship: '',
  guardian_phone: '',
  guardian_email: '',
  emergency_contact: '',
  branch_id: '',
};

export function Directory({ initialDetailTab = null, backLabel = null } = {}) {
  const { t } = useLang();
  const auth = useAuth();
  const { tenant } = useTenant();
  const canCreateStudent = auth.isAdmin || auth.isPrincipal || auth.isVP || auth.isAdmissionsStaff;
  const canAssignBranch = auth.isAdmin || auth.isPrincipal || auth.isSuperAdmin;
  const [branches, setBranches] = useState([]);
  const [q, setQ] = useState('');
  const [cls, setCls] = useState('');
  const [approval, setApproval] = useState('');
  const [arrearsOnly, setArrearsOnly] = useState(false);
  const [sortBy, setSortBy] = useState('index_no');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selected, setSelected] = useState(null);
  const [remindTarget, setRemindTarget] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newStudent, setNewStudent] = useState(EMPTY_NEW_STUDENT);

  useEffect(() => {
    if (!canAssignBranch) return;
    listCollegeBranches().then((rows) => setBranches(Array.isArray(rows) ? rows : [])).catch(() => {});
  }, [canAssignBranch, tenant?.id]);

  const [state, reload] = useAsync(async () => {
    const [profiles, openFees] = await Promise.all([
      queryAll(
        'profiles',
        (b) =>
          b.select('id, org_id, full_name, email, phone, index_number, class_number, is_approved, created_at, student_details(status, admission_no, guardian_name, guardian_phone)')
            .eq('account_type', 'student')
            .order('index_number', { ascending: true, nullsFirst: false })
            .order('full_name')
            .order('id'),
        { pageSize: 400, maxRows: 50000 },
      ),
      queryAll(
        'student_fees',
        (b) =>
          b.select('student_id, total_due, paid_amount')
            .in('status', ['unpaid', 'partial'])
            .is('cancelled_at', null),
        { pageSize: 1000, maxRows: 100000 },
      ).catch(() => []),
    ]);

    const arrearsMap = {};
    const openMonthsMap = {};
    (openFees || []).forEach((f) => {
      const bal = Math.max(0, Number(f.total_due || 0) - Number(f.paid_amount || 0));
      if (bal > 0) {
        arrearsMap[f.student_id] = (arrearsMap[f.student_id] || 0) + bal;
        openMonthsMap[f.student_id] = (openMonthsMap[f.student_id] || 0) + 1;
      }
    });

    return (profiles || []).map((s) => ({
      ...s,
      arrears: Math.round((arrearsMap[s.id] || 0) * 100) / 100,
      open_months: openMonthsMap[s.id] || 0,
    }));
  }, []);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = (state.data || []).filter((s) => {
      if (cls && String(s.class_number) !== cls) return false;
      if (approval === 'approved' && !s.is_approved) return false;
      if (approval === 'pending' && s.is_approved) return false;
      if (arrearsOnly && s.arrears <= 0) return false;
      if (!needle) return true;
      return [s.full_name, s.email, s.index_number, s.phone, s.student_details?.admission_no, s.student_details?.guardian_name, s.student_details?.guardian_phone]
        .some((v) => (v || '').toLowerCase().includes(needle));
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'arrears_desc') {
        return b.arrears - a.arrears || compareIndexNo(a.index_number, b.index_number);
      }
      if (sortBy === 'class_index') {
        return (Number(a.class_number || 999) - Number(b.class_number || 999)) || compareIndexNo(a.index_number, b.index_number);
      }
      if (sortBy === 'name') {
        return String(a.full_name || '').localeCompare(String(b.full_name || ''));
      }
      return compareIndexNo(a.index_number, b.index_number) || String(a.full_name || '').localeCompare(String(b.full_name || ''));
    });
  }, [state.data, q, cls, approval, arrearsOnly, sortBy]);

  useEffect(() => {
    setPage(1);
  }, [q, cls, approval, arrearsOnly, sortBy, pageSize]);

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => rows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [rows, safePage, pageSize],
  );
  const totalArrears = useMemo(
    () => rows.reduce((s, r) => s + Number(r.arrears || 0), 0),
    [rows],
  );

  const exportCsv = () =>
    downloadCsv('students.csv', rows.map((s) => ({
      index_no: s.index_number,
      name: s.full_name,
      class: s.class_number,
      arrears: s.arrears,
      open_months: s.open_months,
      email: s.email,
      phone: s.phone,
      approved: s.is_approved,
      status: s.student_details?.status || '',
      admission_no: s.student_details?.admission_no || '',
    })));

  if (selected) {
    return (
      <StudentDetail
        fullPage
        student={selected}
        initialTab={initialDetailTab}
        backLabel={backLabel}
        onClose={() => setSelected(null)}
        onChanged={() => {
          reload();
        }}
      />
    );
  }

  return (
    <Card
      title={`${t('Student directory', 'دليل الطلاب')} (${rows.length}) · ${t('Arrears', 'المتأخرات')}: ${formatMoney(totalArrears)}`}
      actions={
        <>
          {canCreateStudent && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setNewStudent({ ...EMPTY_NEW_STUDENT, branch_id: tenant?.id || '' });
                setCreateOpen(true);
              }}
            >
              + {t('Add Student', 'إضافة طالب')}
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={exportCsv} disabled={!rows.length}>{t('CSV', 'CSV')}</Button>
          <Button variant="secondary" size="sm" onClick={reload}>{t('Refresh', 'تحديث')}</Button>
        </>
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search name, index, e-mail, phone…', 'ابحث بالاسم أو الرقم أو البريد…')} />
        <ClassSelect value={cls} onChange={setCls} allLabel={t('All classes', 'كل الصفوف')} />
        <Select
          value={approval}
          onChange={(e) => setApproval(e.target.value)}
          placeholder={t('Any approval status', 'كل حالات الاعتماد')}
          options={[
            { value: 'approved', label: t('Approved', 'معتمد') },
            { value: 'pending', label: t('Pending approval', 'بانتظار الاعتماد') },
          ]}
        />
        <Select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          options={[
            { value: 'index_no', label: t('Sort: Index No', 'ترتيب: رقم القيد') },
            { value: 'class_index', label: t('Sort: Class & Index No', 'ترتيب: الصف والرقم') },
            { value: 'arrears_desc', label: t('Sort: Arrears (high → low)', 'ترتيب: المتأخرات') },
            { value: 'name', label: t('Sort: Name', 'ترتيب: الاسم') },
          ]}
        />
        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-gray-300 px-2">
          <input
            type="checkbox"
            checked={arrearsOnly}
            onChange={(e) => setArrearsOnly(e.target.checked)}
            className="accent-emerald-700"
          />
          {t('With arrears only', 'ذوو المتأخرات فقط')}
        </label>
      </div>
      <AsyncView state={state}>
        {() => (
          <>
            <Table
              rows={pageRows}
              empty={t('No students match.', 'لا يوجد طلاب مطابقون.')}
              columns={[
                { key: 'index_number', label: t('Index No', 'رقم القيد'), render: (r) => <span className="font-mono text-xs">{r.index_number || '—'}</span> },
                {
                  key: 'full_name',
                  label: t('Name', 'الاسم'),
                  render: (r) => (
                    <button type="button" className="text-emerald-300 hover:underline text-start font-medium" onClick={() => setSelected(r)}>
                      {r.full_name || r.email}
                    </button>
                  ),
                },
                { key: 'class_number', label: t('Class', 'الصف'), render: (r) => r.class_number || '—' },
                {
                  key: 'arrears',
                  label: t('Arrears', 'المتأخرات'),
                  render: (r) =>
                    r.arrears > 0 ? (
                      <Badge tone="amber">{formatMoney(r.arrears)} ({r.open_months})</Badge>
                    ) : (
                      <Badge tone="green">{t('Clear', 'خالص')}</Badge>
                    ),
                },
                { key: 'phone', label: t('Phone', 'الهاتف'), render: (r) => r.phone || r.student_details?.guardian_phone || '—' },
                { key: 'status', label: t('Record', 'السجل'), render: (r) => (r.student_details ? <StatusBadge status={r.student_details.status} /> : <Badge>{t('no record', 'بدون سجل')}</Badge>) },
                { key: 'is_approved', label: t('Approval', 'الاعتماد'), render: (r) => (r.is_approved ? <Badge tone="green">{t('approved', 'معتمد')}</Badge> : <Badge tone="amber">{t('pending', 'معلق')}</Badge>) },
                {
                  key: 'act',
                  label: '',
                  render: (r) => (
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="ghost" onClick={() => setSelected(r)}>{t('Fee Ledger', 'سجل الرسوم')}</Button>
                      {r.arrears > 0 && (
                        <Button size="sm" variant="secondary" onClick={() => setRemindTarget(r)}>{t('Remind', 'تذكير')}</Button>
                      )}
                    </div>
                  ),
                },
              ]}
            />
            {rows.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 mt-4 text-xs text-slate-600 dark:text-gray-400">
                <div className="flex items-center gap-2">
                  <span>
                    {t('Showing', 'عرض')} {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, rows.length)} {t('of', 'من')} {rows.length}
                  </span>
                  <Select
                    value={String(pageSize)}
                    onChange={(e) => setPageSize(Number(e.target.value))}
                    options={[25, 50, 100].map((n) => ({ value: String(n), label: `${n} / ${t('page', 'صفحة')}` }))}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    {t('Previous', 'السابق')}
                  </Button>
                  <span>{t('Page', 'صفحة')} {safePage} / {totalPages}</span>
                  <Button size="sm" variant="secondary" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                    {t('Next', 'التالي')}
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </AsyncView>
      {remindTarget && (
        <ParentArrearsRemindModal
          student={remindTarget}
          onClose={() => setRemindTarget(null)}
          onDone={reload}
        />
      )}
      {createOpen && (
        <Modal open onClose={() => !creating && setCreateOpen(false)} title={t('Add / Create Student', 'إضافة / إنشاء طالب')}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newStudent.full_name.trim() || !newStudent.email.trim() || !newStudent.password) {
                toast.error(t('Name, email, and password are required.', 'الاسم والبريد وكلمة المرور مطلوبة.'));
                return;
              }
              setCreating(true);
              try {
                const res = await createOrgUserAccount({
                  username: newStudent.full_name.trim(),
                  email: newStudent.email.trim(),
                  password: newStudent.password,
                  phone: newStudent.phone.trim() || null,
                  accountType: 'student',
                  isApproved: true,
                });
                const uid = res?.id || res?.user_id;
                if (uid) {
                  await rpc('upsert_student_details_admin', {
                    p_profile_id: uid,
                    p_full_name: newStudent.full_name.trim(),
                    p_phone: newStudent.phone.trim() || null,
                    p_index_number: newStudent.index_number.trim() || null,
                    p_class_number: newStudent.class_number ? Number(newStudent.class_number) : null,
                    p_is_approved: true,
                    p_branch_id: newStudent.branch_id || null,
                    p_admission_no: newStudent.admission_no.trim() || null,
                    p_admission_date: newStudent.admission_date || null,
                    p_date_of_birth: newStudent.date_of_birth || null,
                    p_gender: newStudent.gender || null,
                    p_nationality: newStudent.nationality.trim() || 'Sri Lankan',
                    p_address: newStudent.address.trim() || null,
                    p_city: newStudent.city.trim() || null,
                    p_guardian_name: newStudent.guardian_name.trim() || null,
                    p_guardian_relationship: newStudent.guardian_relationship.trim() || null,
                    p_guardian_phone: newStudent.guardian_phone.trim() || null,
                    p_guardian_email: newStudent.guardian_email.trim() || null,
                    p_emergency_contact: newStudent.emergency_contact.trim() || null,
                  });
                }
                toast.success(t('Student account created.', 'تم إنشاء حساب الطالب.'));
                setCreateOpen(false);
                setNewStudent({ ...EMPTY_NEW_STUDENT, branch_id: tenant?.id || '' });
                reload();
              } catch (err) {
                toast.error(err?.message || t('Could not create student', 'تعذر إنشاء الطالب'));
              } finally {
                setCreating(false);
              }
            }}
            className="space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[65vh] overflow-y-auto pr-1">
              <Field label={t('Full name', 'الاسم الكامل')}>
                <Input value={newStudent.full_name} onChange={(e) => setNewStudent((s) => ({ ...s, full_name: e.target.value }))} required />
              </Field>
              <Field label={t('Email / username', 'البريد الإلكتروني')}>
                <Input type="email" value={newStudent.email} onChange={(e) => setNewStudent((s) => ({ ...s, email: e.target.value }))} required />
              </Field>
              <Field label={t('Password', 'كلمة المرور')}>
                <Input type="password" minLength={8} value={newStudent.password} onChange={(e) => setNewStudent((s) => ({ ...s, password: e.target.value }))} required />
              </Field>
              <Field label={t('Index number', 'رقم القيد')}>
                <Input value={newStudent.index_number} onChange={(e) => setNewStudent((s) => ({ ...s, index_number: e.target.value }))} placeholder="KH-2026-001" />
              </Field>
              <Field label={t('Class (1–7)', 'الصف')}>
                <Input type="number" min="1" max="7" value={newStudent.class_number} onChange={(e) => setNewStudent((s) => ({ ...s, class_number: e.target.value }))} />
              </Field>
              <Field label={t('Phone', 'الهاتف')}>
                <Input value={newStudent.phone} onChange={(e) => setNewStudent((s) => ({ ...s, phone: e.target.value }))} />
              </Field>
              {canAssignBranch && branches.length > 1 && (
                <Field label={t('Branch / campus', 'الفرع')}>
                  <Select
                    value={newStudent.branch_id || tenant?.id || ''}
                    onChange={(e) => setNewStudent((s) => ({ ...s, branch_id: e.target.value }))}
                    options={branches.map((b) => ({
                      value: b.org_id,
                      label: b.parent_org_id ? `↳ ${b.name_en} (${b.code})` : `${b.name_en} (${t('Main', 'الرئيسي')})`,
                    }))}
                  />
                </Field>
              )}
              <Field label={t('Admission no.', 'رقم القبول')}>
                <Input value={newStudent.admission_no} onChange={(e) => setNewStudent((s) => ({ ...s, admission_no: e.target.value }))} />
              </Field>
              <Field label={t('Admission date', 'تاريخ القبول')}>
                <Input type="date" value={newStudent.admission_date} onChange={(e) => setNewStudent((s) => ({ ...s, admission_date: e.target.value }))} />
              </Field>
              <Field label={t('Date of birth', 'تاريخ الميلاد')}>
                <Input type="date" value={newStudent.date_of_birth} onChange={(e) => setNewStudent((s) => ({ ...s, date_of_birth: e.target.value }))} />
              </Field>
              <Field label={t('Gender', 'الجنس')}>
                <Select
                  value={newStudent.gender}
                  onChange={(e) => setNewStudent((s) => ({ ...s, gender: e.target.value }))}
                  placeholder="—"
                  options={[{ value: 'male', label: t('Male', 'ذكر') }, { value: 'female', label: t('Female', 'أنثى') }]}
                />
              </Field>
              <Field label={t('Address', 'العنوان')}>
                <Input value={newStudent.address} onChange={(e) => setNewStudent((s) => ({ ...s, address: e.target.value }))} />
              </Field>
              <Field label={t('City', 'المدينة')}>
                <Input value={newStudent.city} onChange={(e) => setNewStudent((s) => ({ ...s, city: e.target.value }))} />
              </Field>
              <Field label={t('Guardian name', 'اسم ولي الأمر')}>
                <Input value={newStudent.guardian_name} onChange={(e) => setNewStudent((s) => ({ ...s, guardian_name: e.target.value }))} />
              </Field>
              <Field label={t('Relationship', 'صلة القرابة')}>
                <Input value={newStudent.guardian_relationship} onChange={(e) => setNewStudent((s) => ({ ...s, guardian_relationship: e.target.value }))} />
              </Field>
              <Field label={t('Guardian phone', 'هاتف ولي الأمر')}>
                <Input value={newStudent.guardian_phone} onChange={(e) => setNewStudent((s) => ({ ...s, guardian_phone: e.target.value }))} />
              </Field>
              <Field label={t('Guardian e-mail', 'بريد ولي الأمر')}>
                <Input type="email" value={newStudent.guardian_email} onChange={(e) => setNewStudent((s) => ({ ...s, guardian_email: e.target.value }))} />
              </Field>
              <Field label={t('Emergency contact', 'جهة اتصال الطوارئ')}>
                <Input value={newStudent.emergency_contact} onChange={(e) => setNewStudent((s) => ({ ...s, emergency_contact: e.target.value }))} />
              </Field>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" disabled={creating} onClick={() => setCreateOpen(false)}>
                {t('Cancel', 'إلغاء')}
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? t('Creating…', 'جارٍ الإنشاء…') : t('Create Student', 'إنشاء الطالب')}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </Card>
  );
}

export default function StudentsPanel() {
  const { t } = useLang();
  const auth = useAuth();
  const [tab, setTab] = useUrlState('sttab', 'directory');
  const canApprove = auth.isAdmin || auth.isPrincipal || auth.isVP;
  const tabs = [
    { id: 'directory', label: t('Directory', 'الدليل') },
    canApprove && { id: 'approvals', label: t('Approvals', 'الاعتمادات') },
    auth.isAdmissionsStaff && { id: 'index', label: t('Index numbers', 'أرقام القيد') },
    (auth.isAcademicAdmin || auth.isAdmissionsStaff) && { id: 'enrol', label: t('Enrolment & promotion', 'التسجيل والترفيع') },
    auth.isAdmissionsStaff && { id: 'links', label: t('Parent links', 'ربط أولياء الأمور') },
  ].filter(Boolean);
  const active = tabs.find((x) => x.id === tab) ? tab : 'directory';
  return (
    <div>
      <PageHeader title={t('Students', 'الطلاب')} subtitle={t('Records, approvals, enrolment and parent links.', 'السجلات والاعتمادات والتسجيل وربط أولياء الأمور.')} />
      <Tabs tabs={tabs} active={active} onChange={setTab} />
      {active === 'directory' && <Directory />}
      {active === 'approvals' && <ApprovalsTab canApprove={canApprove} />}
      {active === 'index' && <IndexNumbersTab canManage={auth.isAdmissionsStaff} />}
      {active === 'enrol' && <StudentEnrolment canEnroll={auth.isAcademicAdmin || auth.isAdmissionsStaff} canPromote={auth.isAcademicAdmin} />}
      {active === 'links' && <ParentLinksTab canReview={auth.isAdmissionsStaff} />}
    </div>
  );
}
