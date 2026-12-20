import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { useAuth } from '../../context/AuthContext';
import { useFeatures } from '../../context/FeatureFlagsContext';
import { useTenant } from '../../context/TenantContext';
import { Loading, useLang } from '../../components/erp/ui';
import PageNavBar from '../../components/PageNavBar';
import { BranchSwitcherBar } from '../../components/BranchScopePanel';
import Icon from '../../components/Icon';
import { portalHomeFor } from '../../lib/useHistoryNav';
import { fetchActingOrg, setActingOrg } from '../../lib/erp/governanceApi';
import { ERP_MODULE_FEATURES } from '../../lib/platformApi';

/**
 * ERP workspace shell: Modern Manuscript design system.
 * Visibility here is UX only — the database enforces every permission (RLS + RPC checks).
 */
const MODULES = [
  { id: 'dashboard', label: (t) => t('Overview', 'نظرة عامة'), icon: 'analytics', group: 'core',
    show: (a) => a.isAdmin || a.isFinanceViewer || a.isAcademicAdmin || a.isHrStaff,
    load: () => import('../../components/erp/campus/ErpDashboard') },
  { id: 'analytics', label: (t) => t('Analytics', 'التحليلات'), icon: 'insights', group: 'core',
    show: (a) => a.isAdmin || a.isFinanceViewer || a.isAcademicAdmin,
    load: () => import('../../components/erp/ops/AnalyticsPanel') },
  { id: 'reports', label: (t) => t('Reports', 'التقارير'), icon: 'summarize', group: 'core',
    show: (a) => a.isAdmin || a.isFinanceViewer || a.isAcademicAdmin || a.isHrStaff,
    load: () => import('../../components/erp/ops/ReportsPanel') },
  { id: 'import', label: (t) => t('Bulk import', 'الاستيراد الجماعي'), icon: 'upload_file', group: 'core',
    show: (a) => a.isAdmin || a.isAdmissionsStaff || a.isAcademicAdmin || a.isHrStaff,
    load: () => import('../../components/erp/ops/ImportPanel') },
  { id: 'documents', label: (t) => t('Documents & exam papers', 'المستندات وأوراق الامتحان'), icon: 'description', group: 'core',
    show: (a) => a.isDocumentAdmin || a.isAcademicAdmin || a.isTutor,
    load: () => import('../../components/erp/docs/DocumentsPanel') },
  { id: 'tasks', label: (t) => t('Task board', 'لوحة المهام'), icon: 'view_kanban', group: 'core',
    show: (a) => a.isEmployee,
    load: () => import('../../components/erp/governance/TaskBoard') },
  { id: 'self', label: (t) => t('My workspace', 'مساحتي'), icon: 'badge', group: 'core',
    show: (a) => a.isEmployee,
    load: () => import('../../components/erp/campus/MySelfServicePanel') },
  { id: 'students', label: (t) => t('Students', 'الطلاب'), icon: 'school', group: 'academic',
    show: (a) => a.isAdmin || a.isAcademicAdmin || a.isAdmissionsStaff || a.isFinanceViewer || a.isHrStaff || a.isTutor || a.isHostelStaff || a.isWelfareStaff,
    load: () => import('../../components/erp/campus/StudentsPanel') },
  { id: 'academics', label: (t) => t('Academics & Exams', 'الشؤون الأكاديمية'), icon: 'menu_book', group: 'academic',
    show: (a) => a.isAdmin || a.isAcademicAdmin || a.isTutor,
    load: () => import('../../components/erp/campus/AcademicsPanel') },
  { id: 'crm', label: (t) => t('Admissions CRM', 'إدارة القبول'), icon: 'explore', group: 'academic',
    show: (a) => a.isAdmissionsStaff,
    load: () => import('../../components/erp/campus/CrmPanel') },
  { id: 'library', label: (t) => t('Library', 'المكتبة'), icon: 'local_library', group: 'academic',
    show: (a) => a.isLibrarian || a.isAdmin || a.isAcademicAdmin,
    load: () => import('../../components/erp/campus/LibraryErpLink') },
  { id: 'financetoday', label: (t) => t('Finance today', 'المالية اليوم'), icon: 'point_of_sale', group: 'finance',
    show: (a) => a.isFinanceViewer,
    load: () => import('../../components/erp/ops/FinanceTodayPanel') },
  { id: 'fees', label: (t) => t('Student Fees', 'رسوم الطلاب'), icon: 'credit_card', group: 'finance',
    show: (a) => a.isFinanceViewer || a.isFeeStaff,
    load: () => import('../../components/erp/finance/FeeManagement') },
  { id: 'accounting', label: (t) => t('Accounting', 'المحاسبة'), icon: 'account_balance', group: 'finance',
    show: (a) => a.isFinanceViewer,
    load: () => import('../../components/erp/finance/AccountingPanel') },
  { id: 'cheques', label: (t) => t('Cheques', 'الشيكات'), icon: 'request_quote', group: 'finance',
    show: (a) => a.isFinanceViewer,
    load: () => import('../../components/erp/finance/ChequesPanel') },
  { id: 'expenses', label: (t) => t('Expenses', 'المصروفات'), icon: 'receipt_long', group: 'finance',
    show: (a) => a.isFinanceViewer || a.isFinanceStaff,
    load: () => import('../../components/erp/finance/ExpensesPanel') },
  { id: 'donations', label: (t) => t('Donations', 'التبرعات'), icon: 'volunteer_activism', group: 'finance',
    show: (a) => a.isFinanceViewer,
    load: () => import('../../components/erp/finance/DonationsPanel') },
  { id: 'financehub', label: (t) => t('Finance Hub', 'مركز المالية'), icon: 'hub', group: 'finance',
    show: (a) => a.isFinanceViewer || a.isSuperAdmin,
    load: () => import('../../components/erp/finance/FinanceHubPanel') },
  { id: 'bankrecon', label: (t) => t('Bank Reconciliation', 'المطابقة البنكية'), icon: 'account_balance', group: 'finance',
    show: (a) => a.isFinanceViewer,
    load: () => import('../../components/erp/finance/BankReconPanel') },
  { id: 'shift', label: (t) => t('Daily Shift & Close', 'الوردية اليومية'), icon: 'lock_clock', group: 'finance',
    show: (a) => a.isFinanceViewer || a.isFeeStaff || a.isAdmin || a.isPrincipal,
    load: () => import('../../components/erp/finance/TreasurerShiftPanel') },
  { id: 'payroll', label: (t) => t('Payroll', 'الرواتب'), icon: 'payments', group: 'people',
    show: (a) => a.isHrStaff || a.isFinanceViewer,
    load: () => import('../../components/erp/finance/PayrollPanel') },
  { id: 'hr', label: (t) => t('HR & Staff', 'الموارد البشرية'), icon: 'groups', group: 'people',
    show: (a) => a.isHrStaff || a.isPrincipal || a.isVP || a.isFinanceViewer,
    load: () => import('../../components/erp/campus/StaffHrPanel') },
  { id: 'hostel', label: (t) => t('Hostel', 'السكن'), icon: 'apartment', group: 'campus',
    show: (a) => a.isHostelStaff,
    load: () => import('../../components/erp/campus/HostelPanel') },
  { id: 'inventory', label: (t) => t('Meals & Store Inventory', 'الوجبات ومخزن المطبخ'), icon: 'inventory_2', group: 'campus',
    show: (a) => a.isStoreStaff,
    load: () => import('../../components/erp/campus/MessInventoryPanel') },
  { id: 'welfare', label: (t) => t('Discipline & Welfare', 'الانضباط والرعاية'), icon: 'health_and_safety', group: 'campus',
    show: (a) => a.isWelfareStaff,
    load: () => import('../../components/erp/campus/WelfarePanel') },
  { id: 'certificates', label: (t) => t('Certificates', 'الشهادات'), icon: 'workspace_premium', group: 'campus',
    show: (a) => a.isAcademicAdmin || a.isAdmin,
    load: () => import('../../components/erp/campus/CertificatesPanel') },
  { id: 'duties', label: (t) => t('Duties', 'المسؤوليات'), icon: 'assignment_ind', group: 'governance',
    show: (a) => a.isAdmin || a.isPrincipal || a.isVP || a.isTutor || a.isNonTeachingStaff,
    load: () => import('../../components/erp/governance/DutiesPanel') },
  { id: 'activities', label: (t) => t('Activities', 'الأنشطة'), icon: 'event', group: 'governance',
    show: (a) => a.isAdmin || a.isPrincipal || a.isVP || a.isAcademicAdmin || a.isTutor,
    load: () => import('../../components/erp/ops/ActivitiesPanel') },
  { id: 'mashoora', label: (t) => t('Mashoora', 'الشورى'), icon: 'diversity_3', group: 'governance',
    show: (a) => a.isAdmin || a.isPrincipal || a.isVP,
    load: () => import('../../components/erp/governance/MashooraPanel') },
  { id: 'pettycash', label: (t) => t('Petty cash', 'النثرية'), icon: 'account_balance_wallet', group: 'governance',
    show: (a) => a.isFinanceViewer || a.isAdmin || a.isPrincipal,
    load: () => import('../../components/erp/governance/PettyCashPanel') },
  { id: 'principal_audit', label: (t) => t('Governance Audit', 'سجل تدقيق الإدارة'), icon: 'policy', group: 'governance',
    show: (a) => a.isAdmin || a.isPrincipal || a.isVP,
    load: () => import('../../components/erp/governance/PrincipalAuditPanel') },
  { id: 'audit', label: (t) => t('Audit Log', 'سجل التدقيق'), icon: 'history_edu', group: 'admin',
    show: (a) => a.isAdmin || a.isPrincipal || a.isFinanceStaff,
    load: () => import('../../components/erp/finance/AuditLogPanel') },
  // SaaS / feature control lives on /platform (separate Super Admin console).
];

const GROUPS = {
  core: (t) => t('Workspace', 'المساحة'),
  governance: (t) => t('Governance', 'الإدارة والشورى'),
  academic: (t) => t('Academic', 'الأكاديمي'),
  finance: (t) => t('Finance', 'المالية'),
  people: (t) => t('People', 'الموظفون'),
  campus: (t) => t('Campus', 'الحرم'),
  admin: (t) => t('Administration', 'الإدارة'),
};

const lazyCache = new Map();
function getLazy(mod) {
  if (!lazyCache.has(mod.id)) lazyCache.set(mod.id, lazy(mod.load));
  return lazyCache.get(mod.id);
}

/** Super admins "acting as" another institution see which one, with an exit. */
function ActingOrgBanner({ userId }) {
  const { t, lang } = useLang();
  const [org, setOrg] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    fetchActingOrg(userId)
      .then((o) => live && setOrg(o))
      .catch(() => live && setOrg(null));
    return () => {
      live = false;
    };
  }, [userId]);
  if (!org) return null;
  const exit = async () => {
    setBusy(true);
    try {
      await setActingOrg(null);
      window.location.reload();
    } catch (e) {
      setBusy(false);
      toast.error(e.message || String(e));
    }
  };
  const name = (lang === 'ar' && org.name_ar) || org.name_en || org.slug;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-manuscript-sm">
      <span>
        {t('You are managing this institution as super admin:', 'أنت تدير هذه المؤسسة بصفتك مشرفًا عامًا:')} <b className="font-serif">{name}</b>
      </span>
      <button type="button" disabled={busy} onClick={exit} className="rounded-[10px] bg-amber-700 hover:bg-amber-800 px-3 py-1.5 text-xs font-semibold text-white transition disabled:opacity-50">
        {t('Exit', 'خروج')}
      </button>
    </div>
  );
}

export default function ErpWorkspace() {
  const auth = useAuth();
  const { enabled, loading: featuresLoading } = useFeatures();
  const { tenant, parentTenant } = useTenant();
  const { t, lang } = useLang();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  const visible = useMemo(() => {
    const erpMasterOn = enabled('erp');
    return MODULES.filter((m) => {
      if (!m.show(auth)) return false;
      if (!erpMasterOn) return false;
      const featureKey = ERP_MODULE_FEATURES[m.id];
      if (!featureKey) return true;
      return enabled(featureKey);
    });
  }, [auth, enabled]);
  const activeId = params.get('module');
  const active = visible.find((m) => m.id === activeId) || visible[0];
  const orgLabel = (org) => (org ? (lang === 'ar' && org.name_ar ? org.name_ar : org.name_en || org.slug) : '');
  const workspaceLabel = tenant?.parent_org_id
    ? [orgLabel(parentTenant), orgLabel(tenant)].filter(Boolean).join(' — ')
    : orgLabel(tenant);

  useEffect(() => {
    if (auth.loading) return;
    if (!auth.isAuthenticated) {
      navigate('/login', { replace: true, state: { from: `/erp${window.location.search}` } });
    }
  }, [auth.loading, auth.isAuthenticated, navigate]);

  if (auth.loading || featuresLoading || !auth.isAuthenticated) {
    return (
      <div className="min-h-screen bg-parchment-50 flex items-center justify-center">
        <Loading />
      </div>
    );
  }

  if (!auth.isEmployee && !auth.isLibrarian && !auth.isSuperAdmin) {
    return (
      <div className="min-h-screen bg-parchment-50 flex flex-col items-center justify-center gap-4 px-4">
        <PageNavBar home={{ to: portalHomeFor(auth), label: t('My portal', 'بوابتي') }} crumbs={[{ label: t('My portal', 'بوابتي'), to: portalHomeFor(auth) }, { label: t('College ERP', 'نظام إدارة الكلية') }]} />
        <div className="rounded-[14px] bg-paper-white border border-sand-border shadow-manuscript-md p-8 text-center max-w-md space-y-4">
          <p className="text-ink-text-secondary text-sm">
            {t(
              'The ERP workspace is available to approved staff accounts.',
              'مساحة الإدارة متاحة لحسابات الموظفين المعتمدة.',
            )}
          </p>
          <Link to={portalHomeFor(auth)} className="text-emerald-700 font-semibold underline text-sm">
            {t('Go to my portal', 'الذهاب إلى بوابتي')}
          </Link>
        </div>
      </div>
    );
  }

  if (!visible.length) {
    return (
      <div className="min-h-screen bg-parchment-50 flex flex-col items-center justify-center gap-4 px-4">
        <PageNavBar home={{ to: portalHomeFor(auth), label: t('My portal', 'بوابتي') }} crumbs={[{ label: t('My portal', 'بوابتي'), to: portalHomeFor(auth) }, { label: t('College ERP', 'نظام إدارة الكلية') }]} />
        <div className="rounded-[14px] bg-paper-white border border-sand-border shadow-manuscript-md p-8 text-center max-w-md space-y-4">
          <p className="text-ink-text-secondary text-sm">
            {auth.isSuperAdmin
              ? t('No ERP modules are enabled. Open the Super Admin console to turn features on.', 'لا توجد وحدات مفعّلة. افتح لوحة المدير العام لتفعيل الميزات.')
              : t('No ERP modules are available for your role, or they are turned off for this college.', 'لا توجد وحدات متاحة لدورك، أو أنها معطّلة لهذه المؤسسة.')}
          </p>
          <Link to={auth.isSuperAdmin ? '/platform' : portalHomeFor(auth)} className="text-emerald-700 font-semibold underline text-sm">
            {auth.isSuperAdmin ? t('Super Admin console', 'لوحة المدير العام') : t('Go to my portal', 'الذهاب إلى بوابتي')}
          </Link>
        </div>
      </div>
    );
  }

  const ActiveModule = getLazy(active);
  const grouped = Object.keys(GROUPS)
    .map((g) => ({ g, items: visible.filter((m) => m.group === g) }))
    .filter((x) => x.items.length);

  return (
    <div className="erp-theme min-h-screen bg-[#F8FAFC] text-slate-900 pt-6 relative overflow-hidden" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="max-w-[1600px] mx-auto px-4 lg:px-6 flex flex-col lg:flex-row gap-6 pb-12 relative z-10">
        <aside className="lg:w-64 shrink-0">
          <div className="rounded-2xl bg-white border border-slate-200 p-3.5 shadow-xs lg:sticky lg:top-6 space-y-2">
            <Link
              to="/profile"
              title={t('Profile & Settings', 'الملف الشخصي والإعدادات')}
              className="px-3 py-2.5 border-b border-slate-200 flex items-center gap-2.5 hover:bg-slate-50 rounded-xl transition-colors"
            >
              {auth.user?.avatarUrl ? (
                <img src={auth.user.avatarUrl} alt={auth.user?.username || 'Profile'} className="h-9 w-9 rounded-xl object-cover border border-slate-200 shrink-0" />
              ) : (
                <div className="h-9 w-9 rounded-xl bg-[#0B3B2E] text-white flex items-center justify-center font-bold text-sm shrink-0">
                  {(auth.user?.username || 'DU').slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-xs uppercase tracking-wider text-[#0B3B2E] font-bold">
                  {t('College ERP', 'نظام إدارة الكلية')}
                </div>
                <div className="text-[11px] text-slate-500 truncate">
                  {auth.isSuperAdmin
                    ? `${auth.user?.username} · ${t('Profile', 'الملف')}`
                    : workspaceLabel || `${auth.user?.username} · ${t('Profile', 'الملف')}`}
                </div>
              </div>
            </Link>
            <nav className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible">
              {grouped.map(({ g, items }) => (
                <div key={g} className="flex lg:flex-col gap-1 lg:mb-2">
                  <div className="hidden lg:block px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {GROUPS[g](t)}
                  </div>
                  {items.map((m) => {
                    const isSelected = active.id === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        aria-current={isSelected ? 'page' : undefined}
                        onClick={() => {
                          // Preserve deep-link filters only when staying on the same module family.
                          const next = { module: m.id };
                          if (m.id === 'tasks' && params.get('meeting')) next.meeting = params.get('meeting');
                          if (m.id === 'tasks' && params.get('scope')) next.scope = params.get('scope');
                          setParams(next);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className={`flex items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs text-start transition font-medium ${
                          isSelected
                            ? 'bg-[#0B3B2E] text-white font-semibold shadow-xs'
                            : 'text-slate-600 hover:bg-slate-50 hover:text-[#0B3B2E]'
                        }`}
                      >
                        <Icon name={m.icon} className="text-[18px]" />
                        <span>{m.label(t)}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className="border-t border-sand-border/60 mt-2 pt-3 px-3 space-y-2">
              {(auth.isLibrarian || auth.isAdmin) && (
                <Link
                  to="/library-admin"
                  className="text-xs text-ink-text-muted hover:text-emerald-700 font-medium flex items-center gap-1.5"
                >
                  <Icon name="local_library" className="text-[16px]" />
                  <span>{t('Library desk', 'مكتب المكتبة')}</span>
                </Link>
              )}
              <Link
                to={auth.isAdmin ? '/admin' : '/dashboard'}
                className="text-xs text-ink-text-muted hover:text-emerald-700 font-medium flex items-center gap-1.5"
              >
                <Icon name="arrow_back" className="text-[16px] rtl:rotate-180" />
                <span>{t('Back to portal', 'العودة إلى البوابة')}</span>
              </Link>
            </div>
          </div>
        </aside>

        <main className="flex-1 min-w-0">
          <PageNavBar
            className="mb-4"
            home={{ onClick: () => setParams({ module: visible[0].id }), label: t('ERP overview', 'نظرة عامة على النظام') }}
            crumbs={[
              { label: t('College ERP', 'نظام إدارة الكلية'), onClick: () => setParams({ module: visible[0].id }) },
              ...(active.id === visible[0].id ? [] : [{ label: active.label(t) }]),
            ]}
          />
          {auth.isSuperAdmin && <ActingOrgBanner userId={auth.user?.id} />}
          {!auth.isSuperAdmin && <BranchSwitcherBar className="mb-4" />}
          {!auth.isSuperAdmin && workspaceLabel && (
            <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600 shadow-xs">
              <Icon name="apartment" className="text-[16px] text-[#0B3B2E]" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {tenant?.parent_org_id ? t('Branch', 'الفرع') : t('College', 'الكلية')}
              </span>
              <span className="font-semibold text-[#0B3B2E]">{workspaceLabel}</span>
              {tenant?.code && (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">{tenant.code}</span>
              )}
            </div>
          )}
          <Suspense fallback={<Loading />}>
            <ActiveModule key={`${active.id}:${tenant?.id || 'default'}`} />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
