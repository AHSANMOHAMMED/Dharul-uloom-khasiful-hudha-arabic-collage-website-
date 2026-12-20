import { useCallback, useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { useAuth } from '../context/AuthContext';
import { useTenant } from '../context/TenantContext';
import { setActingOrg } from '../lib/erp/governanceApi';
import {
  createCollegeBranch,
  listCollegeBranches,
  listOrganizationSettings,
  updateCollegeBranch,
  updateOrganizationSmsSettings,
} from '../lib/orgApi';
import { tx } from '../lib/tx';
import Icon from './Icon';

/**
 * Compact branch switcher bar for college admins/principals in AdminDashboard and ErpWorkspace.
 * Allows scoping to a specific branch or returning to college-wide administration.
 */
export function BranchSwitcherBar({ onSwitched, className = '' }) {
  const { user, isAdmin, isPrincipal, isSuperAdmin, refreshUser } = useAuth();
  const { tenant, refreshTenant } = useTenant();
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);

  const canSwitch = !isSuperAdmin && (isAdmin || isPrincipal);

  const load = useCallback(async () => {
    if (!canSwitch) return;
    try {
      const data = await listCollegeBranches();
      setRows(Array.isArray(data) ? data : []);
    } catch {
      setRows([]);
    }
  }, [canSwitch]);

  useEffect(() => {
    load();
    const onBranchChanged = () => load();
    window.addEventListener('dukh:branch-changed', onBranchChanged);
    return () => window.removeEventListener('dukh:branch-changed', onBranchChanged);
  }, [load, user?.actingOrgId]);

  if (!canSwitch) return null;
  const college = rows.find((r) => !r.parent_org_id);
  const branches = rows.filter((r) => Boolean(r.parent_org_id));
  if (!college || branches.length === 0) return null;

  const activeId = user?.actingOrgId || user?.homeOrgId || tenant?.id || college.org_id;
  const isBranchScoped = Boolean(user?.actingOrgId && user.actingOrgId !== college.org_id);

  const handleSelect = async (targetId) => {
    const nextOrg = targetId === college.org_id ? null : targetId;
    setBusy(true);
    try {
      await setActingOrg(nextOrg);
      await refreshUser();
      await refreshTenant();
      await load();
      toast.success(
        nextOrg
          ? tx('تم التبديل إلى نطاق الفرع', 'Switched to branch scope')
          : tx('تمت العودة إلى نطاق الكلية الرئيسية', 'Returned to main college scope'),
      );
      onSwitched?.(nextOrg);
    } catch (err) {
      toast.error(err?.message || tx('تعذر تبديل الفرع', 'Could not switch branch'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs shadow-xs ${className}`}>
      <Icon name="apartment" className="text-[16px] text-[#0B3B2E]" />
      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
        {isBranchScoped ? tx('نطاق الفرع', 'Branch scope') : tx('نطاق الكلية', 'College scope')}
      </span>
      <select
        aria-label={tx('تبديل الفرع النشط', 'Switch active branch')}
        disabled={busy}
        value={activeId}
        onChange={(e) => handleSelect(e.target.value)}
        className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-[#0B3B2E] focus:outline-none"
      >
        <option value={college.org_id}>
          {college.name_en} ({tx('الكلية الرئيسية', 'Main college')})
        </option>
        {branches.map((b) => (
          <option key={b.org_id} value={b.org_id}>
            ↳ {b.name_en} ({b.code}) {b.status !== 'active' ? `[${b.status}]` : ''}
          </option>
        ))}
      </select>
      {isBranchScoped && (
        <button
          type="button"
          disabled={busy}
          onClick={() => handleSelect(college.org_id)}
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
        >
          {tx('العودة للكلية', 'All / Main college')}
        </button>
      )}
    </div>
  );
}

/**
 * Full college branch management panel for authorized college admins/principals.
 */
export function BranchManagementSection() {
  const { user, isAdmin, isPrincipal, isSuperAdmin, refreshUser } = useAuth();
  const { refreshTenant } = useTenant();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    nameEn: '',
    nameAr: '',
    code: '',
    adminEmail: '',
    maxStudents: '',
    shortName: '',
    smsSenderId: '',
  });
  const [createdInfo, setCreatedInfo] = useState(null);
  const [editing, setEditing] = useState(null);

  const canManage = isSuperAdmin || isAdmin || isPrincipal;

  const load = useCallback(async () => {
    if (!canManage) return;
    setLoading(true);
    setLoadError('');
    try {
      const data = await listCollegeBranches();
      const list = Array.isArray(data) ? data : [];
      let settingsByOrg = {};
      try {
        settingsByOrg = await listOrganizationSettings(list.map((r) => r.org_id));
      } catch {
        settingsByOrg = {};
      }
      setRows(
        list.map((r) => ({
          ...r,
          short_name: settingsByOrg[r.org_id]?.short_name || '',
          sms_sender_id: settingsByOrg[r.org_id]?.sms_sender_id || '',
        })),
      );
    } catch (err) {
      const msg = err?.message || tx('تعذر تحميل الفروع', 'Could not load branches');
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [canManage]);

  useEffect(() => {
    load();
    const onBranchChanged = () => load();
    window.addEventListener('dukh:branch-changed', onBranchChanged);
    return () => window.removeEventListener('dukh:branch-changed', onBranchChanged);
  }, [load, user?.actingOrgId]);

  if (!canManage) return null;

  const college = rows.find((r) => !r.parent_org_id);
  const branches = rows.filter((r) => Boolean(r.parent_org_id));
  const isHomeBranch = rows.length === 1 && Boolean(rows[0]?.parent_org_id);
  const currentEffectiveOrgId = rows.find((r) => r.is_acting)?.org_id || user?.actingOrgId || user?.homeOrgId || null;

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.nameEn.trim()) {
      toast.error(tx('اسم الفرع مطلوب', 'Branch name is required'));
      return;
    }
    const cleanSender = form.smsSenderId.trim().toUpperCase();
    if (cleanSender.length > 11) {
      toast.error(tx('معرّف مرسل SMS يجب ألا يتجاوز 11 حرفًا', 'SMS sender ID must be at most 11 characters'));
      return;
    }
    setBusy(true);
    try {
      const created = await createCollegeBranch({
        nameEn: form.nameEn,
        nameAr: form.nameAr,
        code: form.code,
        adminEmail: form.adminEmail,
        maxStudents: form.maxStudents || null,
        parentId: college?.org_id || null,
      });
      const cleanShort = form.shortName.trim();
      const shouldUpdateSettings =
        Boolean(created?.org_id) && (Boolean(cleanShort) || Boolean(cleanSender) || Boolean(college?.short_name));
      if (shouldUpdateSettings) {
        try {
          await updateOrganizationSmsSettings(
            created.org_id,
            {
              shortName: cleanShort || null,
              smsSenderId: cleanSender || undefined,
            },
            {
              currentEffectiveOrgId,
              currentActingOrgId: user?.actingOrgId || null,
              isSuperAdmin,
            },
          );
        } catch (settingsErr) {
          toast.warn(
            settingsErr?.message ||
              tx('تم إنشاء الفرع، لكن تعذر حفظ إعدادات SMS للفرع', 'Branch created, but could not save branch SMS settings'),
          );
        }
      }
      setCreatedInfo(created);
      setForm({ nameEn: '', nameAr: '', code: '', adminEmail: '', maxStudents: '', shortName: '', smsSenderId: '' });
      toast.success(tx('تم إنشاء الفرع بنجاح', 'Branch created'));
      await Promise.all([load(), refreshTenant(), refreshUser()]);
      window.dispatchEvent(new CustomEvent('dukh:branch-changed'));
    } catch (err) {
      toast.error(err?.message || tx('تعذر إنشاء الفرع', 'Could not create branch'));
    } finally {
      setBusy(false);
    }
  };

  const handleSwitch = async (targetOrgId) => {
    const nextOrg = college && targetOrgId === college.org_id ? null : targetOrgId;
    setBusy(true);
    try {
      await setActingOrg(nextOrg);
      await refreshUser();
      await refreshTenant();
      await load();
      toast.success(tx('تم تحديث نطاق العمل', 'Workspace scope updated'));
    } catch (err) {
      toast.error(err?.message || tx('تعذر تبديل الفرع', 'Could not switch branch'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editing) return;
    const cleanSender = String(editing.sms_sender_id || '').trim().toUpperCase();
    if (cleanSender.length > 11) {
      toast.error(tx('معرّف مرسل SMS يجب ألا يتجاوز 11 حرفًا', 'SMS sender ID must be at most 11 characters'));
      return;
    }
    setBusy(true);
    try {
      const isEditingBranch = Boolean(editing.parent_org_id);
      if (isEditingBranch && !isHomeBranch) {
        await updateCollegeBranch(editing.org_id, {
          nameEn: editing.name_en,
          nameAr: editing.name_ar,
          status: editing.status,
          maxStudents: editing.max_students ? Number(editing.max_students) : null,
        });
      }
      const smsChanged =
        String(editing.short_name || '').trim() !== String(editing.orig_short_name || '').trim() ||
        cleanSender !== String(editing.orig_sms_sender_id || '').trim().toUpperCase();
      if (smsChanged) {
        await updateOrganizationSmsSettings(
          editing.org_id,
          {
            shortName: editing.short_name,
            smsSenderId: cleanSender,
          },
          {
            currentEffectiveOrgId,
            currentActingOrgId: user?.actingOrgId || null,
            isSuperAdmin,
          },
        );
      }
      setEditing(null);
      toast.success(tx('تم تحديث بيانات الفرع', 'Branch updated'));
      await load();
      await refreshTenant();
    } catch (err) {
      toast.error(err?.message || tx('تعذر تحديث الفرع', 'Could not update branch'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-[#FBF8F0] p-5 rounded-2xl border border-[#E8E1D0] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-serif font-bold text-[#0B3B2E] text-base">
            {tx('إدارة فروع الكلية', 'College Branches & Scope')}
          </h3>
          <p className="text-xs text-[#4A5E56]">
            {isHomeBranch
              ? tx('حسابك مخصص لهذا الفرع فقط.', 'Your account is scoped to this branch.')
              : tx('أنشئ فروع الكلية وأدرها أو بدّل نطاق العمل إلى فرع محدد.', 'Create and manage branches under your college, or switch your active workspace scope to a branch.')}
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading || busy}
          className="px-3 py-1.5 rounded-lg border border-[#E8E1D0] bg-white text-xs font-semibold text-[#0B3B2E]"
        >
          {tx('تحديث', 'Refresh')}
        </button>
      </div>

      {createdInfo && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900 space-y-1">
          <div className="font-bold">
            {tx('تم إنشاء الفرع:', 'Branch created:')} {createdInfo.name_en} ({createdInfo.code})
          </div>
          {createdInfo.admin_invite_token && (
            <div className="font-mono break-all text-emerald-800">
              {tx('رمز دعوة مسؤول الفرع:', 'Branch admin invite token:')} {createdInfo.admin_invite_token}
            </div>
          )}
        </div>
      )}

      {loadError && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 flex items-center justify-between gap-2">
          <span>{loadError}</span>
          <button type="button" onClick={load} className="px-2.5 py-1 rounded-lg bg-white border border-red-200 font-semibold">
            {tx('إعادة المحاولة', 'Retry')}
          </button>
        </div>
      )}

      {loading ? (
        <p className="text-xs text-[#4A5E56]">{tx('جاري التحميل…', 'Loading branches…')}</p>
      ) : (
        <div className="space-y-2">
          {rows.map((row) => {
            const isBranch = Boolean(row.parent_org_id);
            const active = Boolean(row.is_acting);
            return (
              <div
                key={row.org_id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 bg-white ${
                  active ? 'border-emerald-600 ring-1 ring-emerald-200' : 'border-[#E8E1D0]'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm text-[#0B3B2E]">
                      {isBranch ? `↳ ${row.name_en}` : row.name_en}
                    </span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                      {row.code}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      row.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                    }`}>
                      {row.status}
                    </span>
                    {active && (
                      <span className="rounded-full bg-[#0B3B2E] px-2 py-0.5 text-[10px] font-bold text-white">
                        {tx('النطاق النشط', 'Active scope')}
                      </span>
                    )}
                    {row.short_name && (
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                        {tx('اسم العرض:', 'Display:')} {row.short_name}
                      </span>
                    )}
                    {row.sms_sender_id && (
                      <span className="rounded bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-800">
                        {tx('مرسل SMS:', 'SMS:')} {row.sms_sender_id}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#4A5E56] mt-0.5">
                    {row.slug} · {Number(row.students || 0)} {tx('طالب', 'students')} · {Number(row.employees || 0)} {tx('موظف', 'staff')}
                    {row.max_students ? ` · ${tx('الحد:', 'cap:')} ${row.max_students}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {!isHomeBranch && !active && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSwitch(row.org_id)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#11694A] text-white text-xs font-semibold hover:bg-[#0B3B2E] disabled:opacity-50"
                    >
                      {isBranch ? tx('تبديل للفرع', 'Switch to branch') : tx('نطاق الكلية الرئيسية', 'Main college scope')}
                    </button>
                  )}
                  {((isBranch && !isHomeBranch) || isAdmin || isSuperAdmin) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setEditing({
                          ...row,
                          max_students: row.max_students ?? '',
                          short_name: row.short_name || '',
                          sms_sender_id: row.sms_sender_id || '',
                          orig_short_name: row.short_name || '',
                          orig_sms_sender_id: row.sms_sender_id || '',
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-[#E8E1D0] bg-white text-xs font-semibold text-[#0B3B2E]"
                    >
                      {isBranch ? tx('تعديل', 'Edit') : tx('تعديل الاسم / SMS', 'Edit SMS / Name')}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <form onSubmit={handleSaveEdit} className="rounded-xl border border-emerald-200 bg-white p-4 space-y-3">
          <div className="text-xs font-bold text-[#0B3B2E]">
            {editing.parent_org_id ? tx('تعديل الفرع:', 'Edit branch:') : tx('تعديل إعدادات الكلية:', 'Edit college SMS & display name:')} {editing.code}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {editing.parent_org_id && !isHomeBranch && (
              <>
                <input
                  className="border border-[#E8E1D0] rounded-lg p-2 text-xs"
                  value={editing.name_en}
                  onChange={(e) => setEditing((p) => ({ ...p, name_en: e.target.value }))}
                  placeholder={tx('الاسم (إنجليزي)', 'Branch name (EN)')}
                  required
                />
                <input
                  className="border border-[#E8E1D0] rounded-lg p-2 text-xs"
                  dir="rtl"
                  value={editing.name_ar || ''}
                  onChange={(e) => setEditing((p) => ({ ...p, name_ar: e.target.value }))}
                  placeholder={tx('الاسم (عربي)', 'Branch name (AR)')}
                />
                <select
                  className="border border-[#E8E1D0] rounded-lg p-2 text-xs"
                  value={editing.status}
                  onChange={(e) => setEditing((p) => ({ ...p, status: e.target.value }))}
                >
                  <option value="active">{tx('نشط', 'Active')}</option>
                  <option value="trial">{tx('تجريبي', 'Trial')}</option>
                  <option value="suspended">{tx('موقوف', 'Suspended')}</option>
                  <option value="archived">{tx('مؤرشف', 'Archived')}</option>
                </select>
                <input
                  type="number"
                  min="1"
                  className="border border-[#E8E1D0] rounded-lg p-2 text-xs"
                  value={editing.max_students}
                  onChange={(e) => setEditing((p) => ({ ...p, max_students: e.target.value }))}
                  placeholder={tx('الحد الأقصى للطلاب', 'Max students')}
                />
              </>
            )}
            <label className="text-[11px] text-[#4A5E56] space-y-1">
              <span>{tx('الاسم المختصر للرسائل والإيصالات', 'Short / SMS Display Name')}</span>
              <input
                className="w-full border border-[#E8E1D0] rounded-lg p-2 text-xs text-[#0B3B2E]"
                value={editing.short_name || ''}
                onChange={(e) => setEditing((p) => ({ ...p, short_name: e.target.value }))}
                placeholder={tx('مثال: فرع البنات', 'e.g. KH Ladies')}
              />
            </label>
            <label className="text-[11px] text-[#4A5E56] space-y-1">
              <span>{tx('معرّف مرسل SMS (قناع، حد 11 حرفًا)', 'SMS Sender ID / Mask (max 11 chars)')}</span>
              <input
                className="w-full border border-[#E8E1D0] rounded-lg p-2 text-xs font-mono uppercase text-[#0B3B2E]"
                maxLength={11}
                value={editing.sms_sender_id || ''}
                onChange={(e) => setEditing((p) => ({ ...p, sms_sender_id: e.target.value.toUpperCase() }))}
                placeholder={tx('مثال: KHLADIES', 'e.g. KHLADIES')}
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditing(null)} className="px-3 py-1.5 rounded-lg border text-xs">
              {tx('إلغاء', 'Cancel')}
            </button>
            <button type="submit" disabled={busy} className="px-3 py-1.5 rounded-lg bg-[#11694A] text-white text-xs font-bold">
              {tx('حفظ التغييرات', 'Save changes')}
            </button>
          </div>
        </form>
      )}

      {!isHomeBranch && (
        <form onSubmit={handleCreate} className="border-t border-[#E8E1D0] pt-4 space-y-2.5">
          <div className="text-xs font-bold uppercase tracking-wider text-[#0B3B2E]">
            {tx('إنشاء فرع جديد', 'Create New Branch')} ({branches.length})
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            <input
              className="bg-white border border-[#E8E1D0] rounded-xl p-2 text-xs"
              value={form.nameEn}
              onChange={(e) => setForm((f) => ({ ...f, nameEn: e.target.value }))}
              placeholder={tx('اسم الفرع (إنجليزي) *', 'Branch Name (EN) *')}
              required
            />
            <input
              className="bg-white border border-[#E8E1D0] rounded-xl p-2 text-xs"
              dir="rtl"
              value={form.nameAr}
              onChange={(e) => setForm((f) => ({ ...f, nameAr: e.target.value }))}
              placeholder={tx('اسم الفرع (عربي)', 'Branch Name (AR)')}
            />
            <input
              className="bg-white border border-[#E8E1D0] rounded-xl p-2 text-xs uppercase font-mono"
              maxLength={6}
              value={form.code}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
              placeholder={tx('الرمز (اختياري، 2-6 أحرف)', 'Code (optional, 2-6 chars)')}
            />
            <input
              type="email"
              className="bg-white border border-[#E8E1D0] rounded-xl p-2 text-xs"
              value={form.adminEmail}
              onChange={(e) => setForm((f) => ({ ...f, adminEmail: e.target.value }))}
              placeholder={tx('بريد مسؤول الفرع (اختياري)', 'Branch Admin Email (optional)')}
            />
            <input
              type="number"
              min="1"
              className="bg-white border border-[#E8E1D0] rounded-xl p-2 text-xs"
              value={form.maxStudents}
              onChange={(e) => setForm((f) => ({ ...f, maxStudents: e.target.value }))}
              placeholder={tx('الحد الأقصى للطلاب (اختياري)', 'Max students (optional)')}
            />
            <input
              className="bg-white border border-[#E8E1D0] rounded-xl p-2 text-xs"
              value={form.shortName}
              onChange={(e) => setForm((f) => ({ ...f, shortName: e.target.value }))}
              placeholder={tx('الاسم المختصر للرسائل (اختياري)', 'Short / SMS Display Name (optional)')}
            />
            <input
              className="bg-white border border-[#E8E1D0] rounded-xl p-2 text-xs uppercase font-mono"
              maxLength={11}
              value={form.smsSenderId}
              onChange={(e) => setForm((f) => ({ ...f, smsSenderId: e.target.value.toUpperCase() }))}
              placeholder={tx('معرّف مرسل SMS (حد 11 حرفًا)', 'SMS Sender ID / Mask (max 11 chars)')}
            />
            <button
              type="submit"
              disabled={busy || !form.nameEn.trim()}
              className="rounded-xl bg-[#11694A] hover:bg-[#0B3B2E] text-white font-bold text-xs px-4 py-2 disabled:opacity-50"
            >
              {busy ? tx('جاري الإنشاء…', 'Creating…') : tx('إنشاء الفرع', 'Create Branch')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
