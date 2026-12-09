import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, space } from '../lib/theme';
import { Button, Row, Txt } from './index';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function parseInitial(value, mode) {
  const now = new Date();
  if (value && /^\d{4}-\d{2}/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return {
      year: y || now.getFullYear(),
      month: (m ? m - 1 : now.getMonth()),
      day: mode === 'date' && d ? d : null,
    };
  }
  return { year: now.getFullYear(), month: now.getMonth(), day: mode === 'date' ? now.getDate() : null };
}

/**
 * Visual calendar picker modal supporting:
 * - mode="month": picks YYYY-MM from a 12-month grid
 * - mode="date": picks YYYY-MM-DD from a calendar day grid
 */
export default function CalendarPickerModal({
  visible,
  mode = 'month',
  value,
  title,
  onSelect,
  onClose,
}) {
  const init = parseInitial(value, mode);
  const [year, setYear] = useState(init.year);
  const [month, setMonth] = useState(init.month);

  useEffect(() => {
    if (visible) {
      const next = parseInitial(value, mode);
      setYear(next.year);
      setMonth(next.month);
    }
  }, [visible, value, mode]);

  const pad2 = (n) => String(n).padStart(2, '0');

  const pickMonth = (mIdx) => {
    const ym = `${year}-${pad2(mIdx + 1)}`;
    onSelect?.(ym);
    onClose?.();
  };

  const pickDay = (day) => {
    const iso = `${year}-${pad2(month + 1)}-${pad2(day)}`;
    onSelect?.(iso);
    onClose?.();
  };

  const prevMonth = () => {
    if (month === 0) {
      setYear((y) => y - 1);
      setMonth(11);
    } else {
      setMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (month === 11) {
      setYear((y) => y + 1);
      setMonth(0);
    } else {
      setMonth((m) => m + 1);
    }
  };

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstWeekday = new Date(year, month, 1).getDay();
  const cells = [];
  for (let i = 0; i < firstWeekday; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) cells.push(d);

  const selectedYm = value && value.length >= 7 ? value.slice(0, 7) : '';
  const selectedIso = value && value.length >= 10 ? value.slice(0, 10) : '';

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Row style={styles.header}>
            <Row style={styles.headerTitle}>
              <Ionicons name="calendar-outline" size={20} color={colors.primary} />
              <Txt variant="h2">{title || (mode === 'month' ? 'Select Month' : 'Select Date')}</Txt>
            </Row>
            <Pressable onPress={onClose} hitSlop={8}>
              <Ionicons name="close-outline" size={24} color={colors.muted} />
            </Pressable>
          </Row>

          {mode === 'month' ? (
            <>
              <Row style={styles.navRow}>
                <Pressable style={styles.navBtn} onPress={() => setYear((y) => y - 1)}>
                  <Ionicons name="chevron-back" size={20} color={colors.text} />
                </Pressable>
                <Txt variant="h2">{String(year)}</Txt>
                <Pressable style={styles.navBtn} onPress={() => setYear((y) => y + 1)}>
                  <Ionicons name="chevron-forward" size={20} color={colors.text} />
                </Pressable>
              </Row>

              <View style={styles.monthGrid}>
                {MONTHS.map((label, idx) => {
                  const ym = `${year}-${pad2(idx + 1)}`;
                  const active = selectedYm === ym;
                  return (
                    <Pressable
                      key={ym}
                      style={[styles.monthCell, active && styles.cellActive]}
                      onPress={() => pickMonth(idx)}
                    >
                      <Txt style={[styles.cellText, active && styles.cellTextActive]}>{label}</Txt>
                      <Txt style={[styles.cellSub, active && styles.cellTextActive]}>{pad2(idx + 1)}</Txt>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : (
            <>
              <Row style={styles.navRow}>
                <Pressable style={styles.navBtn} onPress={prevMonth}>
                  <Ionicons name="chevron-back" size={20} color={colors.text} />
                </Pressable>
                <Txt variant="h2">{`${MONTHS[month]} ${year}`}</Txt>
                <Pressable style={styles.navBtn} onPress={nextMonth}>
                  <Ionicons name="chevron-forward" size={20} color={colors.text} />
                </Pressable>
              </Row>

              <View style={styles.weekRow}>
                {WEEKDAYS.map((w) => (
                  <Txt key={w} style={styles.weekLabel} center>{w}</Txt>
                ))}
              </View>

              <View style={styles.dayGrid}>
                {cells.map((d, i) => {
                  if (!d) return <View key={`empty-${i}`} style={styles.dayCell} />;
                  const iso = `${year}-${pad2(month + 1)}-${pad2(d)}`;
                  const active = selectedIso === iso;
                  return (
                    <Pressable
                      key={iso}
                      style={[styles.dayCell, active && styles.cellActive]}
                      onPress={() => pickDay(d)}
                    >
                      <Txt style={[styles.dayText, active && styles.cellTextActive]}>{String(d)}</Txt>
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}

          <Row style={styles.footer}>
            <Button
              small
              variant="outline"
              title="Today"
              onPress={() => {
                const now = new Date();
                const y = now.getFullYear();
                const m = pad2(now.getMonth() + 1);
                const d = pad2(now.getDate());
                onSelect?.(mode === 'month' ? `${y}-${m}` : `${y}-${m}-${d}`);
                onClose?.();
              }}
            />
            <Button small variant="muted" title="Close" onPress={onClose} />
          </Row>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: space.lg,
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: 12,
  },
  header: { justifyContent: 'space-between', alignItems: 'center' },
  headerTitle: { gap: 8, alignItems: 'center' },
  navRow: { justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 4 },
  navBtn: {
    padding: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  monthGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  monthCell: {
    width: '23%',
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    alignItems: 'center',
  },
  weekRow: {
    flexDirection: 'row',
  },
  weekLabel: {
    width: '14.28%',
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
  },
  dayGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  dayCell: {
    width: '14.28%',
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  cellActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  cellText: { fontWeight: '700', color: colors.text, fontSize: 13 },
  cellSub: { fontSize: 10, color: colors.muted },
  dayText: { fontWeight: '600', color: colors.text, fontSize: 13 },
  cellTextActive: { color: colors.white },
  footer: { justifyContent: 'flex-end', gap: 8, marginTop: 4 },
});
