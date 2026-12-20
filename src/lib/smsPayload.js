import { monthLabel, receiptPdfUrl, receiptPublicUrl } from './receiptPrint';
import { smsEncodingInfo } from './smsCost';

function formatAmount(amount, currency = 'LKR') {
  const n = Number(amount || 0);
  return `${currency} ${n.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Build the fee-receipt SMS payload containing:
 * - Organization / sender name
 * - Student name (+ index number if present)
 * - Guardian name (from student_details.guardian_name or linked parent)
 * - Payment month(s) with paid amount and remaining balance per month
 * - Total amount paid and remaining arrears
 * - Downloadable PDF receipt link (falling back to public verification URL)
 */
export function buildFeeReceiptSmsPayload({ receipt, orgName, pdfUrl, publicUrl } = {}) {
  if (!receipt) return '';
  const cur = receipt.currency || 'LKR';
  const org = orgName || receipt.organization?.short_name || receipt.organization?.name_en || 'College';
  const studentName = receipt.student?.full_name || 'Student';
  const idx = receipt.student?.index_number ? ` (${receipt.student.index_number})` : '';
  const guardianName =
    String(receipt.student?.guardian_name || '').trim()
    || String(receipt.student?.parents?.[0] || '').trim()
    || String(receipt.payer_name || '').trim()
    || '';

  const allocations = Array.isArray(receipt.allocations) ? receipt.allocations : [];
  const monthsSummary = allocations.length
    ? allocations
        .map((a) => {
          const label = a.month_label || monthLabel(a.month);
          const paid = formatAmount(a.paid_now, cur);
          const rem = Number(a.balance_after || 0);
          return rem > 0 ? `${label}: ${paid} (rem ${formatAmount(rem, cur)})` : `${label}: ${paid} (paid)`;
        })
        .join('; ')
    : receipt.month
      ? monthLabel(receipt.month)
      : 'Fee payment';

  const resolvedPdfUrl = pdfUrl || (receipt.public_token ? receiptPdfUrl(receipt.public_token, { download: true }) : null);
  const resolvedPublicUrl = publicUrl || (receipt.public_token ? receiptPublicUrl(receipt.public_token) : null);
  const link = resolvedPdfUrl || resolvedPublicUrl || '';

  const parts = [
    `${org}: Payment received for ${studentName}${idx}.`,
    guardianName ? `Guardian: ${guardianName}.` : '',
    `Months: ${monthsSummary}.`,
    `Amount: ${formatAmount(receipt.amount, cur)}.`,
    receipt.arrears_after != null ? `Arrears left: ${formatAmount(receipt.arrears_after, cur)}.` : '',
    receipt.receipt_no ? `Receipt: ${receipt.receipt_no}.` : '',
    link ? `PDF: ${link}` : '',
  ].filter(Boolean);

  return parts.join(' ');
}

export function smsPayloadStats(text) {
  return smsEncodingInfo(text);
}

export function smsShareUrl(phone, body) {
  const cleanPhone = String(phone || '').replace(/[^\d+]/g, '');
  const q = encodeURIComponent(String(body || ''));
  return cleanPhone ? `sms:${cleanPhone}?&body=${q}` : `sms:?&body=${q}`;
}

/**
 * Build a WhatsApp share message with receipt number, student, branch/org name,
 * guardian, months, amount, balance, and receipt PDF/view link.
 */
export function buildFeeReceiptWhatsappPayload({ receipt, orgName, pdfUrl, publicUrl } = {}) {
  if (!receipt) return '';
  const cur = receipt.currency || 'LKR';
  const org = orgName || receipt.organization?.name_en || receipt.organization?.short_name || 'College';
  const studentName = receipt.student?.full_name || 'Student';
  const idx = receipt.student?.index_number ? ` (${receipt.student.index_number})` : '';
  const guardianName =
    String(receipt.student?.guardian_name || '').trim()
    || String(receipt.student?.parents?.[0] || '').trim()
    || String(receipt.payer_name || '').trim()
    || '—';

  const allocations = Array.isArray(receipt.allocations) ? receipt.allocations : [];
  const monthsLines = allocations.length
    ? allocations.map((a) => {
        const label = a.month_label || monthLabel(a.month);
        const paid = formatAmount(a.paid_now, cur);
        const rem = Number(a.balance_after || 0);
        return rem > 0
          ? `  • ${label}: ${paid} (Remaining: ${formatAmount(rem, cur)})`
          : `  • ${label}: ${paid} (Paid)`;
      })
    : [receipt.month ? `  • ${monthLabel(receipt.month)}` : '  • Fee payment'];

  const resolvedPdfUrl = pdfUrl || (receipt.public_token ? receiptPdfUrl(receipt.public_token, { download: true }) : null);
  const resolvedPublicUrl = publicUrl || (receipt.public_token ? receiptPublicUrl(receipt.public_token) : null);
  const link = resolvedPdfUrl || resolvedPublicUrl || '';

  return [
    `*${org} — Fee Payment Receipt*`,
    `Receipt No: ${receipt.receipt_no || '—'}`,
    `Student: ${studentName}${idx}`,
    `Guardian: ${guardianName}`,
    `Amount Paid: *${formatAmount(receipt.amount, cur)}*`,
    receipt.arrears_after != null ? `Remaining Balance: ${formatAmount(receipt.arrears_after, cur)}` : '',
    'Months:',
    ...monthsLines,
    resolvedPdfUrl ? `PDF Receipt: ${resolvedPdfUrl}` : '',
    resolvedPublicUrl && resolvedPublicUrl !== link ? `View Receipt: ${resolvedPublicUrl}` : (!resolvedPdfUrl && resolvedPublicUrl ? `View Receipt: ${resolvedPublicUrl}` : ''),
  ].filter(Boolean).join('\n');
}

export function normalizeWhatsappDigits(phone) {
  const digits = String(phone || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (/^0\d{9}$/.test(digits)) return `94${digits.slice(1)}`;
  return digits;
}

export function whatsappFeeReceiptUrl(phone, text) {
  const digits = normalizeWhatsappDigits(phone);
  const q = encodeURIComponent(String(text || ''));
  return digits ? `https://wa.me/${digits}?text=${q}` : `https://api.whatsapp.com/send?text=${q}`;
}
