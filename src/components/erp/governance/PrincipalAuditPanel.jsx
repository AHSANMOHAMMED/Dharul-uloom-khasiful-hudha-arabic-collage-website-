import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { listPrincipalAuditLogs } from '../../../lib/orgApi';
import { downloadCsv } from '../../../lib/erp/rpc';
import { profilesMap } from '../../../lib/erp/financeApi';
import { tx } from '../../../lib/tx';
import Icon from '../../Icon';

const PAGE = 25;

const CATEGORIES = [
  { id: 'all', en: 'All events', ar: 'جميع الأحداث' },
  { id: 'users', en: 'User creation & verification', ar: 'إنشاء والتحقق من المستخدمين' },
  { id: 'roles', en: 'Role & Admin grants', ar: 'تعيين الأدوار والمسؤول' },
  { id: 'tasks', en: 'Task auth changes', ar: 'تخويل إسناد المهام' },
  { id: 'fees', en: 'Fee edits & payments', ar: 'تعديلات الرسوم والمدفوعات' },
];

const FEE_TABLES = new Set(['student_fees', 'fee_payments', 'fee_structures', 'student_fee_concessions', 'payment_transactions']);

function classifyLog(log) {
  const fields = log.changed_fields || [];
  if (log.table_name === 'profiles') {
    if (fields.includes('can_assign_tasks')) return 'Task Auth';
    if (fields.some((f) => ['role', 'assigned_tutor_role', 'extra_roles'].includes(f))) return 'Role Grant';
    if (fields.includes('is_approved')) return 'Verification';
    if (log.action === 'INSERT') return 'User Created';
    return 'Profile';
  }
  if (FEE_TABLES.has(log.table_name)) return 'Fee Audit';
  return log.table_name;
}

const showVal = (v) => (v === null || v === undefined ? '∅' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export default function PrincipalAuditPanel() {
  const [category, setCategory] = useState('all');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [people, setPeople] = useState({});
  const [expanded, setExpanded] = useState({});
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const tableFilter =
        category === 'users' || category === 'roles' || category === 'tasks'
          ? 'profiles'
          : '';
      const res = await listPrincipalAuditLogs({
        table: tableFilter,
        action,
        from,
        to,
        limit: PAGE,
        offset: page * PAGE,
      });
      setRows(res.rows);
      setHasMore(res.hasMore);
      const map = await profilesMap(res.rows.map((r) => r.actor_id).filter(Boolean));
      setPeople(map || {});
    } catch (err) {
      toast.error(err?.message || tx('فشل تحميل سجل التدقيق', 'Failed to load audit log'));
    } finally {
      setLoading(false);
    }
  }, [category, action, from, to, page]);

  useEffect(() => {
    load();
  }, [load]);

  const filteredRows = useMemo(() => {
    if (category === 'all') return rows;
    if (category === 'fees') return rows.filter((r) => FEE_TABLES.has(r.table_name));
    if (category === 'tasks') {
      return rows.filter(
        (r) => r.table_name === 'profiles' && ((r.changed_fields || []).includes('can_assign_tasks') || r.new_data?.can_assign_tasks !== undefined),
      );
    }
    if (category === 'roles') {
      return rows.filter(
        (r) =>
          r.table_name === 'profiles' &&
          ((r.changed_fields || []).some((f) => ['role', 'assigned_tutor_role', 'extra_roles'].includes(f)) ||
            r.new_data?.source === 'set_staff_roles'),
      );
    }
    if (category === 'users') {
      return rows.filter(
        (r) =>
          r.table_name === 'profiles' &&
          (r.action === 'INSERT' || (r.changed_fields || []).includes('is_approved') || r.new_data?.source === 'admin_create_user'),
      );
    }
    return rows;
  }, [rows, category]);

  const handleExport = () => {
    if (!filteredRows.length) return;
    downloadCsv(
      `principal-audit-${new Date().toISOString().slice(0, 10)}.csv`,
      filteredRows.map((log) => ({
        created_at: log.created_at,
        category: classifyLog(log),
        table_name: log.table_name,
        record_id: log.record_id,
        action: log.action,
        actor: people[log.actor_id]?.full_name || log.actor_id || 'System',
        actor_role: log.actor_role,
        changed_fields: (log.changed_fields || []).join('; '),
      })),
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-serif font-bold text-[#0B3B2E] text-lg">
            {tx('سجل التدقيق للمدير', 'Principal Governance & Audit Log')}
          </h3>
          <p className="text-xs text-[#4A5E56]">
            {tx(
              'تتبع كامل لإنشاء الحسابات، التحقق، منح الأدوار، تخويل المهام، وتعديلات الرسوم.',
              'Full audit trail of user creation, verification, role/admin grants, task auth changes, and fee edits.',
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!filteredRows.length}
            onClick={handleExport}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0B3B2E] disabled:opacity-50"
          >
            <Icon name="download" className="text-[15px]" />
            {tx('تصدير CSV', 'Export CSV')}
          </button>
          <button
            type="button"
            onClick={load}
            className="px-3 py-1.5 rounded-xl bg-[#11694A] text-white text-xs font-bold"
          >
            {tx('تحديث', 'Refresh')}
          </button>
        </div>
      </div>

      {/* Category chips */}
      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => {
              setCategory(c.id);
              setPage(0);
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
              category === c.id
                ? 'bg-[#0B3B2E] text-white border-[#0B3B2E]'
                : 'bg-[#F8FAFC] text-[#4A5E56] border-[#E2E8F0] hover:text-[#0B3B2E]'
            }`}
          >
            {tx(c.ar, c.en)}
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#F8FAFC] p-3 rounded-xl border border-[#E2E8F0]">
        <div>
          <label className="block text-[10px] font-bold uppercase text-[#4A5E56] mb-1">
            {tx('الإجراء', 'Action')}
          </label>
          <select
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(0);
            }}
            className="w-full bg-white border border-[#E2E8F0] rounded-lg px-2.5 py-1.5 text-xs"
          >
            <option value="">{tx('الكل', 'All')}</option>
            <option value="INSERT">{tx('إضافة (INSERT)', 'INSERT')}</option>
            <option value="UPDATE">{tx('تعديل (UPDATE)', 'UPDATE')}</option>
            <option value="DELETE">{tx('حذف (DELETE)', 'DELETE')}</option>
          </select>
        </div>
        <div>
          <label className="block text-[10px] font-bold uppercase text-[#4A5E56] mb-1">
            {tx('من تاريخ', 'From')}
          </label>
          <input
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(0);
            }}
            className="w-full bg-white border border-[#E2E8F0] rounded-lg px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-[10px] font-bold uppercase text-[#4A5E56] mb-1">
            {tx('إلى تاريخ', 'To')}
          </label>
          <input
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(0);
            }}
            className="w-full bg-white border border-[#E2E8F0] rounded-lg px-2.5 py-1.5 text-xs"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-[#E2E8F0] overflow-x-auto">
        {loading ? (
          <p className="p-6 text-xs text-[#4A5E56]">{tx('جاري التحميل…', 'Loading…')}</p>
        ) : filteredRows.length === 0 ? (
          <p className="p-6 text-xs text-[#4A5E56]">{tx('لا توجد سجلات مطابقة.', 'No matching audit entries.')}</p>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-[#F8FAFC] text-[#4A5E56] border-b border-[#E2E8F0]">
              <tr>
                <th className="text-start py-2.5 px-3">{tx('الوقت', 'Timestamp')}</th>
                <th className="text-start py-2.5 px-3">{tx('الفئة', 'Category')}</th>
                <th className="text-start py-2.5 px-3">{tx('الإجراء', 'Action')}</th>
                <th className="text-start py-2.5 px-3">{tx('المنفذ', 'Actor')}</th>
                <th className="text-start py-2.5 px-3">{tx('الحقول المتغيرة', 'Changed Fields')}</th>
                <th className="text-end py-2.5 px-3">{tx('التفاصيل', 'Details')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {filteredRows.map((log) => {
                const isOpen = Boolean(expanded[log.id]);
                const actorName = people[log.actor_id]?.full_name || log.actor_id || tx('النظام', 'System');
                return (
                  <Fragment key={log.id}>
                    <tr className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 whitespace-nowrap text-[#4A5E56]">
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#0B3B2E] font-semibold text-[10px]">
                          {classifyLog(log)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-[11px]">{log.action}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-[#14201B]">{actorName}</div>
                        <div className="text-[10px] text-[#4A5E56]">{log.actor_role || '—'}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#4A5E56]">
                        {(log.changed_fields || []).join(', ') || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-end">
                        <button
                          type="button"
                          onClick={() => setExpanded((e) => ({ ...e, [log.id]: !isOpen }))}
                          className="text-[#11694A] font-semibold hover:underline"
                        >
                          {isOpen ? tx('إخفاء', 'Hide') : tx('عرض', 'Inspect')}
                        </button>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-slate-50">
                        <td colSpan={6} className="p-3">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] font-mono">
                            <div className="bg-white p-2.5 rounded-lg border border-red-200">
                              <div className="font-bold text-red-700 mb-1">{tx('قبل', 'Before')}</div>
                              <pre className="whitespace-pre-wrap break-all text-slate-700">
                                {showVal(log.old_data)}
                              </pre>
                            </div>
                            <div className="bg-white p-2.5 rounded-lg border border-emerald-200">
                              <div className="font-bold text-emerald-700 mb-1">{tx('بعد', 'After')}</div>
                              <pre className="whitespace-pre-wrap break-all text-slate-700">
                                {showVal(log.new_data)}
                              </pre>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between text-xs text-[#4A5E56]">
        <span>
          {tx('صفحة', 'Page')} {page + 1}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="px-3 py-1 rounded-lg border border-[#E2E8F0] disabled:opacity-40"
          >
            {tx('السابق', 'Previous')}
          </button>
          <button
            type="button"
            disabled={!hasMore}
            onClick={() => setPage((p) => p + 1)}
            className="px-3 py-1 rounded-lg border border-[#E2E8F0] disabled:opacity-40"
          >
            {tx('التالي', 'Next')}
          </button>
        </div>
      </div>
    </div>
  );
}
