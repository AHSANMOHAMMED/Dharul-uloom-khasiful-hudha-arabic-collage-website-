import { useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { supabase, must } from '../../../lib/supabase';
import { useAuth } from '../../../lib/auth';
import { useAsync } from '../../../lib/useAsync';
import { useLiveReload } from '../../../lib/live';
import { useI18n } from '../../../lib/i18n';
import { formatDate, formatDateTime } from '../../../lib/format';
import { methodLabel } from '../../../lib/receipts';
import { CHANNEL_ICON, MESSAGE_STATUS_TONE, STUDENT_COLUMNS, resendReceipt, reverseReceipt, sendReminder } from '../../../lib/finance';
import { labelOr } from '../../../lib/activities';
import { colors, radius } from '../../../lib/theme';
import {
  Screen, Card, Txt, Button, Badge, StatusBadge, Money, SectionHeader, Row, KeyValue, EmptyState, ListItem, LiveIndicator, Chips,
  PromptModal, Field, useMoney,
} from '../../../components';

const CHANNELS = ['sms', 'whatsapp', 'email', 'push'];

function MessageRow({ m }) {
  const { t, row } = useI18n();
  const [open, setOpen] = useState(false);
  const icon = CHANNEL_ICON[m.channel] || 'chatbubble-outline';
  return (
    <Pressable onPress={() => setOpen(!open)} style={styles.msg} accessibilityRole="button">
      <View style={[row, styles.msgHead]}>
        <View style={styles.msgIcon}>
          <Ionicons name={icon} size={18} color={colors.primary} />
        </View>
        <View style={styles.flex}>
          <Txt variant="strong" numberOfLines={1}>{m.subject || labelOr(t, `msg.channel.${m.channel}`, m.channel)}</Txt>
          <Txt variant="small" numberOfLines={1}>
            {[labelOr(t, `msg.channel.${m.channel}`, m.channel), m.recipient, m.to_address].filter(Boolean).join(' · ')}
          </Txt>
        </View>
        <Badge label={labelOr(t, `msg.status.${m.status}`, m.status)} tone={MESSAGE_STATUS_TONE[m.status] || 'neutral'} />
      </View>
      <Txt variant="muted" numberOfLines={open ? undefined : 2}>{m.body}</Txt>
      {m.error ? <Txt style={styles.err}>{`${t('msg.error')}: ${m.error}`}</Txt> : null}
      <Txt variant="small">
        {m.sent_at ? t('msg.sentAt', { at: formatDateTime(m.sent_at) }) : t('msg.queuedAt', { at: formatDateTime(m.created_at) })}
      </Txt>
    </Pressable>
  );
}

function ledgerTone(status) {
  if (status === 'paid') return 'success';
  if (status === 'partial') return 'warning';
  if (status === 'cancelled') return 'neutral';
  return 'danger';
}

/** One student's fees from the finance desk: full monthly ledger, inline edits, audit log, receipts & messages. */
export default function FinanceStudent() {
  const { id } = useLocalSearchParams();
  const studentId = id ? String(id) : null;
  const { t } = useI18n();
  const money = useMoney();
  const { caps } = useAuth();
  const [channel, setChannel] = useState('all');
  const [remindOpen, setRemindOpen] = useState(false);
  const [reverseFor, setReverseFor] = useState(null);
  const [busy, setBusy] = useState(null);

  // Inline fee edit modal state
  const [editFee, setEditFee] = useState(null);
  const [editDueDate, setEditDueDate] = useState('');
  const [editAdj, setEditAdj] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editBusy, setEditBusy] = useState(false);

  const q = useAsync(
    async () => {
      const [student, arrears, ledgerRows, receipts, log] = await Promise.all([
        must(supabase.from('profiles').select(STUDENT_COLUMNS).eq('id', studentId).maybeSingle()),
        must(supabase.rpc('student_arrears', { p_student: studentId })),
        must(
          supabase
            .from('student_fees')
            .select('id, month, fee_month, invoice_no, due_date, total_due, amount_due, paid_amount, status, notes, updated_at, cancelled_at')
            .eq('student_id', studentId)
            .order('month', { ascending: false, nullsFirst: false })
            .limit(60),
        ),
        must(
          supabase
            .from('fee_receipts')
            .select('id, receipt_no, amount, currency, method, reference, paid_at, status, arrears_after')
            .eq('student_id', studentId)
            .order('paid_at', { ascending: false })
            .limit(30),
        ),
        // The log is optional: a failure here should not hide the fees.
        supabase.rpc('student_message_log', { p_student: studentId, p_limit: 60 }).then((r) => (r.error ? { error: r.error.message } : { rows: r.data || [] })),
      ]);

      const feeIds = (ledgerRows || []).map((f) => String(f.id));
      let feeAudit = [];
      if (feeIds.length > 0) {
        const { data: auditRows } = await supabase
          .from('audit_logs')
          .select('id, action, actor_role, changed_fields, old_data, new_data, created_at')
          .eq('table_name', 'student_fees')
          .in('record_id', feeIds)
          .order('created_at', { ascending: false })
          .limit(25);
        feeAudit = auditRows || [];
      }

      return { student, arrears: arrears || {}, ledger: ledgerRows || [], receipts: receipts || [], log, feeAudit };
    },
    [studentId],
    { enabled: !!studentId && caps.isFinanceViewer },
  );
  const live = useLiveReload(['student_fees', 'fee_receipts'], studentId ? `student_id=eq.${studentId}` : undefined, q.reload, !!studentId && caps.isFinanceViewer);

  if (!caps.isFinanceViewer) {
    return (
      <Screen>
        <EmptyState message={t('admin.forbidden')} icon="lock-closed-outline" />
      </Screen>
    );
  }

  const s = q.data?.student;
  const a = q.data?.arrears || {};
  const ledger = q.data?.ledger || [];
  const feeAudit = q.data?.feeAudit || [];
  const total = Number(a.total || 0);
  const log = q.data?.log || {};
  const messages = (log.rows || []).filter((m) => channel === 'all' || m.channel === channel);

  const remind = async (note) => {
    const r = await sendReminder(studentId, note);
    if (r?.ok === false) Alert.alert(t('fin.remind'), t('fin.noArrears'));
    else Alert.alert(t('fin.remind'), t('fin.remindDone', { n: r?.recipients ?? 0 }));
    q.reload();
  };

  const resend = (r) => {
    Alert.alert(t('fin.resend'), t('fin.resendConfirm', { no: r.receipt_no }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('fin.send'),
        onPress: async () => {
          setBusy(`resend:${r.id}`);
          try {
            const out = await resendReceipt(r.id);
            Alert.alert(t('fin.resend'), t('fin.resendDone', { n: out?.families ?? 0 }));
            q.reload();
          } catch (e) {
            Alert.alert(t('common.error'), e?.message || t('common.error'));
          } finally {
            setBusy(null);
          }
        },
      },
    ]);
  };

  const reverse = async (reason) => {
    await reverseReceipt(reverseFor.id, reason);
    Alert.alert(t('fin.reverse'), t('fin.reverseDone', { no: reverseFor.receipt_no }));
    q.reload();
  };

  const openEditFee = (row) => {
    setEditFee(row);
    setEditDueDate(row.due_date ? String(row.due_date).slice(0, 10) : '');
    setEditAdj('');
    setEditReason('');
    setEditNotes(row.notes || '');
  };

  const saveEditFee = async () => {
    if (!editFee) return;
    const adjNum = editAdj.trim() ? Number(editAdj.trim()) : 0;
    if (Number.isNaN(adjNum)) {
      Alert.alert(t('common.error'), 'Enter a valid numeric adjustment.');
      return;
    }
    if (adjNum !== 0 && !editReason.trim()) {
      Alert.alert(t('common.error'), 'A reason is required when adjusting the fee amount.');
      return;
    }
    setEditBusy(true);
    try {
      await must(
        supabase.rpc('edit_fee_invoice', {
          p_fee: editFee.id,
          p_due_date: editDueDate.trim() || null,
          p_notes: editNotes.trim() || null,
          p_adjustment_amount: adjNum !== 0 ? adjNum : null,
          p_adjustment_reason: editReason.trim() || null,
        }),
      );
      setEditFee(null);
      q.reload();
      Alert.alert(t('common.success'), 'Monthly fee updated and logged.');
    } catch (e) {
      Alert.alert(t('common.error'), e?.message || t('common.error'));
    } finally {
      setEditBusy(false);
    }
  };

  return (
    <Screen loading={q.loading} error={q.error} onRefresh={q.refresh} refreshing={q.refreshing}>
      <Stack.Screen options={{ title: s?.full_name || t('fin.studentTitle') }} />
      {!q.loading && !q.error && !s ? <EmptyState message={t('counter.noStudents')} icon="person-outline" /> : null}
      {s ? (
        <>
          <Card accent={total > 0 ? colors.danger : colors.primary}>
            <Row style={styles.between}>
              <View style={styles.flex}>
                <Txt variant="h2">{s.full_name}</Txt>
                <Txt variant="muted">
                  {[s.index_number, s.class_number ? t('common.classN', { n: s.class_number }) : null].filter(Boolean).join(' · ') || '—'}
                </Txt>
              </View>
              <LiveIndicator live={live} />
            </Row>
            <KeyValue label={t('arrears.total')} value={<Money amount={total} tone={total > 0 ? 'danger' : 'success'} />} strong />
            <KeyValue label={t('arrears.overdue')} value={<Money amount={a.overdue} tone="danger" />} />
          </Card>

          {caps.isFinanceStaff ? (
            <Row>
              <Button
                style={styles.flex}
                variant="gold"
                icon="cash-outline"
                title={t('fin.receive')}
                disabled={!(total > 0)}
                onPress={() => router.push({ pathname: '/receive-payment', params: { student: studentId } })}
              />
              <Button
                style={styles.flex}
                variant="outline"
                icon="notifications-outline"
                title={t('fin.remind')}
                disabled={!(total > 0)}
                onPress={() => setRemindOpen(true)}
              />
            </Row>
          ) : null}
          {caps.isFinanceStaff ? <Txt variant="small">{t('fin.remindRule')}</Txt> : null}

          <SectionHeader title="Monthly Fee Ledger" />
          {!ledger.length ? <Txt variant="muted">{t('arrears.none')}</Txt> : null}
          {ledger.map((m) => {
            const dueTotal = Number(m.total_due ?? m.amount_due ?? 0);
            const paidAmt = Number(m.paid_amount ?? 0);
            const bal = Math.max(0, dueTotal - paidAmt);
            const monthLabel = m.month || m.fee_month || '—';
            const status = m.cancelled_at ? 'cancelled' : (m.status || (bal <= 0 ? 'paid' : paidAmt > 0 ? 'partial' : 'unpaid'));
            return (
              <Card key={m.id}>
                <Row style={styles.between}>
                  <View style={styles.flex}>
                    <Row style={{ gap: 8, alignItems: 'center' }}>
                      <Ionicons name="calendar-outline" size={16} color={colors.primary} />
                      <Txt variant="strong">{monthLabel}</Txt>
                      <Badge label={status} tone={ledgerTone(status)} />
                    </Row>
                    <Txt variant="small">
                      {`${t('fees.invoice')} ${m.invoice_no || '—'} · ${t('fees.dueDate')} ${formatDate(m.due_date)}`}
                    </Txt>
                    <Txt variant="small">
                      {`Due ${money(dueTotal)} · Paid ${money(paidAmt)} · Last updated: ${formatDateTime(m.updated_at)}`}
                    </Txt>
                  </View>
                  <View style={styles.right}>
                    <Money amount={bal} tone={bal > 0 ? 'danger' : 'success'} />
                    {caps.isFinanceStaff && !m.cancelled_at ? (
                      <Button small variant="outline" icon="create-outline" title="Edit" onPress={() => openEditFee(m)} />
                    ) : null}
                  </View>
                </Row>
              </Card>
            );
          })}

          {feeAudit.length > 0 ? (
            <>
              <SectionHeader title="Fee Change Audit Log" />
              <Card>
                {feeAudit.map((entry, idx) => (
                  <View key={entry.id} style={[styles.auditRow, idx > 0 && styles.auditBorder]}>
                    <Row style={styles.between}>
                      <Badge label={entry.action} tone={entry.action === 'UPDATE' ? 'warning' : 'info'} />
                      <Txt variant="small">{formatDateTime(entry.created_at)}</Txt>
                    </Row>
                    <Txt variant="small">
                      {`Actor role: ${entry.actor_role || 'staff'} · Fields: ${(entry.changed_fields || []).join(', ') || 'created'}`}
                    </Txt>
                  </View>
                ))}
              </Card>
            </>
          ) : null}

          <SectionHeader title={t('fees.receipts')} />
          {!q.data.receipts.length ? <EmptyState message={t('fees.noReceipts')} icon="receipt-outline" /> : null}
          {q.data.receipts.map((r) => {
            const posted = r.status === 'posted';
            return (
              <ListItem
                key={r.id}
                icon="receipt-outline"
                iconColor={posted ? colors.primary : colors.muted}
                title={r.receipt_no}
                subtitle={`${formatDateTime(r.paid_at)} · ${methodLabel(t, r.method)}`}
                meta={t('receipt.arrearsAfterShort', { amount: money(r.arrears_after, r.currency) })}
                right={
                  <View style={styles.right}>
                    <Money amount={r.amount} currency={r.currency} tone={posted ? 'success' : undefined} />
                    <StatusBadge status={r.status} />
                  </View>
                }
                onPress={() => router.push(`/receipt/${r.id}`)}
              >
                {posted && (caps.isFinanceStaff || caps.isAccountant) ? (
                  <Row>
                    {caps.isFinanceStaff ? (
                      <Button small variant="outline" icon="paper-plane-outline" title={t('fin.resend')} loading={busy === `resend:${r.id}`} onPress={() => resend(r)} />
                    ) : null}
                    {caps.isAccountant ? (
                      <Button small variant="danger" icon="arrow-undo-outline" title={t('fin.reverse')} onPress={() => setReverseFor(r)} />
                    ) : null}
                  </Row>
                ) : null}
              </ListItem>
            );
          })}

          <SectionHeader title={t('msg.log')} />
          <Chips
            options={[{ value: 'all', label: t('msg.all') }, ...CHANNELS.map((c) => ({ value: c, label: t(`msg.channel.${c}`) }))]}
            value={channel}
            onChange={setChannel}
          />
          {log.error ? <Txt style={styles.err}>{log.error}</Txt> : null}
          {!log.error && !messages.length ? <EmptyState message={t('msg.none')} icon="chatbubbles-outline" /> : null}
          {messages.map((m) => (
            <MessageRow key={m.id} m={m} />
          ))}
        </>
      ) : null}

      <Modal visible={!!editFee} transparent animationType="fade" onRequestClose={() => setEditFee(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Txt variant="h2">{`Edit Fee · ${editFee?.month || editFee?.fee_month || ''}`}</Txt>
            <Field label="Due Date (YYYY-MM-DD)" value={editDueDate} onChangeText={setEditDueDate} placeholder="2026-12-15" />
            <Field label="Amount Adjustment (+/-)" value={editAdj} onChangeText={setEditAdj} keyboardType="numbers-and-punctuation" placeholder="e.g. -500 or 500" />
            <Field label="Adjustment Reason" value={editReason} onChangeText={setEditReason} placeholder="Required if adjusting amount" />
            <Field label="Notes" value={editNotes} onChangeText={setEditNotes} multiline />
            <Row style={{ gap: 8, justifyContent: 'flex-end' }}>
              <Button small variant="muted" title={t('common.cancel')} onPress={() => setEditFee(null)} />
              <Button small title="Save Changes" loading={editBusy} onPress={saveEditFee} />
            </Row>
          </View>
        </View>
      </Modal>

      <PromptModal
        visible={remindOpen}
        title={t('fin.remind')}
        message={t('fin.remindHint', { amount: money(total) })}
        label={t('fin.noteOptional')}
        placeholder={t('fin.notePlaceholder')}
        confirmLabel={t('fin.send')}
        onClose={() => setRemindOpen(false)}
        onSubmit={remind}
      />
      <PromptModal
        visible={!!reverseFor}
        title={t('fin.reverseTitle', { no: reverseFor?.receipt_no || '' })}
        message={t('fin.reverseHint')}
        label={t('common.reason')}
        required
        requiredMessage={t('fin.reasonRequired')}
        confirmLabel={t('fin.reverse')}
        confirmVariant="danger"
        onClose={() => setReverseFor(null)}
        onSubmit={reverse}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: { justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  flex: { flex: 1, gap: 2 },
  right: { alignItems: 'flex-end', gap: 4 },
  err: { color: colors.danger, fontSize: 13 },
  msg: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    gap: 6,
  },
  msgHead: { alignItems: 'center', gap: 10 },
  msgIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.primaryLight, alignItems: 'center', justifyContent: 'center' },
  auditRow: { paddingVertical: 6, gap: 2 },
  auditBorder: { borderTopWidth: 1, borderTopColor: colors.border },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 16,
    gap: 10,
  },
});
