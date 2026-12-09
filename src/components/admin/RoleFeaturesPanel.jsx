import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { useAuth } from '../../context/AuthContext';
import { useFeatures } from '../../context/FeatureFlagsContext';
import { useTenant } from '../../context/TenantContext';
import { FEATURE_META } from '../../lib/platformApi';
import {
  ROLE_TEMPLATE_KEYS,
  adminClearRoleFeature,
  adminListRoleFeatures,
  adminSetRoleFeature,
} from '../../lib/platformControlApi';
import { tx } from '../../lib/tx';
import Icon from '../Icon';

const ROLE_LABELS = {
  student: ['Student', 'طالب'],
  parent: ['Parent / Guardian', 'ولي الأمر'],
  tutor: ['Tutor / Teacher', 'معلم'],
  staff: ['Staff (general)', 'موظف'],
  librarian: ['Librarian', 'أمين المكتبة'],
  principal: ['Principal', 'المدير'],
  vice_principal: ['Vice Principal', 'نائب المدير'],
  treasurer: ['Treasurer', 'أمين الصندوق'],
  accountant: ['Accountant', 'محاسب'],
  hr_manager: ['HR Manager', 'مدير الموارد البشرية'],
  admissions_officer: ['Admissions Officer', 'مسؤول القبول'],
  warden: ['Hostel Warden', 'مشرف السكن'],
  counselor: ['Counselor', 'مرشد'],
  exam_officer: ['Exam Officer', 'مسؤول الاختبارات'],
  it_officer: ['IT Officer', 'مسؤول التقنية'],
  store_manager: ['Store Manager', 'أمين المخزن'],
  admin: ['College Admin', 'إدارة الكلية'],
};

const GROUPS = [
  { id: 'public', label: ['Public & Library', 'الموقع والمكتبة'] },
  { id: 'access', label: ['Portals & Workspace', 'البوابات ومساحة العمل'] },
  { id: 'finance', label: ['Payments', 'المدفوعات'] },
  { id: 'erp', label: ['Campus ERP Modules', 'وحدات نظام الإدارة'] },
];

export default function RoleFeaturesPanel() {
  const { user } = useAuth();
  const { refreshFeatures } = useFeatures();
  const { tenant } = useTenant();

  const [roleKey, setRoleKey] = useState('student');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState('');
  const [search, setSearch] = useState('');

  const orgId = tenant?.id || user?.orgId || null;
  const orgDisabledFeatures = useMemo(() => {
    const f = tenant?.settings?.features;
    if (!f || typeof f !== 'object') return new Set();
    return new Set(Object.entries(f).filter(([, v]) => v === false).map(([k]) => k));
  }, [tenant]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await adminListRoleFeatures(roleKey, orgId);
      setRows(data || []);
    } catch (err) {
      toast.error(err.message || tx('تعذر تحميل صلاحيات الدور', 'Failed to load role features'));
    } finally {
      setLoading(false);
    }
  }, [roleKey, orgId]);

  useEffect(() => {
    load();
  }, [load]);

  const rowMap = useMemo(() => {
    const map = new Map();
    for (const r of rows) map.set(r.feature_key, r);
    return map;
  }, [rows]);

  const filteredMeta = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return FEATURE_META;
    return FEATURE_META.filter(
      (f) =>
        f.key.toLowerCase().includes(q) ||
        f.label[0].toLowerCase().includes(q) ||
        (f.label[1] || '').includes(q),
    );
  }, [search]);

  const handleToggle = async (featureKey, nextEnabled) => {
    setBusyKey(featureKey);
    try {
      await adminSetRoleFeature(roleKey, featureKey, nextEnabled, orgId);
      await load();
      await refreshFeatures();
      toast.success(tx('تم تحديث الصلاحية', 'Role feature updated'));
    } catch (err) {
      toast.error(err.message || tx('تعذر تحديث الصلاحية', 'Failed to update role feature'));
    } finally {
      setBusyKey('');
    }
  };

  const handleReset = async (featureKey) => {
    setBusyKey(featureKey);
    try {
      await adminClearRoleFeature(roleKey, featureKey, orgId);
      await load();
      await refreshFeatures();
      toast.info(tx('تمت استعادة الإعداد الافتراضي', 'Reset to inherited default'));
    } catch (err) {
      toast.error(err.message || tx('تعذر إعادة الضبط', 'Failed to reset feature'));
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#E2E8F0]">
        <div>
          <h2 className="text-lg font-serif font-bold text-[#0B3B2E]">
            {tx('صلاحيات الميزات حسب الدور', 'Role-Based Feature Toggles')}
          </h2>
          <p className="text-xs text-[#4A5E56] mt-0.5">
            {tx(
              'تحكم في الميزات والوحدات الظاهرة لكل دور داخل كليتك. تسري التغييرات فوراً على قوائم التنقل والبوابات.',
              'Enable or disable modules and portal features per user role for your college. Changes apply immediately to role navigation and portals.',
            )}
          </p>
        </div>
        {tenant?.name_en && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E1D0] bg-[#FBF8F0] px-3 py-1 text-xs font-semibold text-[#0B3B2E]">
            <Icon name="apartment" className="text-[15px]" />
            {tx(tenant.name_ar || tenant.name_en, tenant.name_en)}
          </span>
        )}
      </div>

      {/* Role selector + search */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between bg-[#F8FAFC] p-4 rounded-2xl border border-[#E2E8F0]">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <label htmlFor="admin-role-feature-select" className="text-xs font-bold text-[#4A5E56] shrink-0">
            {tx('الدور المستهدف:', 'Target Role:')}
          </label>
          <select
            id="admin-role-feature-select"
            value={roleKey}
            onChange={(e) => setRoleKey(e.target.value)}
            className="flex-1 max-w-xs rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0B3B2E] focus:outline-none focus:ring-2 focus:ring-[#11694A]/20"
          >
            {ROLE_TEMPLATE_KEYS.map((k) => {
              const pair = ROLE_LABELS[k];
              const label = pair ? tx(pair[1], pair[0]) : k;
              return (
                <option key={k} value={k}>
                  {label} ({k})
                </option>
              );
            })}
          </select>
        </div>
        <div className="relative flex-1 max-w-xs">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tx('ابحث عن ميزة…', 'Filter features…')}
            className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#14201B] focus:outline-none focus:ring-2 focus:ring-[#11694A]/20"
          />
        </div>
      </div>

      {loading ? (
        <div className="py-12 text-center text-xs text-[#4A5E56]">
          {tx('جاري تحميل الميزات…', 'Loading role feature matrix…')}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {GROUPS.map((group) => {
            const items = filteredMeta.filter((f) => f.group === group.id);
            if (!items.length) return null;
            return (
              <div key={group.id} className="rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden shadow-xs">
                <div className="border-b border-[#E2E8F0] bg-[#FBF8F0] px-4 py-2.5 font-serif text-sm font-bold text-[#0B3B2E]">
                  {tx(group.label[1], group.label[0])}
                </div>
                <ul className="divide-y divide-[#F1F5F9]">
                  {items.map((f) => {
                    const row = rowMap.get(f.key);
                    const lockedByTenant = orgDisabledFeatures.has(f.key);
                    const isOverride = Boolean(row?.is_override);
                    const checked = lockedByTenant ? false : row ? Boolean(row.enabled) : true;
                    const busy = busyKey === f.key;

                    return (
                      <li key={f.key} className="flex items-center justify-between gap-3 px-4 py-2.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-xs font-semibold text-[#14201B]">
                              {tx(f.label[1] || f.label[0], f.label[0])}
                            </p>
                            {lockedByTenant ? (
                              <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                {tx('معطّل على مستوى الكلية', 'Disabled at college tier')}
                              </span>
                            ) : isOverride ? (
                              <span className="rounded-full bg-[#E3F1EA] px-2 py-0.5 text-[10px] font-semibold text-[#0B3B2E]">
                                {tx('مخصص للكلية', 'College override')}
                              </span>
                            ) : null}
                          </div>
                          <p className="text-[10px] font-mono text-[#64748B] truncate">{f.key}</p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {isOverride && !lockedByTenant && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleReset(f.key)}
                              className="rounded-lg border border-[#E2E8F0] px-2 py-1 text-[10px] font-semibold text-[#4A5E56] hover:bg-slate-50 disabled:opacity-50"
                            >
                              {tx('استعادة', 'Reset')}
                            </button>
                          )}
                          <button
                            type="button"
                            role="switch"
                            aria-checked={checked}
                            aria-label={`${f.label[0]}: ${checked ? 'Enabled' : 'Disabled'}`}
                            disabled={busy || lockedByTenant}
                            onClick={() => handleToggle(f.key, !checked)}
                            dir="ltr"
                            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition ${
                              checked ? 'border-[#11694A] bg-[#11694A]' : 'border-slate-300 bg-slate-200'
                            } ${busy || lockedByTenant ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                          >
                            <span
                              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                                checked ? 'translate-x-5' : 'translate-x-1'
                              }`}
                            />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
