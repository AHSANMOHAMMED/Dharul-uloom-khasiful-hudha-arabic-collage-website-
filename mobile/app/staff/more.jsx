import { useI18n } from '../../lib/i18n';
import { useAuth } from '../../lib/auth';
import SettingsView from '../../components/views/SettingsView';
import { staffTabsFor, multiHatRoles, ROLE_SHORTCUTS } from '../../lib/rolePortals';
import { useState } from 'react';
import { View } from 'react-native';
import { Button, Card, Row, Txt } from '../../components';

export default function StaffMore() {
  const { t } = useI18n();
  const { caps, profile, dutyCodes, isFeatureEnabled } = useAuth();
  const { duty, shortcuts } = staffTabsFor(profile, dutyCodes, isFeatureEnabled);
  const hats = multiHatRoles(profile, dutyCodes);
  const [activeDuty, setActiveDuty] = useState(duty);
  const dutyShortcuts = (ROLE_SHORTCUTS[activeDuty] || shortcuts || []).filter((s) => isFeatureEnabled(s.feature));

  const links = [
    ...dutyShortcuts.map((s) => ({
      href: s.href,
      icon: s.icon,
      label: t(s.title) || s.title,
    })),
    ...(caps.isFinanceViewer && isFeatureEnabled('erp_fees') ? [{ href: '/finance', icon: 'wallet-outline', label: t('finance.title') || t('fin.title') }] : []),
    ...(caps.isFinanceViewer && isFeatureEnabled('erp_finance_hub') ? [{ href: '/finance-hub', icon: 'git-network-outline', label: t('finance.hub') || 'Finance Hub' }] : []),
    ...(caps.isFinanceViewer && isFeatureEnabled('erp_fees') ? [{ href: '/finance/outstanding', icon: 'alert-circle-outline', label: t('finance.outstanding') || 'Outstanding' }] : []),
    ...(caps.isFeeStaff && isFeatureEnabled('erp_fees') ? [{ href: '/receive-payment', icon: 'cash-outline', label: t('counter.title') }] : []),
    ...(caps.isFinanceStaff && isFeatureEnabled('erp_donations') ? [{ href: '/donations', icon: 'heart-circle-outline', label: t('finance.donations') || 'Donations' }] : []),
    ...(caps.isFinanceStaff && isFeatureEnabled('erp_expenses') ? [{ href: '/expenses', icon: 'receipt-outline', label: t('finance.expenses') || 'Expenses' }] : []),
    ...(caps.isFinanceViewer && isFeatureEnabled('erp_cheques') ? [{ href: '/cheques', icon: 'card-outline', label: t('finance.cheques') || 'Cheques' }] : []),
    ...(caps.isAccountant && isFeatureEnabled('erp_accounting') ? [{ href: '/accounting', icon: 'book-outline', label: t('finance.accounting') || 'Accounting' }] : []),
    ...(caps.isAdmissions && isFeatureEnabled('erp_crm') ? [{ href: '/admissions', icon: 'people-outline', label: t('admissions.pipeline') || 'Admissions' }] : []),
    ...(caps.isHr && isFeatureEnabled('self_service') ? [{ href: '/staff/hr', icon: 'briefcase-outline', label: t('tabs.hr') }] : []),
    ...(caps.isTutor && isFeatureEnabled('erp_academics') ? [{ href: '/tutor-lms', icon: 'school-outline', label: t('lms.title') || 'Class LMS' }] : []),
    ...(caps.isHostelStaff && isFeatureEnabled('erp_hostel') ? [{ href: '/hostel', icon: 'bed-outline', label: t('hostel.title') || 'Hostel' }] : []),
    ...(caps.isWelfareStaff && isFeatureEnabled('erp_welfare') ? [{ href: '/discipline', icon: 'shield-outline', label: t('discipline.title') || 'Discipline' }] : []),
    ...(caps.isWelfareStaff && isFeatureEnabled('erp_welfare') ? [{ href: '/welfare', icon: 'heart-outline', label: t('welfare.title') || 'Welfare' }] : []),
    ...((caps.isAcademicAdmin || caps.isTutor || caps.isItOfficer) && isFeatureEnabled('erp_academics') ? [{ href: '/exams', icon: 'school-outline', label: t('exams.title') || 'Exams' }] : []),
    ...((caps.isAcademicAdmin || caps.isTutor) && isFeatureEnabled('erp_academics') ? [{ href: '/results', icon: 'ribbon-outline', label: t('results.title') || 'Results' }] : []),
    ...(caps.canManageUsers ? [{ href: '/admin/users', icon: 'people-circle-outline', label: 'Users & Role Management' }] : []),
    ...(caps.canViewAuditLog && isFeatureEnabled('erp_audit') ? [{ href: '/admin/audit', icon: 'shield-checkmark-outline', label: 'Principal Audit Log' }] : []),
    ...(caps.isAdmin ? [{ href: '/admin/features', icon: 'options-outline', label: 'Role Feature Toggles & SMS Mask' }] : []),
    ...(isFeatureEnabled('library') ? [{ href: '/library', icon: 'library-outline', label: t('nav.library') || 'Library' }] : []),
    ...(caps.canViewAnalytics && isFeatureEnabled('erp_analytics') ? [{ href: '/analytics', icon: 'bar-chart-outline', label: t('analytics.title') }] : []),
    ...(isFeatureEnabled('duties') ? [{ href: '/responsibilities', icon: 'flag-outline', label: t('resp.title') }] : []),
    ...(isFeatureEnabled('tasks') ? [{ href: '/tasks', icon: 'checkbox-outline', label: t('task.boardTitle') }] : []),
    ...(isFeatureEnabled('duties') ? [{ href: '/duties', icon: 'ribbon-outline', label: t('duty.title') }] : []),
    ...(caps.isGovernance && isFeatureEnabled('erp_mashoora') ? [{ href: '/mashoora', icon: 'people-outline', label: t('mashoora.title') }] : []),
    ...(isFeatureEnabled('erp_academics') ? [{ href: '/timetable?tutor=me', icon: 'time-outline', label: t('staff.myTimetable') }] : []),
    ...(isFeatureEnabled('self_service') ? [{ href: '/my-attendance', icon: 'calendar-outline', label: t('staff.myAttendance') }] : []),
    ...(isFeatureEnabled('self_service') ? [{ href: '/staff-leave', icon: 'airplane-outline', label: t('staff.requestLeave') }] : []),
    ...(isFeatureEnabled('self_service') ? [{ href: '/payslips', icon: 'cash-outline', label: t('staff.payslips') }] : []),
    ...(isFeatureEnabled('library') ? [{ href: '/dictionary', icon: 'language-outline', label: t('dict.title') }] : []),
    { href: '/announcements', icon: 'megaphone-outline', label: t('home.announcements') },
    ...(isFeatureEnabled('messaging') ? [{ href: '/messages', icon: 'chatbubbles-outline', label: t('chat.title') }] : []),
    { href: '/notifications', icon: 'notifications-outline', label: t('notif.title') },
  ];

  // Dedupe by href
  const seen = new Set();
  const deduped = links.filter((l) => {
    if (seen.has(l.href)) return false;
    seen.add(l.href);
    return true;
  });

  return (
    <View style={{ flex: 1 }}>
      {hats.length > 1 ? (
        <Card style={{ margin: 12, marginBottom: 0 }}>
          <Txt variant="label">{t('roles.switch') || 'Active duty'}</Txt>
          <Row style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            {hats.map((h) => (
              <Button
                key={h.key}
                small
                title={t(h.labelKey) || h.key}
                variant={activeDuty === h.key ? 'primary' : 'muted'}
                onPress={() => setActiveDuty(h.key)}
              />
            ))}
          </Row>
        </Card>
      ) : null}
      <SettingsView links={deduped} />
    </View>
  );
}
