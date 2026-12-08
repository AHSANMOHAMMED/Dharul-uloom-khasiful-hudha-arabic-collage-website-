import { toast } from 'react-toastify';
import { tx } from './tx';

/**
 * Print an HTML document without triggering browser pop-up blockers (important
 * when printing happens after an async RPC such as fee_receipt_details).
 * Renders into a hidden iframe, waits for images/fonts, invokes print(), and
 * cleans up after printing. Falls back to window.open if iframe is unavailable.
 */
export function printHtmlDocument(html, { delayMs = 350 } = {}) {
  if (!html || typeof document === 'undefined') return null;

  try {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const win = iframe.contentWindow;
    const doc = win?.document;
    if (!win || !doc) {
      iframe.remove();
      throw new Error('iframe_unavailable');
    }

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      setTimeout(() => {
        try {
          iframe.remove();
        } catch {
          /* ignore */
        }
      }, 1000);
    };

    win.addEventListener('afterprint', cleanup, { once: true });
    doc.open();
    doc.write(html);
    doc.close();

    setTimeout(() => {
      try {
        win.focus();
        win.print();
      } catch {
        const popup = window.open('', '_blank', 'width=860,height=960');
        if (popup) {
          popup.document.write(html);
          popup.document.close();
          popup.focus();
          setTimeout(() => {
            try { popup.print(); } catch { /* manual print button stays */ }
          }, delayMs);
        } else {
          toast.error(tx('تم حظر النافذة المنبثقة: اسمح بالنوافذ المنبثقة للطباعة.', 'Pop-up blocked: allow pop-ups to print.'));
        }
      } finally {
        setTimeout(cleanup, 60000);
      }
    }, delayMs);

    return win;
  } catch {
    const popup = window.open('', '_blank', 'width=860,height=960');
    if (!popup) {
      toast.error(tx('تم حظر النافذة المنبثقة: اسمح بالنوافذ المنبثقة للطباعة.', 'Pop-up blocked: allow pop-ups to print.'));
      return null;
    }
    popup.document.write(html);
    popup.document.close();
    popup.focus();
    setTimeout(() => {
      try { popup.print(); } catch { /* manual print button stays */ }
    }, delayMs);
    return popup;
  }
}
