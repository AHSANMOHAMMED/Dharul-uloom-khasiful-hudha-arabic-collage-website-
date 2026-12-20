import { useAuth } from '../../lib/auth';
import { useI18n } from '../../lib/i18n';
import SettingsView from '../../components/views/SettingsView';

export default function StudentMore() {
  const { t } = useI18n();
  const { user, profile, isFeatureEnabled } = useAuth();
  const s = user?.id;
  return (
    <SettingsView
      links={[
        ...(isFeatureEnabled('erp_academics') ? [{ href: `/attendance-history?student=${s}`, icon: 'calendar-outline', label: t('attendance.history') }] : []),
        ...(isFeatureEnabled('erp_academics') ? [{ href: `/timetable?class=${profile?.class_number ?? ''}`, icon: 'time-outline', label: t('timetable.title') }] : []),
        ...(isFeatureEnabled('erp_certificates') ? [{ href: `/certificates?student=${s}`, icon: 'medal-outline', label: t('cert.title') }] : []),
        ...(isFeatureEnabled('erp_hostel') ? [{ href: `/hostel?student=${s}`, icon: 'bed-outline', label: t('hostel.title') }] : []),
        { href: `/leave-requests?student=${s}`, icon: 'airplane-outline', label: t('leave.title') },
        ...(isFeatureEnabled('library') ? [{ href: '/library', icon: 'library-outline', label: t('nav.library') || 'Library' }] : []),
        ...(isFeatureEnabled('library') ? [{ href: '/dictionary', icon: 'language-outline', label: t('dict.title') }] : []),
        { href: '/announcements', icon: 'megaphone-outline', label: t('home.announcements') },
        ...(isFeatureEnabled('messaging') ? [{ href: '/messages', icon: 'chatbubbles-outline', label: t('chat.title') }] : []),
        { href: '/notifications', icon: 'notifications-outline', label: t('notif.title') },
      ]}
    />
  );
}
