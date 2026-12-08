-- Shamela Hybrid Architecture Schema (Supabase + Cloudflare R2)
-- Run in Supabase SQL Editor on a fresh Shamela catalog setup.

create table if not exists public.books (
  id       bigint primary key,
  title    text not null,
  author   text,
  category text,
  r2_key   text not null
);

create index if not exists idx_books_category on public.books (category);
create index if not exists idx_books_title on public.books (title);

create table if not exists public.dictionary (
  id                bigserial primary key,
  arabic_word       text not null,
  arabic_plain      text not null,
  tamil_meaning     text not null,
  arabic_definition text
);

create index if not exists idx_dict_plain on public.dictionary (arabic_plain);

create table if not exists public.bookmarks (
  id          bigserial primary key,
  user_id     uuid references auth.users not null default auth.uid(),
  book_id     bigint references public.books (id) on delete cascade not null,
  page_number int not null check (page_number > 0),
  created_at  timestamptz not null default now(),
  unique (user_id, book_id, page_number)
);

alter table public.books enable row level security;
alter table public.dictionary enable row level security;
alter table public.bookmarks enable row level security;

drop policy if exists "books: public read" on public.books;
create policy "books: public read" on public.books
  for select using (true);

drop policy if exists "dictionary: public read" on public.dictionary;
create policy "dictionary: public read" on public.dictionary
  for select using (true);

drop policy if exists "bookmarks: read own" on public.bookmarks;
create policy "bookmarks: read own" on public.bookmarks
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "bookmarks: insert own" on public.bookmarks;
create policy "bookmarks: insert own" on public.bookmarks
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "bookmarks: delete own" on public.bookmarks;
create policy "bookmarks: delete own" on public.bookmarks
  for delete to authenticated
  using (auth.uid() = user_id);
