import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { useAuth } from '../../context/AuthContext';
import { tx } from '../../lib/tx';
import { approveProfile } from '../../lib/notifyApi';
import { supabase } from '../../lib/supabaseClient';
import {
  STAFF_ROLE_OPTIONS,
  createOrgUserAccount,
  listOrgMembers,
  setStaffRoles,
  setTaskAssignmentAuth,
} from '../../lib/orgApi';
import Icon from '../Icon';

function memberRoles(m) {
  const set = new Set();
  if (m.role === 'admin' || m.role === 'super_admin') set.add('admin');
  if (m.account_type === 'tutor') set.add('tutor');
  if (m.assigned_tutor_role && m.assigned_tutor_role !== 'none') set.add(m.assigned_tutor_role);
  for (const r of m.extra_roles || []) set.add(r);
  return [...set];
}

export default function UserRolesPanel({ onMembersChanged }) {
  const { isPrincipal, isSuperAdmin } = useAuth();
  const canGrantAdmin = Boolean(isPrincipal || isSuperAdmin);

  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('all');

  // Create user form
  const [accountType, setAccountType] = useState('parent');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [createRoles, setCreateRoles] = useState([]);
  const [createCanAssignTasks, setCreateCanAssignTasks] = useState(false);
  const [createApproved, setCreateApproved] = useState(true);
  const [creating, setCreating] = useState(false);

  // Role editor modal state
  const [editingMember, setEditingMember] = useState(null);
  const [draftRoles, setDraftRoles] = useState([]);
  const [savingRoles, setSavingRoles] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const loadMembers = useCallback(async () => {
    try {
      setLoading(true);
      const list = await listOrgMembers();
      setMembers(list);
    } catch (err) {
      toast.error(err?.message || tx('فشل تحميل المستخدمين', 'Failed to load users'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMembers();
  }, [loadMembers]);

  const pendingList = useMemo(
    () => members.filter((m) => !m.is_approved),
    [members],
  );

  const staffList = useMemo(
    () =>
      members.filter((m) => {
        if (!m.is_approved) return false;
        if (filterType !== 'all' && m.account_type !== filterType) return false;
        if (!['staff', 'tutor'].includes(m.account_type) && m.role !== 'admin') return false;
        const q = search.trim().toLowerCase();
        if (!q) return true;
        return (
          (m.full_name || '').toLowerCase().includes(q) ||
          (m.email || '').toLowerCase().includes(q)
        );
      }),
    [members, filterType, search],
  );

  const toggleCreateRole = (roleVal) => {
    if (roleVal === 'admin' && !canGrantAdmin) return;
    setCreateRoles((prev) =>
      prev.includes(roleVal) ? prev.filter((r) => r !== roleVal) : [...prev, roleVal],
    );
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      const isStaffType = accountType === 'staff' || accountType === 'tutor';
      const filteredRoles = isStaffType
        ? createRoles.filter((r) => r !== 'admin' || canGrantAdmin)
        : [];
      const primaryRole = filteredRoles.find((r) => r !== 'tutor' && r !== 'admin') || 'none';
      await createOrgUserAccount({
        username,
        email,
        password,
        accountType,
        phone,
        assignedTutorRole: primaryRole,
        extraRoles: filteredRoles,
        isApproved: createApproved,
        canAssignTasks: isStaffType ? createCanAssignTasks : false,
      });
      toast.success(tx('تم إنشاء الحساب بنجاح', 'Account created successfully'));
      setUsername('');
      setEmail('');
      setPassword('');
      setPhone('');
      setCreateRoles([]);
      setCreateCanAssignTasks(false);
      await loadMembers();
      onMembersChanged?.();
    } catch (err) {
      toast.error(err?.message || tx('فشل إنشاء الحساب', 'Failed to create account'));
    } finally {
      setCreating(false);
    }
  };

  const handleVerify = async (profileId, approve) => {
    setBusyId(profileId);
    try {
      if (approve) {
        await approveProfile(profileId);
        toast.success(tx('تم التحقق من الحساب واعتماده', 'Account verified and approved'));
      } else {
        const { error } = await supabase.rpc('approve_account', {
          p_profile_id: profileId,
          p_approve: false,
        });
        if (error) throw error;
        toast.info(tx('تم تعليق الحساب', 'Account suspended'));
      }
      await loadMembers();
      onMembersChanged?.();
    } catch (err) {
      toast.error(err?.message || tx('فشل تحديث حالة الحساب', 'Failed to update account status'));
    } finally {
      setBusyId(null);
    }
  };

  const openRoleEditor = (m) => {
    setEditingMember(m);
    setDraftRoles(memberRoles(m));
  };

  const toggleDraftRole = (roleVal) => {
    if (roleVal === 'admin' && !canGrantAdmin) return;
    setDraftRoles((prev) =>
      prev.includes(roleVal) ? prev.filter((r) => r !== roleVal) : [...prev, roleVal],
    );
  };

  const handleSaveRoles = async () => {
    if (!editingMember || savingRoles) return;
    setSavingRoles(true);
    try {
      const primaryRole = draftRoles.find((r) => r !== 'tutor' && r !== 'admin') || 'none';
      const grantAdmin = canGrantAdmin ? draftRoles.includes('admin') : null;
      await setStaffRoles(editingMember.id, {
        assignedTutorRole: primaryRole,
        extraRoles: draftRoles,
        grantAdmin,
      });
      toast.success(tx('تم تحديث أدوار الموظف', 'Staff roles updated'));
      setEditingMember(null);
      await loadMembers();
      onMembersChanged?.();
    } catch (err) {
      toast.error(err?.message || tx('فشل تحديث الأدوار', 'Failed to update roles'));
    } finally {
      setSavingRoles(false);
    }
  };

  const handleToggleTaskAuth = async (m) => {
    setBusyId(m.id);
    try {
      await setTaskAssignmentAuth(m.id, !m.can_assign_tasks);
      toast.success(
        !m.can_assign_tasks
          ? tx('تم تفعيل صلاحية إسناد المهام', 'Task assignment authorized')
          : tx('تم إلغاء صلاحية إسناد المهام', 'Task assignment revoked'),
      );
      await loadMembers();
      onMembersChanged?.();
    } catch (err) {
      toast.error(err?.message || tx('فشل تحديث صلاحية المهام', 'Failed to update task authorization'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Create Parent or Staff Account */}
      <form
        onSubmit={handleCreateUser}
        className="bg-[#F8FAFC] p-5 rounded-2xl border border-[#E2E8F0] space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-serif font-bold text-[#0B3B2E] text-base">
              {tx('إنشاء حساب ولي أمر أو موظف', 'Create Parent or Staff Account')}
            </h3>
            <p className="text-xs text-[#4A5E56]">
              {tx(
                'إنشاء حساب مباشرة بالبريد الإلكتروني وكلمة المرور مع تحديد الأدوار والصلاحيات.',
                'Create an account directly with email and password, plus initial roles and permissions.',
              )}
            </p>
          </div>
          {!canGrantAdmin && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
              <Icon name="lock" className="text-[14px]" />
              {tx('دور المسؤول للمدير فقط', 'Admin role: Principal-only')}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] text-[#4A5E56] font-bold uppercase tracking-wider mb-1">
              {tx('نوع الحساب', 'Account Type')}
            </label>
            <select
              value={accountType}
              onChange={(e) => setAccountType(e.target.value)}
              className="w-full bg-white border border-[#E2E8F0] text-xs text-[#14201B] rounded-xl p-2.5 focus:outline-none"
            >
              <option value="parent">{tx('ولي أمر', 'Parent')}</option>
              <option value="staff">{tx('موظف إداري', 'Staff')}</option>
              <option value="tutor">{tx('معلم / مدرس', 'Tutor / Teacher')}</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#4A5E56] font-bold uppercase tracking-wider mb-1">
              {tx('الاسم / اسم المستخدم', 'Username / Full Name')}
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={tx('الاسم الكامل', 'Full name')}
              required
              className="w-full bg-white border border-[#E2E8F0] text-xs text-[#14201B] rounded-xl p-2.5 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#4A5E56] font-bold uppercase tracking-wider mb-1">
              {tx('البريد الإلكتروني', 'Email')}
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={tx('user@college.org', 'user@college.org')}
              required
              className="w-full bg-white border border-[#E2E8F0] text-xs text-[#14201B] rounded-xl p-2.5 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#4A5E56] font-bold uppercase tracking-wider mb-1">
              {tx('كلمة المرور', 'Password')}
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••"
              minLength={6}
              required
              className="w-full bg-white border border-[#E2E8F0] text-xs text-[#14201B] rounded-xl p-2.5 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#4A5E56] font-bold uppercase tracking-wider mb-1">
              {tx('رقم الهاتف', 'Phone')}
            </label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+94..."
              className="w-full bg-white border border-[#E2E8F0] text-xs text-[#14201B] rounded-xl p-2.5 focus:outline-none"
            />
          </div>
        </div>

        {(accountType === 'staff' || accountType === 'tutor') && (
          <div className="space-y-2 pt-1">
            <label className="block text-[11px] text-[#4A5E56] font-bold uppercase tracking-wider">
              {tx('الأدوار المتعددة للموظف', 'Assigned Staff Roles (multi-select)')}
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {STAFF_ROLE_OPTIONS.map((opt) => {
                const locked = opt.value === 'admin' && !canGrantAdmin;
                const checked = createRoles.includes(opt.value);
                return (
                  <label
                    key={opt.value}
                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border text-xs transition ${
                      locked
                        ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                        : checked
                          ? 'bg-emerald-50 border-emerald-400 text-[#0B3B2E] font-semibold cursor-pointer'
                          : 'bg-white border-[#E2E8F0] text-[#14201B] cursor-pointer hover:border-emerald-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={locked}
                      checked={checked}
                      onChange={() => toggleCreateRole(opt.value)}
                    />
                    <span className="truncate">{tx(opt.ar, opt.en)}</span>
                  </label>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-4 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-[#14201B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={createCanAssignTasks}
                  onChange={(e) => setCreateCanAssignTasks(e.target.checked)}
                />
                <span>{tx('تخويل إنشاء وإسناد المهام للآخرين', 'Authorize to create & assign tasks')}</span>
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-[#14201B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={createApproved}
                  onChange={(e) => setCreateApproved(e.target.checked)}
                />
                <span>{tx('تفعيل الحساب مباشرة بعد الإنشاء', 'Verify & approve immediately')}</span>
              </label>
            </div>
          </div>
        )}

        {accountType === 'parent' && (
          <label className="inline-flex items-center gap-2 text-xs text-[#14201B] cursor-pointer">
            <input
              type="checkbox"
              checked={createApproved}
              onChange={(e) => setCreateApproved(e.target.checked)}
            />
            <span>{tx('تفعيل الحساب مباشرة بعد الإنشاء', 'Verify & approve immediately')}</span>
          </label>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={creating}
            className="px-5 py-2 bg-[#11694A] hover:bg-[#0B3B2E] text-white text-xs font-bold rounded-xl transition disabled:opacity-50"
          >
            {creating ? tx('جاري الإنشاء…', 'Creating…') : tx('إنشاء الحساب', 'Create Account')}
          </button>
        </div>
      </form>

      {/* 2. Pending Verification Queue (All new joiners) */}
      <div className="bg-white rounded-2xl border border-[#E2E8F0] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-serif font-bold text-[#0B3B2E] text-base">
              {tx('بوابة التحقق والاعتماد للمنضمين الجدد', 'New Joiner Verification Gate')}
            </h3>
            <p className="text-xs text-[#4A5E56]">
              {tx(
                'يجب التحقق من المنضمين الجدد (أولياء الأمور، الطلاب، الموظفين) قبل استخدام التطبيق.',
                'New joiners (parents, students, staff) must be verified before they can access the app.',
              )}
            </p>
          </div>
          <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
            {pendingList.length} {tx('قيد الانتظار', 'pending')}
          </span>
        </div>

        {loading ? (
          <p className="text-xs text-[#4A5E56] py-4">{tx('جاري التحميل…', 'Loading…')}</p>
        ) : pendingList.length === 0 ? (
          <p className="text-xs text-[#4A5E56] py-3">
            {tx('لا توجد حسابات بانتظار التحقق.', 'No accounts awaiting verification.')}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-[#4A5E56] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-start py-2 pe-3">{tx('الاسم', 'Name')}</th>
                  <th className="text-start py-2 pe-3">{tx('البريد', 'Email')}</th>
                  <th className="text-start py-2 pe-3">{tx('النوع', 'Type')}</th>
                  <th className="text-start py-2 pe-3">{tx('رقم القيد / الهاتف', 'Index / Phone')}</th>
                  <th className="text-end py-2">{tx('الإجراء', 'Action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {pendingList.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 pe-3 font-semibold text-[#14201B]">{m.full_name || '—'}</td>
                    <td className="py-2.5 pe-3 text-[#4A5E56]">{m.email}</td>
                    <td className="py-2.5 pe-3">
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold uppercase text-[10px]">
                        {m.account_type}
                      </span>
                    </td>
                    <td className="py-2.5 pe-3 text-[#4A5E56]">{m.index_number || m.phone || '—'}</td>
                    <td className="py-2.5 text-end space-x-2">
                      <button
                        type="button"
                        disabled={busyId === m.id}
                        onClick={() => handleVerify(m.id, true)}
                        className="px-3 py-1 bg-[#11694A] hover:bg-[#0B3B2E] text-white font-bold rounded-lg text-[11px] transition disabled:opacity-50"
                      >
                        {tx('تحقق واعتماد', 'Verify & Approve')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 3. Multi-Role Staff & Task Assignment Authorization */}
      <div className="bg-white rounded-2xl border border-[#E2E8F0] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-serif font-bold text-[#0B3B2E] text-base">
              {tx('أدوار الموظفين المتعددة وتخويل المهام', 'Multi-Role Staff & Task Assignment Auth')}
            </h3>
            <p className="text-xs text-[#4A5E56]">
              {tx(
                'يمكن للموظف الجمع بين عدة أدوار. تعيين أو سحب دور المسؤول (Admin) حصري للمدير.',
                'Staff can hold multiple roles simultaneously. Assigning or revoking Admin is restricted to Principal.',
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="bg-[#F8FAFC] border border-[#E2E8F0] text-xs rounded-xl px-2.5 py-1.5"
            >
              <option value="all">{tx('كل الموظفين', 'All Staff')}</option>
              <option value="staff">{tx('إداري', 'Staff')}</option>
              <option value="tutor">{tx('معلم', 'Tutor')}</option>
            </select>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tx('بحث بالاسم أو البريد…', 'Search name or email…')}
              className="bg-[#F8FAFC] border border-[#E2E8F0] text-xs rounded-xl px-3 py-1.5 w-48"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-[#4A5E56] border-b border-[#E2E8F0]">
              <tr>
                <th className="text-start py-2 pe-3">{tx('الموظف', 'Staff Member')}</th>
                <th className="text-start py-2 pe-3">{tx('الأدوار النشطة', 'Assigned Roles')}</th>
                <th className="text-start py-2 pe-3">{tx('إسناد المهام', 'Assign Tasks')}</th>
                <th className="text-end py-2">{tx('تعديل', 'Manage')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {staffList.map((m) => {
                const roles = memberRoles(m);
                const isStaffAdmin = roles.includes('admin');
                return (
                  <tr key={m.id}>
                    <td className="py-2.5 pe-3">
                      <div className="font-semibold text-[#14201B]">{m.full_name || m.email}</div>
                      <div className="text-[11px] text-[#4A5E56]">{m.email}</div>
                    </td>
                    <td className="py-2.5 pe-3">
                      <div className="flex flex-wrap gap-1">
                        {roles.length === 0 ? (
                          <span className="text-[#4A5E56]">—</span>
                        ) : (
                          roles.map((r) => (
                            <span
                              key={r}
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                r === 'admin'
                                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                                  : r === 'principal'
                                    ? 'bg-emerald-900 text-white border-emerald-900'
                                    : 'bg-emerald-50 text-[#0B3B2E] border-emerald-200'
                              }`}
                            >
                              {r}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 pe-3">
                      <button
                        type="button"
                        disabled={busyId === m.id}
                        onClick={() => handleToggleTaskAuth(m)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                          m.can_assign_tasks
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {m.can_assign_tasks ? tx('مخوّل', 'Authorized') : tx('غير مخوّل', 'Not Authorized')}
                      </button>
                    </td>
                    <td className="py-2.5 text-end space-x-2">
                      <button
                        type="button"
                        onClick={() => openRoleEditor(m)}
                        className="px-3 py-1 bg-[#F8FAFC] hover:bg-emerald-50 text-[#0B3B2E] border border-[#E2E8F0] font-bold rounded-lg text-[11px] transition"
                      >
                        {isStaffAdmin && !canGrantAdmin
                          ? tx('تعديل الأدوار (Admin مقفل)', 'Edit Roles (Admin locked)')
                          : tx('تعديل الأدوار', 'Edit Roles')}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {staffList.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-4 text-center text-[#4A5E56]">
                    {tx('لا يوجد موظفون مطابقون.', 'No matching staff members.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Role Editor Modal */}
      {editingMember && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E2E8F0] max-w-xl w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="font-serif font-bold text-[#0B3B2E] text-base">
                  {tx('تعديل أدوار الموظف', 'Edit Staff Roles')}
                </h4>
                <p className="text-xs text-[#4A5E56]">
                  {editingMember.full_name} ({editingMember.email})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <Icon name="close" className="text-lg" />
              </button>
            </div>

            {!canGrantAdmin && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
                {tx(
                  'ملاحظة: فقط المدير أو المشرف العام يمكنه منح أو سحب دور المسؤول (Admin).',
                  'Note: Only the Principal or Super Admin can assign or revoke the Admin role.',
                )}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {STAFF_ROLE_OPTIONS.map((opt) => {
                const locked = opt.value === 'admin' && !canGrantAdmin;
                const checked = draftRoles.includes(opt.value);
                return (
                  <label
                    key={opt.value}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-xl border text-xs ${
                      locked
                        ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                        : checked
                          ? 'bg-emerald-50 border-emerald-400 text-[#0B3B2E] font-semibold cursor-pointer'
                          : 'bg-white border-[#E2E8F0] text-[#14201B] cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={locked}
                      checked={checked}
                      onChange={() => toggleDraftRole(opt.value)}
                    />
                    <span className="truncate">{tx(opt.ar, opt.en)}</span>
                  </label>
                );
              })}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="px-4 py-2 rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#4A5E56]"
              >
                {tx('إلغاء', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={savingRoles}
                onClick={handleSaveRoles}
                className="px-4 py-2 rounded-xl bg-[#11694A] hover:bg-[#0B3B2E] text-white text-xs font-bold disabled:opacity-50"
              >
                {savingRoles ? tx('جاري الحفظ…', 'Saving…') : tx('حفظ الأدوار', 'Save Roles')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
