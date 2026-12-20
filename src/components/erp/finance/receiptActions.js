import { toast } from 'react-toastify';
import { tx } from '../../../lib/tx';
import { rpc } from '../../../lib/erp/rpc';
import { num, runAction } from '../../../lib/erp/financeApi';
import { printReceipt, receiptPdfUrl, receiptPublicUrl } from '../../../lib/receiptPrint';
import { buildFeeReceiptWhatsappPayload, whatsappFeeReceiptUrl } from '../../../lib/smsPayload';
import { getSlipSettings } from '../../../lib/slip/slipSettings';
import { printSlip } from '../../../lib/slip/slipRender';
import { feeReceiptSlip } from '../../../lib/slip/slipModels';

const cents = (v) => Math.round(num(v) * 100);

/** Client-side mirror of receive_student_payment: oldest open month first. */
export function allocateOldestFirst(months, amount) {
  let left = Math.max(cents(amount), 0);
  const sorted = [...(months || [])].sort(
    (a, b) => String(a.month).localeCompare(String(b.month)) || String(a.due_date || '').localeCompare(String(b.due_date || '')),
  );
  const rows = sorted.map((m) => {
    const bal = Math.max(cents(m.balance), 0);
    const take = Math.min(left, bal);
    left -= take;
    const paidNow = take / 100;
    return { ...m, paid_now: paidNow, balance_after: (bal - take) / 100, status_after: statusAfterPayment(m, paidNow) };
  });
  return { rows, unallocated: left / 100 };
}

export function buildSplitAllocations(months, allocationMap = {}) {
  let totalCents = 0;
  let hasError = false;
  const allocations = [];
  const rows = (months || []).map((m) => {
    const balCents = Math.max(cents(m.balance), 0);
    const raw = allocationMap[m.fee_id];
    const takeCents = raw === '' || raw === null || raw === undefined ? 0 : cents(raw);
    const invalid = takeCents < 0 || takeCents > balCents;
    if (invalid) hasError = true;
    const validTake = Math.max(0, Math.min(takeCents, balCents));
    totalCents += validTake;
    if (validTake > 0 && !invalid) {
      allocations.push({ fee_id: m.fee_id, amount: validTake / 100 });
    }
    return {
      ...m,
      paid_now: validTake / 100,
      balance_after: Math.max(0, balCents - validTake) / 100,
      status_after: statusAfterPayment(m, validTake / 100),
      invalid,
    };
  });
  return { rows, allocations, totalAmount: totalCents / 100, hasError };
}

export function statusAfterPayment(monthRow, paidNow = 0) {
  const due = cents(monthRow?.total_due ?? monthRow?.balance ?? 0);
  const alreadyPaid = cents(monthRow?.paid ?? monthRow?.paid_amount ?? 0);
  const nowCents = cents(paidNow);
  const totalPaid = alreadyPaid + nowCents;
  if (due > 0 && totalPaid >= due) return 'paid';
  if (totalPaid > 0) return 'partial';
  return 'unpaid';
}

/**
 * Distribute a lump-sum payment amount across a chosen subset of open months.
 * strategy: 'oldest' (chronological fill) | 'equal' (even split capped by each month's balance).
 */
export function distributeSplitAcrossMonths(selectedMonths, amount, strategy = 'oldest') {
  const sorted = [...(selectedMonths || [])].sort(
    (a, b) => String(a.month).localeCompare(String(b.month)) || String(a.due_date || '').localeCompare(String(b.due_date || '')),
  );
  const maxCents = sorted.reduce((s, m) => s + Math.max(cents(m.balance), 0), 0);
  let left = Math.min(Math.max(cents(amount), 0), maxCents);
  const map = {};

  if (strategy === 'equal' && sorted.length > 0 && left > 0) {
    const remaining = new Map(sorted.map((m) => [m.fee_id, Math.max(cents(m.balance), 0)]));
    const alloc = new Map(sorted.map((m) => [m.fee_id, 0]));
    while (left > 0) {
      const open = sorted.filter((m) => remaining.get(m.fee_id) > 0);
      if (!open.length) break;
      const share = Math.floor(left / open.length);
      if (share === 0) {
        for (const m of open) {
          if (left <= 0) break;
          const cap = remaining.get(m.fee_id);
          const take = Math.min(1, cap);
          alloc.set(m.fee_id, alloc.get(m.fee_id) + take);
          remaining.set(m.fee_id, cap - take);
          left -= take;
        }
        break;
      }
      let moved = 0;
      for (const m of open) {
        const cap = remaining.get(m.fee_id);
        const take = Math.min(share, cap);
        alloc.set(m.fee_id, alloc.get(m.fee_id) + take);
        remaining.set(m.fee_id, cap - take);
        left -= take;
        moved += take;
      }
      if (moved === 0) break;
    }
    sorted.forEach((m) => {
      const c = alloc.get(m.fee_id) || 0;
      if (c > 0) map[m.fee_id] = (c / 100).toFixed(2);
    });
    return map;
  }

  for (const m of sorted) {
    if (left <= 0) break;
    const bal = Math.max(cents(m.balance), 0);
    const take = Math.min(left, bal);
    if (take > 0) {
      map[m.fee_id] = (take / 100).toFixed(2);
      left -= take;
    }
  }
  return map;
}

export function openReceiptPdf(token, { download = false } = {}) {
  const url = receiptPdfUrl(token, { download });
  if (url) window.open(url, '_blank', 'noopener');
  else toast.error(tx('خدمة PDF غير مهيأة.', 'PDF service is not configured.'));
}

export async function copyReceiptPdfLink(token, t) {
  const url = receiptPdfUrl(token, { download: true });
  if (!url) {
    toast.error(tx('خدمة PDF غير مهيأة.', 'PDF service is not configured.'));
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    toast.success(t('PDF receipt link copied', 'تم نسخ رابط PDF للإيصال'));
  } catch {
    toast.info(url);
  }
}

export async function copyReceiptLink(token, t) {
  const url = receiptPublicUrl(token);
  try {
    await navigator.clipboard.writeText(url);
    toast.success(t('Receipt link copied', 'تم نسخ رابط الإيصال'));
  } catch {
    toast.info(url);
  }
}

/**
 * Load the full receipt JSON (fee_receipt_details) and print the official slip.
 * payer_name is not part of the receipt JSON, so callers pass it from fee_receipts.
 */
export async function printReceiptById(id, extra = {}, opts = {}) {
  const res = await runAction(() => rpc('fee_receipt_details', { p_receipt: id }));
  if (res && typeof res === 'object') {
    const merged = { ...res, payer_name: res.payer_name ?? extra.payer_name ?? null };
    printWithPrinter(merged, opts.printer, opts);
    return merged;
  }
  return null;
}

/**
 * Open WhatsApp with a prefilled fee payment receipt message (receipt number,
 * student/branch name, amount, remaining balance, and PDF/view link).
 */
export function shareReceiptViaWhatsapp(receipt, { phone, orgName, popup } = {}) {
  if (!receipt) return null;
  const text = buildFeeReceiptWhatsappPayload({ receipt, orgName });
  const targetPhone = phone ?? receipt.student?.guardian_phone ?? receipt.student?.phone ?? '';
  const url = whatsappFeeReceiptUrl(targetPhone, text);
  if (popup && !popup.closed) {
    popup.opener = null;
    popup.location.href = url;
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
  return { url, text, phone: targetPhone };
}

/**
 * Load full receipt JSON (fee_receipt_details) and open WhatsApp share.
 * Pre-opens a blank window synchronously to avoid pop-up blockers after async RPC.
 */
export async function shareReceiptByIdViaWhatsapp(id, extra = {}, opts = {}) {
  if (!id) return null;
  const popup = typeof window !== 'undefined' ? window.open('', '_blank') : null;
  const res = await runAction(() => rpc('fee_receipt_details', { p_receipt: id }));
  if (!res || typeof res !== 'object') {
    if (popup && !popup.closed) popup.close();
    return null;
  }
  const merged = { ...res, payer_name: res.payer_name ?? extra.payer_name ?? null };
  return shareReceiptViaWhatsapp(merged, { ...opts, popup });
}

// ---------------------------------------------------------------------------
// Printing follows this counter's slip printer settings (Printer settings
// dialog): Epson LQ-310 driver slip, raw ESC/P (.prn) or laser / inkjet.
// ---------------------------------------------------------------------------
/** Print with the counter settings, or force a mode: 'lq310' | 'raw' | 'laser'. */
export function printWithPrinter(receipt, mode, opts = {}) {
  if (!receipt) return;
  const s = getSlipSettings();
  const m = ['lq310', 'raw', 'laser'].includes(mode) ? mode : s.mode;
  if (m === 'laser') {
    return printReceipt(receipt, { ...opts, copies: s.copies, paper: s.paper === 'a4' ? 'A4' : 'A5' });
  }
  return printSlip(feeReceiptSlip(receipt), { mode: m });
}

/** Raw ESC/P job for the Epson LQ-310 (printer fonts, fastest). */
export function downloadPrn(receipt) {
  printSlip(feeReceiptSlip(receipt), { mode: 'raw' });
}
