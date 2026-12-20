import { useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { AsyncView, Badge, Button, Card, EmptyState, Field, Input, Modal, Select, Stat, StatusBadge, Table, Textarea, useAsync, useLang } from '../ui';
import { useAuth } from '../../../context/AuthContext';
import { currentMonth, formatDate, formatMoney, query, rpc, today } from '../../../lib/erp/rpc';
import { PAYMENT_METHODS, labelOf, num, profilesMap, runAction, useOrg } from '../../../lib/erp/financeApi';
import { flushOutbound } from '../../../lib/notifyApi';
import { sendFeeReceiptSms } from '../../../lib/paymentsApi';
import { monthLabel, receiptPdfUrl } from '../../../lib/receiptPrint';
import {
  buildFeeReceiptSmsPayload,
  buildFeeReceiptWhatsappPayload,
  smsPayloadStats,
  smsShareUrl,
} from '../../../lib/smsPayload';
import {
  allocateOldestFirst, buildSplitAllocations, copyReceiptLink, copyReceiptPdfLink, distributeSplitAcrossMonths,
  downloadPrn, openReceiptPdf, printReceiptById, printWithPrinter, shareReceiptByIdViaWhatsapp, shareReceiptViaWhatsapp,
} from './receiptActions';
import { ConfirmModal, Num, StudentPicker } from './shared';
import { SlipPrinterButton } from './SlipPrinter';

const MANUAL_METHODS = ['cash', 'bank_transfer', 'cheque', 'online', 'other'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const cents = (v) => Math.round(num(v) * 100);

function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function PostPaymentPromptModal({
  open,
  onClose,
  receipt,
  smsText,
  waText,
  phone,
  setPhone,
  smsBody,
  setSmsBody,
  senderMask,
  smsBusy,
  actionsDone,
  onPrint,
  onSkipPrint,
  onWhatsApp,
  onSendSms,
}) {
  const { t } = useLang();
  const cur = receipt?.currency || 'LKR';
  const stats = smsPayloadStats(smsBody);

  return (
    <Modal
      open={open}
      title={`${t('Payment Succeeded', 'تمت الدفعة بنجاح')} · ${receipt?.receipt_no || ''}`}
      onClose={onClose}
      footer={
        <Button onClick={onClose}>
          {t('Done', 'تم')}
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-emerald-700/50 bg-emerald-950/30 p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-emerald-300">
              {receipt?.student?.full_name || '—'}
              {receipt?.student?.index_number ? ` (${receipt.student.index_number})` : ''}
            </span>
            <span className="font-bold text-white tabular-nums">{formatMoney(receipt?.amount, cur)}</span>
          </div>
          <div className="text-xs text-gray-300 mt-1">
            {t('Arrears remaining', 'المتأخرات المتبقية')}:{' '}
            <strong className={num(receipt?.arrears_after) > 0 ? 'text-amber-300' : 'text-emerald-300'}>
              {formatMoney(receipt?.arrears_after, cur)}
            </strong>
          </div>
        </div>

        {/* Step 1: Print Receipt or Skip */}
        <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-gray-200">
              1. {t('Print Receipt', 'طباعة الإيصال')}
            </span>
            {actionsDone.print === 'done' && <Badge tone="green">{t('Printed', 'تمت الطباعة')}</Badge>}
            {actionsDone.print === 'skipped' && <Badge tone="gray">{t('Skipped', 'تم التخطي')}</Badge>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={onPrint}>
              {t('Print Receipt', 'طباعة الإيصال')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => openReceiptPdf(receipt?.public_token, { download: true })}>
              {t('Download PDF', 'تنزيل PDF')}
            </Button>
            <Button size="sm" variant="ghost" onClick={onSkipPrint}>
              {t('Skip', 'تخطي')}
            </Button>
          </div>
        </div>

        {/* Step 2: Share via WhatsApp */}
        <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-gray-200">
              2. {t('Share via WhatsApp', 'مشاركة عبر واتساب')}
            </span>
            {actionsDone.whatsapp && <Badge tone="green">{t('Opened', 'تم الفتح')}</Badge>}
          </div>
          <p className="text-[11px] text-gray-400 whitespace-pre-line bg-gray-950/60 border border-gray-800 rounded-lg p-2 max-h-28 overflow-y-auto">
            {waText}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={onWhatsApp}>
              {t('Share on WhatsApp', 'إرسال عبر واتساب')}
            </Button>
          </div>
        </div>

        {/* Step 3: Send SMS (only after payment succeeds) */}
        <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-gray-200">
              3. {t('Send SMS (after payment)', 'إرسال رسالة SMS (بعد نجاح الدفع)')}
            </span>
            <div className="flex items-center gap-2">
              <Badge tone={senderMask ? 'green' : 'gray'}>
                {t('Mask', 'القناع')}: {senderMask || t('Default', 'افتراضي')}
              </Badge>
              {actionsDone.sms && <Badge tone="green">{t('SMS Sent', 'تم الإرسال')}</Badge>}
            </div>
          </div>
          <Field label={t('Recipient phone (guardian / student)', 'رقم الهاتف (ولي الأمر / الطالب)')}>
            <Input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder={t('e.g. +94771234567', 'مثال: +94771234567')}
            />
          </Field>
          <Textarea rows={3} value={smsBody} onChange={(e) => setSmsBody(e.target.value)} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-gray-400">
              {stats.encoding} · {stats.length} {t('chars', 'حرف')} · {stats.segments} {t('SMS', 'رسالة')}
            </span>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={onSendSms} disabled={smsBusy}>
                {smsBusy ? t('Sending…', 'جارٍ الإرسال…') : t('Send SMS', 'إرسال SMS')}
              </Button>
              <a
                href={smsShareUrl(phone, smsBody || smsText)}
                className="inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700"
              >
                {t('Open SMS app', 'فتح تطبيق الرسائل')}
              </a>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function ReceiptSuccess({ receipt, org, onAnother }) {
  const { t } = useLang();
  const cur = receipt.currency || 'LKR';
  const guardianName =
    receipt.student?.guardian_name || receipt.student?.parents?.[0] || receipt.payer_name || '—';
  const defaultPhone = receipt.student?.guardian_phone || receipt.student?.phone || '';
  const pdfDownloadUrl = receiptPdfUrl(receipt.public_token, { download: true });
  const orgDisplayName = org?.name_en || org?.short_name || receipt.organization?.name_en || receipt.organization?.short_name;
  const smsText = buildFeeReceiptSmsPayload({ receipt, orgName: org?.short_name || org?.name_en });
  const waText = buildFeeReceiptWhatsappPayload({ receipt, orgName: orgDisplayName });
  const senderMask = org?.settings?.sms_sender_id || receipt.organization?.sms_sender_id || '';

  const [promptOpen, setPromptOpen] = useState(true);
  const [phone, setPhone] = useState(defaultPhone);
  const [smsBody, setSmsBody] = useState(smsText);
  const [smsBusy, setSmsBusy] = useState(false);
  const [actionsDone, setActionsDone] = useState({ print: null, whatsapp: false, sms: Boolean(receipt.autoSmsFlushed) });
  const smsStats = smsPayloadStats(smsBody);

  const handlePrint = () => {
    printWithPrinter(receipt);
    setActionsDone((a) => ({ ...a, print: 'done' }));
  };

  const handleSkipPrint = () => {
    setActionsDone((a) => ({ ...a, print: 'skipped' }));
  };

  const handleWhatsApp = () => {
    shareReceiptViaWhatsapp(receipt, { phone, orgName: orgDisplayName });
    setActionsDone((a) => ({ ...a, whatsapp: true }));
  };

  const handleSendSms = async () => {
    setSmsBusy(true);
    const res = await runAction(
      () => sendFeeReceiptSms({ receiptId: receipt.id, phone, message: smsBody }),
      t('SMS queued and dispatched', 'تم إرسال الرسالة النصية'),
    );
    if (res) {
      await flushOutbound(20);
      setActionsDone((a) => ({ ...a, sms: true }));
    }
    setSmsBusy(false);
  };

  const copySms = async () => {
    try {
      await navigator.clipboard.writeText(smsBody);
      toast.success(t('SMS payload copied', 'تم نسخ نص الرسالة'));
    } catch {
      toast.info(smsBody);
    }
  };

  return (
    <Card
      title={`${t('Payment received', 'تم استلام الدفعة')} · ${receipt.receipt_no}`}
      actions={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => setPromptOpen(true)}>
            {t('Post-payment actions', 'إجراءات ما بعد الدفع')}
          </Button>
          <StatusBadge status={receipt.status} />
        </div>
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-4">
        <Stat label={t('Amount received', 'المبلغ المستلم')} value={formatMoney(receipt.amount, cur)} />
        <Stat
          label={t('Total arrears after', 'إجمالي المتأخرات بعد الدفع')}
          value={formatMoney(receipt.arrears_after, cur)}
          tone={num(receipt.arrears_after) > 0 ? 'amber' : 'emerald'}
        />
        <Stat label={t('Student', 'الطالب')} value={receipt.student?.full_name || '—'} hint={receipt.student?.index_number} tone="gray" />
        <Stat label={t('Guardian', 'ولي الأمر')} value={guardianName} tone="gray" />
      </div>
      <Table
        rows={receipt.allocations || []}
        rowKey="invoice_no"
        empty={t('No allocations', 'لا توجد توزيعات')}
        columns={[
          { key: 'month', label: t('Month', 'الشهر'), render: (a) => a.month_label || monthLabel(a.month) },
          { key: 'invoice_no', label: t('Invoice', 'الفاتورة'), render: (a) => <span className="font-mono text-xs">{a.invoice_no}</span> },
          { key: 'paid_now', label: t('Paid now', 'المدفوع الآن'), render: (a) => <Num>{formatMoney(a.paid_now, cur)}</Num> },
          { key: 'balance_after', label: t('Remaining', 'المتبقي'), render: (a) => <Num>{formatMoney(a.balance_after, cur)}</Num> },
          {
            key: 'status',
            label: t('Status', 'الحالة'),
            render: (a) => (
              <Badge tone={num(a.balance_after) <= 0 ? 'green' : 'amber'}>
                {num(a.balance_after) <= 0 ? t('Paid', 'مدفوع') : t('Partial', 'جزئي')}
              </Badge>
            ),
          },
        ]}
      />
      <div className="mt-4 rounded-xl border border-gray-800 bg-gray-900/40 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-gray-300">
            {t('SMS Receipt Payload', 'نص رسالة الإيصال (SMS)')}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={senderMask ? 'green' : 'gray'}>
              {t('Mask', 'القناع')}: {senderMask || t('Default', 'افتراضي')}
            </Badge>
            <span className="text-[11px] text-gray-400">
              {smsStats.encoding} · {smsStats.length} {t('chars', 'حرف')} · {smsStats.segments} {t('SMS', 'رسالة')}
            </span>
          </div>
        </div>
        <p className="text-xs text-gray-200 bg-gray-950/60 border border-gray-800 rounded-lg p-2.5 break-words font-mono">
          {smsBody}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={handleSendSms} disabled={smsBusy}>
            {actionsDone.sms ? t('SMS Sent ✓', 'تم إرسال SMS ✓') : smsBusy ? t('Sending…', 'جارٍ الإرسال…') : t('Send SMS', 'إرسال SMS')}
          </Button>
          <Button size="sm" variant="secondary" onClick={handleWhatsApp}>
            {t('Share via WhatsApp', 'مشاركة عبر واتساب')}
          </Button>
          <Button size="sm" variant="secondary" onClick={copySms}>
            {t('Copy SMS', 'نسخ الرسالة')}
          </Button>
          <a
            href={smsShareUrl(phone, smsBody)}
            className="inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700"
          >
            {t('Open SMS app', 'فتح تطبيق الرسائل')}
          </a>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 mt-4">
        <Button onClick={handlePrint}>{t('Print slip', 'طباعة الإيصال')}</Button>
        <SlipPrinterButton org={receipt.organization} size="md" />
        <Button variant="secondary" onClick={() => downloadPrn(receipt)} title={t('Raw ESC/P file: copy /b receipt.prn to the printer share', 'ملف ESC/P خام')}>
          {t('Download .prn (ESC/P)', 'تنزيل ملف ‎.prn')}
        </Button>
        <Button variant="secondary" onClick={() => openReceiptPdf(receipt.public_token, { download: true })}>
          {t('Download PDF', 'تنزيل PDF')}
        </Button>
        {pdfDownloadUrl && (
          <Button variant="secondary" onClick={() => copyReceiptPdfLink(receipt.public_token, t)}>
            {t('Copy PDF link', 'نسخ رابط PDF')}
          </Button>
        )}
        <Button variant="secondary" onClick={() => copyReceiptLink(receipt.public_token, t)}>
          {t('Copy receipt link', 'نسخ رابط الإيصال')}
        </Button>
        <Button variant="ghost" onClick={onAnother}>
          {t('Receive another', 'استلام دفعة أخرى')}
        </Button>
      </div>

      <PostPaymentPromptModal
        open={promptOpen}
        onClose={() => setPromptOpen(false)}
        receipt={receipt}
        smsText={smsText}
        waText={waText}
        phone={phone}
        setPhone={setPhone}
        smsBody={smsBody}
        setSmsBody={setSmsBody}
        senderMask={senderMask}
        smsBusy={smsBusy}
        actionsDone={actionsDone}
        onPrint={handlePrint}
        onSkipPrint={handleSkipPrint}
        onWhatsApp={handleWhatsApp}
        onSendSms={handleSendSms}
      />
    </Card>
  );
}

function MonthCalendarPicker({ allFees, openMonths, selectedIds, onToggleMonth, onSelectAllOpen, onSelectOverdue, onClearSelection }) {
  const { t } = useLang();
  const years = useMemo(() => {
    const set = new Set([new Date().getFullYear()]);
    (allFees || []).forEach((f) => {
      const y = Number(String(f.month || '').slice(0, 4));
      if (y) set.add(y);
    });
    (openMonths || []).forEach((m) => {
      const y = Number(String(m.month || '').slice(0, 4));
      if (y) set.add(y);
    });
    return [...set].sort((a, b) => b - a);
  }, [allFees, openMonths]);

  const defaultYear = useMemo(() => {
    const oldestOpen = openMonths?.[0]?.month ? Number(String(openMonths[0].month).slice(0, 4)) : null;
    return oldestOpen || years[0] || new Date().getFullYear();
  }, [openMonths, years]);

  const [year, setYear] = useState(defaultYear);

  const feeByMonth = useMemo(() => {
    const map = {};
    (allFees || []).forEach((f) => {
      if (!f.cancelled_at) map[f.month] = f;
    });
    (openMonths || []).forEach((m) => {
      map[m.month] = { ...(map[m.month] || {}), ...m, id: m.fee_id };
    });
    return map;
  }, [allFees, openMonths]);

  return (
    <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-gray-200">
            {t('Calendar / Month Picker', 'تقويم اختيار الأشهر')}
          </span>
          <Select
            value={String(year)}
            onChange={(e) => setYear(Number(e.target.value))}
            options={years.map((y) => ({ value: String(y), label: String(y) }))}
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="secondary" onClick={onSelectAllOpen}>
            {t('Select all open', 'تحديد كل المفتوح')}
          </Button>
          <Button size="sm" variant="secondary" onClick={onSelectOverdue}>
            {t('Select overdue', 'تحديد المتأخر')}
          </Button>
          <Button size="sm" variant="ghost" onClick={onClearSelection}>
            {t('Clear', 'مسح')}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
        {MONTH_NAMES.map((label, idx) => {
          const ym = `${year}-${String(idx + 1).padStart(2, '0')}`;
          const rec = feeByMonth[ym];
          const openRow = (openMonths || []).find((m) => m.month === ym);
          const isOpen = Boolean(openRow);
          const isSelected = isOpen && selectedIds.includes(openRow.fee_id);
          const status = rec
            ? (rec.status === 'completed' || (num(rec.total_due) > 0 && num(rec.balance ?? (rec.total_due - rec.paid_amount)) <= 0)
                ? 'paid'
                : rec.status === 'partial'
                  ? 'partial'
                  : 'unpaid')
            : 'none';

          const toneCls = isSelected
            ? 'border-emerald-400 bg-emerald-950/60 ring-2 ring-emerald-500/40'
            : status === 'paid'
              ? 'border-emerald-900/60 bg-emerald-950/20 opacity-75'
              : status === 'partial'
                ? 'border-amber-700/70 bg-amber-950/30 hover:border-amber-500'
                : status === 'unpaid'
                  ? 'border-red-800/70 bg-red-950/25 hover:border-red-500'
                  : 'border-gray-800/70 bg-gray-950/30 opacity-45';

          return (
            <button
              key={ym}
              type="button"
              disabled={!isOpen}
              onClick={() => isOpen && onToggleMonth(openRow.fee_id)}
              className={`text-start rounded-lg border p-2 transition-all ${toneCls} ${isOpen ? 'cursor-pointer' : 'cursor-default'}`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-white">{label}</span>
                {status === 'paid' && <Badge tone="green">{t('Paid', 'مدفوع')}</Badge>}
                {status === 'partial' && <Badge tone="amber">{t('Partial', 'جزئي')}</Badge>}
                {status === 'unpaid' && <Badge tone="red">{t('Unpaid', 'غير مدفوع')}</Badge>}
              </div>
              <div className="text-[11px] tabular-nums mt-1 text-gray-300">
                {isOpen ? formatMoney(openRow.balance) : status === 'paid' ? formatMoney(rec.total_due) : '—'}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PaymentPanel({ studentId, arrears, allFees, onReceived }) {
  const { t } = useLang();
  const months = useMemo(() => arrears?.months || [], [arrears]);
  const total = num(arrears?.total);
  const oldest = months[0] ? num(months[0].balance) : 0;
  const upToNow = months.filter((m) => String(m.month) <= currentMonth()).reduce((s, m) => s + num(m.balance), 0);

  const [form, setForm] = useState({
    amount: oldest > 0 ? oldest.toFixed(2) : '',
    method: 'cash',
    reference: '',
    payer: '',
    notes: '',
    date: today(),
  });
  const [allocMode, setAllocMode] = useState('split'); // 'auto' | 'split'
  const [selectedIds, setSelectedIds] = useState(() => (months[0] ? [months[0].fee_id] : []));
  const [splitTargetAmount, setSplitTargetAmount] = useState(oldest > 0 ? oldest.toFixed(2) : '');
  const [splitMap, setSplitMap] = useState(() => (months[0] ? { [months[0].fee_id]: oldest.toFixed(2) } : {}));
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const split = useMemo(() => buildSplitAllocations(months, splitMap), [months, splitMap]);
  const amount = allocMode === 'split' ? split.totalAmount : num(form.amount);
  const tooMuch = cents(amount) > cents(total);
  const needsRef = form.method !== 'cash';
  const valid =
    amount > 0 &&
    !tooMuch &&
    !(allocMode === 'split' && (split.hasError || split.allocations.length === 0)) &&
    (!needsRef || form.reference.trim());
  const preview = useMemo(
    () => (allocMode === 'split' ? split : allocateOldestFirst(months, amount)),
    [allocMode, split, months, amount],
  );
  // One key per payment attempt: a retry after a timeout returns the same receipt
  // (duplicate: true) instead of charging twice. New student / amount → new key;
  // after a successful receipt the panel remounts and gets a fresh key.
  const allocKey = allocMode === 'split' ? JSON.stringify(split.allocations) : '';
  const idempotencyKey = useMemo(() => newIdempotencyKey(), [studentId, amount, allocKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const arrearsLeft = Math.max(0, (cents(total) - cents(amount)) / 100);

  const switchToSplit = () => {
    const seeded = allocateOldestFirst(months, num(form.amount) || oldest);
    const nextMap = {};
    const ids = [];
    seeded.rows.forEach((r) => {
      if (r.paid_now > 0) {
        nextMap[r.fee_id] = r.paid_now.toFixed(2);
        ids.push(r.fee_id);
      }
    });
    setSelectedIds(ids);
    setSplitMap(nextMap);
    setSplitTargetAmount((num(form.amount) || oldest).toFixed(2));
    setAllocMode('split');
  };

  const applyDistribution = (strategy = 'oldest', customIds = selectedIds, customAmount = splitTargetAmount) => {
    const chosen = months.filter((m) => customIds.includes(m.fee_id));
    if (!chosen.length) {
      setSplitMap({});
      return;
    }
    const amt = num(customAmount) > 0 ? num(customAmount) : chosen.reduce((s, m) => s + num(m.balance), 0);
    setSplitMap(distributeSplitAcrossMonths(chosen, amt, strategy));
  };

  const toggleCalendarMonth = (feeId) => {
    setAllocMode('split');
    setSelectedIds((prev) => {
      const next = prev.includes(feeId) ? prev.filter((id) => id !== feeId) : [...prev, feeId];
      applyDistribution('oldest', next, splitTargetAmount);
      return next;
    });
  };

  const selectAllOpen = () => {
    const ids = months.map((m) => m.fee_id);
    setAllocMode('split');
    setSelectedIds(ids);
    applyDistribution('oldest', ids, splitTargetAmount || total.toFixed(2));
  };

  const selectOverdue = () => {
    const ids = months.filter((m) => m.overdue).map((m) => m.fee_id);
    setAllocMode('split');
    setSelectedIds(ids);
    applyDistribution('oldest', ids, splitTargetAmount);
  };

  const clearCalendarSelection = () => {
    setSelectedIds([]);
    setSplitMap({});
  };

  const setMonthSplit = (feeId, val) => {
    setSplitMap((prev) => ({ ...prev, [feeId]: val }));
    if (num(val) > 0 && !selectedIds.includes(feeId)) {
      setSelectedIds((prev) => [...prev, feeId]);
    }
  };

  const submit = async () => {
    setBusy(true);
    const paidAt = form.date === today() ? new Date().toISOString() : `${form.date}T12:00:00+05:30`;
    const payer = form.payer.trim() || null;
    const res = await runAction(
      () =>
        rpc('receive_student_payment', {
          p_student: studentId,
          p_amount: amount,
          p_method: form.method,
          p_reference: form.reference.trim() || null,
          p_notes: form.notes.trim() || null,
          p_paid_at: paidAt,
          p_fee: null,
          p_payer_name: payer,
          p_idempotency_key: idempotencyKey,
          p_allocations: allocMode === 'split' ? split.allocations : null,
        }),
    );
    setBusy(false);
    setConfirming(false);
    if (res && typeof res === 'object') {
      if (res.duplicate) toast.info(t('This payment was already recorded — showing the existing receipt.', 'تم تسجيل هذه الدفعة مسبقًا — يُعرض الإيصال الموجود.'));
      else {
        toast.success(t('Payment received', 'تم استلام الدفعة'));
        // Flush the queued confirmation SMS/WhatsApp notification immediately on payment confirmation.
        void flushOutbound(20);
      }
      onReceived({ ...res, payer_name: res.payer_name ?? payer, autoSmsFlushed: !res.duplicate });
    }
  };

  if (!months.length) {
    return <EmptyState text={t('This student has no outstanding invoices.', 'لا توجد فواتير مستحقة على هذا الطالب.')} />;
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Stat label={t('Total arrears', 'إجمالي المتأخرات')} value={formatMoney(total)} tone="amber" />
        <Stat label={t('Overdue', 'متأخر')} value={formatMoney(arrears?.overdue)} tone={num(arrears?.overdue) > 0 ? 'red' : 'gray'} />
        <Stat label={t('Open months', 'الأشهر المفتوحة')} value={months.length} tone="blue" />
      </div>

      <MonthCalendarPicker
        allFees={allFees}
        openMonths={months}
        selectedIds={selectedIds}
        onToggleMonth={toggleCalendarMonth}
        onSelectAllOpen={selectAllOpen}
        onSelectOverdue={selectOverdue}
        onClearSelection={clearCalendarSelection}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={allocMode === 'auto' ? 'primary' : 'secondary'}
            onClick={() => setAllocMode('auto')}
          >
            {t('Auto (oldest first)', 'تلقائي (الأقدم أولاً)')}
          </Button>
          <Button
            size="sm"
            variant={allocMode === 'split' ? 'primary' : 'secondary'}
            onClick={switchToSplit}
          >
            {t('Split across selected months', 'توزيع على الأشهر المختارة')}
          </Button>
        </div>
        {allocMode === 'split' && (
          <Button size="sm" variant="ghost" onClick={clearCalendarSelection}>
            {t('Clear all', 'مسح الكل')}
          </Button>
        )}
      </div>

      {allocMode === 'split' && (
        <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-3 flex flex-wrap items-end gap-3">
          <div className="w-48">
            <Field label={t('Amount to split', 'المبلغ للتوزيع')} hint={`${selectedIds.length} ${t('months chosen', 'أشهر مختارة')}`}>
              <Input
                type="number"
                min="0"
                max={total}
                step="0.01"
                value={splitTargetAmount}
                onChange={(e) => setSplitTargetAmount(e.target.value)}
                placeholder="5000.00"
              />
            </Field>
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={!selectedIds.length}
            onClick={() => applyDistribution('oldest', selectedIds, splitTargetAmount)}
          >
            {t('Distribute (oldest first)', 'توزيع (الأقدم أولاً)')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!selectedIds.length}
            onClick={() => applyDistribution('equal', selectedIds, splitTargetAmount)}
          >
            {t('Split evenly', 'توزيع بالتساوي')}
          </Button>
        </div>
      )}

      <Table
        rows={months}
        rowKey="fee_id"
        columns={[
          {
            key: 'month',
            label: t('Month', 'الشهر'),
            render: (m) => (
              <div className="flex items-center gap-2">
                {monthLabel(m.month)}
                {m.overdue && <Badge tone="red">{t('Overdue', 'متأخر')}</Badge>}
                {m.month === currentMonth() && <Badge tone="blue">{t('Current', 'الحالي')}</Badge>}
              </div>
            ),
          },
          { key: 'invoice_no', label: t('Invoice', 'الفاتورة'), render: (m) => <span className="font-mono text-xs">{m.invoice_no || '—'}</span> },
          { key: 'due_date', label: t('Due date', 'تاريخ الاستحقاق'), render: (m) => formatDate(m.due_date) },
          { key: 'total_due', label: t('Total', 'الإجمالي'), render: (m) => <Num>{formatMoney(m.total_due)}</Num> },
          { key: 'paid', label: t('Paid', 'المدفوع'), render: (m) => <Num>{formatMoney(m.paid)}</Num> },
          { key: 'balance', label: t('Remaining', 'المتبقي'), render: (m) => <Num className="text-amber-300">{formatMoney(m.balance)}</Num> },
          ...(allocMode === 'split'
            ? [
                {
                  key: 'pay_now',
                  label: t('Pay now', 'المدفوع الآن'),
                  render: (m) => {
                    const val = splitMap[m.fee_id] ?? '';
                    const over = val !== '' && cents(val) > cents(m.balance);
                    return (
                      <div className="flex items-center gap-1 min-w-[10rem]">
                        <Input
                          type="number"
                          min="0"
                          max={num(m.balance)}
                          step="0.01"
                          value={val}
                          onChange={(e) => setMonthSplit(m.fee_id, e.target.value)}
                          placeholder="0.00"
                          className={over ? 'border-red-500' : ''}
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setMonthSplit(m.fee_id, num(m.balance).toFixed(2))}
                        >
                          {t('Full', 'كامل')}
                        </Button>
                      </div>
                    );
                  },
                },
                {
                  key: 'after',
                  label: t('After', 'بعد الدفع'),
                  render: (m) => {
                    const row = split.rows.find((r) => r.fee_id === m.fee_id);
                    const rem = row ? row.balance_after : num(m.balance);
                    const st = row ? row.status_after : (num(m.paid) > 0 ? 'partial' : 'unpaid');
                    return (
                      <div className="flex items-center gap-1.5">
                        {st === 'paid' && <Badge tone="green">{t('Paid', 'مدفوع')}</Badge>}
                        {st === 'partial' && <Badge tone="amber">{t('Partial', 'جزئي')}</Badge>}
                        {st === 'unpaid' && <Badge tone="red">{t('Unpaid', 'غير مدفوع')}</Badge>}
                        {rem > 0 && <Num className="text-xs text-gray-300">{formatMoney(rem)}</Num>}
                      </div>
                    );
                  },
                },
              ]
            : []),
        ]}
      />

      <div className="rounded-xl border border-gray-800 p-4 bg-gray-900/40 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={t('Amount', 'المبلغ')} hint={`${t('Maximum', 'الحد الأقصى')}: ${formatMoney(total)}`}>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={allocMode === 'split' ? amount.toFixed(2) : form.amount}
              readOnly={allocMode === 'split'}
              onChange={(e) => set({ amount: e.target.value })}
            />
          </Field>
          {allocMode === 'auto' && (
            <div className="flex flex-wrap items-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => set({ amount: oldest.toFixed(2) })}>
                {t('Oldest month', 'أقدم شهر')}
              </Button>
              {upToNow > 0 && (
                <Button size="sm" variant="secondary" onClick={() => set({ amount: upToNow.toFixed(2) })}>
                  {t('Up to this month', 'حتى هذا الشهر')}
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={() => set({ amount: total.toFixed(2) })}>
                {t('All arrears', 'كل المتأخرات')}
              </Button>
            </div>
          )}
          <Field label={t('Method', 'طريقة الدفع')}>
            <Select
              value={form.method}
              onChange={(e) => set({ method: e.target.value })}
              options={MANUAL_METHODS.map((m) => ({ value: m, label: labelOf(PAYMENT_METHODS, m, t) }))}
            />
          </Field>
          <Field label={needsRef ? t('Reference (required)', 'المرجع (مطلوب)') : t('Reference', 'المرجع')}>
            <Input value={form.reference} onChange={(e) => set({ reference: e.target.value })} placeholder={t('Cheque / transfer no.', 'رقم الشيك / التحويل')} />
          </Field>
          <Field label={t('Paid by (payer name)', 'الدافع (اسم الدافع)')}>
            <Input value={form.payer} onChange={(e) => set({ payer: e.target.value })} placeholder={t('e.g. Mother', 'مثال: الأم')} />
          </Field>
          <Field label={t('Payment date', 'تاريخ الدفع')}>
            <Input type="date" max={today()} value={form.date} onChange={(e) => set({ date: e.target.value })} />
          </Field>
        </div>
        <Field label={t('Notes', 'ملاحظات')}>
          <Textarea rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
        {tooMuch && <p className="text-xs text-red-400">{t('Amount exceeds the total arrears.', 'المبلغ يتجاوز إجمالي المتأخرات.')}</p>}
        {needsRef && !form.reference.trim() && (
          <p className="text-xs text-amber-400">{t('A reference is required for non-cash payments.', 'المرجع مطلوب للمدفوعات غير النقدية.')}</p>
        )}
      </div>

      {amount > 0 && !tooMuch && (
        <div className="rounded-xl border border-emerald-900 bg-emerald-950/30 p-4 space-y-3">
          <h4 className="text-sm font-semibold text-emerald-300">
            {allocMode === 'split'
              ? t('Allocation preview (split across months)', 'معاينة التوزيع (موزع على الأشهر)')
              : t('Allocation preview (oldest month first)', 'معاينة التوزيع (الأقدم أولاً)')}
          </h4>
          <Table
            rows={preview.rows.filter((r) => r.paid_now > 0)}
            rowKey="fee_id"
            columns={[
              { key: 'month', label: t('Month', 'الشهر'), render: (r) => monthLabel(r.month) },
              { key: 'paid_now', label: t('Paid now', 'المدفوع الآن'), render: (r) => <Num>{formatMoney(r.paid_now)}</Num> },
              {
                key: 'balance_after',
                label: t('Balance after', 'الرصيد بعد الدفع'),
                render: (r) => (r.balance_after > 0 ? <Num>{formatMoney(r.balance_after)}</Num> : <Badge tone="green">{t('Paid', 'مدفوع')}</Badge>),
              },
            ]}
          />
          <div className="text-sm text-gray-300">
            {t('Arrears left after this payment', 'المتأخرات المتبقية بعد هذه الدفعة')}:{' '}
            <span className={arrearsLeft > 0 ? 'text-amber-300 font-bold' : 'text-emerald-300 font-bold'}>{formatMoney(arrearsLeft)}</span>
          </div>
        </div>
      )}

      <div className="flex justify-end">
        <Button onClick={() => setConfirming(true)} disabled={!valid || busy}>
          {t('Review & receive', 'مراجعة واستلام')}
        </Button>
      </div>

      <Modal
        open={confirming}
        title={t('Confirm payment', 'تأكيد الدفعة')}
        onClose={() => !busy && setConfirming(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={busy}>
              {t('Cancel', 'إلغاء')}
            </Button>
            <Button onClick={submit} disabled={busy}>
              {busy ? t('Saving…', 'جارٍ الحفظ…') : t('Receive payment', 'استلام دفعة')}
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-sm text-gray-300">
          <div className="flex justify-between gap-4">
            <span>{t('Amount', 'المبلغ')}</span>
            <strong className="text-white">{formatMoney(amount)}</strong>
          </div>
          <div className="flex justify-between gap-4">
            <span>{t('Method', 'طريقة الدفع')}</span>
            <span>{labelOf(PAYMENT_METHODS, form.method, t)}</span>
          </div>
          {form.reference.trim() && (
            <div className="flex justify-between gap-4">
              <span>{t('Reference', 'المرجع')}</span>
              <span>{form.reference.trim()}</span>
            </div>
          )}
          {preview.rows
            .filter((r) => r.paid_now > 0)
            .map((r) => (
              <div key={r.fee_id} className="flex justify-between gap-4 text-xs">
                <span>{monthLabel(r.month)}</span>
                <span className="tabular-nums">{formatMoney(r.paid_now)}</span>
              </div>
            ))}
          <div className="flex justify-between gap-4 border-t border-gray-800 pt-2">
            <span>{t('Arrears left after this payment', 'المتأخرات المتبقية بعد هذه الدفعة')}</span>
            <strong className="text-amber-300">{formatMoney(arrearsLeft)}</strong>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function RecentReceipts({ refreshKey }) {
  const { t } = useLang();
  const { isAccountant, user } = useAuth();
  const [reversing, setReversing] = useState(null);
  const [state, reload] = useAsync(async () => {
    const rows =
      (await query('fee_receipts', (q) => {
        let b = q.select('id, receipt_no, student_id, amount, currency, method, reference, payer_name, paid_at, status, public_token');
        if (user?.orgId) b = b.eq('org_id', user.orgId);
        return b.order('paid_at', { ascending: false }).limit(30);
      })) || [];
    const people = await profilesMap(rows.map((r) => r.student_id));
    return rows.map((r) => ({ ...r, student: people[r.student_id] }));
  }, [refreshKey, user?.orgId]);

  return (
    <Card title={t('Recent receipts', 'أحدث الإيصالات')} actions={<Button size="sm" variant="ghost" onClick={reload}>{t('Refresh', 'تحديث')}</Button>}>
      <AsyncView state={state}>
        {(rows) => (
          <Table
            rows={rows || []}
            empty={t('No receipts yet', 'لا توجد إيصالات بعد')}
            columns={[
              {
                key: 'receipt_no',
                label: t('Receipt', 'الإيصال'),
                render: (r) => (
                  <div>
                    <div className="font-mono text-xs">{r.receipt_no}</div>
                    <div className="text-xs text-gray-500">{formatDate(r.paid_at)}</div>
                  </div>
                ),
              },
              {
                key: 'student',
                label: t('Student', 'الطالب'),
                render: (r) => (
                  <div>
                    <div>{r.student?.full_name || '—'}</div>
                    <div className="text-xs text-gray-500">
                      {r.student?.index_number || ''}
                      {r.payer_name ? ` · ${r.payer_name}` : ''}
                    </div>
                  </div>
                ),
              },
              { key: 'amount', label: t('Amount', 'المبلغ'), render: (r) => <Num>{formatMoney(r.amount, r.currency || 'LKR')}</Num> },
              { key: 'method', label: t('Method', 'طريقة الدفع'), render: (r) => labelOf(PAYMENT_METHODS, r.method, t) },
              { key: 'status', label: t('Status', 'الحالة'), render: (r) => <StatusBadge status={r.status} /> },
              {
                key: 'actions',
                label: '',
                render: (r) => (
                  <div className="flex gap-1 justify-end flex-wrap">
                    <Button size="sm" variant="ghost" onClick={() => printReceiptById(r.id, r)}>
                      {t('Print', 'طباعة')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => shareReceiptByIdViaWhatsapp(r.id, r)}>
                      {t('WhatsApp', 'واتساب')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => openReceiptPdf(r.public_token)}>
                      {t('PDF', 'PDF')}
                    </Button>
                    {isAccountant && r.status === 'posted' && (
                      <Button size="sm" variant="danger" onClick={() => setReversing(r)}>
                        {t('Reverse', 'عكس')}
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        )}
      </AsyncView>
      <ConfirmModal
        open={Boolean(reversing)}
        title={t('Reverse receipt', 'عكس الإيصال')}
        message={
          reversing
            ? `${reversing.receipt_no} · ${formatMoney(reversing.amount)} — ${t(
                'All allocations of this receipt will be reversed and the arrears restored.',
                'سيتم عكس جميع توزيعات هذا الإيصال واستعادة المتأخرات.',
              )}`
            : ''
        }
        requireReason
        confirmLabel={t('Reverse', 'عكس')}
        onClose={() => setReversing(null)}
        onConfirm={async (reason) => {
          const ok = await runAction(
            () => rpc('reverse_fee_receipt', { p_receipt: reversing.id, p_reason: reason }),
            t('Receipt reversed', 'تم عكس الإيصال'),
          );
          if (ok) reload();
          return ok;
        }}
      />
    </Card>
  );
}

export default function FeeReceive() {
  const { t } = useLang();
  const { user, isFinanceStaff, isFeeStaff } = useAuth();
  const canManageFees = Boolean(isFeeStaff ?? isFinanceStaff);
  const org = useOrg(user?.orgId);
  const [studentId, setStudentId] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [arrears, reloadArrears] = useAsync(
    async () => {
      if (!studentId) return null;
      const [arr, fees] = await Promise.all([
        rpc('student_arrears', { p_student: studentId }),
        query('student_fees', (q) =>
          q.select('id, month, total_due, paid_amount, status, cancelled_at')
            .eq('student_id', studentId)
            .is('cancelled_at', null)
            .order('month', { ascending: true }),
        ),
      ]);
      return { arrears: arr, allFees: fees || [] };
    },
    [studentId, refreshKey],
  );

  const another = () => {
    setReceipt(null);
    setStudentId(null);
  };

  return (
    <div className="space-y-6">
      {receipt ? (
        <ReceiptSuccess receipt={receipt} org={org} onAnother={another} />
      ) : (
        <Card title={t('Receive payment', 'استلام دفعة')}>
          {!canManageFees && (
            <p className="text-sm text-amber-300 mb-3">{t('Only finance staff can receive payments.', 'فقط موظفو المالية يمكنهم استلام المدفوعات.')}</p>
          )}
          <div className="max-w-xl mb-4">
            <StudentPicker value={studentId} onChange={setStudentId} />
          </div>
          {studentId ? (
            <AsyncView state={arrears}>
              {(data) =>
                data?.arrears ? (
                  <PaymentPanel
                    key={`${studentId}-${refreshKey}`}
                    studentId={studentId}
                    arrears={data.arrears}
                    allFees={data.allFees}
                    onReceived={(r) => {
                      setReceipt(r);
                      setRefreshKey((k) => k + 1);
                    }}
                  />
                ) : (
                  <EmptyState text={t('No arrears information.', 'لا توجد معلومات عن المتأخرات.')} />
                )
              }
            </AsyncView>
          ) : (
            <EmptyState text={t('Select a student to see open months and arrears.', 'اختر طالبًا لعرض الأشهر المفتوحة والمتأخرات.')} />
          )}
          {studentId && arrears.error && (
            <div className="mt-2">
              <Button size="sm" variant="ghost" onClick={reloadArrears}>
                {t('Retry', 'إعادة المحاولة')}
              </Button>
            </div>
          )}
        </Card>
      )}
      <RecentReceipts refreshKey={refreshKey} />
    </div>
  );
}

