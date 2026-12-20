import { useState } from 'react';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import { supabase, must } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { useAsync } from '../../lib/useAsync';
import { useLiveReload } from '../../lib/live';
import { useI18n } from '../../lib/i18n';
import { toISODate, formatTime } from '../../lib/format';
import { colors } from '../../lib/theme';
import { fetchAnnouncements, AnnouncementCard } from '../../components/views/AnnouncementsView';
import { unreadCount } from '../../components/views/NotificationsView';
import ResponsibilitiesCard from '../../components/ResponsibilitiesCard';
import { useResponsibilities } from '../../lib/useResponsibilities';
import { Screen, Card, Txt, Button, Row, Badge, StatusBadge, SectionHeader, ListItem, EmptyState, StatTile, TileGrid } from '../../components';

export default function StaffHome() {
  const { t } = useI18n();
  const { user, profile, caps, isFeatureEnabled } = useAuth();
  const [busy, setBusy] = useState(null);
  const resp = useResponsibilities();

  const q = useAsync(async () => {
    const [today, announcements, unread, pendingLeaves, openTasks] = await Promise.all([
      must(
        supabase.from('staff_attendance').select('id, date, status, check_in, check_out').eq('profile_id', user.id).eq('date', toISODate()).maybeSingle(),
      ),
      fetchAnnouncements(profile, 5),
      unreadCount(user.id),
      caps.canReviewStudentLeave
        ? supabase.from('leave_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending').then((r) => r.count || 0)
        : Promise.resolve(null),
      // My open tasks (badge). Null when the task board is unavailable.
      supabase
        .from('tasks')
        .select('id', { count: 'exact', head: true })
        .eq('assignee_id', user.id)
        .neq('status', 'done')
        .then((r) => (r.error ? null : r.count || 0)),
    ]);
    return { today, announcements, unread, pendingLeaves, openTasks };
  }, [user?.id, caps.canReviewStudentLeave]);
  // Keep the open-task badge fresh.
  useLiveReload(['tasks'], user ? `assignee_id=eq.${user.id}` : undefined, q.reload, !!user);

  const act = async (kind) => {
    setBusy(kind);
    try {
      const row = await must(supabase.rpc(kind === 'in' ? 'staff_check_in' : 'staff_check_out'));
      q.setData({ ...q.data, today: row });
    } catch (e) {
      Alert.alert(t('common.error'), e.message);
    } finally {
      setBusy(null);
    }
  };

  const today = q.data?.today;
  const openTasks = q.data?.openTasks;

  return (
    <Screen
      loading={q.loading}
      error={q.error}
      onRefresh={() => {
        q.refresh();
        resp.q.reload();
      }}
      refreshing={q.refreshing}
    >
      <Txt variant="title">{t('home.greeting', { name: profile?.full_name?.split(' ')[0] || '' })}</Txt>
      <ResponsibilitiesCard data={resp.q.data} live={resp.live} />
      <Card accent={colors.gold}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Txt variant="h2">{`${t('staff.today')} · ${toISODate()}`}</Txt>
          {today ? <StatusBadge status={today.status} /> : null}
        </Row>
        <Txt variant="muted">
          {today?.check_in ? t('staff.checkedIn', { time: formatTime(today.check_in) }) : t('staff.notCheckedIn')}
          {today?.check_out ? ` · ${t('staff.checkedOut', { time: formatTime(today.check_out) })}` : ''}
        </Txt>
        <Row>
          <Button style={{ flex: 1 }} title={t('staff.checkIn')} icon="log-in-outline" loading={busy === 'in'} disabled={!!today?.check_in || !!busy} onPress={() => act('in')} />
          <Button
            style={{ flex: 1 }}
            variant="dark"
            title={t('staff.checkOut')}
            icon="log-out-outline"
            loading={busy === 'out'}
            disabled={!today?.check_in || !!today?.check_out || !!busy}
            onPress={() => act('out')}
          />
        </Row>
      </Card>

      <TileGrid>
        <StatTile label={t('home.unread')} value={String(q.data?.unread ?? 0)} icon="notifications-outline" tone={colors.gold} onPress={() => router.push('/notifications')} />
        {q.data?.pendingLeaves != null ? (
          <StatTile label={t('leave.review')} value={String(q.data.pendingLeaves)} icon="document-text-outline" tone={colors.warning} onPress={() => router.push('/staff/leaves')} />
        ) : null}
        {openTasks != null ? (
          <StatTile label={t('task.openCount')} value={String(openTasks)} icon="checkbox-outline" tone={colors.info} onPress={() => router.push('/tasks')} />
        ) : null}
      </TileGrid>

      <SectionHeader title={t('home.quickLinks')} />
      {caps.canMarkAttendance && isFeatureEnabled('erp_academics') ? <ListItem icon="checkbox-outline" title={t('attendance.mark')} onPress={() => router.push('/staff/attendance')} /> : null}
      {caps.isTutor && isFeatureEnabled('erp_academics') ? (
        <ListItem icon="school-outline" iconColor={colors.primary} title={t('lms.title') || 'Class LMS'} onPress={() => router.push('/tutor-lms')} />
      ) : null}
      {caps.isFinanceViewer && isFeatureEnabled('erp_fees') ? (
        <ListItem icon="wallet-outline" iconColor={colors.primary} title={t('fin.title')} subtitle={t('fin.tileHint')} onPress={() => router.push('/finance')} />
      ) : null}
      {caps.isFinanceViewer && isFeatureEnabled('erp_fees') ? (
        <ListItem icon="people-outline" iconColor={colors.gold} title="Students & Staff Arrears" subtitle="Class-wise & index-no directory + monthly ledger" onPress={() => router.push('/finance/outstanding')} />
      ) : null}
      {caps.isAdmissions && isFeatureEnabled('erp_crm') ? (
        <ListItem icon="people-outline" iconColor={colors.primary} title={t('admissions.pipeline') || 'Admissions'} onPress={() => router.push('/admissions')} />
      ) : null}
      {caps.isHostelStaff && isFeatureEnabled('erp_hostel') ? (
        <ListItem icon="bed-outline" iconColor={colors.primary} title={t('hostel.title') || 'Hostel'} onPress={() => router.push('/hostel')} />
      ) : null}
      {caps.isWelfareStaff && isFeatureEnabled('erp_welfare') ? (
        <ListItem icon="heart-outline" iconColor={colors.primary} title={t('welfare.title') || 'Welfare'} onPress={() => router.push('/welfare')} />
      ) : null}
      {(caps.isAcademicAdmin || caps.isItOfficer) && isFeatureEnabled('erp_academics') ? (
        <ListItem icon="school-outline" iconColor={colors.gold} title={t('exams.title') || 'Exams'} onPress={() => router.push('/exams')} />
      ) : null}
      {(caps.isAcademicAdmin || caps.isTutor) && isFeatureEnabled('erp_academics') ? (
        <ListItem icon="ribbon-outline" iconColor={colors.gold} title={t('results.title') || 'Results'} onPress={() => router.push('/results')} />
      ) : null}
      {caps.canManageUsers ? (
        <ListItem icon="people-circle-outline" iconColor={colors.primary} title="Users & Role Management" subtitle="Verify joiners, create users & assign roles" onPress={() => router.push('/admin/users')} />
      ) : null}
      {caps.canViewAuditLog && isFeatureEnabled('erp_audit') ? (
        <ListItem icon="shield-checkmark-outline" iconColor={colors.info} title="Principal Audit Log" subtitle="Role grants, user creation & fee audit trail" onPress={() => router.push('/admin/audit')} />
      ) : null}
      {caps.canViewAnalytics && isFeatureEnabled('erp_analytics') ? (
        <ListItem icon="bar-chart-outline" iconColor={colors.info} title={t('analytics.title')} subtitle={t('analytics.tileHint')} onPress={() => router.push('/analytics')} />
      ) : null}
      {caps.isFeeStaff && isFeatureEnabled('erp_fees') ? (
        <ListItem icon="cash-outline" iconColor={colors.gold} title={t('counter.title')} subtitle={t('counter.tileHint')} onPress={() => router.push('/receive-payment')} />
      ) : null}
      {isFeatureEnabled('library') ? (
        <ListItem
          icon="library-outline"
          iconColor={colors.primary}
          title={t('nav.library') || 'Maktaba / Library'}
          subtitle="Shamela R2 reader & Arabic-Tamil word lookup"
          onPress={() => router.push('/library')}
        />
      ) : null}
      {isFeatureEnabled('library') ? (
        <ListItem
          icon="language-outline"
          iconColor={colors.gold}
          title={t('dict.title') || 'Arabic-Tamil Dictionary'}
          subtitle="Al-Mu'jam al-Waseet & Tamil meanings"
          onPress={() => router.push('/dictionary')}
        />
      ) : null}
      {isFeatureEnabled('tasks') ? (
        <ListItem
          icon="checkbox-outline"
          iconColor={colors.info}
          title={t('task.boardTitle')}
          subtitle={t('task.tileHint')}
          right={openTasks ? <Badge label={openTasks > 99 ? '99+' : String(openTasks)} tone="danger" /> : undefined}
          onPress={() => router.push('/tasks')}
        />
      ) : null}
      {isFeatureEnabled('duties') ? (
        <ListItem icon="flag-outline" title={t('resp.title')} subtitle={t('resp.tileHint')} onPress={() => router.push('/responsibilities')} />
      ) : null}
      {isFeatureEnabled('duties') ? (
        <ListItem icon="ribbon-outline" iconColor={colors.gold} title={t('duty.title')} subtitle={t('duty.tileHint')} onPress={() => router.push('/duties')} />
      ) : null}
      {caps.isGovernance && isFeatureEnabled('erp_mashoora') ? (
        <ListItem icon="people-outline" title={t('mashoora.title')} subtitle={t('mashoora.tileHint')} onPress={() => router.push('/mashoora')} />
      ) : null}
      {isFeatureEnabled('erp_academics') ? (
        <ListItem icon="time-outline" title={t('staff.myTimetable')} onPress={() => router.push({ pathname: '/timetable', params: { tutor: 'me' } })} />
      ) : null}
      {isFeatureEnabled('self_service') ? (
        <ListItem icon="calendar-outline" title={t('staff.myAttendance')} onPress={() => router.push('/my-attendance')} />
      ) : null}
      {isFeatureEnabled('self_service') ? (
        <ListItem icon="airplane-outline" title={t('staff.requestLeave')} onPress={() => router.push('/staff-leave')} />
      ) : null}

      <SectionHeader title={t('home.announcements')} actionLabel={t('common.viewAll')} onAction={() => router.push('/announcements')} />
      {q.data && !q.data.announcements.length ? <EmptyState message={t('home.noAnnouncements')} icon="megaphone-outline" /> : null}
      {(q.data?.announcements || []).map((a) => (
        <AnnouncementCard key={a.id} a={a} compact />
      ))}
    </Screen>
  );
}
