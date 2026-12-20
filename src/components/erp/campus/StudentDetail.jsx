import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { useTenant } from '../../../context/TenantContext';
import { listCollegeBranches } from '../../../lib/orgApi';
import { AsyncView, Badge, Button, Card, ErrorNote, Field, Input, Loading, Select, Stat, StatusBadge, Table, Tabs, Textarea, useAsync, useLang } from '../ui';
import { deleteRow, formatDate, insertRow, query, rpc, updateRow } from '../../../lib/erp/rpc';
import { classOptions } from '../../../lib/erp/campusApi';
import { KeyValue, WideModal } from './common';
import { useAction } from './hooks';
import { printRecord } from '../../../lib/printReport';
import StudentFeeLedger from '../finance/StudentFeeLedger';

const EMPTY = {
  full_name: '', phone: '', index_number: '', class_number: '', branch_id: '',
  admission_no: '', admission_date: '', date_of_birth: '', gender: '', nationality: 'Sri Lankan', national_id: '',
  address: '', city: '', guardian_name: '', guardian_relationship: '', guardian_phone: '', guardian_email: '',
  emergency_contact: '', blood_group: '', medical_notes: '', previous_school: '', status: 'active', status_reason: '',
};
const STATUSES = ['active', 'suspended', 'graduated', 'withdrawn', 'transferred', 'alumni'];

function DetailsForm({ student, canEdit, canTransition, onSaved }) {
  const { t, lang } = useLang();
  const auth = useAuth();
  const { tenant } = useTenant();
  const canAssignBranch = auth.isAdmin || auth.isPrincipal || auth.isSuperAdmin;
  const [branches, setBranches] = useState([]);
  const [busy, run] = useAction();
  const [state, reload] = useAsync(
    () => query('student_details', (q) => q.select('*').eq('profile_id', student.id).maybeSingle()),
    [student.id]
  );
  useEffect(() => {
    if (!canAssignBranch) return;
    listCollegeBranches().then((rows) => setBranches(Array.isArray(rows) ? rows : [])).catch(() => {});
  }, [canAssignBranch, tenant?.id]);
  const [form, setForm] = useState(EMPTY);
  useEffect(() => {
    const next = {
      ...EMPTY,
      full_name: student.full_name ?? '',
      phone: student.phone ?? '',
      index_number: student.index_number ?? '',
      class_number: student.class_number != null ? String(student.class_number) : '',
      branch_id: student.org_id || tenant?.id || '',
    };
    if (state.data) {
      Object.keys(EMPTY).forEach((k) => {
        if (['full_name', 'phone', 'index_number', 'class_number', 'branch_id'].includes(k)) return;
        next[k] = state.data[k] ?? '';
      });
    }
    if (state.data || !state.loading) setForm(next);
  }, [state.data, state.loading, student, tenant?.id]);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    const prevStatus = state.data?.status || 'active';
    const nextStatus = form.status || 'active';
    const res = await run(
      () => rpc('upsert_student_details_admin', {
        p_profile_id: student.id,
        p_full_name: form.full_name.trim() || null,
        p_phone: form.phone.trim(),
        p_index_number: form.index_number.trim(),
        p_class_number: form.class_number ? Number(form.class_number) : null,
        p_branch_id: canAssignBranch && form.branch_id ? form.branch_id : null,
        p_admission_no: form.admission_no.trim() || null,
        p_admission_date: form.admission_date || null,
        p_date_of_birth: form.date_of_birth || null,
        p_gender: form.gender || null,
        p_nationality: form.nationality.trim() || null,
        p_national_id: form.national_id.trim() || null,
        p_address: form.address.trim() || null,
        p_city: form.city.trim() || null,
        p_guardian_name: form.guardian_name.trim() || null,
        p_guardian_relationship: form.guardian_relationship.trim() || null,
        p_guardian_phone: form.guardian_phone.trim() || null,
        p_guardian_email: form.guardian_email.trim() || null,
        p_emergency_contact: form.emergency_contact.trim() || null,
        p_blood_group: form.blood_group.trim() || null,
        p_medical_notes: form.medical_notes.trim() || null,
        p_previous_school: form.previous_school.trim() || null,
      }),
      t('Student record saved', 'تم حفظ سجل الطالب')
    );
    if (!res.ok) return;
    if (nextStatus !== prevStatus) {
      if (!canTransition) {
        window.alert(t('Only the principal or admin can change lifecycle status.', 'يمكن للمدير أو المسؤول فقط تغيير حالة دورة الحياة.'));
        reload();
        return;
      }
      const tr = await run(
        () => rpc('transition_student_status', {
          p_student: student.id,
          p_to_status: nextStatus,
          p_reason: form.status_reason || t('Status updated from student record', 'تم تحديث الحالة من سجل الطالب'),
          p_evidence: {},
        }),
        t('Lifecycle status updated', 'تم تحديث حالة السجل')
      );
      if (!tr.ok) {
        reload();
        return;
      }
    }
    reload();
    onSaved?.();
  };

  if (state.loading && !state.data) return <Loading />;
  if (state.error) return <ErrorNote error={state.error} />;
  const f = (k, label, type = 'text') => (
    <Field label={label}>
      <Input type={type} value={form[k] || ''} onChange={set(k)} disabled={!canEdit} />
    </Field>
  );
  return (
    <form onSubmit={save} className="space-y-4">
      {!state.data && <p className="text-sm text-amber-300">{t('No student record yet — fill in and save to create it.', 'لا يوجد سجل بعد — املأ واحفظ لإنشائه.')}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {f('full_name', t('Full name', 'الاسم الكامل'))}
        {f('phone', t('Student phone', 'هاتف الطالب'), 'tel')}
        {f('index_number', t('Index no.', 'رقم القيد'))}
        <Field label={t('Class (1–7)', 'الصف')}>
          <Select value={form.class_number || ''} onChange={set('class_number')} disabled={!canEdit} options={classOptions(t)} placeholder="—" />
        </Field>
        {canAssignBranch && branches.length > 1 && (
          <Field label={t('Branch / campus', 'الفرع')}>
            <Select
              value={form.branch_id || ''}
              onChange={set('branch_id')}
              disabled={!canEdit}
              options={branches.map((b) => ({
                value: b.org_id,
                label: b.parent_org_id ? `↳ ${b.name_en} (${b.code})` : `${b.name_en} (${t('Main', 'الرئيسي')})`,
              }))}
            />
          </Field>
        )}
        {f('admission_no', t('Admission no.', 'رقم القبول'))}
        {f('admission_date', t('Admission date', 'تاريخ القبول'), 'date')}
        {f('date_of_birth', t('Date of birth', 'تاريخ الميلاد'), 'date')}
        <Field label={t('Gender', 'الجنس')}>
          <Select value={form.gender || ''} onChange={set('gender')} disabled={!canEdit} placeholder="—"
            options={[{ value: 'male', label: t('Male', 'ذكر') }, { value: 'female', label: t('Female', 'أنثى') }]} />
        </Field>
        {f('nationality', t('Nationality', 'الجنسية'))}
        {f('national_id', t('National ID / birth cert.', 'رقم الهوية'))}
        {f('address', t('Address', 'العنوان'))}
        {f('city', t('City', 'المدينة'))}
        {f('previous_school', t('Previous school', 'المدرسة السابقة'))}
        {f('guardian_name', t('Guardian name', 'اسم ولي الأمر'))}
        {f('guardian_relationship', t('Relationship', 'صلة القرابة'))}
        {f('guardian_phone', t('Guardian phone', 'هاتف ولي الأمر'), 'tel')}
        {f('guardian_email', t('Guardian e-mail', 'بريد ولي الأمر'), 'email')}
        {f('emergency_contact', t('Emergency contact', 'جهة اتصال الطوارئ'))}
        {f('blood_group', t('Blood group', 'فصيلة الدم'))}
        <Field label={t('Status', 'الحالة')}>
          <Select value={form.status} onChange={set('status')} disabled={!canTransition} options={STATUSES.map((s) => ({ value: s, label: s }))} />
        </Field>
        {f('status_reason', t('Status reason', 'سبب الحالة'))}
      </div>
      <Field label={t('Medical notes', 'ملاحظات طبية')}>
        <Textarea value={form.medical_notes || ''} onChange={set('medical_notes')} disabled={!canEdit} />
      </Field>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!canEdit && (
          <p className="text-xs text-gray-500 me-auto">{t('Read only — editing requires academic or admissions staff.', 'للقراءة فقط — التعديل لطاقم الشؤون الأكاديمية أو القبول.')}</p>
        )}
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            const v = state.data || {};
            try {
              printRecord({
                title: t('Student profile', 'ملف الطالب'),
                subtitle: `${student.full_name || ''} · ${student.index_number || ''}`,
                dir: document.documentElement.dir || 'ltr',
                lang,
                sections: [
                  { title: t('Student', 'الطالب'), items: [
                    [t('Name', 'الاسم'), student.full_name], [t('Index no.', 'رقم القيد'), student.index_number],
                    [t('Class', 'الصف'), student.class_number], [t('Status', 'الحالة'), v.status || 'active'],
                    [t('Admission no.', 'رقم القبول'), v.admission_no], [t('Admission date', 'تاريخ القبول'), v.admission_date],
                    [t('Date of birth', 'تاريخ الميلاد'), v.date_of_birth], [t('Gender', 'الجنس'), v.gender],
                    [t('Nationality', 'الجنسية'), v.nationality], [t('National ID / birth cert.', 'رقم الهوية'), v.national_id],
                    [t('Blood group', 'فصيلة الدم'), v.blood_group], [t('Previous school', 'المدرسة السابقة'), v.previous_school],
                  ] },
                  { title: t('Contact', 'الاتصال'), items: [
                    [t('Phone', 'الهاتف'), student.phone], [t('Email', 'البريد الإلكتروني'), student.email],
                    [t('Address', 'العنوان'), v.address], [t('City', 'المدينة'), v.city],
                  ] },
                  { title: t('Guardian', 'ولي الأمر'), items: [
                    [t('Guardian name', 'اسم ولي الأمر'), v.guardian_name], [t('Relationship', 'صلة القرابة'), v.guardian_relationship],
                    [t('Guardian phone', 'هاتف ولي الأمر'), v.guardian_phone], [t('Guardian e-mail', 'بريد ولي الأمر'), v.guardian_email],
                    [t('Emergency contact', 'جهة اتصال الطوارئ'), v.emergency_contact],
                  ] },
                  { title: t('Medical notes', 'ملاحظات طبية'), items: [[t('Medical notes', 'ملاحظات طبية'), v.medical_notes]] },
                ],
                signatures: [t('Class tutor', 'معلم الصف'), t('Principal', 'المدير')],
              });
            } catch (err) {
              window.alert(err.message);
            }
          }}
        >
          {t('Print profile', 'طباعة الملف')}
        </Button>
        {canEdit && <Button type="submit" disabled={busy}>{t('Save record', 'حفظ السجل')}</Button>}
      </div>
    </form>
  );
}

function Enrolments({ student }) {
  const { t } = useLang();
  const [state] = useAsync(
    () => query('student_enrollments', (q) => q.select('*, academic_years(name)').eq('student_id', student.id).order('enrolled_on', { ascending: false })),
    [student.id]
  );
  return (
    <AsyncView state={state}>
      {(rows) => (
        <Table rows={rows} empty={t('No enrolments.', 'لا يوجد تسجيل.')} columns={[
          { key: 'year', label: t('Academic year', 'العام الدراسي'), render: (r) => r.academic_years?.name },
          { key: 'class_number', label: t('Class', 'الصف') },
          { key: 'section', label: t('Section', 'الشعبة') },
          { key: 'roll_no', label: t('Roll', 'الرقم') },
          { key: 'status', label: t('Status', 'الحالة'), render: (r) => <StatusBadge status={r.status} /> },
          { key: 'enrolled_on', label: t('Enrolled', 'التسجيل'), render: (r) => formatDate(r.enrolled_on) },
          { key: 'left_on', label: t('Left', 'المغادرة'), render: (r) => formatDate(r.left_on) },
        ]} />
      )}
    </AsyncView>
  );
}

function AttendanceAndResults({ student }) {
  const { t } = useLang();
  const [att] = useAsync(() => rpc('attendance_summary', { p_student: student.id }), [student.id]);
  const [res] = useAsync(
    () => query('student_results', (q) => q.select('id, exam_name, subject, marks_obtained, max_marks, grade, remarks, created_at').eq('student_id', student.id).order('created_at', { ascending: false }).limit(200)),
    [student.id]
  );
  return (
    <div className="space-y-4">
      <AsyncView state={att}>
        {(a) => (
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <Stat label={t('Rate', 'النسبة')} value={a?.rate != null ? `${a.rate}%` : '—'} />
            <Stat label={t('Present', 'حاضر')} value={a?.present ?? 0} />
            <Stat label={t('Late', 'متأخر')} value={a?.late ?? 0} tone="amber" />
            <Stat label={t('Absent', 'غائب')} value={a?.absent ?? 0} tone="red" />
            <Stat label={t('Excused', 'بعذر')} value={a?.excused ?? 0} tone="blue" />
            <Stat label={t('Days', 'الأيام')} value={a?.total ?? 0} tone="gray" />
          </div>
        )}
      </AsyncView>
      <AsyncView state={res}>
        {(rows) => (
          <Table rows={rows} empty={t('No results recorded.', 'لا توجد نتائج.')} columns={[
            { key: 'exam_name', label: t('Exam', 'الامتحان') },
            { key: 'subject', label: t('Subject', 'المادة') },
            { key: 'marks', label: t('Marks', 'الدرجات'), render: (r) => `${r.marks_obtained} / ${r.max_marks}` },
            { key: 'grade', label: t('Grade', 'التقدير'), render: (r) => <Badge tone={r.grade === 'F' ? 'red' : 'green'}>{r.grade}</Badge> },
            { key: 'remarks', label: t('Remarks', 'ملاحظات') },
          ]} />
        )}
      </AsyncView>
    </div>
  );
}

function Fees({ student, onChanged }) {
  const { t } = useLang();
  const [, setParams] = useSearchParams();
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button size="sm" variant="secondary" onClick={() => setParams({ module: 'fees', student: student.id })}>
          {t('Open full fee statement', 'فتح كشف الرسوم الكامل')} →
        </Button>
      </div>
      <StudentFeeLedger studentId={student.id} studentName={student.full_name} onChanged={onChanged} />
    </div>
  );
}

function LifecycleEvents({ student }) {
  const { t } = useLang();
  const [state] = useAsync(
    () => query('student_lifecycle_events', (q) =>
      q.select('id, from_status, to_status, reason, created_at, actor:profiles!actor_id(full_name)')
        .eq('student_id', student.id).order('created_at', { ascending: false }).limit(50)),
    [student.id]
  );
  return (
    <AsyncView state={state}>
      {(rows) => (
        <Table rows={rows} empty={t('No lifecycle events yet.', 'لا توجد أحداث دورة حياة بعد.')} columns={[
          { key: 'when', label: t('When', 'متى'), render: (r) => formatDate(r.created_at) },
          { key: 'from', label: t('From', 'من'), render: (r) => r.from_status || '—' },
          { key: 'to', label: t('To', 'إلى'), render: (r) => <StatusBadge status={r.to_status} /> },
          { key: 'reason', label: t('Reason', 'السبب') },
          { key: 'by', label: t('By', 'بواسطة'), render: (r) => r.actor?.full_name || '—' },
        ]} />
      )}
    </AsyncView>
  );
}

function GuardianLinks({ student }) {
  const { t } = useLang();
  const auth = useAuth();
  const [busy, run] = useAction();
  const canUnlink = auth.isAdmin || auth.isPrincipal || auth.isVP || auth.isAdmissionsStaff;
  const [state, reload] = useAsync(
    () => query('parent_children', (q) =>
      q.select('id, parent_id, status, permissions, relationship, verified_at, revoked_at, parent:profiles!parent_id(full_name, email, phone)')
        .eq('child_id', student.id).order('created_at', { ascending: false })),
    [student.id]
  );
  const unlink = async (row) => {
    const reason = window.prompt(t('Reason for unlinking this guardian?', 'سبب إلغاء ربط ولي الأمر؟'));
    if (!reason) return;
    const res = await run(
      () => rpc('unlink_child', { p_parent: row.parent_id, p_child: student.id, p_reason: reason }),
      t('Guardian unlinked', 'تم إلغاء الربط')
    );
    if (res.ok) reload();
  };
  return (
    <AsyncView state={state}>
      {(rows) => (
        <Table rows={rows} empty={t('No guardian links.', 'لا توجد روابط أولياء أمور.')} columns={[
          { key: 'parent', label: t('Guardian', 'ولي الأمر'), render: (r) => (
            <div>
              <div>{r.parent?.full_name || '—'}</div>
              <div className="text-xs text-ink-text-muted">{r.parent?.email} {r.parent?.phone}</div>
            </div>
          ) },
          { key: 'relationship', label: t('Relationship', 'الصلة') },
          { key: 'status', label: t('Status', 'الحالة'), render: (r) => <StatusBadge status={r.status} /> },
          { key: 'verified_at', label: t('Verified', 'التحقق'), render: (r) => formatDate(r.verified_at) },
          {
            key: 'act',
            label: '',
            render: (r) => (canUnlink && r.status === 'active' ? (
              <Button size="sm" variant="danger" disabled={busy} onClick={() => unlink(r)}>{t('Unlink', 'إلغاء الربط')}</Button>
            ) : null),
          },
        ]} />
      )}
    </AsyncView>
  );
}

const LOG_TYPES = ['Academic', 'General', 'Achievement', 'Warning', 'Medical'];

function StudentLogs({ student }) {
  const { t } = useLang();
  const auth = useAuth();
  const [busy, run] = useAction();
  const [logType, setLogType] = useState('General');
  const [note, setNote] = useState('');
  const [visibleToGuardian, setVisibleToGuardian] = useState(false);
  const [state, reload] = useAsync(
    () => query('student_logs', (q) =>
      q.select('*, author:profiles!created_by(full_name)')
        .eq('student_id', student.id)
        .order('log_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(50)),
    [student.id]
  );

  const addLog = async (e) => {
    e.preventDefault();
    if (!note.trim()) return;
    const res = await run(
      () => insertRow('student_logs', {
        student_id: student.id,
        log_type: logType,
        note: note.trim(),
        visible_to_guardian: visibleToGuardian,
        created_by: auth.user?.id || null,
      }),
      t('Log entry added', 'تمت إضافة الملاحظة')
    );
    if (res.ok) {
      setNote('');
      setVisibleToGuardian(false);
      reload();
    }
  };

  const removeLog = async (row) => {
    if (!window.confirm(t('Delete this log entry?', 'حذف هذه الملاحظة؟'))) return;
    const res = await run(() => deleteRow('student_logs', row.id), t('Deleted', 'تم الحذف'));
    if (res.ok) reload();
  };

  return (
    <div className="space-y-4">
      {auth.isEmployee && (
        <form onSubmit={addLog} className="rounded-xl border border-sand-border bg-parchment-50 p-3 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <Field label={t('Type', 'النوع')}>
              <Select value={logType} onChange={(e) => setLogType(e.target.value)} options={LOG_TYPES.map((x) => ({ value: x, label: x }))} />
            </Field>
            <label className="flex items-center gap-2 text-xs text-ink-text-secondary sm:col-span-2 pb-2">
              <input
                type="checkbox"
                checked={visibleToGuardian}
                onChange={(e) => setVisibleToGuardian(e.target.checked)}
                className="accent-emerald-700"
              />
              {t('Visible to student & guardian', 'مرئي للطالب وولي الأمر')}
            </label>
          </div>
          <Field label={t('Note', 'الملاحظة')}>
            <Textarea rows={2} required value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('Academic remark, achievement, or follow-up note…', 'ملاحظة أكاديمية أو إنجاز أو متابعة…')} />
          </Field>
          <Button type="submit" size="sm" disabled={busy || !note.trim()}>{t('Add log', 'إضافة ملاحظة')}</Button>
        </form>
      )}
      <AsyncView state={state}>
        {(rows) => (
          <Table rows={rows} empty={t('No student logs yet.', 'لا توجد ملاحظات بعد.')} columns={[
            { key: 'log_date', label: t('Date', 'التاريخ'), render: (r) => formatDate(r.log_date) },
            { key: 'log_type', label: t('Type', 'النوع'), render: (r) => <Badge tone={r.log_type === 'Warning' ? 'red' : r.log_type === 'Achievement' ? 'green' : 'gray'}>{r.log_type}</Badge> },
            { key: 'note', label: t('Note', 'الملاحظة') },
            { key: 'author', label: t('By', 'بواسطة'), render: (r) => r.author?.full_name || '—' },
            {
              key: 'act',
              label: '',
              render: (r) => ((auth.isAcademicAdmin || r.created_by === auth.user?.id) ? (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => removeLog(r)}>{t('Delete', 'حذف')}</Button>
              ) : null),
            },
          ]} />
        )}
      </AsyncView>
    </div>
  );
}

function AdminControls({ student, onChanged }) {
  const { t } = useLang();
  const auth = useAuth();
  const [busy, run] = useAction();
  const [cls, setCls] = useState(student.class_number ? String(student.class_number) : '');
  const canApprove = auth.isAdmin || auth.isPrincipal || auth.isVP;
  if (!canApprove) {
    return <p className="text-sm text-gray-500">{t('Only administrators, the principal or vice principal can change account approval.', 'يمكن للمسؤول أو المدير أو نائبه فقط تغيير اعتماد الحساب.')}</p>;
  }
  const toggleApproval = async () => {
    const approve = !student.is_approved;
    if (!approve && !window.confirm(t('Revoke approval? The student will lose portal access.', 'إلغاء الاعتماد؟ سيفقد الطالب الوصول.'))) return;
    const res = await run(() => rpc('approve_account', { p_profile_id: student.id, p_approve: approve }), approve ? t('Approved', 'تم الاعتماد') : t('Approval revoked', 'تم إلغاء الاعتماد'));
    if (res.ok) onChanged?.();
  };
  const saveClass = async () => {
    const res = await run(() => updateRow('profiles', student.id, { class_number: cls ? Number(cls) : null }), t('Class updated', 'تم تحديث الصف'));
    if (res.ok) onChanged?.();
  };
  return (
    <Card title={t('Account controls', 'إعدادات الحساب')}>
      <div className="flex flex-wrap items-end gap-3">
        <Button variant={student.is_approved ? 'danger' : 'primary'} disabled={busy} onClick={toggleApproval}>
          {student.is_approved ? t('Revoke approval', 'إلغاء الاعتماد') : t('Approve account', 'اعتماد الحساب')}
        </Button>
        {auth.isAdmin && (
          <>
            <div className="w-40">
              <Field label={t('Current class', 'الصف الحالي')}>
                <Select value={cls} onChange={(e) => setCls(e.target.value)} options={classOptions(t)} placeholder="—" />
              </Field>
            </div>
            <Button variant="secondary" disabled={busy} onClick={saveClass}>{t('Save class', 'حفظ الصف')}</Button>
          </>
        )}
      </div>
    </Card>
  );
}

export default function StudentDetail({ student, initialTab = null, fullPage = false, backLabel = null, onClose, onChanged }) {
  const { t } = useLang();
  const auth = useAuth();
  const defaultTab = initialTab || ((auth.isFinanceViewer || auth.isFeeStaff) ? 'fees' : 'record');
  const [tab, setTab] = useState(defaultTab);
  if (!student) return null;
  const canEdit = auth.isAcademicAdmin || auth.isAdmissionsStaff;
  const canTransition = auth.isAdmin || auth.isPrincipal || auth.isVP;

  const content = (
    <div className="space-y-4">
      <KeyValue items={[
        [t('Index', 'الرقم'), student.index_number],
        [t('Class', 'الصف'), student.class_number],
        [t('E-mail', 'البريد'), student.email],
        [t('Phone', 'الهاتف'), student.phone],
        [t('Approval', 'الاعتماد'), student.is_approved ? t('Approved', 'معتمد') : t('Pending', 'معلق')],
        [t('Registered', 'التسجيل'), formatDate(student.created_at)],
      ]} />
      <Tabs active={tab} onChange={setTab} tabs={[
        { id: 'record', label: t('Student record', 'سجل الطالب') },
        { id: 'lifecycle', label: t('Lifecycle', 'دورة الحياة') },
        { id: 'guardians', label: t('Guardians', 'أولياء الأمور') },
        { id: 'enrol', label: t('Enrolments', 'التسجيلات') },
        { id: 'perf', label: t('Attendance & results', 'الحضور والنتائج') },
        { id: 'logs', label: t('Logs', 'السجل') },
        { id: 'fees', label: t('Fee Ledger (XLSX)', 'سجل الرسوم (XLSX)') },
        { id: 'account', label: t('Account', 'الحساب') },
      ]} />
      {tab === 'record' && <DetailsForm student={student} canEdit={canEdit} canTransition={canTransition} onSaved={onChanged} />}
      {tab === 'lifecycle' && <LifecycleEvents student={student} />}
      {tab === 'guardians' && <GuardianLinks student={student} />}
      {tab === 'enrol' && <Enrolments student={student} />}
      {tab === 'perf' && <AttendanceAndResults student={student} />}
      {tab === 'logs' && <StudentLogs student={student} />}
      {tab === 'fees' && <Fees student={student} onChanged={onChanged} />}
      {tab === 'account' && (
        <AdminControls student={student} onChanged={onChanged} />
      )}
    </div>
  );

  if (fullPage) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              ← {backLabel || t('Back to Students', 'العودة إلى الطلاب')}
            </Button>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">{student.full_name || student.email}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {student.index_number ? `${t('Index', 'الرقم')}: ${student.index_number}` : ''}
                {student.index_number && student.class_number ? ' · ' : ''}
                {student.class_number ? `${t('Class', 'الصف')}: ${student.class_number}` : ''}
              </p>
            </div>
          </div>
        </div>
        {content}
      </div>
    );
  }

  return (
    <WideModal open title={student.full_name || student.email} onClose={onClose}>
      {content}
    </WideModal>
  );
}
