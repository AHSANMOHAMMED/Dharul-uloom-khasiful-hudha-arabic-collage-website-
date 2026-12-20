import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { rpc, query } from '../lib/erp/rpc';
import { useAuth } from '../context/AuthContext';
import { tx } from '../lib/tx';
import { printReceipt, receiptPdfUrl } from '../lib/receiptPrint';
import { shareReceiptViaWhatsapp } from '../components/erp/finance/receiptActions';
import { printSlip } from '../lib/slip/slipRender';
import { feeReceiptSlip } from '../lib/slip/slipModels';
import ReceiptSlip from '../components/ReceiptSlip';
import PageNavBar from '../components/PageNavBar';
import { portalHomeFor } from '../lib/useHistoryNav';
import Icon from '../components/Icon';

/**
 * /r/:token  — public secret-link receipt (no login; fee_receipt_by_token)
 * /receipt/:id — signed-in receipt view (fee_receipt_details, permission-checked)
 */
export default function ReceiptPublic() {
  useTranslation();
  const { token, id } = useParams();
  const auth = useAuth();
  const { user, isAuthenticated, loading: authLoading } = auth;
  const [state, setState] = useState({ loading: true, receipt: null, error: null });

  const load = useCallback(async () => {
    setState({ loading: true, receipt: null, error: null });
    try {
      let receipt = null;
      if (token) {
        receipt = /^[0-9a-f]{32}$/i.test(token) ? await rpc('fee_receipt_by_token', { p_token: token.toLowerCase() }) : null;
      } else if (id) {
        receipt = await rpc('fee_receipt_details', { p_receipt: id });
        if (receipt && receipt.payer_name === undefined) {
          const rows = await query('fee_receipts', (q) => q.select('payer_name').eq('id', id).limit(1)).catch(() => []);
          receipt = { ...receipt, payer_name: rows?.[0]?.payer_name ?? null };
        }
      }
      setState({ loading: false, receipt: receipt && receipt.receipt_no ? receipt : null, error: null });
    } catch (error) {
      const notFound = /not found/i.test(error?.message || '');
      setState({ loading: false, receipt: null, error: notFound ? null : error });
    }
  }, [token, id]);

  const needsLogin = Boolean(id) && !authLoading && !user;

  useEffect(() => {
    if (id && (authLoading || !user)) return;
    load();
  }, [load, id, authLoading, user]);

  const r = state.receipt;
  const pdf = r ? receiptPdfUrl(r.public_token) : null;
  const portalUrl = isAuthenticated ? portalHomeFor(auth) : '/';
  const homeLabel = isAuthenticated ? tx('بوابتي', 'My portal') : tx('الرئيسية', 'Home');

  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 pb-16 pt-6 sm:pt-8 relative overflow-hidden" dir={tx('rtl', 'ltr')}>
      <div className="mx-auto max-w-3xl space-y-6 relative z-10">
        <PageNavBar
          className="print:hidden"
          home={{ to: portalUrl, label: homeLabel }}
          crumbs={[
            { label: homeLabel, to: portalUrl },
            { label: r?.receipt_no ? `${tx('إيصال', 'Receipt')} ${r.receipt_no}` : tx('إيصال تحصيل الرسوم', 'Fee Receipt') },
          ]}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 block mb-0.5">
              {tx('سند استلام رسمي', 'Official Financial Voucher')}
            </span>
            <h1 className="text-2xl font-serif font-bold text-ink-green-900">
              {tx('إيصال تحصيل الرسوم', 'Tuition & Waqf Fee Receipt')}
            </h1>
          </div>

          {r && (
            <div className="flex flex-wrap gap-2">
              {pdf && (
                <a
                  href={pdf}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-[10px] bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors shadow-xs flex items-center gap-1.5"
                >
                  <Icon name="picture_as_pdf" className="text-[16px]" />
                  <span>{tx('تنزيل PDF', 'Download PDF')}</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => printReceipt(r)}
                className="rounded-[10px] border border-sand-border bg-paper-white px-4 py-2 text-xs font-semibold text-ink-text-primary hover:bg-parchment-50 transition-colors flex items-center gap-1.5"
              >
                <Icon name="print" className="text-[16px]" />
                <span>{tx('طباعة', 'Print')}</span>
              </button>
              <button
                type="button"
                onClick={() => shareReceiptViaWhatsapp(r)}
                className="rounded-[10px] border border-emerald-600/40 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors flex items-center gap-1.5"
              >
                <Icon name="share" className="text-[16px]" />
                <span>{tx('مشاركة عبر واتساب', 'Share via WhatsApp')}</span>
              </button>
              <button
                type="button"
                onClick={() => printSlip(feeReceiptSlip(r), { mode: 'lq310' })}
                className="rounded-[10px] border border-sand-border bg-paper-white px-4 py-2 text-xs font-semibold text-ink-text-primary hover:bg-parchment-50 transition-colors flex items-center gap-1.5"
              >
                <Icon name="receipt_long" className="text-[16px]" />
                {tx('طباعة نقطية (LQ-310)', 'Dot-matrix (LQ-310)')}
              </button>
            </div>
          )}
        </div>

        {needsLogin ? (
          <div className="rounded-[14px] border border-sand-border bg-paper-white p-8 text-center space-y-3 shadow-manuscript-sm">
            <Icon name="lock" className="text-3xl text-brass-gold-500 mx-auto" />
            <p className="text-ink-text-secondary text-sm">
              {tx('سجّل الدخول إلى بوابتك المؤسسية لعرض هذا الإيصال.', 'Sign in to view this receipt.')}
            </p>
            <Link
              to="/login"
              className="mt-2 inline-block rounded-[10px] bg-emerald-700 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors"
            >
              {tx('تسجيل الدخول', 'Sign In')}
            </Link>
          </div>
        ) : state.loading ? (
          <div className="flex justify-center py-16">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-700 border-t-transparent" />
          </div>
        ) : state.error ? (
          <div className="rounded-[14px] border border-feedback-danger/30 bg-feedback-danger/10 p-4 text-xs text-feedback-danger">
            {state.error.message || String(state.error)}
            <button type="button" onClick={load} className="ms-3 font-semibold underline">
              {tx('إعادة المحاولة', 'Retry')}
            </button>
          </div>
        ) : !r ? (
          <div className="rounded-[14px] border border-sand-border bg-paper-white p-8 text-center space-y-2 shadow-manuscript-sm">
            <Icon name="search_off" className="text-3xl text-feedback-warning mx-auto" />
            <h2 className="text-xl font-serif font-bold text-ink-green-900">{tx('الإيصال غير موجود', 'Receipt Not Found')}</h2>
            <p className="text-xs text-ink-text-secondary max-w-md mx-auto">
              {tx(
                'الرابط غير صالح أو لا تملك صلاحية عرض هذا الإيصال. تواصل مع مكتب الحسابات.',
                'The link is invalid or you do not have access to this receipt. Please contact the accounts office.'
              )}
            </p>
          </div>
        ) : (
          <div className="rounded-[14px] border border-sand-border bg-paper-white p-6 shadow-manuscript-md">
            <ReceiptSlip receipt={r} />
          </div>
        )}
      </div>
    </div>
  );
}
