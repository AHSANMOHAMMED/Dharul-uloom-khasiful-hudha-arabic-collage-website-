import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase, isSupabaseConfigured } from '../../lib/supabaseClient';
import { cleanArabicWord } from '../../lib/dictionaryApi';
import { getReadingProgress, saveReadingProgress } from '../../lib/libraryUserApi';
import { fetchBookPageFromR2, isR2Configured } from '../../lib/r2BooksApi';
import { tx } from '../../lib/tx';

const HAS_ARABIC = /[ء-يٱ-ۓ]/;
const SENTENCE_SPLIT = /(?<=[.!?؟؛:।])\s+/;

/** paragraphs → sentences → tokens (words + whitespace), each word knowing its sentence. */
function tokenize(content) {
  return String(content || '')
    .replace(/\r/g, '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((para) =>
      para.split(SENTENCE_SPLIT).map((sentence) => ({
        sentence,
        tokens: sentence.split(/(\s+)/).filter((x) => x !== ''),
      })),
    );
}

/**
 * Paginated Arabic page text (R2 JSON or `book_pages`) where every Arabic word is clickable.
 * onWord(word, sentence) is called when the reader taps a word.
 */
export default function TextReader({
  bookId,
  r2Key = null,
  shamelaId = null,
  totalPages: knownTotal,
  externalPage,
  onPageChange,
  onWord,
  fontSize = 24,
  theme = 'paper',
}) {
  useTranslation();
  const [index, setIndex] = useState(1); // 1-based position in page_index order
  const [total, setTotal] = useState(knownTotal || 0);
  const [jump, setJump] = useState('');
  const [selectedKey, setSelectedKey] = useState(null);
  const [state, setState] = useState({ loading: true, page: null, error: null });
  const restoredForBook = useRef(null);

  useEffect(() => {
    setIndex(1);
    onPageChange?.(1);
    restoredForBook.current = null;
    if (!bookId) return undefined;
    let alive = true;
    getReadingProgress(bookId).then((prog) => {
      if (!alive || restoredForBook.current === bookId) return;
      restoredForBook.current = bookId;
      const saved = Number(prog?.last_page);
      if (Number.isFinite(saved) && saved > 1) {
        const clamped = knownTotal ? Math.min(saved, knownTotal) : saved;
        setIndex(clamped);
        onPageChange?.(clamped);
      }
    });
    return () => {
      alive = false;
    };
  }, [bookId, knownTotal, onPageChange]);

  useEffect(() => {
    const p = Number(externalPage?.page);
    if (!Number.isFinite(p) || p < 1) return;
    const clamped = total ? Math.min(p, total) : p;
    restoredForBook.current = bookId;
    setIndex(clamped);
    onPageChange?.(clamped);
  }, [externalPage, total, bookId, onPageChange]);

  useEffect(() => {
    if (knownTotal) setTotal(knownTotal);
  }, [knownTotal]);

  useEffect(() => {
    if (knownTotal || !bookId || !isSupabaseConfigured) return undefined;
    let alive = true;
    supabase
      .from('book_pages')
      .select('id', { count: 'exact', head: true })
      .eq('book_id', bookId)
      .then(({ count }) => alive && setTotal(count || 0));
    return () => {
      alive = false;
    };
  }, [bookId, knownTotal]);

  const load = useCallback(async () => {
    if (!bookId || (!isSupabaseConfigured && !isR2Configured)) {
      setState({ loading: false, page: null, error: null });
      return;
    }
    setState((s) => ({ ...s, loading: true, error: null }));

    // Hybrid R2 + Supabase: prefer Cloudflare R2 JSON (`r2_key` / `shamela_id` / `bookId`) for zero-egress reading
    if (isR2Configured) {
      const r2 = await fetchBookPageFromR2(bookId, index, { r2Key, shamelaId });
      if (r2?.page) {
        if (!knownTotal && r2.totalPages) setTotal(r2.totalPages);
        setState({ loading: false, page: r2.page, error: null });
        return;
      }
    }

    if (!isSupabaseConfigured) {
      setState({ loading: false, page: null, error: null });
      return;
    }
    const { data, error } = await supabase
      .from('book_pages')
      .select('id, page_index, page_label, part, content')
      .eq('book_id', bookId)
      .order('page_index')
      .range(index - 1, index - 1);
    if (error) setState({ loading: false, page: null, error });
    else setState({ loading: false, page: data?.[0] || null, error: null });
  }, [bookId, r2Key, shamelaId, index, knownTotal]);

  useEffect(() => {
    load();
  }, [load]);

  const paragraphs = useMemo(() => tokenize(state.page?.content), [state.page]);

  const go = (n) => {
    const max = total || 1;
    const next = Math.min(Math.max(1, n), max);
    setIndex(next);
    onPageChange?.(next);
    const pct = total > 0 ? Math.min(100, Math.round((next / total) * 10000) / 100) : 0;
    saveReadingProgress(bookId, next, pct);
    if (typeof window !== 'undefined') window.scrollTo?.({ top: 0, behavior: 'smooth' });
  };

  const onClick = (e) => {
    const el = e.target.closest?.('[data-w]');
    if (!el) return;
    const word = cleanArabicWord(el.textContent);
    if (word) {
      setSelectedKey(el.getAttribute('data-k') || null);
      onWord?.(word, el.getAttribute('data-s') || '');
    }
  };

  const onKey = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const el = e.target.closest?.('[data-w]');
      if (el) {
        e.preventDefault();
        onClick(e);
      }
    }
  };

  const submitJump = (e) => {
    e.preventDefault();
    const n = parseInt(jump, 10);
    if (Number.isFinite(n)) go(n);
    setJump('');
  };

  const pageTheme =
    theme === 'dark'
      ? 'border-dark-border bg-dark-surface text-dark-text-primary'
      : theme === 'sepia'
        ? 'border-[#E4D5B7] bg-[#FBF6EA] text-[#3B2E1E]'
        : 'border-gray-200 bg-white text-slate-900';

  const wordHighlight =
    theme === 'dark'
      ? 'hover:bg-amber-500/25 focus:bg-amber-500/25'
      : 'hover:bg-amber-100 focus:bg-amber-100';

  const wordSelected =
    theme === 'dark'
      ? 'bg-emerald-600/35 text-amber-200'
      : 'bg-emerald-100 text-emerald-950';

  const nav = (
    <div className="flex flex-wrap items-center justify-between gap-2" dir="ltr">
      <button
        type="button"
        onClick={() => go(index - 1)}
        disabled={index <= 1 || state.loading}
        className="min-h-[38px] rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50 disabled:opacity-40 touch-manipulation"
      >
        ‹ {tx('السابق', 'Previous')}
      </button>
      <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-slate-600">
        <span className={theme === 'dark' ? 'text-dark-text-primary/80' : ''}>
          {tx('صفحة', 'Page')} {index}
          {total ? ` / ${total}` : ''}
          {state.page?.page_label ? ` · ${tx('رقم الطبعة', 'Printed page')} ${state.page.page_label}` : ''}
          {state.page?.part ? ` · ${tx('الجزء', 'Part')} ${state.page.part}` : ''}
        </span>
        <form onSubmit={submitJump} className="flex items-center gap-1">
          <label className="sr-only" htmlFor={`jump-${bookId}`}>
            {tx('انتقل إلى صفحة', 'Go to page')}
          </label>
          <input
            id={`jump-${bookId}`}
            type="number"
            min="1"
            max={total || undefined}
            value={jump}
            onChange={(e) => setJump(e.target.value)}
            placeholder="#"
            className="w-16 sm:w-20 min-h-[32px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
          />
          <button type="submit" className="min-h-[32px] rounded-lg bg-emerald-700 hover:bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white touch-manipulation">
            {tx('اذهب', 'Go')}
          </button>
        </form>
      </div>
      <button
        type="button"
        onClick={() => go(index + 1)}
        disabled={(total && index >= total) || state.loading}
        className="min-h-[38px] rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50 disabled:opacity-40 touch-manipulation"
      >
        {tx('التالي', 'Next')} ›
      </button>
    </div>
  );

  return (
    <div className="space-y-3">
      {nav}
      <p className={`text-xs ${theme === 'dark' ? 'text-dark-text-primary/70' : 'text-slate-500'}`}>
        {tx('اضغط على أي كلمة لمعرفة معناها بالتاميلية والمعجم الوسيط.', "Tap any word to see its Tamil & Al-Mu'jam al-Waseet meaning.")}
      </p>
      <div className={`min-h-[55vh] sm:min-h-[60vh] rounded-xl border p-4 sm:p-6 md:p-8 transition-colors ${pageTheme}`}>
        {state.loading ? (
          <div className="flex justify-center py-16">
            <div className="h-8 w-8 animate-spin rounded-full border-t-2 border-emerald-600" />
          </div>
        ) : state.error ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            {state.error.message || String(state.error)}
            <button type="button" onClick={load} className="ms-3 font-semibold underline">
              {tx('إعادة المحاولة', 'Retry')}
            </button>
          </div>
        ) : !state.page ? (
          <p className="py-16 text-center opacity-70">{tx('لا يوجد نص لهذه الصفحة.', 'No text for this page.')}</p>
        ) : (
          <div
            dir="rtl"
            lang="ar"
            style={{ fontSize: `${fontSize}px`, lineHeight: 1.9 }}
            className="font-arabic select-text"
            onClick={onClick}
            onKeyDown={onKey}
          >
            {paragraphs.map((sentences, pi) => (
              <p key={pi} className="mb-4">
                {sentences.map((s, si) =>
                  s.tokens.map((tok, ti) => {
                    const tokenKey = `${pi}-${si}-${ti}`;
                    return HAS_ARABIC.test(tok) ? (
                      <span
                        key={`${si}-${ti}`}
                        data-w=""
                        data-k={tokenKey}
                        data-s={s.sentence.slice(0, 400)}
                        role="button"
                        tabIndex={0}
                        className={`cursor-pointer touch-manipulation rounded px-0.5 transition focus:outline-none ${wordHighlight} ${
                          selectedKey === tokenKey ? wordSelected : ''
                        }`}
                      >
                        {tok}
                      </span>
                    ) : (
                      <span key={`${si}-${ti}`}>{tok}</span>
                    );
                  }).concat(si < sentences.length - 1 ? [<span key={`${si}-sp`}> </span>] : []),
                )}
              </p>
            ))}
          </div>
        )}
      </div>
      {nav}
    </div>
  );
}
