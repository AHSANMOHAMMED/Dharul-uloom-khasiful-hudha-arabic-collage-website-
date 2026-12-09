import { useState } from 'react';
import { toast } from 'react-toastify';
import { AsyncView, Badge, Button, Card, EmptyState, Input, Stat, Table, useAsync, useLang } from '../ui';
import { useAuth } from '../../../context/AuthContext';
import { formatDate, formatMoney } from '../../../lib/erp/rpc';
import { num, runAction } from '../../../lib/erp/financeApi';
import { getStudentFeeLedger, updateStudentFeeInline } from '../../../lib/paymentsApi';
import { monthLabel } from '../../../lib/receiptPrint';
import { exportXlsx } from '../../../lib/spreadsheet';

function feeStatusBadge(row, t) {
  const bal = num(row.balance);
  const paid = num(row.paid_amount);
  if (row.status === 'completed' || (num(row.total_due) > 0 && bal <= 0)) {
    return <Badge tone="green">{t('Paid', 'مدفوع')}</Badge>;
  }
  if (row.status === 'partial' || paid > 0) {
    return <Badge tone="amber">{t('Partial', 'جزئي')}</Badge>;
  }
  return <Badge tone="red">{t('Unpaid', 'غير مدفوع')}</Badge>;
}

function formatDateTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function StudentFeeLedger({ studentId, studentName = '', onChanged }) {
  const { t, ar } = useLang();
  const { isFeeStaff, isFinanceStaff } = useAuth();
  const canEdit = Boolean(isFeeStaff ?? isFinanceStaff);
  const [state, reload] = useAsync(
    () => (studentId ? getStudentFeeLedger(studentId) : Promise.resolve(null)),
    [studentId],
  );
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState({ total_due: '', due_date: '', notes: '', reason: '' });
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  const startEdit = (row) => {
    setEditingId(row.id);
    setDraft({
      total_due: String(num(row.total_due).toFixed(2)),
      due_date: row.due_date || '',
      notes: row.notes || '',
      reason: '',
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraft({ total_due: '', due_date: '', notes: '', reason: '' });
  };

  const saveEdit = async (row) => {
    const nextTotal = num(draft.total_due);
    if (nextTotal < num(row.paid_amount)) {
      toast.error(t('Total due cannot be less than already paid.', 'لا يمكن أن يكون الإجمالي أقل من المدفوع.'));
      return;
    }
    setSaving(true);
    const res = await runAction(
      () =>
        updateStudentFeeInline({
          feeId: row.id,
          totalDue: nextTotal,
          dueDate: draft.due_date || null,
          notes: draft.notes,
          reason: draft.reason || t('Inline ledger update', 'تحديث مباشر في سجل الرسوم'),
        }),
      t('Fee row updated', 'تم تحديث سطر الرسوم'),
    );
    setSaving(false);
    if (res) {
      setEditingId(null);
      await reload();
      onChanged?.();
    }
  };

  const handleExportXlsx = async (ledger) => {
    if (!ledger) return;
    setExporting(true);
    try {
      const st = ledger.student || {};
      const safeName = String(st.index_number || st.full_name || studentName || 'student')
        .replace(/[^a-zA-Z0-9_-]+/g, '_');
      await exportXlsx({
        filename: `fee-ledger-${safeName}.xlsx`,
        rtl: ar,
        sheets: [
          {
            name: 'Monthly Fee Ledger',
            title: `${st.full_name || studentName || 'Student'} (${st.index_number || 'No Index'})`,
            subtitle: `Class: ${st.class_number || '—'} | Total Arrears: ${formatMoney(ledger.summary?.total_arrears)}`,
            columns: [
              { key: 'month_label', label: 'Month', width: 18 },
              { key: 'invoice_no', label: 'Invoice No', width: 16 },
              { key: 'due_date', label: 'Due Date', type: 'date', width: 14 },
              { key: 'total_due', label: 'Total Due (LKR)', type: 'money', width: 16 },
              { key: 'paid_amount', label: 'Paid (LKR)', type: 'money', width: 16 },
              { key: 'balance', label: 'Balance (LKR)', type: 'money', width: 16 },
              { key: 'status_label', label: 'Status', width: 12 },
              { key: 'last_updated', label: 'Last Updated', width: 22 },
              { key: 'last_updated_by_name', label: 'Updated By', width: 22 },
              { key: 'notes', label: 'Notes', width: 28 },
            ],
            rows: (ledger.rows || []).map((r) => ({
              ...r,
              month_label: monthLabel(r.month),
              status_label: r.status === 'completed' || num(r.balance) <= 0 ? 'Paid' : r.status === 'partial' ? 'Partial' : 'Unpaid',
              last_updated: formatDateTime(r.last_updated),
            })),
          },
          {
            name: 'Change Audit Log',
            title: `Fee Change Audit Log — ${st.full_name || studentName || 'Student'}`,
            columns: [
              { key: 'created_at', label: 'Timestamp', width: 22 },
              { key: 'month', label: 'Month', width: 12 },
              { key: 'action', label: 'Action', width: 16 },
              { key: 'actor_name', label: 'Changed By', width: 22 },
              { key: 'actor_role', label: 'Role', width: 16 },
              { key: 'summary', label: 'Changes', width: 40 },
              { key: 'reason', label: 'Reason', width: 28 },
            ],
            rows: (ledger.audit_logs || []).map((a) => ({
              ...a,
              created_at: formatDateTime(a.created_at),
            })),
          },
        ],
      });
      toast.success(t('Excel ledger exported (.xlsx)', 'تم تصدير سجل الرسوم (.xlsx)'));
    } catch (e) {
      toast.error(e?.message || t('Export failed', 'فشل التصدير'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <AsyncView state={state}>
      {(ledger) => {
        if (!ledger) return <EmptyState text={t('No fee ledger data.', 'لا توجد بيانات لسجل الرسوم.')} />;
        const rows = ledger.rows || [];
        const audits = ledger.audit_logs || [];
        const sum = ledger.summary || {};

        return (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <Stat label={t('Total billed', 'إجمالي الفواتير')} value={formatMoney(sum.total_due)} tone="gray" />
              <Stat label={t('Total paid', 'إجمالي المدفوع')} value={formatMoney(sum.total_paid)} tone="emerald" />
              <Stat
                label={t('Total arrears', 'إجمالي المتأخرات')}
                value={formatMoney(sum.total_arrears)}
                tone={num(sum.total_arrears) > 0 ? 'amber' : 'emerald'}
              />
              <Stat label={t('Months billed', 'الأشهر المفوترة')} value={rows.length} tone="blue" />
            </div>

            <Card
              title={t('Monthly Fee Ledger (Spreadsheet View)', 'سجل الرسوم الشهري (عرض جدول بيانات)')}
              actions={
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleExportXlsx(ledger)}
                    disabled={exporting || !rows.length}
                  >
                    {exporting ? t('Exporting…', 'جارٍ التصدير…') : t('Export .xlsx', 'تصدير .xlsx')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={reload}>
                    {t('Refresh', 'تحديث')}
                  </Button>
                </div>
              }
            >
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-gray-800">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-emerald-950/80 text-white text-start">
                      <th className="p-2.5 border-b border-gray-800 text-start">{t('Month', 'الشهر')}</th>
                      <th className="p-2.5 border-b border-gray-800 text-start">{t('Invoice', 'الفاتورة')}</th>
                      <th className="p-2.5 border-b border-gray-800 text-start">{t('Due Date', 'الاستحقاق')}</th>
                      <th className="p-2.5 border-b border-gray-800 text-end">{t('Total Due', 'المطلوب')}</th>
                      <th className="p-2.5 border-b border-gray-800 text-end">{t('Paid', 'المدفوع')}</th>
                      <th className="p-2.5 border-b border-gray-800 text-end">{t('Balance', 'المتبقي')}</th>
                      <th className="p-2.5 border-b border-gray-800 text-start">{t('Status', 'الحالة')}</th>
                      <th className="p-2.5 border-b border-gray-800 text-start">{t('Last Updated', 'آخر تحديث')}</th>
                      <th className="p-2.5 border-b border-gray-800 text-start">{t('Notes', 'ملاحظات')}</th>
                      {canEdit && <th className="p-2.5 border-b border-gray-800 text-end">{t('Edit', 'تعديل')}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {!rows.length ? (
                      <tr>
                        <td colSpan={canEdit ? 10 : 9} className="p-6 text-center text-gray-500">
                          {t('No monthly fee invoices yet.', 'لا توجد فواتير شهرية بعد.')}
                        </td>
                      </tr>
                    ) : (
                      rows.map((r) => {
                        const isEditing = editingId === r.id;
                        return (
                          <tr key={r.id} className="border-b border-gray-800/70 hover:bg-gray-900/30">
                            <td className="p-2.5 font-medium whitespace-nowrap">{monthLabel(r.month)}</td>
                            <td className="p-2.5 font-mono text-[11px] whitespace-nowrap">{r.invoice_no || '—'}</td>
                            <td className="p-2.5 whitespace-nowrap">
                              {isEditing ? (
                                <Input
                                  type="date"
                                  value={draft.due_date}
                                  onChange={(e) => setDraft((d) => ({ ...d, due_date: e.target.value }))}
                                />
                              ) : (
                                formatDate(r.due_date)
                              )}
                            </td>
                            <td className="p-2.5 text-end tabular-nums whitespace-nowrap">
                              {isEditing ? (
                                <Input
                                  type="number"
                                  min={num(r.paid_amount)}
                                  step="0.01"
                                  value={draft.total_due}
                                  onChange={(e) => setDraft((d) => ({ ...d, total_due: e.target.value }))}
                                  className="w-28 text-end"
                                />
                              ) : (
                                formatMoney(r.total_due)
                              )}
                            </td>
                            <td className="p-2.5 text-end tabular-nums whitespace-nowrap text-emerald-400">
                              {formatMoney(r.paid_amount)}
                            </td>
                            <td className="p-2.5 text-end tabular-nums whitespace-nowrap font-semibold text-amber-300">
                              {formatMoney(r.balance)}
                            </td>
                            <td className="p-2.5 whitespace-nowrap">{feeStatusBadge(r, t)}</td>
                            <td className="p-2.5 whitespace-nowrap">
                              <div>{formatDateTime(r.last_updated)}</div>
                              <div className="text-[10px] text-gray-400">{r.last_updated_by_name || '—'}</div>
                            </td>
                            <td className="p-2.5 min-w-[10rem]">
                              {isEditing ? (
                                <div className="space-y-1">
                                  <Input
                                    value={draft.notes}
                                    onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
                                    placeholder={t('Notes', 'ملاحظات')}
                                  />
                                  <Input
                                    value={draft.reason}
                                    onChange={(e) => setDraft((d) => ({ ...d, reason: e.target.value }))}
                                    placeholder={t('Reason for change…', 'سبب التعديل…')}
                                  />
                                </div>
                              ) : (
                                <span className="text-gray-300">{r.notes || '—'}</span>
                              )}
                            </td>
                            {canEdit && (
                              <td className="p-2.5 text-end whitespace-nowrap">
                                {isEditing ? (
                                  <div className="flex justify-end gap-1">
                                    <Button size="sm" onClick={() => saveEdit(r)} disabled={saving}>
                                      {saving ? '…' : t('Save', 'حفظ')}
                                    </Button>
                                    <Button size="sm" variant="ghost" onClick={cancelEdit} disabled={saving}>
                                      {t('Cancel', 'إلغاء')}
                                    </Button>
                                  </div>
                                ) : (
                                  <Button size="sm" variant="ghost" onClick={() => startEdit(r)}>
                                    {t('Edit', 'تعديل')}
                                  </Button>
                                )}
                              </td>
                            )}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card title={`${t('Fee Change Audit Log', 'سجل تدقيق تعديلات الرسوم')} (${audits.length})`}>
              <Table
                rows={audits}
                empty={t('No fee changes recorded yet.', 'لا توجد تعديلات مسجلة بعد.')}
                columns={[
                  { key: 'created_at', label: t('When', 'الوقت'), render: (a) => <span className="text-xs whitespace-nowrap">{formatDateTime(a.created_at)}</span> },
                  { key: 'month', label: t('Month', 'الشهر'), render: (a) => a.month ? monthLabel(a.month) : '—' },
                  { key: 'actor_name', label: t('Changed By', 'بواسطة'), render: (a) => (
                    <div>
                      <div className="font-medium">{a.actor_name || 'System'}</div>
                      <div className="text-[10px] text-gray-400">{a.actor_role || ''}</div>
                    </div>
                  ) },
                  { key: 'action', label: t('Action', 'الإجراء'), render: (a) => <Badge tone="blue">{a.action}</Badge> },
                  { key: 'summary', label: t('What Changed', 'التفاصيل'), render: (a) => (
                    <div className="text-xs">
                      <div>{a.summary || '—'}</div>
                      {a.reason && <div className="text-[11px] text-gray-400">{t('Reason', 'السبب')}: {a.reason}</div>}
                    </div>
                  ) },
                ]}
              />
            </Card>
          </div>
        );
      }}
    </AsyncView>
  );
}
