import { useCallback, useEffect, useRef, useState } from 'react';
import { Helmet } from 'react-helmet';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AdvancedSearch from '../components/library/AdvancedSearch';
import BookCard from '../components/library/BookCard';
import { getCategories, searchBooks } from '../lib/booksApi';
import { isSupabaseConfigured } from '../lib/supabaseClient';
import KhatamPattern from '../components/KhatamPattern';
import Icon from '../components/Icon';
import PageNavBar from '../components/PageNavBar';
import { tx } from '../lib/tx';
import { useAuth } from '../context/AuthContext';
import { useFeatures } from '../context/FeatureFlagsContext';
import { portalHomeFor } from '../lib/useHistoryNav';

const PAGE_SIZE = 24;

export default function Library() {
  useTranslation(); // subscribe: re-render on language change
  const auth = useAuth();
  const { loading: authLoading, isAuthenticated, isParent, isApproved, isEmployee, isAdmin, isLibrarian, user } = auth;
  const { enabled } = useFeatures();
  const [searchParams] = useSearchParams();
  const [filters, setFilters] = useState({
    query: searchParams.get('q') || '',
    language: null,
    category: searchParams.get('category') || null,
    author: null,
    page: 1,
  });

  const [categories, setCategories] = useState([]);
  const [books, setBooks] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const sentinelRef = useRef(null);
  const isGuestBlocked = user?.accountType === 'guest' && !isEmployee && !isAdmin && !isLibrarian;
  const libraryDisabled = !enabled('library');
  const libraryBlocked = !authLoading && (!isAuthenticated || isParent);
  const portalUrl = portalHomeFor(auth);

  // ar = Arabic category name stored on the books (the filter value); en = display label
  const featuredDisciplines = [
    { en: 'Tafsir', ar: 'تفسير' },
    { en: 'Hadith', ar: 'حديث' },
    { en: 'Fiqh', ar: 'فقه' },
    { en: 'Aqidah', ar: 'عقيدة' },
    { en: 'Arabic grammar', ar: 'نحو' },
    { en: 'Seerah', ar: 'سيرة' }
  ];
  const resetFilters = () => setFilters({ query: '', language: null, category: null, author: null, page: 1 });

  useEffect(() => {
    if (libraryBlocked) return undefined;
    getCategories().then(setCategories);
  }, [libraryBlocked]);

  useEffect(() => {
    if (libraryBlocked) return undefined;
    let active = true;
    setLoading(true);
    searchBooks({ ...filters, pageSize: PAGE_SIZE }).then(({ books: rows, total: count }) => {
      if (!active) return;
      setTotal(count);
      setBooks((prev) => (filters.page === 1 ? rows : [...prev, ...rows]));
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [filters, libraryBlocked]);

  const hasMore = books.length < total;
  const loadMore = useCallback(() => {
    if (loading || !hasMore) return;
    setFilters((f) => ({ ...f, page: f.page + 1 }));
  }, [loading, hasMore]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return undefined;
    const observer = new IntersectionObserver((entries) => entries[0].isIntersecting && loadMore(), {
      rootMargin: '400px',
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [loadMore]);

  const selectDiscipline = (disc) => {
    setFilters((prev) => ({
      ...prev,
      category: prev.category === disc ? null : disc,
      page: 1
    }));
  };

  // Public visitors and parents do not use the digital library.
  if (libraryBlocked) {
    return <Navigate to={isParent ? '/dashboard' : '/login'} replace state={{ from: '/library' }} />;
  }

  if (!authLoading && (!isApproved || isGuestBlocked || libraryDisabled)) {
    return (
      <div className="w-full bg-parchment-50 text-ink-text-primary min-h-screen">
        <div className="max-w-[900px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
          <PageNavBar
            home={{ to: portalUrl, label: tx('بوابتي', 'My portal') }}
            crumbs={[
              { label: tx('بوابتي', 'My portal'), to: portalUrl },
              { label: tx('المكتبة الرقمية', 'Digital Library') },
            ]}
          />
          <div className="rounded-[16px] bg-paper-white border border-sand-border p-8 text-center shadow-manuscript space-y-3">
            <Icon name="lock" className="text-[36px] text-brass-gold-600 mx-auto" />
            <h1 className="text-lg font-bold text-ink-green-900">
              {libraryDisabled
                ? tx('المكتبة الرقمية غير مفعّلة حالياً', 'Digital Library is currently disabled')
                : tx('الحساب غير مفعّل للمكتبة الرقمية', 'Digital Library access pending approval')}
            </h1>
            <p className="text-sm text-ink-text-muted max-w-md mx-auto">
              {libraryDisabled
                ? tx('تم إيقاف هذه الميزة مؤقتاً من قِبل الإدارة.', 'This module has been temporarily disabled by administration.')
                : tx('يرجى انتظار اعتماد حسابك من الإدارة للوصول إلى المكتبة الرقمية.', 'Please wait for account approval from administration to access the Digital Library.')}
            </p>
            <Link
              to={portalUrl}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-ink-green-900 text-gold-wash-100 text-xs font-semibold hover:bg-emerald-800 transition-colors"
            >
              {tx('العودة إلى بوابتي', 'Return to My Portal')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full bg-parchment-50 text-ink-text-primary min-h-screen">
      <Helmet>
        <title>{tx('المكتبة الإسلامية الرقمية — كاشف الهدى', 'Digital Islamic Library — Kashiful Hudha')}</title>
        <meta
          name="description"
          content={tx('مكتبة رقمية لأمهات الكتب والمخطوطات الإسلامية', 'Digital Islamic library catalog of classical texts and commentaries.')}
        />
      </Helmet>

      {/* Portal Navigation Bar */}
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-3">
        <PageNavBar
          home={{ to: portalUrl, label: tx('بوابتي', 'My portal') }}
          crumbs={[
            { label: tx('بوابتي', 'My portal'), to: portalUrl },
            { label: tx('المكتبة الرقمية', 'Digital Library') },
          ]}
        />
      </div>

      {/* 1. Compact Ink-Green Header with campus crop */}
      <section className="relative w-full bg-ink-green-900 text-paper-white py-8 sm:py-12 lg:py-14 overflow-hidden border-b border-sand-border/20">
        <img src="/images/campus/building.jpg" alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover opacity-25" />
        <div className="absolute inset-0 bg-ink-green-900/85" aria-hidden="true" />
        <KhatamPattern className="opacity-[0.05]" strokeColor="#FBF8F0" id="library-header-khatam" />
        
        <div className="relative z-10 max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 space-y-4 sm:space-y-6">
          <nav className="flex items-center gap-2 text-xs text-dark-text-primary/70" aria-label={tx('مسار التنقل', 'Breadcrumb')}>
            <Link to={portalUrl} className="hover:text-gold-wash-100 transition-colors">{tx('بوابتي', 'My portal')}</Link>
            <span>/</span>
            <span className="text-brass-gold-500 font-medium">{tx('المكتبة الرقمية', 'Digital Library')}</span>
          </nav>

          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-paper-white/10 border border-sand-border/20 text-xs font-semibold text-brass-gold-500 mb-3">
              <span className="w-1.5 h-1.5 rounded-full bg-brass-gold-500"></span>
              <span>{tx('المكتبة الكاشفية الرقمية', 'Maktabah Kashifiyyah digital library')}</span>
            </div>

            <h1 className="font-serif text-2xl sm:text-4xl lg:text-5xl font-semibold text-paper-white tracking-tight">
              {tx('المكتبة الإسلامية الرقمية', 'Digital Islamic Library')}
            </h1>
            <p className="font-serif text-sm sm:text-base text-dark-text-primary/80 mt-2 leading-relaxed">
              {tx('ابحث، صفِّ، واقرأ كتب المكتبة الشاملة التراثية مع القاموس الفوري (عربي - تاميل - المعجم الوسيط) على الهاتف أو الحاسوب.', "Search, filter, and read Al-Maktaba al-Shamela books with instant Tamil & Al-Mu'jam al-Waseet dictionary lookup on mobile or desktop.")}
            </p>
          </div>

          {/* Search Box Component */}
          <div className="max-w-3xl pt-2">
            <AdvancedSearch
              categories={categories}
              value={filters}
              onChange={(next) => setFilters(next)}
            />
          </div>

          {/* Discipline Filter Chips */}
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <span className="text-dark-text-primary/60 uppercase tracking-wider font-semibold me-1">
              {tx('التخصصات:', 'Disciplines:')}
            </span>
            <button
              type="button"
              onClick={() => setFilters((prev) => ({ ...prev, category: null, page: 1 }))}
              className={`px-3 py-1 rounded-full border transition-colors ${
                !filters.category
                  ? 'bg-brass-gold-500 text-ink-green-900 border-brass-gold-500 font-semibold'
                  : 'bg-paper-white/10 text-dark-text-primary/80 border-sand-border/20 hover:bg-paper-white/20'
              }`}
            >
              {tx('الكل', 'All')}
            </button>
            {featuredDisciplines.map((d) => {
              const active = filters.category === d.ar;
              return (
                <button
                  key={d.en}
                  type="button"
                  onClick={() => selectDiscipline(d.ar)}
                  className={`px-3 py-1 rounded-full border transition-colors ${
                    active
                      ? 'bg-brass-gold-500 text-ink-green-900 border-brass-gold-500 font-semibold'
                      : 'bg-paper-white/10 text-dark-text-primary/80 border-sand-border/20 hover:bg-paper-white/20'
                  }`}
                >
                  {tx(d.ar, d.en)}
                </button>
              );
            })}
          </div>

        </div>
      </section>

      {/* 2. Book Listing Grid (6 Columns on Large Screens) */}
      <section className="w-full py-8 sm:py-12">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 space-y-5 sm:space-y-6">
          
          {!isSupabaseConfigured && (
            <div className="p-4 rounded-[12px] border border-brass-gold-500/40 bg-gold-wash-100 text-xs text-ink-text-primary">
              {tx('Supabase غير مضبوط. أضف بيانات البيئة لعرض الكتب.', 'Supabase is not configured yet. Add the environment variables to load books.')}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-text-muted pb-3 border-b border-sand-border">
            <span>
              {tx('عرض {shown} من {total} كتاب', 'Showing {shown} of {total} books')
                .replace('{shown}', books.length)
                .replace('{total}', total)}
            </span>
            <div className="flex items-center gap-2">
              {loading && <span>{tx('جارٍ التحميل...', 'Loading...')}</span>}
              {filters.category && (
                <span dir="auto" className="px-2.5 py-0.5 rounded-full bg-gold-wash-100 text-brass-gold-500 font-semibold">
                  {tx('التصفية', 'Filter')}: {filters.category}
                </span>
              )}
            </div>
          </div>

          {/* Empty State */}
          {!loading && books.length === 0 && (
            <div className="p-8 sm:p-16 text-center rounded-[14px] bg-paper-white border border-sand-border max-w-md mx-auto my-8 sm:my-12 space-y-3">
              <Icon name="search_off" className="text-4xl text-ink-text-muted mx-auto" />
              <h3 className="font-serif text-lg font-semibold text-ink-green-900">
                {tx('لا توجد كتب مطابقة.', 'No matching books found.')}
              </h3>
              <p className="text-xs text-ink-text-secondary">
                {tx('جرّب تعديل كلمة البحث، أو اختيار تخصص أوسع، أو مسح جميع عوامل التصفية.', 'Try refining your search keyword, selecting a broader discipline, or clearing all filters.')}
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="mt-2 px-4 py-2 rounded-[10px] bg-emerald-700 text-white text-xs font-semibold"
              >
                {tx('مسح البحث', 'Clear search')}
              </button>
            </div>
          )}

          {/* Dense 6-Column Responsive Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4 lg:gap-5">
            {books.map((book) => (
              <BookCard key={book.id} book={book} />
            ))}

            {/* Skeletons while loading more */}
            {loading &&
              Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={`skeleton-${idx}`}
                  className="rounded-[14px] bg-paper-white border border-sand-border aspect-[3/4] animate-pulse p-3 flex flex-col justify-between"
                >
                  <div className="bg-sand-border/30 h-3/4 rounded-lg"></div>
                  <div className="space-y-1.5 pt-2">
                    <div className="bg-sand-border/40 h-3 rounded w-3/4"></div>
                    <div className="bg-sand-border/30 h-2.5 rounded w-1/2"></div>
                  </div>
                </div>
              ))}
          </div>

          {/* Sentinel for infinite scroll */}
          <div ref={sentinelRef} className="h-10" />

        </div>
      </section>

    </div>
  );
}
