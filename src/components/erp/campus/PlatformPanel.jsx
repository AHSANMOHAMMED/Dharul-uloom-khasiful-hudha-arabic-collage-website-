import { useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { AsyncView, Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Stat, Table, useAsync, useLang } from '../ui';
import { formatMoney, rpc } from '../../../lib/erp/rpc';
import { updatePlatformOrg, setOrgBundle, createBranch } from '../../../lib/platformApi';
import { getOrganizationById } from '../../../lib/orgApi';
import { flattenOrgHierarchy, splitOrgHierarchy } from '../../../lib/orgHierarchy';
import {
  DEFAULT_TENANT_BUNDLES,
  TENANT_MODULE_BUNDLES,
  bundlesToFeatureMap,
  codeFromName,
  featureMapToBundles,
  slugifyCollegeName,
} from '../../../lib/tenant';
import { TENANT_COLOR_PRESETS } from '../../../lib/roleTheme';
import { OrgAdminsDialog, OrgDetailsDialog } from '../../platform/PlatformOps';
import { setActingOrg } from '../../../lib/erp/governanceApi';
import { useAction } from './hooks';

const PLANS = ['free', 'standard', 'premium', 'enterprise'];
const STATUSES = ['trial', 'active', 'suspended', 'archived'];
const EMPTY_BRANDING = { primaryColor: '#0B3B2E', accentColor: '#C29A3A', tagline_en: '', tagline_ar: '', logoUrl: '' };
const EMPTY = {
  slug: '', name_en: '', name_ar: '', code: '', admin_email: '', plan: 'standard', max_students: '',
  slugTouched: false, codeTouched: false,
  branding: { ...EMPTY_BRANDING },
  bundles: { ...DEFAULT_TENANT_BUNDLES },
};

export default function PlatformPanel() {
  const { t } = useLang();
  const auth = useAuth();
  const [busy, run] = useAction();
  const [create, setCreate] = useState(null);
  const [created, setCreated] = useState(null);
  const [branchCreate, setBranchCreate] = useState(null);
  const [createdBranch, setCreatedBranch] = useState(null);
  const [edit, setEdit] = useState(null);
  const [bundleEdit, setBundleEdit] = useState(null);
  const [details, setDetails] = useState(null);
  const [admins, setAdmins] = useState(null);
  const statusLabel = (s) => ({
    trial: t('Trial', 'تجريبي'),
    active: t('Active', 'نشطة'),
    suspended: t('Suspended', 'موقوفة'),
    archived: t('Archived', 'مؤرشفة'),
  })[s] || s;
  const planLabel = (p) => ({
    free: t('Free', 'مجاني'),
    standard: t('Standard', 'قياسي'),
    premium: t('Premium', 'مميز'),
    enterprise: t('Enterprise', 'مؤسسي'),
  })[p] || p;
  const [state, reload] = useAsync(() => (auth.isSuperAdmin ? rpc('platform_overview').then((r) => r ?? []) : Promise.resolve([])), [auth.isSuperAdmin]);

  if (!auth.isSuperAdmin) {
    return <Card><p className="text-sm text-gray-400">{t('Platform administration is restricted to the SaaS operator.', 'إدارة المنصة مقتصرة على مشغل المنصة.')}</p></Card>;
  }

  const submit = async () => {
    const slug = create.slug.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{2,40}$/.test(slug)) {
      window.alert(t('Slug: 3–41 chars, lowercase letters, digits and hyphens.', 'المعرف: 3–41 حرفًا صغيرًا وأرقامًا وشرطات.'));
      return;
    }
    const res = await run(() => rpc('create_organization', {
      p_slug: slug,
      p_name_en: create.name_en.trim(),
      p_code: create.code.trim().toUpperCase(),
      p_admin_email: create.admin_email.trim().toLowerCase(),
      p_name_ar: create.name_ar.trim() || null,
      p_plan: create.plan,
      p_max_students: create.max_students ? Number(create.max_students) : null,
      p_branding: create.branding || {},
      p_features: bundlesToFeatureMap(create.bundles),
    }), t('Organization created', 'تم إنشاء المؤسسة'));
    if (res.ok) {
      setCreated({ ...res.data, admin_email: create.admin_email.trim().toLowerCase(), bundles: create.bundles });
      setCreate(null);
      reload();
    }
  };
  const openBranchCreate = (college) => setBranchCreate({
    parent: college,
    name_en: '',
    name_ar: '',
    code: '',
    admin_email: '',
    plan: college.plan,
    max_students: '',
  });
  const submitBranch = async () => {
    if (!branchCreate) return;
    if (!branchCreate.name_en.trim() || !branchCreate.admin_email.trim()) {
      window.alert(t('Branch name and admin e-mail are required.', 'اسم الفرع وبريد المسؤول مطلوبان.'));
      return;
    }
    const res = await run(() => createBranch({
      parentId: branchCreate.parent.org_id,
      nameEn: branchCreate.name_en.trim(),
      nameAr: branchCreate.name_ar.trim(),
      code: branchCreate.code.trim().toUpperCase(),
      adminEmail: branchCreate.admin_email.trim().toLowerCase(),
      plan: branchCreate.plan,
      maxStudents: branchCreate.max_students ? Number(branchCreate.max_students) : null,
    }), t('Branch created', 'تم إنشاء الفرع'));
    if (res.ok) {
      setCreatedBranch({
        ...res.data,
        name_en: branchCreate.name_en.trim(),
        parent_name: branchCreate.parent.name_en,
      });
      setBranchCreate(null);
      reload();
    }
  };
  const openBundleEditor = async (o) => {
    const org = await getOrganizationById(o.org_id);
    setBundleEdit({
      org_id: o.org_id,
      name_en: o.name_en,
      branding: { ...EMPTY_BRANDING, ...(org?.branding || {}) },
      bundles: featureMapToBundles(org?.settings?.features || {}),
    });
  };
  const saveBundleEdit = async () => {
    if (!bundleEdit) return;
    const res = await run(
      () => setOrgBundle(bundleEdit.org_id, bundleEdit.branding, bundlesToFeatureMap(bundleEdit.bundles)),
      t('Branding & modules updated', 'تم تحديث الهوية والوحدات'),
    );
    if (res.ok) { setBundleEdit(null); reload(); }
  };
  const setStatus = async (o, status) => {
    if (status === o.status) return;
    const head = `${o.name_en} → ${statusLabel(status)}?`;
    const warn = ['suspended', 'archived'].includes(status)
      ? `${head} ${t('All its users lose access to tenant data immediately.', 'سيفقد جميع المستخدمين الوصول فورًا.')}`
      : head;
    if (!window.confirm(warn)) return;
    const res = await run(() => rpc('set_organization_status', { p_org: o.org_id, p_status: status }), t('Status updated', 'تم تحديث الحالة'));
    if (res.ok) reload();
  };
  const manage = async (o) => {
    if (!window.confirm(`${t('Manage this institution', 'إدارة هذه المؤسسة')}: ${o.name_en}?`)) return;
    const res = await run(() => setActingOrg(o.org_id));
    if (res.ok) window.location.assign('/erp?module=dashboard');
  };
  const saveEdit = async () => {
    // Through the audited platform function (0036) rather than a direct table write.
    const res = await run(() => updatePlatformOrg(edit.org_id, { plan: edit.plan, max_students: edit.max_students === '' ? '' : String(Number(edit.max_students)) }), t('Plan updated', 'تم تحديث الخطة'));
    if (res.ok) { setEdit(null); reload(); }
  };

  return (
    <div>
      <PageHeader title={t('Colleges & branches', 'الكليات والفروع')} subtitle={t('Each college can run separate branches with their own staff, students and finance.', 'يمكن لكل كلية تشغيل فروع منفصلة بموظفيها وطلابها وماليتها.')}
        actions={<><Button variant="secondary" onClick={reload}>{t('Refresh', 'تحديث')}</Button><Button onClick={() => setCreate({ ...EMPTY })}>{t('New college', 'كلية جديدة')}</Button></>} />
      {created && (
        <div className="mb-6 rounded-2xl border border-emerald-700 bg-emerald-950/40 p-4 text-sm text-emerald-100">
          <div className="font-bold mb-1">{t('Organization', 'المؤسسة')} “{created.slug}” {t('created.', 'أنشئت.')}</div>
          {t('Ask', 'اطلب من')} <b>{created.admin_email}</b> {t('to sign up with that e-mail; they become the organization admin automatically. Admin invite token:', 'التسجيل بهذا البريد ليصبح مسؤول المؤسسة تلقائيًا. رمز الدعوة:')}
          <div className="font-mono break-all mt-1 text-emerald-300">{created.admin_invite_token}</div>
          <div className="flex justify-end"><Button size="sm" variant="ghost" onClick={() => setCreated(null)}>{t('Dismiss', 'إغلاق')}</Button></div>
        </div>
      )}
      {createdBranch && (
        <div className="mb-6 rounded-2xl border border-emerald-700 bg-emerald-950/40 p-4 text-sm text-emerald-100">
          <div className="font-bold mb-1">
            {t('Branch', 'الفرع')} “{createdBranch.name_en}” {t('under', 'تحت')} “{createdBranch.parent_name}” {t('created.', 'أنشئ.')}
          </div>
          {t('Ask', 'اطلب من')} <b>{createdBranch.admin_email}</b> {t('to sign up with that e-mail; they become the branch admin automatically. Admin invite token:', 'التسجيل بهذا البريد ليصبح مسؤول الفرع تلقائيًا. رمز الدعوة:')}
          <div className="font-mono break-all mt-1 text-emerald-300">{createdBranch.admin_invite_token}</div>
          <div className="flex justify-end"><Button size="sm" variant="ghost" onClick={() => setCreatedBranch(null)}>{t('Dismiss', 'إغلاق')}</Button></div>
        </div>
      )}
      <AsyncView state={state}>
        {(rows) => {
          const hierarchy = splitOrgHierarchy(rows);
          const flatRows = flattenOrgHierarchy(rows);
          const branchCount = flatRows.filter((o) => o.is_branch).length;
          return (
          <div className="space-y-6">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <Stat label={t('Colleges', 'الكليات')} value={hierarchy.groups.length} tone="gray" />
              <Stat label={t('Branches', 'الفروع')} value={branchCount} tone="blue" />
              <Stat label={t('Active', 'نشطة')} value={rows.filter((o) => ['active', 'trial'].includes(o.status)).length} />
              <Stat label={t('Students', 'الطلاب')} value={rows.reduce((s, o) => s + Number(o.students), 0)} tone="blue" />
              <Stat label={t('Collected (all)', 'المحصل (الكل)')} value={formatMoney(rows.reduce((s, o) => s + Number(o.collected), 0))} />
            </div>
            <Card title={t('Colleges & branches', 'الكليات والفروع')}>
              <Table rows={flatRows} rowKey="org_id" empty={t('No colleges yet.', 'لا توجد كليات بعد.')} columns={[
                { key: 'name_en', label: t('College / branch', 'الكلية / الفرع'), render: (o) => (
                  <div className={o.is_branch ? 'ps-4' : ''}>
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                      {o.is_branch && <span className="text-gray-400" aria-hidden="true">↳</span>}
                      <span>{o.name_en}</span>
                      {o.is_branch && <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-700">{t('Branch', 'فرع')}</span>}
                    </div>
                    <div className="text-xs text-gray-500">
                      {o.slug} · {o.code}
                      {!o.is_branch && ` · ${Number(o.branches) || 0} ${t('branches', 'فرع')}`}
                    </div>
                  </div>
                ) },
                { key: 'parent_name', label: t('College', 'الكلية'), render: (o) => (o.is_branch ? (o.parent_name || '—') : <span className="text-xs text-gray-400">{t('Main college', 'الكلية الرئيسية')}</span>) },
                { key: 'plan', label: t('Plan', 'الخطة'), render: (o) => planLabel(o.plan) },
                { key: 'students', label: t('Students', 'الطلاب'), render: (o) => (
                  <span className={o.max_students && Number(o.students) >= o.max_students ? 'text-red-400 font-bold' : ''}>{o.students}{o.max_students ? ` / ${o.max_students}` : ''}</span>
                ) },
                { key: 'employees', label: t('Employees', 'الموظفون') },
                { key: 'collected', label: t('Collected', 'المحصل'), render: (o) => formatMoney(o.collected) },
                { key: 'status', label: t('Status', 'الحالة'), render: (o) => (
                  <div className="space-y-1 min-w-[130px]">
                    <Badge tone={{ active: 'green', trial: 'amber', suspended: 'red' }[o.status] || 'gray'}>{statusLabel(o.status)}</Badge>
                    <Select value={o.status} disabled={busy} onChange={(e) => setStatus(o, e.target.value)} options={STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))} />
                  </div>
                ) },
                { key: 'act', label: '', render: (o) => (
                  <div className="flex flex-wrap gap-1 justify-end">
                    <Button size="sm" disabled={busy} onClick={() => manage(o)}>{t('Manage', 'إدارة')}</Button>
                    {!o.is_branch && (
                      <Button size="sm" variant="secondary" disabled={busy} onClick={() => openBranchCreate(o)}>{t('New branch', 'فرع جديد')}</Button>
                    )}
                    <Button size="sm" variant="secondary" onClick={() => openBundleEditor(o)}>{t('Modules & Branding', 'الوحدات والهوية')}</Button>
                    <Button size="sm" variant="secondary" onClick={() => setEdit({ org_id: o.org_id, name_en: o.name_en, plan: o.plan, max_students: o.max_students ?? '' })}>{t('Plan', 'الخطة')}</Button>
                    <Button size="sm" variant="secondary" onClick={() => setDetails(o)}>{t('Details', 'التفاصيل')}</Button>
                    <Button size="sm" variant="secondary" onClick={() => setAdmins(o)}>{t('Admins', 'المسؤولون')}</Button>
                  </div>
                ) },
              ]} />
            </Card>
          </div>
          );
        }}
      </AsyncView>
      <Modal open={Boolean(create)} title={t('New organization', 'مؤسسة جديدة')} onClose={() => setCreate(null)}
        footer={<><Button variant="ghost" onClick={() => setCreate(null)}>{t('Cancel', 'إلغاء')}</Button>
          <Button disabled={busy || !create?.slug || !create?.name_en || !create?.code || !create?.admin_email} onClick={submit}>{t('Create', 'إنشاء')}</Button></>}>
        {create && (
          <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label={t('Name (English)', 'الاسم (إنجليزي)')}>
                <Input
                  value={create.name_en}
                  onChange={(e) => {
                    const name_en = e.target.value;
                    setCreate((prev) => ({
                      ...prev,
                      name_en,
                      slug: prev.slugTouched ? prev.slug : slugifyCollegeName(name_en),
                      code: prev.codeTouched ? prev.code : codeFromName(name_en),
                    }));
                  }}
                />
              </Field>
              <Field label={t('Name (Arabic)', 'الاسم (عربي)')}>
                <Input dir="rtl" value={create.name_ar} onChange={(e) => setCreate({ ...create, name_ar: e.target.value })} />
              </Field>
              <Field label={t('Slug (URL id)', 'المعرف')} hint={`${t('e.g.', 'مثال:')} al-noor-college`}>
                <Input value={create.slug} onChange={(e) => setCreate({ ...create, slug: e.target.value, slugTouched: true })} />
              </Field>
              <Field label={t('Short code', 'الرمز المختصر')} hint={t('Used in document numbers', 'يستخدم في أرقام المستندات')}>
                <Input value={create.code} maxLength={6} onChange={(e) => setCreate({ ...create, code: e.target.value, codeTouched: true })} />
              </Field>
              <div className="sm:col-span-2">
                <Field label={t('Admin e-mail', 'بريد المسؤول')}>
                  <Input type="email" value={create.admin_email} onChange={(e) => setCreate({ ...create, admin_email: e.target.value })} />
                </Field>
              </div>
              <Field label={t('Plan', 'الخطة')}>
                <Select value={create.plan} onChange={(e) => setCreate({ ...create, plan: e.target.value })} options={PLANS.map((p) => ({ value: p, label: planLabel(p) }))} />
              </Field>
              <Field label={t('Max students', 'الحد الأقصى للطلاب')} hint={t('Blank = unlimited', 'فارغ = غير محدود')}>
                <Input type="number" min="1" value={create.max_students} onChange={(e) => setCreate({ ...create, max_students: e.target.value })} />
              </Field>
            </div>

            <div className="rounded-xl border border-sand-border bg-parchment-50 p-3 space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider text-ink-green-900">
                {t('College Branding', 'الهوية البصرية للكلية')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {TENANT_COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => setCreate({ ...create, branding: { ...create.branding, primaryColor: preset.primary, accentColor: preset.accent } })}
                    className="inline-flex items-center gap-1.5 rounded-full border border-sand-border bg-white px-2.5 py-1 text-[11px] font-semibold hover:bg-slate-50"
                  >
                    <span className="h-3 w-3 rounded-full" style={{ backgroundColor: preset.primary }} />
                    {preset.name}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="flex items-center gap-2 text-xs font-semibold">
                  <span>{t('Primary color', 'اللون الأساسي')}</span>
                  <input
                    type="color"
                    value={create.branding.primaryColor}
                    onChange={(e) => setCreate({ ...create, branding: { ...create.branding, primaryColor: e.target.value } })}
                    className="h-7 w-7 rounded border border-sand-border cursor-pointer"
                  />
                  <span className="font-mono text-[11px]">{create.branding.primaryColor}</span>
                </label>
                <Field label={t('Logo URL (optional)', 'رابط الشعار (اختياري)')}>
                  <Input value={create.branding.logoUrl} onChange={(e) => setCreate({ ...create, branding: { ...create.branding, logoUrl: e.target.value } })} placeholder="https://..." />
                </Field>
                <Field label={t('Tagline (EN)', 'الشعار (إنجليزي)')}>
                  <Input value={create.branding.tagline_en} onChange={(e) => setCreate({ ...create, branding: { ...create.branding, tagline_en: e.target.value } })} />
                </Field>
                <Field label={t('Tagline (AR)', 'الشعار (عربي)')}>
                  <Input dir="rtl" value={create.branding.tagline_ar} onChange={(e) => setCreate({ ...create, branding: { ...create.branding, tagline_ar: e.target.value } })} />
                </Field>
              </div>
            </div>

            <div className="rounded-xl border border-sand-border bg-parchment-50 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-green-900">
                  {t('Enabled Module Bundles', 'حزم الوحدات المفعّلة')}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className="rounded-lg border border-sand-border bg-white px-2 py-0.5 text-[11px] font-semibold" onClick={() => setCreate({ ...create, bundles: { ...DEFAULT_TENANT_BUNDLES } })}>
                    {t('All on', 'الكل')}
                  </button>
                  <button type="button" className="rounded-lg border border-sand-border bg-white px-2 py-0.5 text-[11px] font-semibold" onClick={() => setCreate({ ...create, bundles: { erp: true, hr: false, crm: false, academics: true, library: true, finance: false, communications: true } })}>
                    {t('Academics + Maktaba', 'أكاديمي + مكتبة')}
                  </button>
                  <button type="button" className="rounded-lg border border-sand-border bg-white px-2 py-0.5 text-[11px] font-semibold" onClick={() => setCreate({ ...create, bundles: { erp: false, hr: false, crm: false, academics: false, library: true, finance: false, communications: false } })}>
                    {t('Maktaba Only', 'المكتبة فقط')}
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {TENANT_MODULE_BUNDLES.map((b) => {
                  const checked = create.bundles[b.id] !== false;
                  return (
                    <label key={b.id} className={`flex items-start gap-2.5 rounded-xl border p-2.5 cursor-pointer transition ${checked ? 'border-emerald-700/40 bg-white' : 'border-sand-border bg-white/50 opacity-70'}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => setCreate({ ...create, bundles: { ...create.bundles, [b.id]: e.target.checked } })}
                        className="mt-0.5 h-4 w-4 accent-emerald-700"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-ink-green-900">{t(b.label_en, b.label_ar)}</div>
                        <div className="text-[11px] text-ink-text-muted">{t(b.description_en, b.description_ar)}</div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </Modal>
      <Modal open={Boolean(branchCreate)} title={`${t('New branch under', 'فرع جديد تحت')} ${branchCreate?.parent?.name_en || ''}`} onClose={() => setBranchCreate(null)}
        footer={<><Button variant="ghost" onClick={() => setBranchCreate(null)}>{t('Cancel', 'إلغاء')}</Button>
          <Button disabled={busy || !branchCreate?.name_en || !branchCreate?.admin_email} onClick={submitBranch}>{t('Create branch', 'إنشاء الفرع')}</Button></>}>
        {branchCreate && (
          <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
            <div className="rounded-xl border border-sand-border bg-parchment-50 p-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-text-muted">{t('Parent college', 'الكلية الأم')}</p>
              <p className="mt-1 font-serif font-semibold text-ink-green-900">{branchCreate.parent.name_en}</p>
              <p className="text-xs text-ink-text-muted">{branchCreate.parent.slug} · {branchCreate.parent.code}</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label={t('Branch name (English)', 'اسم الفرع (إنجليزي)')}>
                <Input
                  value={branchCreate.name_en}
                  onChange={(e) => {
                    const name_en = e.target.value;
                    setBranchCreate((prev) => ({
                      ...prev,
                      name_en,
                      code: prev.code || codeFromName(name_en),
                    }));
                  }}
                />
              </Field>
              <Field label={t('Branch name (Arabic)', 'اسم الفرع (عربي)')}>
                <Input dir="rtl" value={branchCreate.name_ar} onChange={(e) => setBranchCreate({ ...branchCreate, name_ar: e.target.value })} />
              </Field>
              <Field label={t('Short code', 'الرمز المختصر')} hint={t('Optional — generated from the name', 'اختياري — يُشتق من الاسم')}>
                <Input maxLength={6} value={branchCreate.code} onChange={(e) => setBranchCreate({ ...branchCreate, code: e.target.value })} />
              </Field>
              <Field label={t('Plan', 'الخطة')}>
                <Select value={branchCreate.plan} onChange={(e) => setBranchCreate({ ...branchCreate, plan: e.target.value })} options={PLANS.map((p) => ({ value: p, label: planLabel(p) }))} />
              </Field>
              <div className="sm:col-span-2">
                <Field label={t('Branch admin e-mail', 'بريد مسؤول الفرع')} hint={t('They become the branch admin when they sign up.', 'يصبح مسؤول الفرع عند التسجيل بهذا البريد.')}>
                  <Input type="email" value={branchCreate.admin_email} onChange={(e) => setBranchCreate({ ...branchCreate, admin_email: e.target.value })} />
                </Field>
              </div>
              <Field label={t('Max students', 'الحد الأقصى للطلاب')} hint={t('Blank inherits the college limit', 'فارغ = يرث حد الكلية')}>
                <Input type="number" min="1" value={branchCreate.max_students} onChange={(e) => setBranchCreate({ ...branchCreate, max_students: e.target.value })} />
              </Field>
            </div>
            <p className="text-xs text-ink-text-muted">
              {t(
                'The branch inherits the college branding and enabled modules. Its admin can then create the branch accountant, treasurer and other staff — all scoped to this branch only.',
                'يرث الفرع هوية الكلية والوحدات المفعّلة. يستطيع مسؤول الفرع بعد ذلك إنشاء المحاسب وأمين الصندوق وبقية الموظفين — داخل هذا الفرع فقط.',
              )}
            </p>
          </div>
        )}
      </Modal>
      <Modal open={Boolean(edit)} title={`${t('Subscription', 'الاشتراك')} · ${edit?.name_en || ''}`} onClose={() => setEdit(null)}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>{t('Cancel', 'إلغاء')}</Button><Button disabled={busy} onClick={saveEdit}>{t('Save', 'حفظ')}</Button></>}>
        {edit && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('Plan', 'الخطة')}><Select value={edit.plan} onChange={(e) => setEdit({ ...edit, plan: e.target.value })} options={PLANS.map((p) => ({ value: p, label: planLabel(p) }))} /></Field>
            <Field label={t('Max students', 'الحد الأقصى للطلاب')}><Input type="number" min="1" value={edit.max_students} onChange={(e) => setEdit({ ...edit, max_students: e.target.value })} /></Field>
          </div>
        )}
      </Modal>
      <Modal open={Boolean(bundleEdit)} title={`${t('Modules & Branding', 'الوحدات والهوية')} · ${bundleEdit?.name_en || ''}`} onClose={() => setBundleEdit(null)}
        footer={<><Button variant="ghost" onClick={() => setBundleEdit(null)}>{t('Cancel', 'إلغاء')}</Button><Button disabled={busy} onClick={saveBundleEdit}>{t('Save', 'حفظ')}</Button></>}>
        {bundleEdit && (
          <div className="space-y-4 max-h-[65vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="flex items-center gap-2 text-xs font-semibold">
                <span>{t('Primary color', 'اللون الأساسي')}</span>
                <input
                  type="color"
                  value={bundleEdit.branding.primaryColor || '#0B3B2E'}
                  onChange={(e) => setBundleEdit({ ...bundleEdit, branding: { ...bundleEdit.branding, primaryColor: e.target.value } })}
                  className="h-7 w-7 rounded border border-sand-border cursor-pointer"
                />
                <span className="font-mono text-[11px]">{bundleEdit.branding.primaryColor}</span>
              </label>
              <Field label={t('Logo URL', 'رابط الشعار')}>
                <Input value={bundleEdit.branding.logoUrl || ''} onChange={(e) => setBundleEdit({ ...bundleEdit, branding: { ...bundleEdit.branding, logoUrl: e.target.value } })} />
              </Field>
              <Field label={t('Tagline (EN)', 'الشعار (إنجليزي)')}>
                <Input value={bundleEdit.branding.tagline_en || ''} onChange={(e) => setBundleEdit({ ...bundleEdit, branding: { ...bundleEdit.branding, tagline_en: e.target.value } })} />
              </Field>
              <Field label={t('Tagline (AR)', 'الشعار (عربي)')}>
                <Input dir="rtl" value={bundleEdit.branding.tagline_ar || ''} onChange={(e) => setBundleEdit({ ...bundleEdit, branding: { ...bundleEdit.branding, tagline_ar: e.target.value } })} />
              </Field>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {TENANT_MODULE_BUNDLES.map((b) => {
                const checked = bundleEdit.bundles[b.id] !== false;
                return (
                  <label key={b.id} className={`flex items-start gap-2.5 rounded-xl border p-2.5 cursor-pointer ${checked ? 'border-emerald-700/40 bg-white' : 'border-sand-border bg-parchment-50 opacity-70'}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => setBundleEdit({ ...bundleEdit, bundles: { ...bundleEdit.bundles, [b.id]: e.target.checked } })}
                      className="mt-0.5 h-4 w-4 accent-emerald-700"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold">{t(b.label_en, b.label_ar)}</div>
                      <div className="text-[11px] text-ink-text-muted">{t(b.description_en, b.description_ar)}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        )}
      </Modal>
      {details && <OrgDetailsDialog org={details} onClose={() => setDetails(null)} onSaved={reload} />}
      {admins && <OrgAdminsDialog org={admins} onClose={() => setAdmins(null)} />}
    </div>
  );
}
