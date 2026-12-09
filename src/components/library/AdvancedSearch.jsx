import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { tx } from '../../lib/tx';
import Icon from '../Icon';

const LANGUAGES = [
  { value: '', ar: 'كل اللغات', en: 'All languages' },
  { value: 'ar', ar: 'عربي', en: 'Arabic' },
  { value: 'ur', ar: 'أردو', en: 'Urdu' },
  { value: 'en', ar: 'إنجليزي', en: 'English' },
  { value: 'mixed', ar: 'متعدد اللغات', en: 'Multilingual' },
];

export default function AdvancedSearch({ categories = [], value, onChange }) {
  const { i18n } = useTranslation();
  const dir = i18n.dir();
  const [draftQuery, setDraftQuery] = useState(value.query ?? '');
  const [showFilters, setShowFilters] = useState(false);

  const submit = (e) => {
    e.preventDefault();
    onChange({ ...value, query: draftQuery, page: 1 });
  };

  const update = (patch) => onChange({ ...value, ...patch, page: 1 });

  return (
    <form onSubmit={submit} className="space-y-3">
      {/* Search Input Bar */}
      <div className="flex items-center bg-paper-white p-1.5 sm:p-2 rounded-[14px] border border-sand-border shadow-manuscript gap-1 sm:gap-2">
        <Icon name="search" className="text-ink-text-muted ms-1.5 sm:mx-2 text-[20px] shrink-0" />
        <input
          type="text"
          value={draftQuery}
          onChange={(e) => setDraftQuery(e.target.value)}
          placeholder={tx('ابحث بالعنوان، المؤلف، أو الكلمات المفتاحية...', 'Search by title, author, or keyword (e.g. Sahih al-Bukhari)...')}
          dir={dir}
          className="min-w-0 w-full bg-transparent text-xs sm:text-sm text-ink-text-primary focus:outline-none placeholder:text-ink-text-muted"
        />
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowFilters(!showFilters)}
            aria-expanded={showFilters}
            className="px-2.5 sm:px-3 py-1.5 rounded-lg border border-sand-border hover:bg-parchment-50 text-xs text-ink-text-secondary flex items-center gap-1 font-medium"
          >
            <Icon name="tune" className="text-[16px]" />
            <span className="hidden sm:inline">{tx('عوامل التصفية', 'Filters')}</span>
          </button>
          <button
            type="submit"
            className="px-3 sm:px-4 py-1.5 sm:py-2 bg-emerald-700 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors"
          >
            {tx('بحث', 'Search')}
          </button>
        </div>
      </div>

      {/* Collapsible Filter Row */}
      {showFilters && (
        <div className="p-4 rounded-[12px] bg-paper-white border border-sand-border shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-ink-text-muted uppercase tracking-wider mb-1">
              {tx('اللغة', 'Language')}
            </label>
            <select
              value={value.language ?? ''}
              onChange={(e) => update({ language: e.target.value || null })}
              className="w-full h-9 px-2.5 rounded-[8px] bg-parchment-50 border border-sand-border focus:border-emerald-700 focus:outline-none text-xs text-ink-text-primary"
            >
              {LANGUAGES.map((l) => (
                <option key={l.value} value={l.value}>
                  {tx(l.ar, l.en)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-ink-text-muted uppercase tracking-wider mb-1">
              {tx('التصنيف', 'Category')}
            </label>
            <select
              value={value.category ?? ''}
              onChange={(e) => update({ category: e.target.value || null })}
              className="w-full h-9 px-2.5 rounded-[8px] bg-parchment-50 border border-sand-border focus:border-emerald-700 focus:outline-none text-xs text-ink-text-primary"
            >
              <option value="">{tx('كل التصنيفات', 'All categories')}</option>
              {categories.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-ink-text-muted uppercase tracking-wider mb-1">
              {tx('المؤلف', 'Author')}
            </label>
            <input
              type="text"
              value={value.author ?? ''}
              onChange={(e) => update({ author: e.target.value || null })}
              placeholder={tx('اسم المؤلف', 'Author name')}
              dir={dir}
              className="w-full h-9 px-2.5 rounded-[8px] bg-parchment-50 border border-sand-border focus:border-emerald-700 focus:outline-none text-xs text-ink-text-primary placeholder:text-ink-text-muted"
            />
          </div>

          <div className="flex items-end">
            <button
              type="button"
              onClick={() => {
                setDraftQuery('');
                onChange({ query: '', language: null, category: null, author: null, page: 1 });
              }}
              className="w-full h-9 rounded-[8px] border border-sand-border hover:bg-parchment-50 text-xs font-medium text-ink-text-secondary"
            >
              {tx('إعادة ضبط عوامل التصفية', 'Reset all filters')}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
