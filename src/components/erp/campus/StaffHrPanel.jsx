import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { AsyncView, Badge, Button, Card, Field, Icon, Input, Modal, PageHeader, Select, StatusBadge, Table, Tabs, useAsync, useLang } from '../ui';
import { deleteRow, downloadCsv, formatDate, formatMoney, insertRow, query, queryAll, rpc, today, updateRow } from '../../../lib/erp/rpc';
import { ClassSelect } from './common';
import { useAction } from './hooks';
import StaffRecord from './StaffRecord';
import { useUrlState } from '../../../lib/useTabParam';
import { appConfirm, appPrompt } from '../../../lib/appDialog';

const ATT = ['present', 'half_day', 'leave', 'absent', 'holiday'];
const ATT_LABEL = { present: ['Present', 'حاضر'], half_day: ['Half day', 'نصف يوم'], leave: ['Leave', 'إجازة'], absent: ['Absent', 'غائب'], holiday: ['Holiday', 'عطلة'] };

function compareIndexNo(a, b) {
  const sa = String(a || '').trim();
  const sb = String(b || '').trim();
  if (!sa && !sb) return 0;
  if (!sa) return 1;
  if (!sb) return -1;
  return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: 'base' });
}

function Directory() {
  const { t } = useLang();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [cls, setCls] = useState('');
  const [arrearsOnly, setArrearsOnly] = useState(false);
  const [sortBy, setSortBy] = useState('index_no');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selectedId, setSelectedId] = useState(null);

  const [state, reload] = useAsync(async () => {
    const [profiles, advances] = await Promise.all([
      queryAll(
        'profiles',
        (b) =>
          b.select('id, full_name, email, phone, index_number, class_number, account_type, role, is_approved, assigned_tutor_role, extra_roles, created_at, staff_hr(employee_no, department, job_title, status, employment_type)')
            .in('account_type', ['tutor', 'staff'])
            .order('index_number', { ascending: true, nullsFirst: false })
            .order('full_name')
            .order('id'),
        { pageSize: 400, maxRows: 20000 },
      ),
      queryAll(
        'staff_advances',
        (b) => b.select('profile_id, amount, recovered_amount').eq('status', 'active'),
        { pageSize: 500, maxRows: 20000 },
      ).catch(() => []),
    ]);

    const arrearsMap = {};
    (advances || []).forEach((a) => {
      const bal = Math.max(0, Number(a.amount || 0) - Number(a.recovered_amount || 0));
      if (bal > 0) arrearsMap[a.profile_id] = (arrearsMap[a.profile_id] || 0) + bal;
    });

    return (profiles || []).map((p) => {
      const hr = (Array.isArray(p.staff_hr) ? p.staff_hr[0] : p.staff_hr) || null;
      return {
        ...p,
        _hr: hr,
        _indexNo: p.index_number || hr?.employee_no || '',
        _arrears: Math.round((arrearsMap[p.id] || 0) * 100) / 100,
      };
    });
  }, []);

  const hrOf = (p) => p._hr || (Array.isArray(p.staff_hr) ? p.staff_hr[0] : p.staff_hr) || null;

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = (state.data || []).filter((p) => {
      if (type && p.account_type !== type) return false;
      if (cls && String(p.class_number || '') !== cls) return false;
      if (arrearsOnly && p._arrears <= 0) return false;
      if (!needle) return true;
      const hr = hrOf(p);
      return [p.full_name, p.email, p.phone, p.index_number, hr?.employee_no, hr?.department, hr?.job_title]
        .some((v) => (v || '').toLowerCase().includes(needle));
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'arrears_desc') {
        return b._arrears - a._arrears || compareIndexNo(a._indexNo, b._indexNo);
      }
      if (sortBy === 'class_index') {
        return (Number(a.class_number || 999) - Number(b.class_number || 999)) || compareIndexNo(a._indexNo, b._indexNo);
      }
      if (sortBy === 'name') {
        return String(a.full_name || '').localeCompare(String(b.full_name || ''));
      }
      return compareIndexNo(a._indexNo, b._indexNo) || String(a.full_name || '').localeCompare(String(b.full_name || ''));
    });
  }, [state.data, q, type, cls, arrearsOnly, sortBy]);

  useEffect(() => {
    setPage(1);
  }, [q, type, cls, arrearsOnly, sortBy, pageSize]);

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => rows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [rows, safePage, pageSize],
  );
  const totalArrears = useMemo(
    () => rows.reduce((s, r) => s + Number(r._arrears || 0), 0),
    [rows],
  );

  const selected = (state.data || []).find((p) => p.id === selectedId);
  const exportCsv = () => downloadCsv('employees.csv', rows.map((p) => {
    const hr = hrOf(p) || {};
    return {
      index_no: p._indexNo,
      employee_no: hr.employee_no,
      class: p.class_number || '',
      name: p.full_name,
      email: p.email,
      phone: p.phone,
      type: p.account_type,
      department: hr.department,
      job_title: hr.job_title,
      advance_arrears: p._arrears,
      status: hr.status,
      roles: [p.assigned_tutor_role, ...(p.extra_roles || [])].filter((x) => x && x !== 'none').join(' '),
    };
  }));

  return (
    <Card
      title={`${t('Employees', 'الموظفون')} (${rows.length}) · ${t('Advance arrears', 'متأخرات السلف')}: ${formatMoney(totalArrears)}`}
      actions={<><Button size="sm" variant="secondary" onClick={exportCsv} disabled={!rows.length}>{t('CSV', 'CSV')}</Button><Button size="sm" variant="secondary" onClick={reload}>{t('Refresh', 'تحديث')}</Button></>}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search name, index, no., dept…', 'ابحث…')} />
        <Select value={type} onChange={(e) => setType(e.target.value)} placeholder={t('Tutors & staff', 'المعلمون والموظفون')} options={[
          { value: 'tutor', label: t('Tutors', 'المعلمون') }, { value: 'staff', label: t('Non-teaching staff', 'الموظفون') },
        ]} />
        <ClassSelect value={cls} onChange={setCls} allLabel={t('All classes', 'كل الصفوف')} />
        <Select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          options={[
            { value: 'index_no', label: t('Sort: Index / Emp No', 'ترتيب: الرقم الوظيفي') },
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
            <Table rows={pageRows} empty={t('No employees.', 'لا يوجد موظفون.')} columns={[
              { key: 'no', label: t('Index / No.', 'الرقم'), render: (p) => <span className="font-mono text-xs">{p._indexNo || '—'}</span> },
              { key: 'full_name', label: t('Name', 'الاسم'), render: (p) => <button type="button" className="text-emerald-300 hover:underline text-start font-medium" onClick={() => setSelectedId(p.id)}>{p.full_name || p.email}</button> },
              { key: 'class_number', label: t('Class', 'الصف'), render: (p) => p.class_number || '—' },
              { key: 'account_type', label: t('Type', 'النوع') },
              { key: 'job', label: t('Department / title', 'القسم / المسمى'), render: (p) => [hrOf(p)?.department, hrOf(p)?.job_title].filter(Boolean).join(' · ') || '—' },
              {
                key: 'arrears',
                label: t('Arrears', 'المتأخرات'),
                render: (p) => p._arrears > 0 ? <Badge tone="amber">{formatMoney(p._arrears)}</Badge> : <Badge tone="green">{t('Clear', 'خالص')}</Badge>,
              },
              { key: 'roles', label: t('Roles', 'الأدوار'), render: (p) => (
                <div className="flex flex-wrap gap-1">
                  {p.role !== 'user' && <Badge tone="red">{p.role}</Badge>}
                  {p.assigned_tutor_role && p.assigned_tutor_role !== 'none' && <Badge tone="blue">{p.assigned_tutor_role}</Badge>}
                  {(p.extra_roles || []).map((r) => <Badge key={r}>{r}</Badge>)}
                </div>
              ) },
              { key: 'status', label: t('Status', 'الحالة'), render: (p) => (hrOf(p) ? <StatusBadge status={hrOf(p).status} /> : <Badge>{t('no record', 'بدون سجل')}</Badge>) },
              { key: 'is_approved', label: t('Access', 'الوصول'), render: (p) => (p.is_approved ? <Badge tone="green">{t('approved', 'معتمد')}</Badge> : <Badge tone="amber">{t('pending', 'معلق')}</Badge>) },
              { key: 'act', label: '', render: (p) => <Button size="sm" variant="ghost" onClick={() => setSelectedId(p.id)}>{t('Open', 'فتح')}</Button> },
            ]} />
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
      {selected && <StaffRecord key={selected.id} employee={selected} onClose={() => setSelectedId(null)} onChanged={reload} />}
    </Card>
  );
}

function AttendanceRegister() {
  const { t } = useLang();
  const auth = useAuth();
  const [busy, run] = useAction();
  const [date, setDate] = useState(today());
  const [marks, setMarks] = useState({});
  const [state, reload] = useAsync(async () => {
    const [emps, att] = await Promise.all([
      query('profiles', (q) => q.select('id, full_name, account_type').in('account_type', ['tutor', 'staff']).eq('is_approved', true).order('full_name')),
      query('staff_attendance', (q) => q.select('*').eq('date', date)),
    ]);
    return { emps, att };
  }, [date]);
  useEffect(() => {
    const by = Object.fromEntries((state.data?.att || []).map((a) => [a.profile_id, a]));
    setMarks(Object.fromEntries((state.data?.emps || []).map((e) => [e.id, { status: by[e.id]?.status || '', note: by[e.id]?.note || '', check_in: by[e.id]?.check_in, check_out: by[e.id]?.check_out }])));
  }, [state.data]);
  const save = async () => {
    const rows = Object.entries(marks).filter(([, v]) => v.status).map(([profile_id, v]) => ({ profile_id, date, status: v.status, note: v.note || null, marked_by: auth.user?.id }));
    if (!rows.length) return;
    const res = await run(() => query('staff_attendance', (q) => q.upsert(rows, { onConflict: 'profile_id,date' }).select('id')), (r) => `${r?.length ?? rows.length} ${t('records saved', 'سجل محفوظ')}`);
    if (res.ok) reload();
  };
  const fillPresent = () => setMarks((m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { ...v, status: v.status || 'present' }])));
  return (
    <Card title={t('Staff attendance register', 'سجل حضور الموظفين')}>
      <div className="flex flex-wrap gap-3 items-end mb-4">
        <div className="w-48"><Field label={t('Date', 'التاريخ')}><Input type="date" value={date} onChange={(e) => setDate(e.target.value || today())} /></Field></div>
        <Button variant="secondary" onClick={fillPresent}>{t('Mark unmarked as present', 'تحديد غير المسجلين كحاضرين')}</Button>
        <Button disabled={busy} onClick={save}>{t('Save register', 'حفظ السجل')}</Button>
      </div>
      <p className="text-xs text-gray-500 mb-3">{t('Absences and half days reduce pay in the payroll run.', 'الغياب ونصف اليوم يخصمان من الراتب.')}</p>
      <AsyncView state={state}>
        {(d) => (
          <Table rows={d.emps} empty={t('No employees.', 'لا يوجد موظفون.')} columns={[
            { key: 'full_name', label: t('Employee', 'الموظف') },
            { key: 'times', label: t('In / out', 'دخول / خروج'), render: (e) => `${marks[e.id]?.check_in || '—'} / ${marks[e.id]?.check_out || '—'}` },
            { key: 'status', label: t('Status', 'الحالة'), render: (e) => (
              <div className="flex flex-wrap gap-1">
                {ATT.map((s) => (
                  <button key={s} type="button" onClick={() => setMarks((m) => ({ ...m, [e.id]: { ...m[e.id], status: s } }))}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${marks[e.id]?.status === s ? 'bg-emerald-700 border-emerald-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-[#0B3B2E]'}`}>
                    {t(...ATT_LABEL[s])}
                  </button>
                ))}
              </div>
            ) },
            { key: 'note', label: t('Note', 'ملاحظة'), render: (e) => <div className="min-w-[160px]"><Input value={marks[e.id]?.note || ''} onChange={(ev) => setMarks((m) => ({ ...m, [e.id]: { ...m[e.id], note: ev.target.value } }))} /></div> },
          ]} />
        )}
      </AsyncView>
    </Card>
  );
}

function LeaveQueue() {
  const { t } = useLang();
  const auth = useAuth();
  const [busy, run] = useAction();
  const [status, setStatus] = useState('pending');
  const [state, reload] = useAsync(
    () => query('staff_leave_requests', (q) =>
      q.select('*, staff:profiles!profile_id(full_name), staff_leave_types(name, is_paid), reviewer:profiles!reviewed_by(full_name)')
        .eq('status', status).order('start_date', { ascending: status !== 'pending' ? false : true }).limit(500)),
    [status]
  );
  const review = async (r, approve) => {
    const note = await appPrompt({
      title: approve ? t('Approve Leave', 'اعتماد الإجازة') : t('Reject Leave', 'رفض الإجازة'),
      message: approve ? t('Approval note (optional):', 'ملاحظة الموافقة (اختياري):') : t('Reason for rejection:', 'سبب الرفض:'),
    });
    if (note === null) return;
    const res = await run(() => rpc('review_staff_leave', { p_request: r.id, p_approve: approve, p_note: note || null }), approve ? t('Leave approved', 'تمت الموافقة') : t('Leave rejected', 'تم الرفض'));
    if (res.ok) reload();
  };
  return (
    <Card title={t('Leave requests', 'طلبات الإجازة')} actions={
      <div className="w-40"><Select value={status} onChange={(e) => setStatus(e.target.value)} options={['pending', 'approved', 'rejected', 'cancelled'].map((s) => ({ value: s, label: s }))} /></div>
    }>
      <AsyncView state={state}>
        {(rows) => (
          <Table rows={rows} empty={t('No requests.', 'لا توجد طلبات.')} columns={[
            { key: 'staff', label: t('Employee', 'الموظف'), render: (r) => r.staff?.full_name },
            { key: 'type', label: t('Type', 'النوع'), render: (r) => <span>{r.staff_leave_types?.name}{r.staff_leave_types && !r.staff_leave_types.is_paid && <span className="text-xs text-amber-400 ms-1">({t('unpaid', 'غير مدفوعة')})</span>}</span> },
            { key: 'dates', label: t('Dates', 'التواريخ'), render: (r) => `${formatDate(r.start_date)} → ${formatDate(r.end_date)}` },
            { key: 'days', label: t('Days', 'الأيام') },
            { key: 'reason', label: t('Reason', 'السبب') },
            { key: 'review', label: t('Review', 'المراجعة'), render: (r) => (r.reviewed_at ? `${r.reviewer?.full_name || ''} · ${r.review_note || ''}` : '—') },
            { key: 'act', label: '', render: (r) => (r.status === 'pending' ? (
              <div className="flex gap-2">
                <Button size="sm" disabled={busy || r.profile_id === auth.user?.id} onClick={() => review(r, true)}>{t('Approve', 'موافقة')}</Button>
                <Button size="sm" variant="danger" disabled={busy || r.profile_id === auth.user?.id} onClick={() => review(r, false)}>{t('Reject', 'رفض')}</Button>
              </div>
            ) : null) },
          ]} />
        )}
      </AsyncView>
    </Card>
  );
}

function LeaveTypes({ canEdit }) {
  const { t } = useLang();
  const [busy, run] = useAction();
  const [modal, setModal] = useState(null);
  const [state, reload] = useAsync(() => query('staff_leave_types', (q) => q.select('*').order('code')), []);
  const save = async () => {
    const row = { code: modal.code.trim().toUpperCase(), name: modal.name.trim(), days_per_year: Number(modal.days_per_year) || 0, is_paid: Boolean(modal.is_paid), is_active: Boolean(modal.is_active) };
    const res = await run(() => (modal.id ? updateRow('staff_leave_types', modal.id, row) : insertRow('staff_leave_types', row)), t('Leave type saved', 'تم الحفظ'));
    if (res.ok) {
      setModal(null);
      reload();
    }
  };
  const remove = async (r) => {
    if (!(await appConfirm({ danger: true, message: t(`Delete leave type ${r.name}? Types already used cannot be deleted — deactivate them instead.`, `حذف ${r.name}؟ الأنواع المستخدمة لا تحذف — عطلها بدلًا من ذلك.`) }))) return;
    const res = await run(() => deleteRow('staff_leave_types', r.id), t('Deleted', 'تم الحذف'));
    if (res.ok) reload();
  };
  return (
    <Card title={t('Leave types', 'أنواع الإجازات')} actions={canEdit && <Button onClick={() => setModal({ code: '', name: '', days_per_year: '0', is_paid: true, is_active: true })}>{t('New type', 'نوع جديد')}</Button>}>
      <AsyncView state={state}>
        {(rows) => (
          <Table rows={rows} empty={t('No leave types.', 'لا توجد أنواع.')} columns={[
            { key: 'code', label: t('Code', 'الرمز') },
            { key: 'name', label: t('Name', 'الاسم') },
            { key: 'days_per_year', label: t('Days / year', 'أيام / سنة') },
            { key: 'is_paid', label: t('Paid', 'مدفوعة'), render: (r) => (r.is_paid ? <Badge tone="green">{t('paid', 'مدفوعة')}</Badge> : <Badge tone="amber">{t('unpaid', 'غير مدفوعة')}</Badge>) },
            { key: 'is_active', label: t('Active', 'نشط'), render: (r) => (r.is_active ? <Icon name="check_circle" className="text-emerald-500 text-[16px]" /> : '—') },
            { key: 'act', label: '', render: (r) => canEdit && (
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setModal({ ...r, days_per_year: String(r.days_per_year) })}>{t('Edit', 'تعديل')}</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => remove(r)}>{t('Delete', 'حذف')}</Button>
              </div>
            ) },
          ]} />
        )}
      </AsyncView>
      <Modal open={Boolean(modal)} title={t('Leave type', 'نوع الإجازة')} onClose={() => setModal(null)}
        footer={<><Button variant="ghost" onClick={() => setModal(null)}>{t('Cancel', 'إلغاء')}</Button><Button disabled={busy || !modal?.code || !modal?.name} onClick={save}>{t('Save', 'حفظ')}</Button></>}>
        {modal && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('Code', 'الرمز')}><Input value={modal.code} onChange={(e) => setModal({ ...modal, code: e.target.value })} /></Field>
            <Field label={t('Days per year', 'أيام في السنة')}><Input type="number" step="0.5" min="0" value={modal.days_per_year} onChange={(e) => setModal({ ...modal, days_per_year: e.target.value })} /></Field>
            <div className="col-span-2"><Field label={t('Name', 'الاسم')}><Input value={modal.name} onChange={(e) => setModal({ ...modal, name: e.target.value })} /></Field></div>
            <label className="flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" className="accent-emerald-600" checked={Boolean(modal.is_paid)} onChange={(e) => setModal({ ...modal, is_paid: e.target.checked })} />{t('Paid leave', 'إجازة مدفوعة')}</label>
            <label className="flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" className="accent-emerald-600" checked={Boolean(modal.is_active)} onChange={(e) => setModal({ ...modal, is_active: e.target.checked })} />{t('Active', 'نشط')}</label>
          </div>
        )}
      </Modal>
    </Card>
  );
}

export default function StaffHrPanel() {
  const { t } = useLang();
  const auth = useAuth();
  // In the URL (?staff=) so Back/Forward and links reach this tab.
  const [tab, setTab] = useUrlState('staff', 'directory');
  return (
    <div>
      <PageHeader title={t('HR & staff', 'الموارد البشرية')} subtitle={t('Employee records, roles, attendance and leave.', 'سجلات الموظفين والأدوار والحضور والإجازات.')} />
      <Tabs active={tab} onChange={setTab} tabs={[
        { id: 'directory', label: t('Employees', 'الموظفون') },
        { id: 'attendance', label: t('Attendance register', 'سجل الحضور') },
        { id: 'leave', label: t('Leave requests', 'طلبات الإجازة') },
        { id: 'types', label: t('Leave types', 'أنواع الإجازات') },
      ]} />
      {tab === 'directory' && <Directory />}
      {tab === 'attendance' && <AttendanceRegister />}
      {tab === 'leave' && <LeaveQueue />}
      {tab === 'types' && <LeaveTypes canEdit={auth.isHrStaff} />}
    </div>
  );
}
