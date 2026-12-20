import { describe, expect, it } from 'vitest';
import {
  buildSplitAllocations,
  distributeSplitAcrossMonths,
  statusAfterPayment,
} from '../components/erp/finance/receiptActions';
import {
  buildFeeReceiptSmsPayload,
  buildFeeReceiptWhatsappPayload,
  whatsappFeeReceiptUrl,
} from '../lib/smsPayload';

describe('Treasurer split-arrears and post-payment payloads', () => {
  const sampleMonths = [
    { fee_id: 'f1', month: '2026-01', total_due: 5000, paid: 1000, balance: 4000 },
    { fee_id: 'f2', month: '2026-02', total_due: 5000, paid: 0, balance: 5000 },
    { fee_id: 'f3', month: '2026-03', total_due: 5000, paid: 0, balance: 5000 },
  ];

  it('distributes 5,000 across selected months (oldest-first) and updates statuses accurately', () => {
    const chosen = [sampleMonths[0], sampleMonths[2]]; // Jan (4,000) + Mar (5,000)
    const map = distributeSplitAcrossMonths(chosen, 5000, 'oldest');
    expect(map).toEqual({ f1: '4000.00', f3: '1000.00' });

    const split = buildSplitAllocations(sampleMonths, map);
    expect(split.totalAmount).toBe(5000);
    expect(split.hasError).toBe(false);
    expect(split.allocations).toEqual([
      { fee_id: 'f1', amount: 4000 },
      { fee_id: 'f3', amount: 1000 },
    ]);

    const statuses = Object.fromEntries(split.rows.map((r) => [r.fee_id, r.status_after]));
    expect(statuses).toEqual({
      f1: 'paid',
      f2: 'unpaid',
      f3: 'partial',
    });
  });

  it('distributes 5,000 evenly across selected months', () => {
    const chosen = [sampleMonths[0], sampleMonths[1]];
    const map = distributeSplitAcrossMonths(chosen, 5000, 'equal');
    expect(map).toEqual({ f1: '2500.00', f2: '2500.00' });
    expect(statusAfterPayment(sampleMonths[0], 2500)).toBe('partial');
    expect(statusAfterPayment(sampleMonths[0], 4000)).toBe('paid');
    expect(statusAfterPayment(sampleMonths[1], 0)).toBe('unpaid');
  });

  it('builds WhatsApp and SMS payloads with student, guardian, months, amount, and PDF link', () => {
    const receipt = {
      id: 'r1',
      receipt_no: 'RCP-2026-0001',
      amount: 5000,
      currency: 'LKR',
      arrears_after: 9000,
      public_token: 'tok-abc',
      organization: { short_name: 'Kashiful Hudha' },
      student: {
        full_name: 'Ahsan Ali',
        index_number: 'KH-042',
        guardian_name: 'Ibrahim Ali',
        guardian_phone: '+94771234567',
      },
      allocations: [
        { month: '2026-01', month_label: 'January 2026', paid_now: 4000, balance_after: 0 },
        { month: '2026-03', month_label: 'March 2026', paid_now: 1000, balance_after: 4000 },
      ],
    };

    const wa = buildFeeReceiptWhatsappPayload({
      receipt,
      pdfUrl: 'https://example.com/r.pdf',
      publicUrl: 'https://example.com/r/tok-abc',
    });
    expect(wa).toContain('Kashiful Hudha');
    expect(wa).toContain('RCP-2026-0001');
    expect(wa).toContain('Ahsan Ali (KH-042)');
    expect(wa).toContain('Ibrahim Ali');
    expect(wa).toContain('January 2026');
    expect(wa).toContain('March 2026');
    expect(wa).toContain('5,000.00');
    expect(wa).toContain('Remaining Balance: LKR 9,000.00');
    expect(wa).toContain('PDF Receipt: https://example.com/r.pdf');
    expect(wa).toContain('View Receipt: https://example.com/r/tok-abc');

    const waUrl = whatsappFeeReceiptUrl('+94771234567', wa);
    expect(waUrl.startsWith('https://wa.me/94771234567?text=')).toBe(true);
    expect(whatsappFeeReceiptUrl('0771234567', wa).startsWith('https://wa.me/94771234567?text=')).toBe(true);

    const sms = buildFeeReceiptSmsPayload({ receipt, pdfUrl: 'https://example.com/r.pdf' });
    expect(sms).toContain('Ahsan Ali (KH-042)');
    expect(sms).toContain('Guardian: Ibrahim Ali');
    expect(sms).toContain('https://example.com/r.pdf');
  });
});
