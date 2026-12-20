import { useEffect, useState } from 'react';
import { Alert, Switch, View } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { useAuth } from '../../lib/auth';
import { useI18n } from '../../lib/i18n';
import { accountLabelKey, staffRoles } from '../../lib/roles';
import { WEB_URL } from '../../lib/supabase';
import { useTheme } from '../../lib/theme';
import { supabase } from '../../lib/supabase';
import { registerForPush } from '../../lib/push';
import { useAppLock, biometricSupport } from '../../lib/appLock';
import { Screen, Card, Txt, Button, Chips, KeyValue, SectionHeader, ListItem, PromptModal } from '..';

export default function SettingsView({ links = [] }) {
  const { t, lang, setLang } = useI18n();
  const { colors, themeName, setTheme } = useTheme();
  const { profile, user, signOut, aal } = useAuth();
  const lock = useAppLock();
  const [bio, setBio] = useState({ available: false, enrolled: false });
  const [pinPrompt, setPinPrompt] = useState(false);
  const [notify, setNotify] = useState({
    notify_sms: true,
    notify_whatsapp: true,
    notify_email: true,
    notify_push: true,
    notify_broadcast_channels: false,
    notify_purpose_fees: true,
    notify_purpose_attendance: true,
    notify_purpose_results: true,
    notify_purpose_marketing: false,
  });
  useEffect(() => {
    biometricSupport().then(setBio).catch(() => {});
  }, []);
  useEffect(() => {
    if (!profile) return;
    setNotify({
      notify_sms: Boolean(profile.notify_sms),
      notify_whatsapp: Boolean(profile.notify_whatsapp),
      notify_email: Boolean(profile.notify_email),
      notify_push: Boolean(profile.notify_push),
      notify_broadcast_channels: Boolean(profile.notify_broadcast_channels),
      notify_purpose_fees: profile.notify_purpose_fees !== false,
      notify_purpose_attendance: profile.notify_purpose_attendance !== false,
      notify_purpose_results: profile.notify_purpose_results !== false,
      notify_purpose_marketing: Boolean(profile.notify_purpose_marketing),
    });
    const loc = profile.preferred_locale;
    if ((loc === 'en' || loc === 'ta' || loc === 'ar') && loc !== lang) setLang(loc);
  }, [profile, setLang, lang]);
  const bioUsable = bio.available && bio.enrolled;

  const toggleLock = async (on) => {
    if (!on) {
      await lock.disableLock();
      return;
    }
    if (bioUsable) {
      // Confirm the person holding the phone can pass the check before relying on it.
      const ok = await lock.unlockWithBiometrics(t('lock.prompt'));
      if (!ok) return;
      await lock.enableLock();
      Alert.alert(t('lock.title'), t('lock.addPinToo'), [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('lock.setPin'), onPress: () => setPinPrompt(true) },
      ]);
    } else {
      setPinPrompt(true);
    }
  };
  const roles = [
    ...(profile?.role === 'admin' || profile?.role === 'super_admin' ? [profile.role] : []),
    ...staffRoles(profile),
  ];

  const onSignOut = async () => {
    await signOut();
    router.replace('/login');
  };

  const toggleNotify = async (key, value) => {
    const before = notify[key];
    setNotify((current) => ({ ...current, [key]: value }));
    try {
      if (key === 'notify_push' && value && !(await registerForPush())) {
        throw new Error(t('settings.pushUnavailable'));
      }
      const next = { ...notify, [key]: value };
      const channelKeys = ['notify_sms', 'notify_whatsapp', 'notify_email', 'notify_push', 'notify_broadcast_channels'];
      if (channelKeys.includes(key)) {
        const { error } = await supabase.rpc('update_my_notification_preferences', {
          p_sms: Boolean(next.notify_sms), p_whatsapp: Boolean(next.notify_whatsapp),
          p_email: Boolean(next.notify_email), p_push: Boolean(next.notify_push),
          p_broadcast_channels: Boolean(next.notify_broadcast_channels),
        });
        if (error) throw error;
      } else {
        const { error } = await supabase.rpc('set_notify_purposes', {
          p_fees: Boolean(next.notify_purpose_fees),
          p_attendance: Boolean(next.notify_purpose_attendance),
          p_results: Boolean(next.notify_purpose_results),
          p_marketing: Boolean(next.notify_purpose_marketing),
        });
        if (error) throw error;
      }
    } catch (error) {
      setNotify((current) => ({ ...current, [key]: before }));
      Alert.alert(t('common.error'), error.message || t('settings.notifySaveError'));
    }
  };

  return (
    <Screen>
      {links.length ? (
        <>
          <SectionHeader title={t('common.more')} />
          {links.map((l) => (
            <ListItem key={l.href} icon={l.icon} title={l.label} onPress={() => router.push(l.href)} />
          ))}
        </>
      ) : null}

      <SectionHeader title={t('settings.notifications')} />
      <Card>
        {[
          ['notify_sms', 'settings.notifySms'],
          ['notify_whatsapp', 'settings.notifyWhatsApp'],
          ['notify_email', 'settings.notifyEmail'],
          ['notify_push', 'settings.notifyPush'],
          ['notify_broadcast_channels', 'settings.notifyBroadcastChannels'],
          ['notify_purpose_fees', 'settings.notifyFees'],
          ['notify_purpose_attendance', 'settings.notifyAttendance'],
          ['notify_purpose_results', 'settings.notifyResults'],
          ['notify_purpose_marketing', 'settings.notifyMarketing'],
        ].map(([key, label]) => (
          <View key={key} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44 }}>
            <Txt style={{ flex: 1 }}>{t(label)}</Txt>
            <Switch value={Boolean(notify[key])} onValueChange={(value) => toggleNotify(key, value)} trackColor={{ true: colors.primary }} accessibilityLabel={t(label)} />
          </View>
        ))}
        <Txt variant="small">{t('settings.notificationsHint')}</Txt>
      </Card>

      <SectionHeader title={t('settings.myInfo')} />
      <Card accent={colors.primary}>
        <Txt variant="h2">{profile?.full_name || user?.email}</Txt>
        <KeyValue label={t('settings.email')} value={profile?.email || user?.email || '—'} />
        {profile?.phone ? <KeyValue label={t('settings.phone')} value={profile.phone} /> : null}
        <KeyValue label={t('settings.accountType')} value={t(accountLabelKey(profile))} />
        {profile?.index_number ? <KeyValue label={t('common.index')} value={profile.index_number} /> : null}
        {profile?.class_number ? <KeyValue label={t('common.class')} value={String(profile.class_number)} /> : null}
        {roles.length ? <KeyValue label={t('settings.roles')} value={roles.map((r) => t(`role.${r}`)).join(', ')} /> : null}
      </Card>

      <SectionHeader title={t('security.title')} />
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Txt style={{ fontWeight: '700' }}>{t('lock.setting')}</Txt>
            <Txt variant="small">{bioUsable ? t('lock.settingHelpBio') : t('lock.settingHelpPin')}</Txt>
          </View>
          <Switch
            value={lock.enabled}
            onValueChange={toggleLock}
            trackColor={{ true: colors.primary }}
            accessibilityLabel={t('lock.setting')}
          />
        </View>
        {lock.enabled ? (
          <Button small variant="outline" title={lock.hasPin ? t('lock.changePin') : t('lock.setPin')} onPress={() => setPinPrompt(true)} />
        ) : null}
        <KeyValue label={t('mfa.title')} value={aal?.nextLevel === 'aal2' ? t('mfa.on') : t('mfa.off')} />
        <Button
          small
          variant="ghost"
          icon="shield-checkmark-outline"
          title={t('mfa.manageOnWeb')}
          onPress={() => WebBrowser.openBrowserAsync(`${WEB_URL}/account/security`)}
        />
      </Card>
      <PromptModal
        visible={pinPrompt}
        title={t('lock.setPin')}
        message={t('lock.pinHelp')}
        label={t('lock.pin')}
        keyboardType="number-pad"
        multiline={false}
        secure
        maxLength={6}
        required
        confirmLabel={t('common.save')}
        onSubmit={async (v) => {
          if (!/^\d{6}$/.test(v)) throw new Error(t('lock.pinHelp'));
          await lock.setPin(v);
          if (!lock.enabled) await lock.enableLock();
        }}
        onClose={() => setPinPrompt(false)}
      />

      <SectionHeader title={t('lang.label')} />
      <Card>
        <Chips
          options={[
            { value: 'en', label: 'English' },
            { value: 'ar', label: 'العربية' },
            { value: 'ta', label: 'தமிழ்' },
          ]}
          value={lang}
          onChange={setLang}
        />
      </Card>

      <SectionHeader title={lang === 'ar' ? 'المظهر' : lang === 'ta' ? 'தீம்' : 'Theme'} />
      <Card>
        <Chips
          options={[
            { value: 'light', label: lang === 'ar' ? 'فاتح' : lang === 'ta' ? 'வெளிச்சம்' : 'Light' },
            { value: 'sepia', label: lang === 'ar' ? 'بني فاتح' : lang === 'ta' ? 'செபியா' : 'Sepia' },
            { value: 'dark', label: lang === 'ar' ? 'داكن' : lang === 'ta' ? 'இருள்' : 'Dark' },
          ]}
          value={themeName}
          onChange={setTheme}
        />
      </Card>

      <Button title={t('common.openWeb')} variant="outline" icon="globe-outline" onPress={() => WebBrowser.openBrowserAsync(WEB_URL)} />
      <Button title={t('auth.signOut')} variant="muted" icon="log-out-outline" onPress={onSignOut} />
      <Txt variant="small" center>{t('settings.version', { v: Constants.expoConfig?.version || '1.0.1' })}</Txt>
    </Screen>
  );
}
