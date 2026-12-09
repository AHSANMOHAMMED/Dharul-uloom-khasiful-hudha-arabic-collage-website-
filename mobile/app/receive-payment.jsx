import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, StyleSheet, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { supabase, must } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useAsync } from '../lib/useAsync';
import { useI18n } from '../lib/i18n';
import { useLiveReload } from '../lib/live';
import { formatDate, toISODate } from '../lib/format';
import { PAYMENT_METHODS, methodLabel } from '../lib/receipts';
import { flushOutbound, parseAmount } from '../lib/finance';
import { colors, radius } from '../lib/theme';
import {
  Screen, Card, Txt, Button, Field, Chips, ListItem, EmptyState, Badge, Money, useMoney, SectionHeader, Row, KeyValue, Loading, LiveIndicator,
} from '../components';

const STUDENT_COLUMNS = 'id, full_name, index_number, class_number';
const cleanTerm = (s) => s.replace(/[,()*%\\]/g, ' ').trim();

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

/** Treasurer & Staff counter: split-arrears month allocation, monthly fee creation, and payment collection. */
export default function ReceivePayment() {
  const { t } = useI18n();
  const money = useMoney();
  const { profile, caps } = useAuth();
  const params = useLocalSearchParams();

  const canCollect = caps.isFinanceStaff || (profile?.account_type === 'staff' && profile?.is_approved);

  const [term, setTerm] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [student, setStudent] = useState(null);

  const [splitMode, setSplitMode] = useState(true);
  const [allocMap, setAllocMap] = useState({});
  const [amount, setAmount] = useState('');
  const [feeId, setFeeId] = useState(null);
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [payer, setPayer] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [createdReceipts, setCreatedReceipts] = useState([]);

  // Create / edit monthly fee modal
  const [feeModal, setFeeModal] = useState(false);
  const [feeMonth, setFeeMonth] = useState(new Date().toISOString().slice(0, 7));
  const [feeAmount, setFeeAmount] = useState('');
  const [feeDue, setFeeDue] = useState(toISODate());
  const [feeBusy, setFeeBusy] = useState(false);

  const nonce = useRef(`${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

  const preset = params.student ? String(params.student) : null;
  useEffect(() => {
    if (!preset || !supabase || !canCollect) return;
    supabase
      .from('profiles')
      .select(STUDENT_COLUMNS)
      .eq('id', preset)
      .eq('account_type', 'student')
      .maybeSingle()
      .then(({ data }) => data && setStudent(data));
  }, [preset, canCollect]);

  const arrearsQ = useAsync(() => must(supabase.rpc('student_arrears', { p_student: student.id })), [student?.id], {
    enabled: !!student,
  });
  const live = useLiveReload(['student_fees'], student ? `student_id=eq.${student.id}` : undefined, arrearsQ.reload, !!student);

  const arrears = arrearsQ.data || {};
  const months = useMemo(() => arrears.months || [], [arrears.months]);
  const total = round2(arrears.total);

  const splitEntries = useMemo(() => {
    return months
      .map((m) => {
        const val = parseAmount(allocMap[m.fee_id] || '') ?? 0;
        const maxBal = round2(m.balance);
        return {
          fee_id: m.fee_id,
          month: m.month,
          balance: maxBal,
          allocated: Math.min(val, maxBal),
          remaining: round2(Math.max(0, maxBal - Math.min(val, maxBal))),
        };
      })
      .filter((e) => e.allocated > 0);
  }, [months, allocMap]);

  const splitTotal = useMemo(
    () => round2(splitEntries.reduce((sum, e) => sum + e.allocated, 0)),
    [splitEntries],
  );

  if (!canCollect) {
    return (
      <Screen>
        <EmptyState message={t('admin.forbidden')} icon="lock-closed-outline" />
      </Screen>
    );
  }

  const search = async () => {
    const q = cleanTerm(term);
    if (q.length < 2) {
      Alert.alert(t('counter.title'), t('counter.searchMin'));
      return;
    }
    setSearching(true);
    try {
      const rows = await must(
        supabase
          .from('profiles')
          .select(STUDENT_COLUMNS)
          .eq('account_type', 'student')
          .or(`full_name.ilike.%${q}%,index_number.ilike.%${q}%`)
          .order('full_name')
          .limit(25),
      );
      setResults(rows || []);
    } catch (e) {
      Alert.alert(t('common.error'), e?.message || t('common.error'));
    } finally {
      setSearching(false);
    }
  };

  const pick = (s) => {
    arrearsQ.setData(null);
    setStudent(s);
    setAmount('');
    setFeeId(null);
    setAllocMap({});
    setCreatedReceipts([]);
    setReference('');
    setPayer('');
    setNotes('');
  };

  const amountNum = splitMode ? splitTotal : (parseAmount(amount) ?? 0);
  const needsReference = method !== 'cash';

  const setMonthAlloc = (id, text, maxBal) => {
    const cleaned = text.replace(/[^0-9.]/g, '');
    const parsed = parseAmount(cleaned);
    if (parsed !== null && parsed > maxBal) {
      setAllocMap((prev) => ({ ...prev, [id]: String(maxBal) }));
      return;
    }
    setAllocMap((prev) => ({ ...prev, [id]: cleaned }));
  };

  const toggleMonthAlloc = (m) => {
    setAllocMap((prev) => {
      const cur = parseAmount(prev[m.fee_id] || '');
      if (cur && cur > 0) {
        const next = { ...prev };
        delete next[m.fee_id];
        return next;
      }
      return { ...prev, [m.fee_id]: String(round2(m.balance)) };
    });
  };

  const fillAllArrears = () => {
    const next = {};
    months.forEach((m) => {
      next[m.fee_id] = String(round2(m.balance));
    });
    setAllocMap(next);
  };

  const validate = () => {
    if (!student) return t('counter.pickStudent');
    if (!(amountNum > 0)) return t('counter.amountInvalid');
    if (amountNum > total) return t('counter.amountTooHigh', { total: money(total) });
    if (needsReference && !reference.trim()) return t('counter.referenceRequired');
    return null;
  };

  const submit = async () => {
    setSaving(true);
    try {
      if (splitMode && splitEntries.length > 0) {
        const receipts = [];
        for (const entry of splitEntries) {
          const idemKey = `${nonce.current}:${student.id}:${entry.fee_id}:${entry.allocated}:${method}`;
          const receipt = await must(
            supabase.rpc('receive_student_payment', {
              p_student: student.id,
              p_amount: entry.allocated,
              p_method: method,
              p_reference: reference.trim() || null,
              p_notes: notes.trim() || `Split allocation (${entry.month})`,
              p_paid_at: new Date().toISOString(),
              p_fee: entry.fee_id,
              p_payer_name: payer.trim() || null,
              p_idempotency_key: idemKey,
            }),
          );
          if (receipt) receipts.push(receipt);
        }
        flushOutbound(20);
        if (receipts.length === 1 && receipts[0]?.id) {
          router.replace(`/receipt/${receipts[0].id}`);
        } else {
          setCreatedReceipts(receipts);
          setAllocMap({});
          await arrearsQ.reload();
          Alert.alert(t('common.success'), `Recorded ${receipts.length} month allocation receipts.`);
        }
      } else {
        const idemKey = `${nonce.current}:${student.id}:${amountNum}:${feeId || ''}:${method}`;
        const receipt = await must(
          supabase.rpc('receive_student_payment', {
            p_student: student.id,
            p_amount: amountNum,
            p_method: method,
            p_reference: reference.trim() || null,
            p_notes: notes.trim() || null,
            p_paid_at: new Date().toISOString(),
            p_fee: feeId,
            p_payer_name: payer.trim() || null,
            p_idempotency_key: idemKey,
          }),
        );
        flushOutbound(20);
        if (receipt?.id) router.replace(`/receipt/${receipt.id}`);
        else Alert.alert(t('common.success'), t('counter.recorded'));
      }
    } catch (e) {
      Alert.alert(t('counter.failed'), e?.message || t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const confirm = () => {
    const problem = validate();
    if (problem) {
      Alert.alert(t('common.error'), problem);
      return;
    }
    const splitSummary = splitMode && splitEntries.length
      ? splitEntries.map((e) => `• ${e.month}: ${money(e.allocated)} (rem ${money(e.remaining)})`).join('\n')
      : null;
    const lines = [
      `${t('receipt.student')}: ${student.full_name}${student.index_number ? ` (${student.index_number})` : ''}`,
      `${t('counter.amount')}: ${money(amountNum)}`,
      splitSummary,
      `${t('receipt.method')}: ${methodLabel(t, method)}`,
      reference.trim() ? `${t('receipt.reference')}: ${reference.trim()}` : null,
      payer.trim() ? `${t('receipt.payer')}: ${payer.trim()}` : null,
      `${t('receipt.arrearsAfter')}: ${money(round2(total - amountNum))}`,
    ].filter(Boolean);
    Alert.alert(t('counter.confirmTitle'), lines.join('\n'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('counter.confirm'), onPress: submit },
    ]);
  };

  const saveMonthlyFee = async () => {
    const amt = parseAmount(feeAmount);
    if (!student || !/^\d{4}-\d{2}$/.test(feeMonth.trim()) || !amt) {
      Alert.alert(t('common.error'), 'Enter a valid month (YYYY-MM) and positive fee amount.');
      return;
    }
    setFeeBusy(true);
    try {
      const { error } = await supabase.from('student_fees').insert({
        student_id: student.id,
        org_id: profile?.org_id || null,
        fee_month: feeMonth.trim(),
        amount_due: amt,
        due_date: feeDue.trim() || toISODate(),
        status: 'unpaid',
      });
      if (error) throw error;
      setFeeModal(false);
      setFeeAmount('');
      await arrearsQ.reload();
      Alert.alert(t('common.success'), `Monthly fee for ${feeMonth.trim()} created.`);
    } catch (e) {
      Alert.alert(t('common.error'), e?.message || 'Could not create monthly fee.');
    } finally {
      setFeeBusy(false);
    }
  };

  return (
    <Screen>
      {!student ? (
        <>
          <Card>
            <Field
              label={t('counter.searchLabel')}
              placeholder={t('counter.searchPlaceholder')}
              value={term}
              onChangeText={setTerm}
              autoCapitalize="none"
              returnKeyType="search"
              onSubmitEditing={search}
            />
            <Button title={t('counter.search')} icon="search-outline" loading={searching} onPress={search} />
          </Card>
          {results && !results.length ? <EmptyState message={t('counter.noStudents')} icon="person-outline" /> : null}
          {(results || []).map((s) => (
            <ListItem
              key={s.id}
              icon="person-circle-outline"
              title={s.full_name}
              subtitle={[s.index_number, s.class_number ? t('common.classN', { n: s.class_number }) : null].filter(Boolean).join(' · ')}
              onPress={() => pick(s)}
            />
          ))}
        </>
      ) : (
        <>
          <Card accent={colors.gold}>
            <Row style={styles.between}>
              <View style={styles.flex}>
                <Txt variant="h2">{student.full_name}</Txt>
                <Txt variant="muted">
                  {[student.index_number, student.class_number ? t('common.classN', { n: student.class_number }) : null].filter(Boolean).join(' · ')}
                </Txt>
              </View>
              <Row style={{ gap: 6 }}>
                <Button small variant="outline" icon="add-circle-outline" title="Add Fee" onPress={() => setFeeModal(true)} />
                <Button small variant="outline" title={t('counter.change')} onPress={() => setStudent(null)} />
              </Row>
            </Row>
            <LiveIndicator live={live} />
          </Card>

          {createdReceipts.length > 0 ? (
            <Card accent={colors.primary}>
              <SectionHeader title="Generated Receipts" />
              {createdReceipts.map((r) => (
                <ListItem
                  key={r.id}
                  icon="receipt-outline"
                  title={r.receipt_no || 'Receipt'}
                  subtitle={money(r.amount)}
                  onPress={() => router.push(`/receipt/${r.id}`)}
                />
              ))}
            </Card>
          ) : null}

          <SectionHeader title={t('arrears.title')} />
          {arrearsQ.loading ? <Loading inline /> : null}
          {arrearsQ.error ? <Txt style={styles.error}>{arrearsQ.error}</Txt> : null}
          {arrearsQ.data ? (
            <Card accent={Number(arrears.overdue) > 0 ? colors.danger : colors.primary}>
              <KeyValue label={t('arrears.total')} value={<Money amount={total} tone={total > 0 ? 'danger' : 'success'} />} strong />
              <KeyValue label={t('arrears.overdue')} value={<Money amount={arrears.overdue} tone="danger" />} />

              {months.length > 0 ? (
                <Row style={{ gap: 8, marginTop: 4 }}>
                  <Button
                    small
                    variant={splitMode ? 'primary' : 'outline'}
                    icon="git-branch-outline"
                    title="Split Months"
                    onPress={() => setSplitMode(true)}
                  />
                  <Button
                    small
                    variant={!splitMode ? 'primary' : 'outline'}
                    icon="cash-outline"
                    title="Lump Sum"
                    onPress={() => setSplitMode(false)}
                  />
                </Row>
              ) : null}

              {!months.length ? <Txt variant="muted">{t('arrears.none')}</Txt> : null}

              {months.map((m) => {
                const maxBal = round2(m.balance);
                if (splitMode) {
                  const rawVal = allocMap[m.fee_id] || '';
                  const allocVal = Math.min(parseAmount(rawVal) ?? 0, maxBal);
                  const remAfter = round2(Math.max(0, maxBal - allocVal));
                  const checked = allocVal > 0;
                  return (
                    <View key={m.fee_id} style={styles.splitRow}>
                      <Row style={styles.between}>
                        <View style={styles.flex}>
                          <Row style={{ gap: 6, alignItems: 'center' }}>
                            <Button
                              small
                              variant={checked ? 'primary' : 'outline'}
                              icon={checked ? 'checkbox' : 'square-outline'}
                              title={m.month}
                              onPress={() => toggleMonthAlloc(m)}
                            />
                            {m.overdue ? <Badge label={t('fees.overdue')} tone="danger" /> : null}
                          </Row>
                          <Txt variant="small">
                            {t('fees.invoice')} {m.invoice_no || '—'} · Due {formatDate(m.due_date)} · Bal: {money(maxBal)}
                          </Txt>
                        </View>
                        <View style={styles.allocInputWrap}>
                          <TextInput
                            style={styles.allocInput}
                            value={rawVal}
                            onChangeText={(txt) => setMonthAlloc(m.fee_id, txt, maxBal)}
                            keyboardType="decimal-pad"
                            placeholder="0.00"
                          />
                          <Txt variant="small" style={{ color: remAfter > 0 ? colors.danger : colors.primary }}>
                            Rem: {money(remAfter)}
                          </Txt>
                        </View>
                      </Row>
                    </View>
                  );
                }

                const selected = feeId === m.fee_id;
                return (
                  <ListItem
                    key={m.fee_id}
                    icon={selected ? 'radio-button-on' : 'radio-button-off'}
                    iconColor={m.overdue ? colors.danger : colors.primary}
                    title={m.month}
                    subtitle={`${t('fees.invoice')} ${m.invoice_no || '—'} · ${t('fees.dueDate')} ${formatDate(m.due_date)}`}
                    right={
                      <View style={styles.right}>
                        <Money amount={m.balance} tone="danger" />
                        {m.overdue ? <Badge label={t('fees.overdue')} tone="danger" /> : null}
                      </View>
                    }
                    onPress={() => {
                      setFeeId(selected ? null : m.fee_id);
                      if (!selected) setAmount(String(round2(m.balance)));
                    }}
                  />
                );
              })}

              {months.length && splitMode ? (
                <Row style={{ gap: 8, marginTop: 6 }}>
                  <Button small variant="outline" title="Fill All" onPress={fillAllArrears} />
                  <Button small variant="muted" title="Clear" onPress={() => setAllocMap({})} />
                </Row>
              ) : null}
            </Card>
          ) : null}

          {total > 0 ? (
            <Card>
              {splitMode ? (
                <KeyValue
                  label="Allocated Total"
                  value={<Money amount={splitTotal} tone="success" />}
                  strong
                />
              ) : (
                <>
                  <Field
                    label={t('counter.amount')}
                    value={amount}
                    onChangeText={(v) => setAmount(v.replace(/[^0-9.,]/g, ''))}
                    keyboardType="decimal-pad"
                    placeholder="0.00"
                  />
                  <Row>
                    <Button
                      small
                      variant="outline"
                      title={t('counter.oldestMonth')}
                      disabled={!months.length}
                      onPress={() => {
                        setFeeId(null);
                        setAmount(String(round2(months[0]?.balance)));
                      }}
                    />
                    <Button
                      small
                      variant="outline"
                      title={t('counter.allArrears')}
                      onPress={() => {
                        setFeeId(null);
                        setAmount(String(total));
                      }}
                    />
                  </Row>
                </>
              )}

              <Txt variant="label">{t('receipt.method')}</Txt>
              <Chips options={PAYMENT_METHODS.map((m) => ({ value: m, label: methodLabel(t, m) }))} value={method} onChange={setMethod} />

              <Field
                label={needsReference ? `${t('receipt.reference')} *` : t('receipt.reference')}
                placeholder={t('counter.referencePlaceholder')}
                value={reference}
                onChangeText={setReference}
                autoCapitalize="characters"
              />
              <Field label={t('receipt.payer')} placeholder={t('counter.payerPlaceholder')} value={payer} onChangeText={setPayer} />
              <Field label={t('common.note')} value={notes} onChangeText={setNotes} multiline />

              <Button
                title={t('counter.receive', { amount: amountNum > 0 ? money(amountNum) : '' })}
                icon="cash-outline"
                variant="gold"
                loading={saving}
                onPress={confirm}
              />
            </Card>
          ) : arrearsQ.data ? (
            <EmptyState message={t('counter.nothingDue')} icon="checkmark-circle-outline" />
          ) : null}
        </>
      )}

      <Modal visible={feeModal} transparent animationType="fade" onRequestClose={() => setFeeModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Txt variant="h2">Create Monthly Fee</Txt>
            <Field label="Month (YYYY-MM)" value={feeMonth} onChangeText={setFeeMonth} placeholder="2026-12" />
            <Field label="Amount Due" value={feeAmount} onChangeText={setFeeAmount} keyboardType="decimal-pad" placeholder="5000" />
            <Field label="Due Date (YYYY-MM-DD)" value={feeDue} onChangeText={setFeeDue} placeholder="2026-12-15" />
            <Row style={{ gap: 8, justifyContent: 'flex-end' }}>
              <Button small variant="muted" title={t('common.cancel')} onPress={() => setFeeModal(false)} />
              <Button small title="Save Fee" loading={feeBusy} onPress={saveMonthlyFee} />
            </Row>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: { justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  flex: { flex: 1, gap: 2 },
  right: { alignItems: 'flex-end', gap: 4 },
  error: { color: colors.danger },
  splitRow: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingVertical: 8,
  },
  allocInputWrap: { width: 112, alignItems: 'flex-end', gap: 2 },
  allocInput: {
    width: '100%',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 8,
    paddingVertical: 6,
    textAlign: 'right',
    backgroundColor: colors.bg,
    fontWeight: '700',
  },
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
