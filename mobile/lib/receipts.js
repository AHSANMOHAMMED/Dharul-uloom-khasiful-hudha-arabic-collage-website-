import { SUPABASE_URL } from './supabase';

export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'cheque', 'online', 'other'];

/** Public PDF of a receipt (the 128-bit token is the credential). */
export function receiptPdfUrl(token, { download = false } = {}) {
  if (!token || !SUPABASE_URL) return null;
  const base = `${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/receipt-pdf?t=${encodeURIComponent(token)}`;
  return download ? `${base}&download=1` : base;
}

/** Translated label for a payment method, falling back to the raw value. */
export function methodLabel(t, method) {
  if (!method) return '—';
  const key = `method.${method}`;
  const label = t(key);
  return label === key ? String(method).replace(/_/g, ' ') : label;
}

/**
 * Format a receipt message for WhatsApp, SMS, or native Share sheet.
 * Includes organization, student, guardian, allocated months, amount, arrears left, receipt no, and PDF link.
 */
export function buildReceiptShareText(receipt, moneyFn, orgFallback = 'Kashiful Hudha') {
  if (!receipt) return '';
  const cur = receipt.currency || 'LKR';
  const fmt = (val) => (moneyFn ? moneyFn(val, cur) : `${cur} ${Number(val || 0).toFixed(2)}`);
  const org = receipt.organization?.short_name || receipt.organization?.name_en || orgFallback;
  const st = receipt.student || {};
  const studentName = st.full_name || 'Student';
  const idx = st.index_number ? ` (${st.index_number})` : '';
  const guardian =
    String(st.guardian_name || '').trim()
    || String(st.parents?.[0] || '').trim()
    || String(receipt.payer_name || '').trim()
    || '';

  const allocations = Array.isArray(receipt.allocations) ? receipt.allocations : [];
  const monthsSummary = allocations.length
    ? allocations
        .map((a) => {
          const label = a.month_label || a.month;
          const paid = fmt(a.paid_now);
          const rem = Number(a.balance_after || 0);
          return rem > 0 ? `${label}: ${paid} (rem ${fmt(rem)})` : `${label}: ${paid} (paid)`;
        })
        .join('; ')
    : receipt.month || 'Fee payment';

  const pdfUrl = receiptPdfUrl(receipt.public_token, { download: true });

  return [
    `${org}: Payment received for ${studentName}${idx}.`,
    guardian ? `Guardian: ${guardian}.` : '',
    `Months: ${monthsSummary}.`,
    `Amount: ${fmt(receipt.amount)}.`,
    receipt.arrears_after != null ? `Arrears left: ${fmt(receipt.arrears_after)}.` : '',
    receipt.receipt_no ? `Receipt: ${receipt.receipt_no}.` : '',
    receipt.status === 'reversed' ? 'STATUS: REVERSED.' : '',
    pdfUrl ? `PDF: ${pdfUrl}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
