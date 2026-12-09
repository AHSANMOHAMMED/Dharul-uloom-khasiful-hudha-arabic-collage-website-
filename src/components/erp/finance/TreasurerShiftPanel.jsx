import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { AsyncView, Badge, Button, Card, Field, Input, Modal, PageHeader, Stat, Table, Textarea, useAsync, useLang } from '../ui';
import { downloadCsv, formatDate, formatMoney, rpc } from '../../../lib/erp/rpc';
import { printTable } from '../../../lib/printReport';

export default function TreasurerShiftPanel() {
  const { t, lang } = useLang();
  const [state, reload] = useAsync(() => rpc('get_current_shift_summary'), []);
  const [openingFloat, setOpeningFloat] = useState('0');
  const [openNotes, setOpenNotes] = useState('');
  const [closeModal, setCloseModal] = useState(false);
  const [actualCash, setActualCash] = useState('');
  const [cashoutAmount, setCashoutAmount] = useState('0');
  const [closeNotes, setCloseNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const openShift = state.data?.open_shift || null;
  const suggestedFloat = Number(state.data?.suggested_opening_float || 0);
  const history = state.data?.history || [];

  useEffect(() => {
    if (!openShift && suggestedFloat > 0) {
      setOpeningFloat(String(suggestedFloat));
    }
  }, [openShift, suggestedFloat]);

  const handleOpenShift = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await rpc('open_treasurer_shift', {
        p_opening_float: Number(openingFloat || 0),
        p_notes: openNotes.trim() || null,
      });
      toast.success(t('Daily shift opened.', 'تم فتح الوردية اليومية.'));
      setOpenNotes('');
      reload();
    } catch (err) {
      toast.error(err?.message || t('Could not open shift', 'تعذر فتح الوردية'));
    } finally {
      setBusy(false);
    }
  };

  const openClosePreview = () => {
    const exp = Number(openShift?.expected_cash || 0);
    setActualCash(String(exp));
    setCashoutAmount('0');
    setCloseNotes('');
    setCloseModal(true);
  };

  const handleConfirmClose = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await rpc('close_treasurer_shift', {
        p_actual_cash: Number(actualCash || 0),
        p_cashout_amount: Number(cashoutAmount || 0),
        p_notes: closeNotes.trim() || null,
      });
      toast.success(t('Daily shift closed and audited.', 'تم إغلاق الوردية اليومية وتدقيقها.'));
      setCloseModal(false);
      reload();
    } catch (err) {
      toast.error(err?.message || t('Could not close shift', 'تعذر إغلاق الوردية'));
    } finally {
      setBusy(false);
    }
  };

  const printShiftReport = (rows) => {
    if (!rows?.length) return;
    printTable({
      title: t('Daily Treasurer Shift Audit Report', 'تقرير تدقيق الوردية اليومية لأمين الصندوق'),
      columns: [
        { key: 'opened_at', label: t('Opened', 'الفتح'), type: 'date' },
        { key: 'closed_at', label: t('Closed', 'الإغلاق'), type: 'date' },
        { key: 'opening_float', label: t('Opening', 'الافتتاح'), type: 'money' },
        { key: 'cash_collections', label: t('Cash In', 'التحصيل النقدي'), type: 'money' },
        { key: 'expenses_cash_out', label: t('Expenses', 'المصروفات'), type: 'money' },
        { key: 'purchases_cash_out', label: t('Purchases', 'المشتريات'), type: 'money' },
        { key: 'expected_cash', label: t('Expected', 'المتوقع'), type: 'money' },
        { key: 'actual_cash', label: t('Actual', 'الفعلي'), type: 'money' },
        { key: 'cashout_amount', label: t('Cashout', 'السحب'), type: 'money' },
        { key: 'carried_forward', label: t('Carried Fwd', 'المرحل'), type: 'money' },
        { key: 'variance', label: t('Variance', 'الفرق'), type: 'money' },
      ],
      rows,
      dir: document.documentElement.dir || 'ltr',
      lang,
    });
  };

  const live = openShift?.live || {};
  const expectedCash = Number(openShift?.expected_cash || 0);
  const actualNum = Number(actualCash || 0);
  const cashoutNum = Number(cashoutAmount || 0);
  const previewVariance = Math.round((actualNum - expectedCash) * 100) / 100;
  const previewCarried = Math.round((actualNum - cashoutNum) * 100) / 100;

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Daily Shift Open & Close', 'فتح وإغلاق الوردية اليومية')}
        subtitle={t(
          'Track daily opening float, cash/bank collections, meals & expense payouts, optional cashout, and audited shift closing.',
          'تتبع الرصيد الافتتاحي والتحصيل النقدي والبنكي والمشتريات والمصروفات والسحب الاختياري مع تدقيق الإغلاق اليومي.',
        )}
        actions={
          <Button size="sm" variant="secondary" onClick={reload}>
            {t('Refresh', 'تحديث')}
          </Button>
        }
      />

      <AsyncView state={state}>
        {() => (
          <div className="space-y-4">
            {openShift ? (
              <Card
                title={t('Active Open Shift', 'الوردية المفتوحة الحالية')}
                actions={
                  <Button variant="primary" size="sm" onClick={openClosePreview}>
                    {t('Preview & Close Shift', 'معاينة وإغلاق الوردية')}
                  </Button>
                }
              >
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <Badge tone="green">{t('OPEN', 'مفتوحة')}</Badge>
                    <span>
                      {t('Opened', 'فُتحت')}: {new Date(openShift.opened_at).toLocaleString()}
                    </span>
                    {openShift.opened_by_name && (
                      <span>· {t('By', 'بواسطة')}: {openShift.opened_by_name}</span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                    <Stat label={t('Opening float', 'الرصيد الافتتاحي')} value={formatMoney(openShift.opening_float)} tone="blue" />
                    <Stat label={t('Cash collected', 'النقد المحصل')} value={formatMoney(live.cash_collections || 0)} tone="green" />
                    <Stat label={t('Bank / Online', 'بنك / إلكتروني')} value={formatMoney(live.non_cash_collections || 0)} tone="blue" />
                    <Stat label={t('Expenses out', 'المصروفات')} value={formatMoney(live.expenses_cash_out || 0)} tone="amber" />
                    <Stat label={t('Meals & Store out', 'مشتريات المخزن')} value={formatMoney(live.purchases_cash_out || 0)} tone="amber" />
                    <Stat label={t('Expected cash', 'النقد المتوقع')} value={formatMoney(expectedCash)} tone="green" />
                  </div>

                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('Receipts in shift', 'الإيصالات')}: <strong>{live.receipt_count || 0}</strong> ·{' '}
                    {t('Expenses in shift', 'المصروفات')}: <strong>{live.expense_count || 0}</strong> ·{' '}
                    {t('Other cash in', 'نقد إضافي')}: <strong>{formatMoney(live.other_cash_in || 0)}</strong>
                  </p>
                </div>
              </Card>
            ) : (
              <Card title={t('Open Daily Shift', 'فتح الوردية اليومية')}>
                <form onSubmit={handleOpenShift} className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                  <Field label={t('Opening cash float', 'الرصيد النقدي الافتتاحي')}>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={openingFloat}
                      onChange={(e) => setOpeningFloat(e.target.value)}
                      required
                    />
                  </Field>
                  <Field label={t('Shift notes (optional)', 'ملاحظات الوردية (اختياري)')}>
                    <Input value={openNotes} onChange={(e) => setOpenNotes(e.target.value)} placeholder={t('Morning counter float…', 'رصيد الصندوق الصباحي…')} />
                  </Field>
                  <div>
                    <Button type="submit" disabled={busy}>
                      {busy ? t('Opening…', 'جارٍ الفتح…') : t('Open Shift', 'فتح الوردية')}
                    </Button>
                  </div>
                </form>
              </Card>
            )}

            <Card
              title={t('Shift History & Daily Audit', 'سجل الورديات والتدقيق اليومي')}
              actions={
                <>
                  <Button size="sm" variant="secondary" disabled={!history.length} onClick={() => printShiftReport(history)}>
                    {t('Print Report', 'طباعة التقرير')}
                  </Button>
                  <Button size="sm" variant="secondary" disabled={!history.length} onClick={() => downloadCsv('treasurer-shifts.csv', history)}>
                    {t('Export CSV', 'تصدير CSV')}
                  </Button>
                </>
              }
            >
              <Table
                rows={history}
                empty={t('No shifts recorded yet.', 'لا توجد ورديات مسجلة بعد.')}
                columns={[
                  { key: 'status', label: t('Status', 'الحالة'), render: (r) => <Badge tone={r.status === 'open' ? 'green' : 'gray'}>{r.status}</Badge> },
                  { key: 'opened_at', label: t('Opened', 'الفتح'), render: (r) => formatDate(r.opened_at) },
                  { key: 'closed_at', label: t('Closed', 'الإغلاق'), render: (r) => (r.closed_at ? formatDate(r.closed_at) : '—') },
                  { key: 'opening_float', label: t('Opening', 'الافتتاح'), render: (r) => formatMoney(r.opening_float) },
                  { key: 'cash_collections', label: t('Cash In', 'نقد محصل'), render: (r) => formatMoney(r.cash_collections) },
                  { key: 'expenses_cash_out', label: t('Expenses + Store', 'مصروفات ومخزن'), render: (r) => formatMoney(Number(r.expenses_cash_out || 0) + Number(r.purchases_cash_out || 0)) },
                  { key: 'expected_cash', label: t('Expected', 'المتوقع'), render: (r) => formatMoney(r.expected_cash) },
                  { key: 'actual_cash', label: t('Actual', 'الفعلي'), render: (r) => (r.actual_cash != null ? formatMoney(r.actual_cash) : '—') },
                  { key: 'cashout_amount', label: t('Cashout', 'السحب'), render: (r) => formatMoney(r.cashout_amount || 0) },
                  { key: 'carried_forward', label: t('Carried Fwd', 'المرحل'), render: (r) => formatMoney(r.carried_forward || 0) },
                  {
                    key: 'variance',
                    label: t('Variance', 'الفرق'),
                    render: (r) => {
                      const v = Number(r.variance || 0);
                      return <Badge tone={v === 0 ? 'green' : 'amber'}>{formatMoney(v)}</Badge>;
                    },
                  },
                ]}
              />
            </Card>
          </div>
        )}
      </AsyncView>

      {closeModal && openShift && (
        <Modal open onClose={() => setCloseModal(false)} title={t('Shift Close Preview & Audit', 'معاينة وتدقيق إغلاق الوردية')}>
          <form onSubmit={handleConfirmClose} className="space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3 text-xs space-y-1.5">
              <div className="flex justify-between"><span>{t('Opening float', 'الرصيد الافتتاحي')}</span><strong>{formatMoney(openShift.opening_float)}</strong></div>
              <div className="flex justify-between text-emerald-700 dark:text-emerald-300"><span>+ {t('Cash fee collections', 'تحصيل الرسوم نقداً')} ({live.receipt_count || 0})</span><strong>{formatMoney(live.cash_collections || 0)}</strong></div>
              <div className="flex justify-between text-emerald-700 dark:text-emerald-300"><span>+ {t('Other cash in (donations)', 'إيرادات نقدية أخرى')}</span><strong>{formatMoney(live.other_cash_in || 0)}</strong></div>
              <div className="flex justify-between text-amber-700 dark:text-amber-300"><span>− {t('Expenses paid out', 'المصروفات')} ({live.expense_count || 0})</span><strong>{formatMoney(live.expenses_cash_out || 0)}</strong></div>
              <div className="flex justify-between text-amber-700 dark:text-amber-300"><span>− {t('Meals & store purchases', 'مشتريات الوجبات والمخزن')}</span><strong>{formatMoney(live.purchases_cash_out || 0)}</strong></div>
              <div className="flex justify-between border-t border-slate-300 dark:border-slate-600 pt-1.5 text-sm font-bold">
                <span>{t('Expected cash in drawer', 'النقد المتوقع في الصندوق')}</span>
                <span>{formatMoney(expectedCash)}</span>
              </div>
              <div className="flex justify-between text-slate-500"><span>{t('Non-cash (bank / online / cheque)', 'تحصيل غير نقدي')}</span><span>{formatMoney(live.non_cash_collections || 0)}</span></div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label={t('Actual counted cash', 'النقد الفعلي المعدود')}>
                <Input type="number" step="0.01" min="0" value={actualCash} onChange={(e) => setActualCash(e.target.value)} required />
              </Field>
              <Field label={t('Cashout / bank deposit (optional)', 'سحب / إيداع بنكي (اختياري)')}>
                <Input type="number" step="0.01" min="0" value={cashoutAmount} onChange={(e) => setCashoutAmount(e.target.value)} />
              </Field>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-2.5">
                <div className="text-slate-500">{t('Variance (Actual − Expected)', 'الفرق')}</div>
                <div className={`text-sm font-bold ${previewVariance === 0 ? 'text-emerald-600' : 'text-amber-600'}`}>
                  {formatMoney(previewVariance)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-2.5">
                <div className="text-slate-500">{t('Carried forward to next shift', 'المرحل للوردية التالية')}</div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">{formatMoney(previewCarried)}</div>
              </div>
            </div>

            <Field label={t('Audit closing notes (optional)', 'ملاحظات التدقيق عند الإغلاق')}>
              <Textarea rows={2} value={closeNotes} onChange={(e) => setCloseNotes(e.target.value)} />
            </Field>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setCloseModal(false)}>
                {t('Cancel', 'إلغاء')}
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? t('Closing…', 'جارٍ الإغلاق…') : t('Confirm & Close Shift', 'تأكيد وإغلاق الوردية')}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
