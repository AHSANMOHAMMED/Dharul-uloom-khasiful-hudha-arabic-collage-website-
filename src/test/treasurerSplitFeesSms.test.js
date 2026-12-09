import { describe, expect, it } from 'vitest';
import { buildSplitAllocations } from '../components/erp/finance/receiptActions';
import { buildFeeReceiptSmsPayload } from '../lib/smsPayload';

describe('Split-arrears allocation & SMS receipt payload', () => {
  it('splits a payment across specific months and computes remaining per month', () => {
    const months = [
      { fee_id: 'f-jan', month: '2026-01', balance: 2500 },
      { fee_id: 'f-feb', month: '2026-02', balance: 5000 },
      { fee_id: 'f-mar', month: '2026-03', balance: 5000 },
      { fee_id: 'f-apr', month: '2026-04', balance: 5000 },
    ];

    const res = buildSplitAllocations(months, {
      'f-jan': '2500.00',
      'f-feb': '2500.00',
      'f-mar': '',
      'f-apr': '5000.00',
    });

    expect(res.hasError).toBe(false);
    expect(res.totalAmount).toBe(10000);
    expect(res.allocations).toEqual([
      { fee_id: 'f-jan', amount: 2500 },
      { fee_id: 'f-feb', amount: 2500 },
      { fee_id: 'f-apr', amount: 5000 },
    ]);
    expect(res.rows.map((r) => ({ month: r.month, paid_now: r.paid_now, balance_after: r.balance_after }))).toEqual([
      { month: '2026-01', paid_now: 2500, balance_after: 0 },
      { month: '2026-02', paid_now: 2500, balance_after: 2500 },
      { month: '2026-03', paid_now: 0, balance_after: 5000 },
      { month: '2026-04', paid_now: 5000, balance_after: 0 },
    ]);
  });

  it('flags an error when split amount exceeds a month balance', () => {
    const months = [{ fee_id: 'f-jan', month: '2026-01', balance: 2500 }];
    const res = buildSplitAllocations(months, { 'f-jan': '3000' });
    expect(res.hasError).toBe(true);
  });

  it('builds SMS payload with month(s), amount, student name, guardian name, and PDF link', () => {
    const sms = buildFeeReceiptSmsPayload({
      receipt: {
        receipt_no: 'RCP-202604-0001',
        amount: 10000,
        arrears_after: 7500,
        currency: 'LKR',
        public_token: '0123456789abcdef0123456789abcdef',
        organization: { short_name: 'KASHIFUL' },
        student: {
          full_name: 'Muhammad Yusuf',
          index_number: 'KH-104',
          guardian_name: 'Abdul Rahman',
        },
        allocations: [
          { month: '2026-01', month_label: 'January 2026', paid_now: 2500, balance_after: 0 },
          { month: '2026-02', month_label: 'February 2026', paid_now: 2500, balance_after: 2500 },
        ],
      },
      pdfUrl: 'https://example.supabase.co/functions/v1/receipt-pdf?t=0123456789abcdef0123456789abcdef&download=1',
    });

    expect(sms).toContain('KASHIFUL');
    expect(sms).toContain('Muhammad Yusuf (KH-104)');
    expect(sms).toContain('Guardian: Abdul Rahman.');
    expect(sms).toContain('January 2026: LKR 2,500.00 (paid)');
    expect(sms).toContain('February 2026: LKR 2,500.00 (rem LKR 2,500.00)');
    expect(sms).toContain('Amount: LKR 10,000.00.');
    expect(sms).toContain('PDF: https://example.supabase.co/functions/v1/receipt-pdf?t=0123456789abcdef0123456789abcdef&download=1');
  });
});
