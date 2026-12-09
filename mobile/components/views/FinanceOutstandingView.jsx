import { useMemo, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { supabase, must } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { useI18n } from '../../lib/i18n';
import { useAuth } from '../../lib/auth';
import { colors, radius } from '../../lib/theme';
import { Screen, ListItem, EmptyState, Chips, Money, Card, Txt, Button, Badge, Row, useMoney } from '..';

const CLASSES = [1, 2, 3, 4, 5, 6, 7];
const PAGE_SIZE = 20;

function compareIndexNo(a, b) {
  const ia = String(a.index_number || '').trim();
  const ib = String(b.index_number || '').trim();
  if (!ia && !ib) return String(a.full_name || '').localeCompare(String(b.full_name || ''));
  if (!ia) return 1;
  if (!ib) return -1;
  return ia.localeCompare(ib, undefined, { numeric: true, sensitivity: 'base' });
}

export default function FinanceOutstandingView() {
  const { t } = useI18n();
  const { caps } = useAuth();
  const money = useMoney();

  const [dirTab, setDirTab] = useState('students'); // 'students' | 'staff'
  const [cls, setCls] = useState(null);
  const [sortBy, setSortBy] = useState('index'); // 'index' | 'arrears' | 'name'
  const [onlyArrears, setOnlyArrears] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const q = useAsync(
    async () => {
      if (dirTab === 'students') {
        let profQ = supabase
          .from('profiles')
          .select('id, full_name, index_number, class_number, phone')
          .eq('account_type', 'student')
          .order('index_number', { ascending: true, nullsFirst: false })
          .limit(1000);
        if (cls !== null) profQ = profQ.eq('class_number', cls);

        const [studentsRes, arrearsRows] = await Promise.all([
          must(profQ),
          must(supabase.rpc('fee_outstanding', { p_class: cls })),
        ]);
        const arrearsMap = new Map((arrearsRows || []).map((r) => [r.student_id, r]));
        const merged = (studentsRes || []).map((s) => {
          const ar = arrearsMap.get(s.id);
          return {
            student_id: s.id,
            full_name: s.full_name,
            index_number: s.index_number,
            class_number: s.class_number,
            phone: s.phone,
            balance: Number(ar?.balance || 0),
            open_invoices: Number(ar?.open_invoices || 0),
            days_overdue: Number(ar?.days_overdue || 0),
          };
        });
        // Include any arrears rows whose profile wasn't in the first 1000
        (arrearsRows || []).forEach((ar) => {
          if (!merged.some((m) => m.student_id === ar.student_id)) {
            merged.push({
              ...ar,
              balance: Number(ar.balance || 0),
              open_invoices: Number(ar.open_invoices || 0),
              days_overdue: Number(ar.days_overdue || 0),
            });
          }
        });
        return merged;
      }

      // Staff directory + outstanding advances (if readable)
      const [staffRows, advRes] = await Promise.all([
        must(
          supabase
            .from('profiles')
            .select('id, full_name, index_number, class_number, account_type, assigned_tutor_role, extra_roles, phone')
            .in('account_type', ['tutor', 'staff'])
            .eq('is_approved', true)
            .order('index_number', { ascending: true, nullsFirst: false })
            .limit(500),
        ),
        supabase
          .from('staff_advances')
          .select('staff_id, amount, repaid_amount, status')
          .in('status', ['approved', 'disbursed', 'active'])
          .then((r) => (r.error ? [] : r.data || [])),
      ]);

      const advMap = new Map();
      (advRes || []).forEach((a) => {
        const bal = Math.max(0, Number(a.amount || 0) - Number(a.repaid_amount || 0));
        if (bal > 0) advMap.set(a.staff_id, (advMap.get(a.staff_id) || 0) + bal);
      });

      return (staffRows || []).map((st) => ({
        id: st.id,
        full_name: st.full_name,
        index_number: st.index_number,
        class_number: st.class_number,
        account_type: st.account_type,
        roles: [st.assigned_tutor_role, ...(st.extra_roles || [])].filter((r) => r && r !== 'none'),
        balance: Number(advMap.get(st.id) || 0),
      }));
    },
    [dirTab, cls],
    { enabled: caps.isFinanceViewer },
  );

  const filtered = useMemo(() => {
    const rows = q.data || [];
    const needle = search.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (onlyArrears && !(Number(r.balance || 0) > 0)) return false;
      if (dirTab === 'staff' && cls !== null && Number(r.class_number) !== cls) return false;
      if (!needle) return true;
      return (
        String(r.full_name || '').toLowerCase().includes(needle)
        || String(r.index_number || '').toLowerCase().includes(needle)
      );
    });

    const sorted = [...list];
    if (sortBy === 'index') sorted.sort(compareIndexNo);
    else if (sortBy === 'arrears') sorted.sort((a, b) => Number(b.balance || 0) - Number(a.balance || 0) || compareIndexNo(a, b));
    else sorted.sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || '')));
    return sorted;
  }, [q.data, search, onlyArrears, sortBy, dirTab, cls]);

  if (!caps.isFinanceViewer) {
    return (
      <Screen>
        <EmptyState message={t('admin.forbidden')} icon="lock-closed-outline" />
      </Screen>
    );
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const totalBalance = filtered.reduce((s, r) => s + Number(r.balance || 0), 0);

  const changeTab = (next) => {
    setDirTab(next);
    setPage(1);
  };

  return (
    <Screen loading={q.loading} error={q.error} onRefresh={q.refresh} refreshing={q.refreshing}>
      {caps.isFinanceStaff ? (
        <Button title={t('counter.title')} icon="cash-outline" variant="gold" onPress={() => router.push('/receive-payment')} />
      ) : null}

      <Chips
        options={[
          { value: 'students', label: 'Students Directory' },
          { value: 'staff', label: 'Staff Directory' },
        ]}
        value={dirTab}
        onChange={changeTab}
      />

      <Chips
        options={[{ value: null, label: t('admin.allClasses') }, ...CLASSES.map((c) => ({ value: c, label: t('common.classN', { n: c }) }))]}
        value={cls}
        onChange={(v) => { setCls(v); setPage(1); }}
      />

      <Row style={styles.filterRow}>
        <View style={styles.searchWrap}>
          <Ionicons name="search-outline" size={16} color={colors.muted} />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={(v) => { setSearch(v); setPage(1); }}
            placeholder="Search name or index no…"
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
          />
        </View>
        <Button
          small
          variant={onlyArrears ? 'primary' : 'outline'}
          icon="filter-outline"
          title={onlyArrears ? 'Arrears Only' : 'All'}
          onPress={() => { setOnlyArrears((v) => !v); setPage(1); }}
        />
      </Row>

      <Chips
        options={[
          { value: 'index', label: 'Sort: Index No.' },
          { value: 'arrears', label: 'Sort: Arrears' },
          { value: 'name', label: 'Sort: Name' },
        ]}
        value={sortBy}
        onChange={(v) => { setSortBy(v); setPage(1); }}
      />

      <Card>
        <Row style={styles.between}>
          <View>
            <Txt variant="label">{dirTab === 'students' ? t('admin.outstandingTotal') : 'Staff Advances / Dues'}</Txt>
            <Txt variant="title">{money(totalBalance)}</Txt>
          </View>
          <Badge label={`${filtered.length} ${dirTab}`} tone="info" />
        </Row>
      </Card>

      {!pageRows.length ? (
        <EmptyState message={dirTab === 'students' ? t('admin.noOutstanding') : t('common.none')} icon="checkmark-circle-outline" />
      ) : null}

      {pageRows.map((r) => {
        if (dirTab === 'students') {
          return (
            <ListItem
              key={r.student_id}
              icon="person-outline"
              title={r.full_name}
              subtitle={`${r.index_number || '—'} · ${t('common.classN', { n: r.class_number ?? '—' })} · ${t('admin.openInvoices', { n: r.open_invoices })}`}
              meta={r.days_overdue > 0 ? t('admin.daysOverdue', { n: r.days_overdue }) : undefined}
              right={<Money amount={r.balance} tone={r.balance > 0 ? 'danger' : 'success'} />}
              onPress={() => router.push(`/finance/student/${r.student_id}`)}
            />
          );
        }
        return (
          <ListItem
            key={r.id}
            icon="briefcase-outline"
            title={r.full_name}
            subtitle={[r.index_number || '—', r.class_number ? t('common.classN', { n: r.class_number }) : null, r.account_type].filter(Boolean).join(' · ')}
            meta={r.roles?.length ? r.roles.join(', ') : undefined}
            right={<Money amount={r.balance} tone={r.balance > 0 ? 'danger' : 'success'} />}
          />
        );
      })}

      {totalPages > 1 ? (
        <Row style={styles.pager}>
          <Button
            small
            variant="outline"
            icon="chevron-back"
            title="Prev"
            disabled={safePage <= 1}
            onPress={() => setPage((p) => Math.max(1, p - 1))}
          />
          <Txt variant="small">{`Page ${safePage} of ${totalPages} (${filtered.length})`}</Txt>
          <Button
            small
            variant="outline"
            icon="chevron-forward"
            title="Next"
            disabled={safePage >= totalPages}
            onPress={() => setPage((p) => Math.min(totalPages, p + 1))}
          />
        </Row>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  filterRow: { gap: 8, alignItems: 'center' },
  searchWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  searchInput: { flex: 1, fontSize: 13, color: colors.text },
  between: { justifyContent: 'space-between', alignItems: 'center' },
  pager: { justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8 },
});
