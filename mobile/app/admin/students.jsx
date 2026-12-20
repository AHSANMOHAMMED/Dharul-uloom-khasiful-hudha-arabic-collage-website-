import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { Redirect } from 'expo-router';
import { createClient } from '@supabase/supabase-js';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../lib/auth';
import { SUPABASE_ANON_KEY, SUPABASE_URL, must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { useI18n } from '../../lib/i18n';
import { colors, radius, space } from '../../lib/theme';
import { Badge, Button, Card, Chips, EmptyState, Field, Loading, Row, Screen, SectionHeader, StatusBadge, Txt } from '../../components';

const STUDENT_STATUSES = ['active', 'suspended', 'graduated', 'withdrawn', 'transferred', 'alumni'];
const CLASS_FILTERS = [
  { value: '', label: 'All' },
  { value: '1', label: 'C1' },
  { value: '2', label: 'C2' },
  { value: '3', label: 'C3' },
  { value: '4', label: 'C4' },
  { value: '5', label: 'C5' },
  { value: '6', label: 'C6' },
  { value: '7', label: 'C7' },
];

const EMPTY_CREATE = {
  full_name: '',
  email: '',
  password: '',
  phone: '',
  index_number: '',
  class_number: '',
  admission_no: '',
  guardian_name: '',
  guardian_relationship: '',
  guardian_phone: '',
  guardian_email: '',
  branch_id: '',
};

export default function AdminStudentsScreen() {
  const { t } = useI18n();
  const { profile, caps, reloadProfile } = useAuth();

  const [search, setSearch] = useState('');
  const [clsFilter, setClsFilter] = useState('');
  const [branches, setBranches] = useState([]);
  const [switchingBranch, setSwitchingBranch] = useState(false);

  // Branch creation modal
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [branchNameEn, setBranchNameEn] = useState('');
  const [branchNameAr, setBranchNameAr] = useState('');
  const [branchCode, setBranchCode] = useState('');
  const [branchAdminEmail, setBranchAdminEmail] = useState('');
  const [creatingBranch, setCreatingBranch] = useState(false);

  // Create student modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(EMPTY_CREATE);
  const [creatingStudent, setCreatingStudent] = useState(false);

  // Edit student modal
  const [editStudent, setEditStudent] = useState(null);
  const [editForm, setEditForm] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const canManageStudents =
    caps.canManageUsers || caps.isAdmin || caps.isPrincipal || caps.isVP || caps.isAdmissions || caps.isAcademicAdmin;
  const canManageBranches = caps.isAdmin || caps.isPrincipal || profile?.role === 'super_admin';

  const loadBranches = useCallback(async () => {
    if (!canManageBranches) return;
    try {
      const { data, error } = await supabase.rpc('college_list_branches', { p_college: null });
      if (!error && Array.isArray(data)) setBranches(data);
    } catch {
      // ignore if RPC not available
    }
  }, [canManageBranches]);

  useEffect(() => {
    loadBranches();
  }, [loadBranches]);

  const studentsQ = useAsync(
    () =>
      must(
        supabase
          .from('profiles')
          .select(
            'id, org_id, full_name, email, phone, index_number, class_number, is_approved, created_at, student_details(*)',
          )
          .eq('account_type', 'student')
          .order('index_number', { ascending: true, nullsFirst: false })
          .order('full_name')
          .limit(500),
      ),
    [profile?.org_id, branches.find((b) => b.is_acting)?.org_id],
    { enabled: canManageStudents },
  );

  const filtered = useMemo(() => {
    const rows = studentsQ.data || [];
    const needle = search.trim().toLowerCase();
    return rows.filter((s) => {
      if (clsFilter && String(s.class_number || '') !== clsFilter) return false;
      if (!needle) return true;
      const d = s.student_details || {};
      return [s.full_name, s.email, s.index_number, s.phone, d.admission_no, d.guardian_name, d.guardian_phone]
        .some((v) => String(v || '').toLowerCase().includes(needle));
    });
  }, [studentsQ.data, search, clsFilter]);

  if (!profile) return <Loading />;
  if (!canManageStudents) return <Redirect href="/" />;

  const activeBranch = branches.find((b) => b.is_acting) || branches[0] || null;
  const mainCollege = branches.find((b) => !b.parent_org_id) || null;
  const isHomeCollegeAdmin = Boolean(mainCollege && branches.length >= 1);

  const switchBranch = async (targetOrgId) => {
    setSwitchingBranch(true);
    try {
      const nextOrg = mainCollege && targetOrgId === mainCollege.org_id ? null : targetOrgId;
      await must(supabase.rpc('set_acting_org', { p_org: nextOrg }));
      if (reloadProfile) await reloadProfile();
      await loadBranches();
      await studentsQ.reload();
    } catch (e) {
      Alert.alert(t('common.error'), e?.message || 'Could not switch branch');
    } finally {
      setSwitchingBranch(false);
    }
  };

  const handleCreateBranch = async () => {
    if (!branchNameEn.trim()) {
      Alert.alert(t('common.error'), 'Branch name is required.');
      return;
    }
    setCreatingBranch(true);
    try {
      const created = await must(
        supabase.rpc('college_create_branch', {
          p_name_en: branchNameEn.trim(),
          p_name_ar: branchNameAr.trim() || null,
          p_code: branchCode.trim().toUpperCase() || null,
          p_admin_email: branchAdminEmail.trim().toLowerCase() || null,
        }),
      );
      setBranchModalOpen(false);
      setBranchNameEn('');
      setBranchNameAr('');
      setBranchCode('');
      setBranchAdminEmail('');
      await loadBranches();
      Alert.alert(
        t('common.success'),
        `Branch created: ${created?.name_en || branchNameEn.trim()} (${created?.code || ''})`,
      );
    } catch (e) {
      Alert.alert(t('common.error'), e?.message || 'Could not create branch');
    } finally {
      setCreatingBranch(false);
    }
  };

  const openEditStudent = (s) => {
    const d = s.student_details || {};
    setEditStudent(s);
    setEditForm({
      full_name: s.full_name || '',
      phone: s.phone || '',
      index_number: s.index_number || '',
      class_number: s.class_number != null ? String(s.class_number) : '',
      is_approved: Boolean(s.is_approved),
      branch_id: s.org_id || activeBranch?.org_id || '',
      admission_no: d.admission_no || '',
      admission_date: d.admission_date || '',
      date_of_birth: d.date_of_birth || '',
      gender: d.gender || '',
      nationality: d.nationality || 'Sri Lankan',
      address: d.address || '',
      city: d.city || '',
      guardian_name: d.guardian_name || '',
      guardian_relationship: d.guardian_relationship || '',
      guardian_phone: d.guardian_phone || '',
      guardian_email: d.guardian_email || '',
      emergency_contact: d.emergency_contact || '',
      status: d.status || 'active',
      status_reason: d.status_reason || '',
    });
  };

  const handleCreateStudent = async () => {
    if (!createForm.full_name.trim() || !createForm.email.trim() || createForm.password.length < 8) {
      Alert.alert(t('common.error'), 'Full name, valid email, and password (min 8 chars) are required.');
      return;
    }
    setCreatingStudent(true);
    try {
      const ephemeral = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: signUpData, error: signUpErr } = await ephemeral.auth.signUp({
        email: createForm.email.trim().toLowerCase(),
        password: createForm.password,
        options: {
          data: {
            full_name: createForm.full_name.trim(),
            account_type: 'student',
            phone: createForm.phone.trim() || undefined,
          },
        },
      });
      if (signUpErr) throw signUpErr;
      const userId = signUpData?.user?.id;
      if (!userId) throw new Error('Account creation did not return a user ID.');

      await must(
        supabase.rpc('admin_finalize_created_user', {
          p_user_id: userId,
          p_account_type: 'student',
          p_full_name: createForm.full_name.trim(),
          p_phone: createForm.phone.trim() || null,
          p_assigned_tutor_role: 'none',
          p_extra_roles: [],
          p_is_approved: true,
          p_can_assign_tasks: false,
        }),
      );

      await must(
        supabase.rpc('upsert_student_details_admin', {
          p_profile_id: userId,
          p_full_name: createForm.full_name.trim(),
          p_phone: createForm.phone.trim() || null,
          p_index_number: createForm.index_number.trim() || null,
          p_class_number: createForm.class_number ? Number(createForm.class_number) : null,
          p_is_approved: true,
          p_branch_id: createForm.branch_id || null,
          p_admission_no: createForm.admission_no.trim() || null,
          p_guardian_name: createForm.guardian_name.trim() || null,
          p_guardian_relationship: createForm.guardian_relationship.trim() || null,
          p_guardian_phone: createForm.guardian_phone.trim() || null,
          p_guardian_email: createForm.guardian_email.trim() || null,
        }),
      );

      setCreateOpen(false);
      setCreateForm({ ...EMPTY_CREATE, branch_id: activeBranch?.org_id || '' });
      await studentsQ.reload();
      Alert.alert(t('common.success'), 'Student record created.');
    } catch (e) {
      Alert.alert(t('common.error'), e?.message || 'Could not create student');
    } finally {
      setCreatingStudent(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editStudent || !editForm) return;
    if (!editForm.full_name.trim()) {
      Alert.alert(t('common.error'), 'Full name is required.');
      return;
    }
    setSavingEdit(true);
    try {
      const prevStatus = editStudent.student_details?.status || 'active';
      await must(
        supabase.rpc('upsert_student_details_admin', {
          p_profile_id: editStudent.id,
          p_full_name: editForm.full_name.trim(),
          p_phone: editForm.phone.trim(),
          p_index_number: editForm.index_number.trim(),
          p_class_number: editForm.class_number ? Number(editForm.class_number) : null,
          p_is_approved: editForm.is_approved,
          p_branch_id: canManageBranches && editForm.branch_id ? editForm.branch_id : null,
          p_admission_no: editForm.admission_no.trim() || null,
          p_admission_date: editForm.admission_date.trim() || null,
          p_date_of_birth: editForm.date_of_birth.trim() || null,
          p_gender: editForm.gender || null,
          p_nationality: editForm.nationality.trim() || null,
          p_address: editForm.address.trim() || null,
          p_city: editForm.city.trim() || null,
          p_guardian_name: editForm.guardian_name.trim() || null,
          p_guardian_relationship: editForm.guardian_relationship.trim() || null,
          p_guardian_phone: editForm.guardian_phone.trim() || null,
          p_guardian_email: editForm.guardian_email.trim() || null,
          p_emergency_contact: editForm.emergency_contact.trim() || null,
        }),
      );

      if (editForm.status && editForm.status !== prevStatus) {
        await must(
          supabase.rpc('transition_student_status', {
            p_student: editStudent.id,
            p_to_status: editForm.status,
            p_reason: editForm.status_reason.trim() || 'Updated from mobile student admin',
            p_evidence: {},
          }),
        );
      }

      setEditStudent(null);
      setEditForm(null);
      await studentsQ.reload();
      Alert.alert(t('common.success'), 'Student record updated.');
    } catch (e) {
      Alert.alert(t('common.error'), e?.message || 'Could not update student');
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <Screen
      refreshing={studentsQ.loading}
      onRefresh={() => {
        loadBranches();
        studentsQ.reload();
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.md, gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <Txt variant="title">Students & Branches</Txt>
          <Txt variant="caption" color={colors.muted}>
            {activeBranch ? `Scope: ${activeBranch.name_en} (${activeBranch.code})` : 'Search, create, and update student records'}
          </Txt>
        </View>
        <Button
          title="+ Student"
          small
          onPress={() => {
            setCreateForm({ ...EMPTY_CREATE, branch_id: activeBranch?.org_id || '' });
            setCreateOpen(true);
          }}
        />
      </View>

      {isHomeCollegeAdmin && (
        <Card style={{ marginBottom: space.md }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.xs }}>
            <Txt variant="label">College / Branch Scope</Txt>
            <Button title="+ Branch" small variant="muted" onPress={() => setBranchModalOpen(true)} />
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {branches.map((b) => (
              <Button
                key={b.org_id}
                title={`${b.parent_org_id ? '↳ ' : ''}${b.name_en}${b.is_acting ? ' ✓' : ''}`}
                small
                variant={b.is_acting ? undefined : 'muted'}
                disabled={switchingBranch}
                onPress={() => switchBranch(b.org_id)}
              />
            ))}
          </ScrollView>
        </Card>
      )}

      <View style={styles.searchRow}>
        <Ionicons name="search-outline" size={18} color={colors.muted} />
        <TextInput
          style={styles.searchInput}
          value={search}
          onChangeText={setSearch}
          placeholder="Search name, index no, email, phone, guardian…"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
        />
        {search ? (
          <Pressable onPress={() => setSearch('')}>
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>

      <View style={{ marginBottom: space.md }}>
        <Chips options={CLASS_FILTERS} value={clsFilter} onChange={setClsFilter} />
      </View>

      <SectionHeader title={`Students (${filtered.length})`} />
      {filtered.length === 0 ? (
        <EmptyState title="No students match" message="Try another search term or create a new student." />
      ) : (
        filtered.map((s) => (
          <Pressable key={s.id} onPress={() => openEditStudent(s)}>
            <Card style={{ marginBottom: space.sm }}>
              <Row justify="space-between" align="center" style={{ marginBottom: 4 }}>
                <View style={{ flex: 1 }}>
                  <Txt variant="h3">{s.full_name || s.email}</Txt>
                  <Txt variant="caption" color={colors.muted}>
                    {s.index_number ? `Index: ${s.index_number}` : 'No index'} · Class {s.class_number || '—'} · {s.email}
                  </Txt>
                </View>
                <Ionicons name="create-outline" size={18} color={colors.primary} />
              </Row>
              <Row gap={6} style={{ marginTop: 4, flexWrap: 'wrap' }}>
                <Badge tone={s.is_approved ? 'success' : 'warning'} label={s.is_approved ? 'Approved' : 'Pending'} />
                {s.student_details?.status ? <StatusBadge status={s.student_details.status} /> : <Badge label="No record" />}
                {s.student_details?.guardian_phone ? (
                  <Txt variant="caption" color={colors.muted}>Guardian: {s.student_details.guardian_phone}</Txt>
                ) : null}
              </Row>
            </Card>
          </Pressable>
        ))
      )}

      {/* Create Branch Modal */}
      <Modal visible={branchModalOpen} animationType="slide" transparent onRequestClose={() => setBranchModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Row justify="space-between" align="center" style={{ marginBottom: space.md }}>
              <Txt variant="h2">Create College Branch</Txt>
              <Pressable onPress={() => setBranchModalOpen(false)}>
                <Ionicons name="close" size={24} color={colors.muted} />
              </Pressable>
            </Row>
            <ScrollView style={{ maxHeight: 420 }}>
              <Field label="Branch Name (English) *">
                <TextInput style={styles.input} value={branchNameEn} onChangeText={setBranchNameEn} placeholder="e.g. Kandy Campus" />
              </Field>
              <Field label="Branch Name (Arabic)">
                <TextInput style={[styles.input, { textAlign: 'right' }]} value={branchNameAr} onChangeText={setBranchNameAr} placeholder="فرع كاندي" />
              </Field>
              <Field label="Short Code (2-6 chars, optional)">
                <TextInput style={styles.input} value={branchCode} onChangeText={(v) => setBranchCode(v.toUpperCase())} maxLength={6} autoCapitalize="characters" placeholder="KND" />
              </Field>
              <Field label="Branch Admin Email (optional)">
                <TextInput style={styles.input} value={branchAdminEmail} onChangeText={setBranchAdminEmail} autoCapitalize="none" keyboardType="email-address" placeholder="branch.admin@college.lk" />
              </Field>
            </ScrollView>
            <Row gap={space.sm} style={{ marginTop: space.md }}>
              <View style={{ flex: 1 }}>
                <Button title="Cancel" variant="muted" onPress={() => setBranchModalOpen(false)} disabled={creatingBranch} />
              </View>
              <View style={{ flex: 1 }}>
                <Button title={creatingBranch ? 'Creating…' : 'Create Branch'} onPress={handleCreateBranch} disabled={creatingBranch} />
              </View>
            </Row>
          </View>
        </View>
      </Modal>

      {/* Create Student Modal */}
      <Modal visible={createOpen} animationType="slide" transparent onRequestClose={() => setCreateOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Row justify="space-between" align="center" style={{ marginBottom: space.md }}>
              <Txt variant="h2">Add / Create Student</Txt>
              <Pressable onPress={() => setCreateOpen(false)}>
                <Ionicons name="close" size={24} color={colors.muted} />
              </Pressable>
            </Row>
            <ScrollView style={{ maxHeight: 460 }}>
              <Field label="Full Name *">
                <TextInput style={styles.input} value={createForm.full_name} onChangeText={(v) => setCreateForm((f) => ({ ...f, full_name: v }))} />
              </Field>
              <Field label="Email *">
                <TextInput style={styles.input} value={createForm.email} onChangeText={(v) => setCreateForm((f) => ({ ...f, email: v }))} autoCapitalize="none" keyboardType="email-address" />
              </Field>
              <Field label="Temporary Password (min 8 chars) *">
                <TextInput style={styles.input} value={createForm.password} onChangeText={(v) => setCreateForm((f) => ({ ...f, password: v }))} secureTextEntry />
              </Field>
              <Field label="Index Number">
                <TextInput style={styles.input} value={createForm.index_number} onChangeText={(v) => setCreateForm((f) => ({ ...f, index_number: v }))} placeholder="KH-2026-001" />
              </Field>
              <Field label="Class (1-7)">
                <TextInput style={styles.input} value={createForm.class_number} onChangeText={(v) => setCreateForm((f) => ({ ...f, class_number: v }))} keyboardType="number-pad" />
              </Field>
              <Field label="Admission No.">
                <TextInput style={styles.input} value={createForm.admission_no} onChangeText={(v) => setCreateForm((f) => ({ ...f, admission_no: v }))} />
              </Field>
              <Field label="Student Phone">
                <TextInput style={styles.input} value={createForm.phone} onChangeText={(v) => setCreateForm((f) => ({ ...f, phone: v }))} keyboardType="phone-pad" />
              </Field>
              {canManageBranches && branches.length > 1 && (
                <Field label="Assign to Branch">
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {branches.map((b) => (
                      <Button
                        key={b.org_id}
                        title={b.parent_org_id ? b.name_en : `${b.name_en} (Main)`}
                        small
                        variant={createForm.branch_id === b.org_id ? undefined : 'muted'}
                        onPress={() => setCreateForm((f) => ({ ...f, branch_id: b.org_id }))}
                      />
                    ))}
                  </View>
                </Field>
              )}
              <Field label="Guardian Name">
                <TextInput style={styles.input} value={createForm.guardian_name} onChangeText={(v) => setCreateForm((f) => ({ ...f, guardian_name: v }))} />
              </Field>
              <Field label="Guardian Relationship">
                <TextInput style={styles.input} value={createForm.guardian_relationship} onChangeText={(v) => setCreateForm((f) => ({ ...f, guardian_relationship: v }))} placeholder="Father / Mother / Guardian" />
              </Field>
              <Field label="Guardian Phone">
                <TextInput style={styles.input} value={createForm.guardian_phone} onChangeText={(v) => setCreateForm((f) => ({ ...f, guardian_phone: v }))} keyboardType="phone-pad" />
              </Field>
              <Field label="Guardian Email">
                <TextInput style={styles.input} value={createForm.guardian_email} onChangeText={(v) => setCreateForm((f) => ({ ...f, guardian_email: v }))} autoCapitalize="none" keyboardType="email-address" />
              </Field>
            </ScrollView>
            <Row gap={space.sm} style={{ marginTop: space.md }}>
              <View style={{ flex: 1 }}>
                <Button title="Cancel" variant="muted" onPress={() => setCreateOpen(false)} disabled={creatingStudent} />
              </View>
              <View style={{ flex: 1 }}>
                <Button title={creatingStudent ? 'Creating…' : 'Create Student'} onPress={handleCreateStudent} disabled={creatingStudent} />
              </View>
            </Row>
          </View>
        </View>
      </Modal>

      {/* Edit Student Modal */}
      <Modal visible={Boolean(editStudent && editForm)} animationType="slide" transparent onRequestClose={() => setEditStudent(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Row justify="space-between" align="center" style={{ marginBottom: space.md }}>
              <Txt variant="h2">Edit Student Record</Txt>
              <Pressable onPress={() => setEditStudent(null)}>
                <Ionicons name="close" size={24} color={colors.muted} />
              </Pressable>
            </Row>
            {editForm && (
              <ScrollView style={{ maxHeight: 460 }}>
                <Field label="Full Name *">
                  <TextInput style={styles.input} value={editForm.full_name} onChangeText={(v) => setEditForm((f) => ({ ...f, full_name: v }))} />
                </Field>
                <Field label="Index Number">
                  <TextInput style={styles.input} value={editForm.index_number} onChangeText={(v) => setEditForm((f) => ({ ...f, index_number: v }))} />
                </Field>
                <Field label="Class (1-7)">
                  <TextInput style={styles.input} value={editForm.class_number} onChangeText={(v) => setEditForm((f) => ({ ...f, class_number: v }))} keyboardType="number-pad" />
                </Field>
                <Field label="Student Phone">
                  <TextInput style={styles.input} value={editForm.phone} onChangeText={(v) => setEditForm((f) => ({ ...f, phone: v }))} keyboardType="phone-pad" />
                </Field>
                <Row justify="space-between" align="center" style={{ marginBottom: space.sm }}>
                  <Txt variant="label">Approved Account</Txt>
                  <Switch value={editForm.is_approved} onValueChange={(v) => setEditForm((f) => ({ ...f, is_approved: v }))} />
                </Row>
                {canManageBranches && branches.length > 1 && (
                  <Field label="Branch Assignment">
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {branches.map((b) => (
                        <Button
                          key={b.org_id}
                          title={b.parent_org_id ? b.name_en : `${b.name_en} (Main)`}
                          small
                          variant={editForm.branch_id === b.org_id ? undefined : 'muted'}
                          onPress={() => setEditForm((f) => ({ ...f, branch_id: b.org_id }))}
                        />
                      ))}
                    </View>
                  </Field>
                )}
                <Field label="Admission No.">
                  <TextInput style={styles.input} value={editForm.admission_no} onChangeText={(v) => setEditForm((f) => ({ ...f, admission_no: v }))} />
                </Field>
                <Field label="Admission Date (YYYY-MM-DD)">
                  <TextInput style={styles.input} value={editForm.admission_date} onChangeText={(v) => setEditForm((f) => ({ ...f, admission_date: v }))} placeholder="2026-01-15" />
                </Field>
                <Field label="Date of Birth (YYYY-MM-DD)">
                  <TextInput style={styles.input} value={editForm.date_of_birth} onChangeText={(v) => setEditForm((f) => ({ ...f, date_of_birth: v }))} placeholder="2012-05-20" />
                </Field>
                <Field label="Gender">
                  <Row gap={8}>
                    {['male', 'female'].map((g) => (
                      <Button
                        key={g}
                        title={g === 'male' ? 'Male' : 'Female'}
                        small
                        variant={editForm.gender === g ? undefined : 'muted'}
                        onPress={() => setEditForm((f) => ({ ...f, gender: g }))}
                      />
                    ))}
                  </Row>
                </Field>
                <Field label="Address">
                  <TextInput style={styles.input} value={editForm.address} onChangeText={(v) => setEditForm((f) => ({ ...f, address: v }))} />
                </Field>
                <Field label="City">
                  <TextInput style={styles.input} value={editForm.city} onChangeText={(v) => setEditForm((f) => ({ ...f, city: v }))} />
                </Field>
                <Field label="Guardian Name">
                  <TextInput style={styles.input} value={editForm.guardian_name} onChangeText={(v) => setEditForm((f) => ({ ...f, guardian_name: v }))} />
                </Field>
                <Field label="Guardian Relationship">
                  <TextInput style={styles.input} value={editForm.guardian_relationship} onChangeText={(v) => setEditForm((f) => ({ ...f, guardian_relationship: v }))} />
                </Field>
                <Field label="Guardian Phone">
                  <TextInput style={styles.input} value={editForm.guardian_phone} onChangeText={(v) => setEditForm((f) => ({ ...f, guardian_phone: v }))} keyboardType="phone-pad" />
                </Field>
                <Field label="Guardian Email">
                  <TextInput style={styles.input} value={editForm.guardian_email} onChangeText={(v) => setEditForm((f) => ({ ...f, guardian_email: v }))} autoCapitalize="none" keyboardType="email-address" />
                </Field>
                <Field label="Emergency Contact">
                  <TextInput style={styles.input} value={editForm.emergency_contact} onChangeText={(v) => setEditForm((f) => ({ ...f, emergency_contact: v }))} />
                </Field>
                <Field label="Lifecycle Status">
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {STUDENT_STATUSES.map((st) => (
                      <Button
                        key={st}
                        title={st}
                        small
                        variant={editForm.status === st ? undefined : 'muted'}
                        onPress={() => setEditForm((f) => ({ ...f, status: st }))}
                      />
                    ))}
                  </View>
                </Field>
                <Field label="Status Reason">
                  <TextInput style={styles.input} value={editForm.status_reason} onChangeText={(v) => setEditForm((f) => ({ ...f, status_reason: v }))} />
                </Field>
              </ScrollView>
            )}
            <Row gap={space.sm} style={{ marginTop: space.md }}>
              <View style={{ flex: 1 }}>
                <Button title="Cancel" variant="muted" onPress={() => setEditStudent(null)} disabled={savingEdit} />
              </View>
              <View style={{ flex: 1 }}>
                <Button title={savingEdit ? 'Saving…' : 'Save Student'} onPress={handleSaveEdit} disabled={savingEdit} />
              </View>
            </Row>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: '#fff',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.md,
    marginBottom: space.md,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 15,
    color: colors.ink,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: space.lg,
    maxHeight: '90%',
  },
  input: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: colors.ink,
  },
});
