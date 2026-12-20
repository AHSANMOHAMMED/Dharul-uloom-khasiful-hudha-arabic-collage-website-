import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, Switch, StyleSheet, View } from 'react-native';
import { Redirect } from 'expo-router';
import { useAuth } from '../../lib/auth';
import { supabase } from '../../lib/supabase';
import { useI18n } from '../../lib/i18n';
import { useResponsive } from '../../lib/responsive';
import { colors } from '../../lib/theme';
import { Screen, Card, Txt, Button, Chips, Field, SectionHeader, ErrorBanner, Loading, Row } from '../../components';

const ROLES = [
  { value: 'student', label: 'Student' },
  { value: 'parent', label: 'Guardian' },
  { value: 'tutor', label: 'Teacher / Tutor' },
  { value: 'staff', label: 'Staff' },
  { value: 'librarian', label: 'Librarian' },
  { value: 'treasurer', label: 'Treasurer' },
  { value: 'accountant', label: 'Accountant' },
  { value: 'hr_manager', label: 'HR Manager' },
  { value: 'admissions_officer', label: 'Admissions' },
  { value: 'warden', label: 'Warden' },
  { value: 'counselor', label: 'Counselor' },
  { value: 'exam_officer', label: 'Exam Officer' },
  { value: 'it_officer', label: 'IT Officer' },
  { value: 'principal', label: 'Principal' },
  { value: 'vice_principal', label: 'Vice Principal' },
];

const FEATURE_KEYS = [
  { key: 'library', label: 'Maktaba / Digital Library' },
  { key: 'erp_fees', label: 'Fees & Receipts' },
  { key: 'erp_finance_hub', label: 'Finance Hub' },
  { key: 'erp_accounting', label: 'Accounting & Ledger' },
  { key: 'erp_crm', label: 'Admissions & CRM' },
  { key: 'erp', label: 'Core ERP & HR' },
  { key: 'payments', label: 'Online Payments' },
  { key: 'messaging', label: 'Messaging & Notices' },
  { key: 'mobile_app', label: 'Mobile App Portal' },
];

export default function AdminRoleFeaturesScreen() {
  const { t } = useI18n();
  const { profile, caps } = useAuth();
  const { isTablet } = useResponsive();

  const [selectedRole, setSelectedRole] = useState('student');
  const [roleFeatures, setRoleFeatures] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // SMS Sender ID / Masking setting
  const [smsMask, setSmsMask] = useState('');
  const [savingMask, setSavingMask] = useState(false);

  const loadRole = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data, error: err } = await supabase.rpc('platform_list_role_features', { p_role: selectedRole });
      if (err) throw err;
      setRoleFeatures(data || []);
    } catch (e) {
      setError(e?.message || 'Unable to load role feature toggles.');
    } finally {
      setLoading(false);
    }
  }, [selectedRole]);

  useEffect(() => {
    if (caps.isAdmin) loadRole();
  }, [caps.isAdmin, loadRole]);

  useEffect(() => {
    if (!caps.isAdmin || !profile?.org_id) return;
    supabase
      .from('organizations')
      .select('sms_sender_id')
      .eq('id', profile.org_id)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.sms_sender_id) setSmsMask(data.sms_sender_id);
      })
      .catch(() => {});
  }, [caps.isAdmin, profile?.org_id]);

  if (!profile) return <Loading />;
  if (!caps.isAdmin) return <Redirect href="/" />;

  const isEnabled = (key) => {
    const row = roleFeatures.find((r) => r.feature_key === key || r.key === key);
    if (!row) return true;
    return row.enabled !== false;
  };

  const toggleFeature = async (key, nextVal) => {
    setBusy(true);
    setError('');
    try {
      const { error: err } = await supabase.rpc('platform_set_role_feature', {
        p_role: selectedRole,
        p_key: key,
        p_enabled: nextVal,
      });
      if (err) throw err;
      await loadRole();
    } catch (e) {
      setError(e?.message || 'Failed to update role feature.');
    } finally {
      setBusy(false);
    }
  };

  const saveSmsMask = async () => {
    if (!profile?.org_id) return;
    setSavingMask(true);
    try {
      const { error: err } = await supabase
        .from('organizations')
        .update({ sms_sender_id: smsMask.trim() || null })
        .eq('id', profile.org_id);
      if (err) throw err;
      Alert.alert(t('common.success'), 'SMS Sender ID / Mask saved.');
    } catch (e) {
      Alert.alert(t('common.error'), e?.message || 'Could not save SMS Sender ID.');
    } finally {
      setSavingMask(false);
    }
  };

  return (
    <Screen onRefresh={loadRole} refreshing={loading}>
      <Txt variant="title">Role Feature Toggles</Txt>
      <Txt variant="muted">
        Enable or disable modules per user role across web and mobile portals.
      </Txt>

      {error ? <ErrorBanner message={error} onRetry={loadRole} /> : null}

      <Card accent={colors.gold}>
        <SectionHeader title="Select Role" />
        <ScrollView horizontal={!isTablet} showsHorizontalScrollIndicator={false}>
          <Chips options={ROLES} value={selectedRole} onChange={setSelectedRole} />
        </ScrollView>
      </Card>

      <Card>
        <SectionHeader title={`Features for ${ROLES.find((r) => r.value === selectedRole)?.label || selectedRole}`} />
        {loading ? <Loading inline /> : FEATURE_KEYS.map((f) => (
          <Row key={f.key} style={styles.toggleRow}>
            <View style={styles.flex}>
              <Txt variant="strong">{f.label}</Txt>
              <Txt variant="small">{f.key}</Txt>
            </View>
            <Switch
              disabled={busy}
              value={isEnabled(f.key)}
              onValueChange={(val) => toggleFeature(f.key, val)}
              trackColor={{ true: colors.primary }}
            />
          </Row>
        ))}
      </Card>

      <Card>
        <SectionHeader title="SMS Sender ID / Masking" />
        <Txt variant="small">
          Configure the approved SMS Sender ID mask for fee receipts and parent alerts.
        </Txt>
        <Field
          label="SMS Sender ID"
          value={smsMask}
          onChangeText={setSmsMask}
          placeholder="e.g. KASHIFUL"
          autoCapitalize="characters"
        />
        <Button title="Save SMS Mask" icon="chatbox-outline" loading={savingMask} onPress={saveSmsMask} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  toggleRow: {
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
});
