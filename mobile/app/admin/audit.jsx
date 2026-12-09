import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Redirect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../lib/auth';
import { must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { formatDateTime } from '../../lib/format';
import { colors } from '../../lib/theme';
import { Badge, Card, Chips, EmptyState, Loading, Row, Screen, Txt } from '../../components';

const TABLE_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'profiles', label: 'Users & Roles' },
  { value: 'student_fees', label: 'Fees' },
  { value: 'fee_payments', label: 'Payments' },
  { value: 'tasks', label: 'Tasks' },
  { value: 'duty_assignments', label: 'Duties' },
];

function actionTone(action) {
  if (action === 'INSERT') return 'success';
  if (action === 'UPDATE') return 'warning';
  if (action === 'DELETE') return 'danger';
  return 'neutral';
}

/** Principal & Admin Audit Log view: user creation, verification, role grants, task-auth, and fee edits. */
export default function AdminAuditScreen() {
  const { profile, caps } = useAuth();
  const [tableFilter, setTableFilter] = useState('all');

  const q = useAsync(
    () =>
      must(
        supabase
          .from('audit_logs')
          .select('id, table_name, record_id, action, actor_id, actor_role, changed_fields, old_data, new_data, created_at')
          .order('created_at', { ascending: false })
          .limit(120),
      ),
    [],
    { enabled: caps.canViewAuditLog },
  );

  const rows = useMemo(() => {
    const list = q.data || [];
    if (tableFilter === 'all') return list;
    return list.filter((r) => r.table_name === tableFilter);
  }, [q.data, tableFilter]);

  if (!profile) return <Loading />;
  if (!caps.canViewAuditLog) return <Redirect href="/" />;

  return (
    <Screen loading={q.loading} error={q.error} onRefresh={q.refresh} refreshing={q.refreshing}>
      <Row style={styles.head}>
        <Ionicons name="shield-checkmark-outline" size={24} color={colors.primary} />
        <View style={{ flex: 1 }}>
          <Txt variant="title">Principal Audit Log</Txt>
          <Txt variant="muted">Trail of user creations, role changes, task authorizations, and fee edits.</Txt>
        </View>
      </Row>

      <Chips options={TABLE_FILTERS} value={tableFilter} onChange={setTableFilter} />

      {!rows.length ? <EmptyState message="No audit entries found." icon="document-text-outline" /> : null}

      {rows.map((entry) => {
        const fields = Array.isArray(entry.changed_fields) ? entry.changed_fields.filter(Boolean) : [];
        const summary = entry.new_data?.source
          ? `${entry.new_data.source} · ${entry.new_data.full_name || entry.new_data.email || ''}`
          : fields.length
            ? `Changed: ${fields.join(', ')}`
            : `Record ${String(entry.record_id || '').slice(0, 8)}`;

        return (
          <Card key={entry.id}>
            <Row style={styles.between}>
              <Row style={{ gap: 6, alignItems: 'center' }}>
                <Badge label={entry.action} tone={actionTone(entry.action)} />
                <Badge label={entry.table_name} tone="info" />
              </Row>
              <Txt variant="small">{formatDateTime(entry.created_at)}</Txt>
            </Row>
            <Txt variant="strong">{summary}</Txt>
            <Txt variant="small">{`Actor role: ${entry.actor_role || 'system'}`}</Txt>
          </Card>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { gap: 10, alignItems: 'center' },
  between: { justifyContent: 'space-between', alignItems: 'center', gap: 8 },
});
