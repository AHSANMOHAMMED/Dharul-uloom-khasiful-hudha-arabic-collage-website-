import { useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { Redirect } from 'expo-router';
import { createClient } from '@supabase/supabase-js';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../lib/auth';
import { SUPABASE_ANON_KEY, SUPABASE_URL, must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { useI18n } from '../../lib/i18n';
import { colors, radius, space } from '../../lib/theme';
import { Badge, Button, Card, Chips, EmptyState, Field, Loading, Row, Screen, SectionHeader, Txt } from '../../components';

const STAFF_ROLE_OPTIONS = [
  { value: 'principal', label: 'Principal' },
  { value: 'vice_principal', label: 'Vice Principal' },
  { value: 'treasurer', label: 'Treasurer' },
  { value: 'accountant', label: 'Accountant' },
  { value: 'hr_manager', label: 'HR Manager' },
  { value: 'librarian', label: 'Librarian' },
  { value: 'admissions_officer', label: 'Admissions' },
  { value: 'warden', label: 'Warden' },
  { value: 'counselor', label: 'Counselor' },
  { value: 'exam_officer', label: 'Exam Officer' },
  { value: 'it_officer', label: 'IT Officer' },
  { value: 'store_manager', label: 'Store Manager' },
  { value: 'tutor', label: 'Tutor' },
];

const CREATE_ACCOUNT_TYPES = [
  { value: 'parent', label: 'Parent / Guardian' },
  { value: 'staff', label: 'Staff' },
  { value: 'tutor', label: 'Tutor' },
];

export default function AdminUsersScreen() {
  const { t } = useI18n();
  const { profile, caps } = useAuth();

  const [tab, setTab] = useState('pending'); // 'pending' | 'staff' | 'all'
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState(null);

  // Edit staff roles modal
  const [editUser, setEditUser] = useState(null);
  const [editRoles, setEditRoles] = useState([]);
  const [editGrantAdmin, setEditGrantAdmin] = useState(false);
  const [editCanAssignTasks, setEditCanAssignTasks] = useState(false);
  const [savingRoles, setSavingRoles] = useState(false);

  // Create user modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newType, setNewType] = useState('parent');
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRoles, setNewRoles] = useState([]);
  const [newGrantAdmin, setNewGrantAdmin] = useState(false);
  const [newCanAssignTasks, setNewCanAssignTasks] = useState(false);
  const [creating, setCreating] = useState(false);

  const canManage = caps.canManageUsers;

  const q = useAsync(
    () =>
      must(
        supabase
          .from('profiles')
          .select('id, email, full_name, phone, role, account_type, is_approved, assigned_tutor_role, extra_roles, can_assign_tasks, index_number, class_number, created_at')
          .order('created_at', { ascending: false })
          .limit(500),
      ),
    [],
    { enabled: canManage },
  );

  const filtered = useMemo(() => {
    const rows = q.data || [];
    const needle = search.trim().toLowerCase();
    return rows.filter((u) => {
      if (tab === 'pending' && u.is_approved) return false;
      if (tab === 'staff' && !(u.is_approved && (u.account_type === 'staff' || u.account_type === 'tutor'))) return false;
      if (!needle) return true;
      return (
        String(u.full_name || '').toLowerCase().includes(needle)
        || String(u.email || '').toLowerCase().includes(needle)
        || String(u.index_number || '').toLowerCase().includes(needle)
      );
    });
  }, [q.data, tab, search]);

  if (!profile) return <Loading />;
  if (!canManage) return <Redirect href="/" />;

  const toggleApproval = async (u, approve) => {
    setBusyId(u.id);
    try {
      await must(supabase.rpc('approve_account', { p_profile_id: u.id, p_approve: approve }));
      await q.reload();
      Alert.alert(t('common.success'), approve ? `${u.full_name} approved.` : `${u.full_name} suspended.`);
    } catch (e) {
      Alert.alert(t('common.error'), e?.message || t('common.error'));
    } finally {
      setBusyId(null);
    }
  };

  const openRoleEditor = (u) => {
    const combined = [
      ...(u.extra_roles || []),
      ...(u.assigned_tutor_role && u.assigned_tutor_role !== 'none' ? [u.assigned_tutor_role] : []),
    ].filter((r) => r && r !== 'admin');
    setEditRoles([...new Set(combined)]);
    setEditGrantAdmin(
      u.role === 'admin'
      || u.assigned_tutor_role === 'admin'
      || (u.extra_roles || []).includes('admin'),
    );
    setEditCanAssignTasks(Boolean(u.can_assign_tasks));
    setEditUser(u);
  };

  const toggleEditRole = (roleCode) => {
    setEditRoles((prev) => (prev.includes(roleCode) ? prev.filter((r) => r !== roleCode) : [...prev, roleCode]));
  };

  const toggleNewRole = (roleCode) => {
    setNewRoles((prev) => (prev.includes(roleCode) ? prev.filter((r) => r !== roleCode) : [...prev, roleCode]));
  };

  const saveRolesAndAuth = async () => {
    if (!editUser) return;
    setSavingRoles(true);
    try {
      const primary = editRoles[0] || 'none';
      await must(
        supabase.rpc('set_staff_roles', {
          p_profile_id: editUser.id,
          p_assigned_tutor_role: primary,
          p_extra_roles: editRoles,
          p_grant_admin: caps.isPrincipal ? editGrantAdmin : null,
        }),
      );
      await must(
        supabase.rpc('set_task_assignment_auth', {
          p_profile_id: editUser.id,
          p_can_assign: editCanAssignTasks,
        }),
      );
      setEditUser(null);
      await q.reload();
      Alert.alert(t('common.success'), 'Staff roles and permissions updated.');
    } catch (e) {
      Alert.alert(t('common.error'), e?.message || t('common.error'));
    } finally {
      setSavingRoles(false);
    }
  };

  const createUser = async () => {
    if (!newName.trim() || !newEmail.trim() || newPassword.length < 8) {
      Alert.alert(t('common.error'), 'Enter full name, valid email, and password (min 8 chars).');
      return;
    }
    setCreating(true);
    try {
      const ephemeral = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: signUpData, error: signUpErr } = await ephemeral.auth.signUp({
        email: newEmail.trim().toLowerCase(),
        password: newPassword,
        options: {
          data: {
            full_name: newName.trim(),
            account_type: newType,
            phone: newPhone.trim() || undefined,
          },
        },
      });
      if (signUpErr) throw signUpErr;
      const userId = signUpData?.user?.id;
      if (!userId) throw new Error('User creation did not return a user ID.');

      const isStaffType = newType === 'staff' || newType === 'tutor';
      const extra = isStaffType
        ? [...new Set([...newRoles, ...(caps.isPrincipal && newGrantAdmin ? ['admin'] : [])])]
        : [];
      const primary = isStaffType ? (newRoles[0] || 'none') : 'none';

      await must(
        supabase.rpc('admin_finalize_created_user', {
          p_user_id: userId,
          p_account_type: newType,
          p_full_name: newName.trim(),
          p_phone: newPhone.trim() || null,
          p_assigned_tutor_role: primary,
          p_extra_roles: extra,
          p_is_approved: true,
          p_can_assign_tasks: isStaffType ? newCanAssignTasks : false,
        }),
      );

      setCreateOpen(false);
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      setNewPhone('');
      setNewRoles([]);
      setNewGrantAdmin(false);
      setNewCanAssignTasks(false);
      await q.reload();
      Alert.alert(t('common.success'), 'User account created and verified.');
    } catch (e) {
      Alert.alert(t('common.error'), e?.message || t('common.error'));
    } finally {
      setCreating(false);
    }
  };

  return (
    <Screen loading={q.loading} error={q.error} onRefresh={q.refresh} refreshing={q.refreshing}>
      <Row style={styles.between}>
        <View style={{ flex: 1 }}>
          <Txt variant="title">Users & Roles</Txt>
          <Txt variant="muted">Verify joiners, create Parent/Staff accounts, and assign multi-roles.</Txt>
        </View>
        <Button small variant="gold" icon="person-add-outline" title="Create" onPress={() => setCreateOpen(true)} />
      </Row>

      <Chips
        options={[
          { value: 'pending', label: 'Pending' },
          { value: 'staff', label: 'Staff Roles' },
          { value: 'all', label: 'All Users' },
        ]}
        value={tab}
        onChange={setTab}
      />

      <View style={styles.searchWrap}>
        <Ionicons name="search-outline" size={16} color={colors.muted} />
        <TextInput
          style={styles.searchInput}
          value={search}
          onChangeText={setSearch}
          placeholder="Search name, email, or index no…"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
        />
      </View>

      {!filtered.length ? <EmptyState message={t('common.none')} icon="people-outline" /> : null}

      {filtered.map((u) => {
        const isStaff = u.account_type === 'staff' || u.account_type === 'tutor';
        const userRoles = [
          ...(u.role === 'admin' || u.role === 'super_admin' ? [u.role] : []),
          ...(u.assigned_tutor_role && u.assigned_tutor_role !== 'none' ? [u.assigned_tutor_role] : []),
          ...(u.extra_roles || []),
        ];
        const uniqueRoles = [...new Set(userRoles)];
        return (
          <Card key={u.id}>
            <Row style={styles.between}>
              <View style={{ flex: 1, gap: 2 }}>
                <Row style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Txt variant="strong">{u.full_name || '—'}</Txt>
                  <Badge label={u.account_type || 'user'} tone="info" />
                  <Badge label={u.is_approved ? 'Verified' : 'Pending'} tone={u.is_approved ? 'success' : 'warning'} />
                </Row>
                <Txt variant="small">{u.email || u.phone || '—'}</Txt>
                {uniqueRoles.length > 0 ? (
                  <Txt variant="small">{`Roles: ${uniqueRoles.join(', ')}`}</Txt>
                ) : null}
                {u.can_assign_tasks ? <Badge label="Can Assign Tasks" tone="gold" /> : null}
              </View>
            </Row>

            <Row style={{ gap: 8, flexWrap: 'wrap' }}>
              {!u.is_approved ? (
                <Button
                  small
                  icon="checkmark-circle-outline"
                  title="Approve"
                  loading={busyId === u.id}
                  onPress={() => toggleApproval(u, true)}
                />
              ) : (
                <Button
                  small
                  variant="outline"
                  icon="close-circle-outline"
                  title="Revoke"
                  loading={busyId === u.id}
                  onPress={() => toggleApproval(u, false)}
                />
              )}
              {isStaff ? (
                <Button
                  small
                  variant="gold"
                  icon="shield-checkmark-outline"
                  title="Roles & Perms"
                  onPress={() => openRoleEditor(u)}
                />
              ) : null}
            </Row>
          </Card>
        );
      })}

      {/* Edit Staff Multi-Roles & Permissions Modal */}
      <Modal visible={!!editUser} animationType="slide" onRequestClose={() => setEditUser(null)}>
        <ScrollView style={styles.modalScreen} contentContainerStyle={styles.modalContent}>
          <Row style={styles.between}>
            <Txt variant="title">{editUser?.full_name || 'Staff Roles'}</Txt>
            <Pressable onPress={() => setEditUser(null)}>
              <Ionicons name="close-outline" size={26} color={colors.text} />
            </Pressable>
          </Row>
          <Txt variant="muted">Select multiple roles for this staff member. Capabilities combine across all assigned roles.</Txt>

          <View style={styles.roleGrid}>
            {STAFF_ROLE_OPTIONS.map((r) => {
              const active = editRoles.includes(r.value);
              return (
                <Pressable
                  key={r.value}
                  style={[styles.roleChip, active && styles.roleChipActive]}
                  onPress={() => toggleEditRole(r.value)}
                >
                  <Ionicons name={active ? 'checkbox' : 'square-outline'} size={16} color={active ? colors.white : colors.text} />
                  <Txt style={[styles.roleChipText, active && styles.roleChipTextActive]}>{r.label}</Txt>
                </Pressable>
              );
            })}
          </View>

          <Card>
            <Row style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Txt variant="strong">Admin Role</Txt>
                <Txt variant="small">
                  {caps.isPrincipal
                    ? 'Principal-only: grant or revoke full Admin access.'
                    : 'Locked: only Principal or Super Admin can assign Admin role.'}
                </Txt>
              </View>
              <Switch
                value={editGrantAdmin}
                disabled={!caps.isPrincipal || savingRoles}
                onValueChange={setEditGrantAdmin}
                trackColor={{ true: colors.primary }}
              />
            </Row>

            <Row style={[styles.switchRow, { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10 }]}>
              <View style={{ flex: 1 }}>
                <Txt variant="strong">Can Assign Tasks</Txt>
                <Txt variant="small">Allow this staff member to create and assign tasks to other staff.</Txt>
              </View>
              <Switch
                value={editCanAssignTasks}
                disabled={savingRoles}
                onValueChange={setEditCanAssignTasks}
                trackColor={{ true: colors.primary }}
              />
            </Row>
          </Card>

          <Button title="Save Roles & Permissions" icon="save-outline" loading={savingRoles} onPress={saveRolesAndAuth} />
          <Button title={t('common.cancel')} variant="muted" onPress={() => setEditUser(null)} />
        </ScrollView>
      </Modal>

      {/* Create User Modal */}
      <Modal visible={createOpen} animationType="slide" onRequestClose={() => setCreateOpen(false)}>
        <ScrollView style={styles.modalScreen} contentContainerStyle={styles.modalContent} keyboardShouldPersistTaps="handled">
          <Row style={styles.between}>
            <Txt variant="title">Create User Account</Txt>
            <Pressable onPress={() => setCreateOpen(false)}>
              <Ionicons name="close-outline" size={26} color={colors.text} />
            </Pressable>
          </Row>

          <Txt variant="label">Account Type</Txt>
          <Chips options={CREATE_ACCOUNT_TYPES} value={newType} onChange={setNewType} />

          <Field label="Full Name *" value={newName} onChangeText={setNewName} placeholder="e.g. Muhammad Ali" />
          <Field label="Email / Username *" value={newEmail} onChangeText={setNewEmail} keyboardType="email-address" autoCapitalize="none" placeholder="user@college.lk" />
          <Field label="Password * (min 8 chars)" value={newPassword} onChangeText={setNewPassword} secureTextEntry autoCapitalize="none" />
          <Field label="Phone" value={newPhone} onChangeText={setNewPhone} keyboardType="phone-pad" placeholder="+94..." />

          {(newType === 'staff' || newType === 'tutor') ? (
            <>
              <SectionHeader title="Assign Staff Roles" />
              <View style={styles.roleGrid}>
                {STAFF_ROLE_OPTIONS.map((r) => {
                  const active = newRoles.includes(r.value);
                  return (
                    <Pressable
                      key={r.value}
                      style={[styles.roleChip, active && styles.roleChipActive]}
                      onPress={() => toggleNewRole(r.value)}
                    >
                      <Ionicons name={active ? 'checkbox' : 'square-outline'} size={16} color={active ? colors.white : colors.text} />
                      <Txt style={[styles.roleChipText, active && styles.roleChipTextActive]}>{r.label}</Txt>
                    </Pressable>
                  );
                })}
              </View>

              <Card>
                <Row style={styles.switchRow}>
                  <View style={{ flex: 1 }}>
                    <Txt variant="strong">Admin Role</Txt>
                    <Txt variant="small">
                      {caps.isPrincipal ? 'Principal-only: grant Admin role.' : 'Only Principal can assign Admin role.'}
                    </Txt>
                  </View>
                  <Switch
                    value={newGrantAdmin}
                    disabled={!caps.isPrincipal || creating}
                    onValueChange={setNewGrantAdmin}
                    trackColor={{ true: colors.primary }}
                  />
                </Row>
                <Row style={[styles.switchRow, { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10 }]}>
                  <View style={{ flex: 1 }}>
                    <Txt variant="strong">Can Assign Tasks</Txt>
                    <Txt variant="small">Authorize this user to assign tasks in TaskBoard.</Txt>
                  </View>
                  <Switch
                    value={newCanAssignTasks}
                    disabled={creating}
                    onValueChange={setNewCanAssignTasks}
                    trackColor={{ true: colors.primary }}
                  />
                </Row>
              </Card>
            </>
          ) : null}

          <Button title="Create & Verify Account" icon="person-add-outline" variant="gold" loading={creating} onPress={createUser} />
          <Button title={t('common.cancel')} variant="muted" onPress={() => setCreateOpen(false)} />
        </ScrollView>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: { justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  searchInput: { flex: 1, fontSize: 13, color: colors.text },
  modalScreen: { flex: 1, backgroundColor: colors.bg },
  modalContent: { padding: space.lg, paddingTop: 48, gap: 12, paddingBottom: 40 },
  roleGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  roleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  roleChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  roleChipText: { fontSize: 12, fontWeight: '600', color: colors.text },
  roleChipTextActive: { color: colors.white },
  switchRow: { justifyContent: 'space-between', alignItems: 'center', gap: 12 },
});
