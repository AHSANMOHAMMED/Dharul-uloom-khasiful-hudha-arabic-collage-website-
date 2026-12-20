import { useI18n } from '../../lib/i18n';
import { useAuth } from '../../lib/auth';
import SettingsView from '../../components/views/SettingsView';

export default function AdminSettings() {
  const { t } = useI18n();
  const { caps, isFeatureEnabled } = useAuth();
  return (
    <SettingsView
      links={[
        ...(caps.canManageUsers ? [{ href: '/admin/users', icon: 'people-circle-outline', label: 'Users, Verification & Multi-Roles' }] : []),
        ...(caps.canViewAuditLog && isFeatureEnabled('erp_audit') ? [{ href: '/admin/audit', icon: 'shield-checkmark-outline', label: 'Principal Audit Log' }] : []),
        { href: '/admin/features', icon: 'options-outline', label: 'Role Feature Toggles & SMS Mask' },
        ...(caps.isFinanceViewer && isFeatureEnabled('erp_fees') ? [{ href: '/finance/outstanding', icon: 'list-outline', label: 'Students & Staff Arrears Directory' }] : []),
        ...(caps.isFinanceViewer && isFeatureEnabled('erp_fees') ? [{ href: '/finance', icon: 'wallet-outline', label: t('fin.title') }] : []),
        ...(caps.isFinanceViewer && isFeatureEnabled('erp_finance_hub') ? [{ href: '/finance-hub', icon: 'git-network-outline', label: 'Finance Hub' }] : []),
        ...(caps.isFeeStaff && isFeatureEnabled('erp_fees') ? [{ href: '/receive-payment', icon: 'cash-outline', label: t('counter.title') }] : []),
        ...(caps.isFinanceStaff && isFeatureEnabled('erp_donations') ? [{ href: '/donations', icon: 'heart-circle-outline', label: 'Donations' }] : []),
        ...(caps.isFinanceStaff && isFeatureEnabled('erp_expenses') ? [{ href: '/expenses', icon: 'receipt-outline', label: 'Expenses' }] : []),
        ...(caps.isFinanceViewer && isFeatureEnabled('erp_cheques') ? [{ href: '/cheques', icon: 'card-outline', label: 'Cheques' }] : []),
        ...(caps.isAccountant && isFeatureEnabled('erp_accounting') ? [{ href: '/accounting', icon: 'book-outline', label: t('finance.accounting') || 'Accounting' }] : []),
        ...(caps.isAdmissions && isFeatureEnabled('erp_crm') ? [{ href: '/admissions', icon: 'people-outline', label: t('admissions.pipeline') || 'Admissions' }] : []),
        ...(caps.isHostelStaff && isFeatureEnabled('erp_hostel') ? [{ href: '/hostel', icon: 'bed-outline', label: t('hostel.title') || 'Hostel' }] : []),
        ...(caps.isWelfareStaff && isFeatureEnabled('erp_welfare') ? [{ href: '/welfare', icon: 'heart-outline', label: t('welfare.title') || 'Welfare' }] : []),
        ...(isFeatureEnabled('erp_academics') ? [{ href: '/exams', icon: 'school-outline', label: t('exams.title') || 'Exams' }] : []),
        ...(isFeatureEnabled('erp_academics') ? [{ href: '/timetable', icon: 'calendar-outline', label: t('timetable.title') || 'Timetable' }] : []),
        ...(isFeatureEnabled('library') ? [{ href: '/library', icon: 'library-outline', label: t('nav.library') || 'Library' }] : []),
        ...(caps.canViewAnalytics && isFeatureEnabled('erp_analytics') ? [{ href: '/analytics', icon: 'bar-chart-outline', label: t('analytics.title') }] : []),
        ...(isFeatureEnabled('duties') ? [{ href: '/responsibilities', icon: 'flag-outline', label: t('resp.title') }] : []),
        ...(isFeatureEnabled('duties') ? [{ href: '/duties', icon: 'ribbon-outline', label: t('duty.title') }] : []),
        ...(isFeatureEnabled('tasks') ? [{ href: '/tasks', icon: 'checkbox-outline', label: t('task.boardTitle') }] : []),
        ...(isFeatureEnabled('erp_mashoora') ? [{ href: '/mashoora', icon: 'people-outline', label: t('mashoora.title') }] : []),
        ...(isFeatureEnabled('library') ? [{ href: '/dictionary', icon: 'language-outline', label: t('dict.title') }] : []),
        { href: '/announcements', icon: 'megaphone-outline', label: t('home.announcements') },
        ...(isFeatureEnabled('messaging') ? [{ href: '/messages', icon: 'chatbubbles-outline', label: t('chat.title') }] : []),
      ]}
    />
  );
}
