import { useI18n } from '../../lib/i18n';
import { useAuth } from '../../lib/auth';
import SettingsView from '../../components/views/SettingsView';

export default function ParentSettings() {
  const { t } = useI18n();
  const { isFeatureEnabled } = useAuth();
  return (
    <SettingsView
      links={[
        { href: '/link-child', icon: 'link-outline', label: t('parent.link') },
        { href: '/announcements', icon: 'megaphone-outline', label: t('home.announcements') },
        ...(isFeatureEnabled('messaging') ? [{ href: '/messages', icon: 'chatbubbles-outline', label: t('chat.title') }] : []),
      ]}
    />
  );
}
