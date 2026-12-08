-- Align existing ERP `books` table with Shamela R2 hybrid reader (`r2_key`, `title`, `category`)
-- and create `public.dictionary` for fast Arabic -> Tamil/Arabic lookups.

alter table public.books add column if not exists title text;
alter table public.books add column if not exists category text;
alter table public.books add column if not exists r2_key text;

create index if not exists idx_books_r2_key on public.books (r2_key) where r2_key is not null;

update public.books
set
  title = coalesce(title, title_ar, title_en),
  category = coalesce(category, categories[1])
where title is null or category is null;

create table if not exists public.dictionary (
  id                bigserial primary key,
  arabic_word       text not null,
  arabic_plain      text not null,
  tamil_meaning     text not null,
  arabic_definition text
);

create index if not exists idx_dict_plain on public.dictionary (arabic_plain);

alter table public.dictionary enable row level security;

drop policy if exists "dictionary: public read" on public.dictionary;
create policy "dictionary: public read" on public.dictionary
  for select using (true);

-- Seed `public.dictionary` from existing `public.dictionary_entries` if empty
insert into public.dictionary (arabic_word, arabic_plain, tamil_meaning, arabic_definition)
select
  de.arabic,
  de.arabic_normalized,
  de.tamil,
  coalesce(nullif(de.example_ar, ''), nullif(de.english, ''), de.root)
from public.dictionary_entries de
where not exists (select 1 from public.dictionary limit 1)
  and de.arabic is not null
  and de.arabic_normalized is not null
  and de.tamil is not null;
