/**
 * Config-driven mobile role homes.
 * Each duty maps to tab routes under the staff (or dedicated) layout.
 */
import { getCaps, staffRoles } from './roles';

/** @typedef {{ name: string, title: string, icon: string, href?: string, feature?: string }} RoleTab */

const BASE_STAFF_TABS = [
  { name: 'index', title: 'tabs.home', icon: 'home-outline' },
  { name: 'more', title: 'tabs.more', icon: 'menu-outline' },
];

/** Extra screens reachable from More / role home shortcuts */
export const ROLE_SHORTCUTS = {
  treasurer: [
    { href: '/receive-payment', title: 'finance.receive', icon: 'cash-outline', feature: 'erp_fees' },
    { href: '/finance', title: 'finance.title', icon: 'wallet-outline', feature: 'erp_fees' },
    { href: '/finance-hub', title: 'finance.hub', icon: 'git-network-outline', feature: 'erp_finance_hub' },
    { href: '/finance/outstanding', title: 'finance.outstanding', icon: 'alert-circle-outline', feature: 'erp_fees' },
    { href: '/donations', title: 'finance.donations', icon: 'heart-circle-outline', feature: 'erp_donations' },
    { href: '/expenses', title: 'finance.expenses', icon: 'receipt-outline', feature: 'erp_expenses' },
    { href: '/cheques', title: 'finance.cheques', icon: 'card-outline', feature: 'erp_cheques' },
    { href: '/accounting', title: 'finance.accounting', icon: 'book-outline', feature: 'erp_accounting' },
    { href: '/analytics', title: 'analytics.title', icon: 'bar-chart-outline', feature: 'erp_analytics' },
    { href: '/admin/audit', title: 'Principal Audit Log', icon: 'shield-checkmark-outline', feature: 'erp_audit' },
    { href: '/payslips', title: 'hr.payslips', icon: 'document-outline', feature: 'self_service' },
  ],
  accountant: [
    { href: '/finance', title: 'finance.title', icon: 'wallet-outline', feature: 'erp_fees' },
    { href: '/finance-hub', title: 'finance.hub', icon: 'git-network-outline', feature: 'erp_finance_hub' },
    { href: '/finance/outstanding', title: 'finance.outstanding', icon: 'alert-circle-outline', feature: 'erp_fees' },
    { href: '/donations', title: 'finance.donations', icon: 'heart-circle-outline', feature: 'erp_donations' },
    { href: '/expenses', title: 'finance.expenses', icon: 'receipt-outline', feature: 'erp_expenses' },
    { href: '/cheques', title: 'finance.cheques', icon: 'card-outline', feature: 'erp_cheques' },
    { href: '/accounting', title: 'finance.accounting', icon: 'book-outline', feature: 'erp_accounting' },
    { href: '/analytics', title: 'analytics.title', icon: 'bar-chart-outline', feature: 'erp_analytics' },
    { href: '/admin/audit', title: 'Principal Audit Log', icon: 'shield-checkmark-outline', feature: 'erp_audit' },
  ],
  hr_manager: [
    { href: '/staff/dashboard', title: 'tabs.dashboard', icon: 'stats-chart-outline', feature: 'erp_dashboard' },
    { href: '/staff/hr', title: 'tabs.hr', icon: 'briefcase-outline', feature: 'self_service' },
    { href: '/staff-leave', title: 'hr.leave', icon: 'calendar-outline', feature: 'self_service' },
    { href: '/payslips', title: 'hr.payslips', icon: 'document-outline', feature: 'self_service' },
    { href: '/analytics', title: 'analytics.title', icon: 'bar-chart-outline', feature: 'erp_analytics' },
  ],
  admissions_officer: [
    { href: '/admissions', title: 'admissions.pipeline', icon: 'people-outline', feature: 'erp_crm' },
    { href: '/analytics', title: 'analytics.title', icon: 'bar-chart-outline', feature: 'erp_analytics' },
  ],
  warden: [
    { href: '/hostel', title: 'hostel.title', icon: 'bed-outline', feature: 'erp_hostel' },
    { href: '/discipline', title: 'discipline.title', icon: 'shield-outline', feature: 'erp_welfare' },
    { href: '/welfare', title: 'welfare.title', icon: 'heart-outline', feature: 'erp_welfare' },
  ],
  counselor: [
    { href: '/welfare', title: 'welfare.title', icon: 'heart-outline', feature: 'erp_welfare' },
    { href: '/discipline', title: 'discipline.title', icon: 'shield-outline', feature: 'erp_welfare' },
  ],
  exam_officer: [
    { href: '/exams', title: 'exams.title', icon: 'school-outline', feature: 'erp_academics' },
    { href: '/results', title: 'results.title', icon: 'ribbon-outline', feature: 'erp_academics' },
    { href: '/timetable', title: 'timetable.title', icon: 'calendar-outline', feature: 'erp_academics' },
    { href: '/analytics', title: 'analytics.title', icon: 'bar-chart-outline', feature: 'erp_analytics' },
  ],
  it_officer: [
    { href: '/exams', title: 'exams.title', icon: 'school-outline', feature: 'erp_documents' },
    { href: '/timetable', title: 'timetable.title', icon: 'calendar-outline', feature: 'erp_academics' },
    { href: '/tasks', title: 'tasks.title', icon: 'checkbox-outline', feature: 'tasks' },
    { href: '/duties', title: 'duty.title', icon: 'ribbon-outline', feature: 'duties' },
  ],
  principal: [
    { href: '/staff/dashboard', title: 'tabs.dashboard', icon: 'stats-chart-outline', feature: 'erp_dashboard' },
    { href: '/analytics', title: 'analytics.title', icon: 'bar-chart-outline', feature: 'erp_analytics' },
    { href: '/admin/users', title: 'Users & Role Management', icon: 'people-circle-outline' },
    { href: '/admin/audit', title: 'Principal Audit Log', icon: 'shield-checkmark-outline', feature: 'erp_audit' },
    { href: '/timetable', title: 'timetable.title', icon: 'calendar-outline', feature: 'erp_academics' },
    { href: '/tasks', title: 'tasks.title', icon: 'checkbox-outline', feature: 'tasks' },
    { href: '/mashoora', title: 'mashoora.title', icon: 'people-outline', feature: 'erp_mashoora' },
    { href: '/duties', title: 'duty.title', icon: 'ribbon-outline', feature: 'duties' },
    { href: '/admissions', title: 'admissions.pipeline', icon: 'people-outline', feature: 'erp_crm' },
    { href: '/welfare', title: 'welfare.title', icon: 'heart-outline', feature: 'erp_welfare' },
    { href: '/hostel', title: 'hostel.title', icon: 'bed-outline', feature: 'erp_hostel' },
    { href: '/exams', title: 'exams.title', icon: 'school-outline', feature: 'erp_academics' },
  ],
  vice_principal: [
    { href: '/staff/dashboard', title: 'tabs.dashboard', icon: 'stats-chart-outline', feature: 'erp_dashboard' },
    { href: '/analytics', title: 'analytics.title', icon: 'bar-chart-outline', feature: 'erp_analytics' },
    { href: '/admin/audit', title: 'Principal Audit Log', icon: 'shield-checkmark-outline', feature: 'erp_audit' },
    { href: '/timetable', title: 'timetable.title', icon: 'calendar-outline', feature: 'erp_academics' },
    { href: '/tasks', title: 'tasks.title', icon: 'checkbox-outline', feature: 'tasks' },
    { href: '/mashoora', title: 'mashoora.title', icon: 'people-outline', feature: 'erp_mashoora' },
    { href: '/duties', title: 'duty.title', icon: 'ribbon-outline', feature: 'duties' },
    { href: '/admissions', title: 'admissions.pipeline', icon: 'people-outline', feature: 'erp_crm' },
    { href: '/welfare', title: 'welfare.title', icon: 'heart-outline', feature: 'erp_welfare' },
    { href: '/hostel', title: 'hostel.title', icon: 'bed-outline', feature: 'erp_hostel' },
    { href: '/exams', title: 'exams.title', icon: 'school-outline', feature: 'erp_academics' },
  ],
  tutor: [
    { href: '/staff/attendance', title: 'tabs.attendance', icon: 'checkbox-outline', feature: 'erp_academics' },
    { href: '/staff/leaves', title: 'tabs.leaves', icon: 'document-text-outline' },
    { href: '/tutor-lms', title: 'lms.title', icon: 'school-outline', feature: 'erp_academics' },
    { href: '/results', title: 'results.title', icon: 'ribbon-outline', feature: 'erp_academics' },
    { href: '/exams', title: 'exams.title', icon: 'school-outline', feature: 'erp_academics' },
    { href: '/library', title: 'nav.library', icon: 'library-outline', feature: 'library' },
    { href: '/dictionary', title: 'dict.title', icon: 'book-outline', feature: 'library' },
  ],
  librarian: [
    { href: '/library', title: 'nav.library', icon: 'library-outline', feature: 'library' },
    { href: '/dictionary', title: 'dict.title', icon: 'book-outline', feature: 'library' },
    { href: '/tasks', title: 'tasks.title', icon: 'checkbox-outline', feature: 'tasks' },
  ],
  staff: [
    { href: '/receive-payment', title: 'counter.title', icon: 'cash-outline', feature: 'erp_fees' },
    { href: '/tasks', title: 'tasks.title', icon: 'checkbox-outline', feature: 'tasks' },
    { href: '/duties', title: 'duty.title', icon: 'ribbon-outline', feature: 'duties' },
    { href: '/staff/hr', title: 'tabs.hr', icon: 'briefcase-outline', feature: 'self_service' },
    { href: '/library', title: 'nav.library', icon: 'library-outline', feature: 'library' },
    { href: '/dictionary', title: 'dict.title', icon: 'book-outline', feature: 'library' },
  ],
};

export function primaryDuty(profile, activeDutyCodes = []) {
  const caps = getCaps(profile, activeDutyCodes);
  const roles = staffRoles(profile, activeDutyCodes);
  const order = [
    'principal',
    'vice_principal',
    'treasurer',
    'accountant',
    'hr_manager',
    'admissions_officer',
    'exam_officer',
    'it_officer',
    'warden',
    'counselor',
    'librarian',
  ];
  for (const r of order) {
    if (roles.includes(r)) return r;
  }
  if (profile?.role === 'librarian' && profile?.is_approved) return 'librarian';
  if (caps.isTutor) return 'tutor';
  if (caps.isEmployee) return 'staff';
  return null;
}

export function staffTabsFor(profile, activeDutyCodes = [], isFeatureEnabled = () => true) {
  const caps = getCaps(profile, activeDutyCodes);
  const duty = primaryDuty(profile, activeDutyCodes);
  const tabs = [
    { name: 'index', title: 'tabs.home', icon: 'home-outline' },
    {
      name: 'attendance',
      title: 'tabs.attendance',
      icon: 'checkbox-outline',
      hidden: !caps.canMarkAttendance,
    },
    {
      name: 'leaves',
      title: 'tabs.leaves',
      icon: 'document-text-outline',
      hidden: !caps.canReviewStudentLeave,
    },
    {
      name: 'hr',
      title: 'tabs.hr',
      icon: 'briefcase-outline',
      hidden: !isFeatureEnabled('self_service'),
    },
    {
      name: 'dashboard',
      title: 'tabs.dashboard',
      icon: 'stats-chart-outline',
      hidden: !caps.canViewDashboard,
    },
    { name: 'more', title: 'tabs.more', icon: 'menu-outline' },
  ];
  const rawShortcuts = ROLE_SHORTCUTS[duty] || ROLE_SHORTCUTS.staff || [];
  const shortcuts = rawShortcuts.filter((s) => isFeatureEnabled(s.feature));
  return { duty, tabs, shortcuts };
}

export function multiHatRoles(profile, activeDutyCodes = []) {
  const caps = getCaps(profile, activeDutyCodes);
  const roles = staffRoles(profile, activeDutyCodes);
  const out = [];
  const push = (key, labelKey) => out.push({ key, labelKey });
  if (roles.includes('treasurer')) push('treasurer', 'role.treasurer');
  if (roles.includes('accountant') || caps.isAccountant) push('accountant', 'role.accountant');
  if (roles.includes('hr_manager') || caps.isHr) push('hr_manager', 'role.hr_manager');
  if (roles.includes('admissions_officer') || caps.isAdmissions) push('admissions_officer', 'role.admissions_officer');
  if (roles.includes('warden')) push('warden', 'role.warden');
  if (roles.includes('counselor')) push('counselor', 'role.counselor');
  if (roles.includes('exam_officer')) push('exam_officer', 'role.exam_officer');
  if (roles.includes('it_officer') || caps.isItOfficer) push('it_officer', 'role.it_officer');
  if (roles.includes('principal')) push('principal', 'role.principal');
  if (roles.includes('vice_principal')) push('vice_principal', 'role.vice_principal');
  if (roles.includes('librarian') || profile?.role === 'librarian') push('librarian', 'role.librarian');
  if (caps.isTutor) push('tutor', 'role.tutor');
  return out;
}

export { BASE_STAFF_TABS };
