-- Fix books RLS per-row evaluation and ensure search_books uses indexes
-- so Library loads in <100ms for both anon and authenticated users.

create index if not exists idx_books_shamela_id
  on public.books (shamela_id asc nulls last, imported_at desc);

drop policy if exists "books: public read public" on public.books;
create policy "books: public read public" on public.books
  for select
  using (is_public = true or (select public.is_library_staff()));

create or replace function public.search_books(
  q text default ''::text,
  p_language text default null::text,
  p_category text default null::text,
  p_author text default null::text,
  p_limit integer default 24,
  p_offset integer default 0
)
returns table(
  id uuid,
  shamela_id bigint,
  r2_key text,
  title_ar text,
  title_en text,
  author text,
  categories text[],
  description text,
  language text,
  year integer,
  pages integer,
  drive_file_id text,
  drive_preview_url text,
  cover_url text,
  source_link text,
  imported_at timestamp with time zone,
  file_path text,
  total_count bigint,
  rank real
)
language plpgsql
stable
security definer
set search_path to 'public', 'extensions', 'pg_temp'
as $function$
declare
  v_raw text := nullif(trim(coalesce(q, '')), '');
  v_nrm text := public.normalize_arabic(coalesce(q, ''));
  v_cat text := nullif(trim(coalesce(p_category, '')), '');
  v_auth text := nullif(trim(coalesce(p_author, '')), '');
  v_staff boolean := coalesce(public.is_library_staff(), false);
  v_lim integer := least(greatest(coalesce(p_limit, 24), 1), 200);
  v_off integer := greatest(coalesce(p_offset, 0), 0);
  v_tsq tsquery;
  v_total bigint;
begin
  if v_raw is not null then
    v_tsq := websearch_to_tsquery('simple', nullif(v_nrm, ''));
  end if;

  if v_raw is null and p_language is null and v_cat is null and v_auth is null then
    if v_staff then
      select count(*) into v_total from public.books;
      return query
      select b.id, b.shamela_id, b.r2_key,
             coalesce(nullif(b.title_ar, ''), b.title, b.title_en) as title_ar,
             b.title_en,
             coalesce(nullif(b.author, ''), a.name_ar, a.name_en) as author,
             case when cardinality(b.categories) > 0 then b.categories
                  else array_remove(array[coalesce(b.category, cat.name_ar)], null) end as categories,
             b.description, b.language, b.year, b.pages,
             b.drive_file_id, b.drive_preview_url,
             coalesce(b.cover_url, b.cover_image) as cover_url,
             b.source_link, b.imported_at, b.file_path,
             v_total as total_count,
             0::real as rank
      from public.books b
      left join public.authors a on a.id = b.author_id
      left join public.categories cat on cat.id = b.category_id
      order by b.shamela_id asc nulls last, b.imported_at desc
      limit v_lim offset v_off;
    else
      select count(*) into v_total from public.books b where b.is_public = true;
      return query
      select b.id, b.shamela_id, b.r2_key,
             coalesce(nullif(b.title_ar, ''), b.title, b.title_en) as title_ar,
             b.title_en,
             coalesce(nullif(b.author, ''), a.name_ar, a.name_en) as author,
             case when cardinality(b.categories) > 0 then b.categories
                  else array_remove(array[coalesce(b.category, cat.name_ar)], null) end as categories,
             b.description, b.language, b.year, b.pages,
             b.drive_file_id, b.drive_preview_url,
             coalesce(b.cover_url, b.cover_image) as cover_url,
             b.source_link, b.imported_at, b.file_path,
             v_total as total_count,
             0::real as rank
      from public.books b
      left join public.authors a on a.id = b.author_id
      left join public.categories cat on cat.id = b.category_id
      where b.is_public = true
      order by b.shamela_id asc nulls last, b.imported_at desc
      limit v_lim offset v_off;
    end if;
    return;
  end if;

  return query
  with filtered as (
    select b.*,
           case
             when v_tsq is null then 0::real
             else ts_rank(b.search_vector, v_tsq)
           end as ts_rank_val,
           case
             when v_raw is null then 0::real
             else similarity(public.normalize_arabic(coalesce(b.title_ar, b.title, '')), v_nrm)
           end as trgm_sim
    from public.books b
    where (b.is_public = true or v_staff)
      and (p_language is null or b.language = p_language)
      and (
        v_cat is null
        or b.category = v_cat
        or v_cat = any (b.categories)
        or exists (select 1 from public.categories c
                   where (c.id = b.category_id
                          or exists (select 1 from public.book_categories bc where bc.book_id = b.id and bc.category_id = c.id))
                     and v_cat in (c.name_ar, c.name_en, c.id::text))
      )
      and (
        v_auth is null
        or b.author ilike '%' || v_auth || '%'
        or exists (select 1 from public.authors a
                   where (a.id = b.author_id
                          or exists (select 1 from public.book_authors ba where ba.book_id = b.id and ba.author_id = a.id))
                     and (a.id::text = v_auth
                          or a.name_ar ilike '%' || v_auth || '%'
                          or a.name_en ilike '%' || v_auth || '%'))
      )
      and (
        v_raw is null
        or (v_tsq is not null and b.search_vector @@ v_tsq)
        or public.normalize_arabic(coalesce(b.title_ar, b.title, '')) ilike '%' || v_nrm || '%'
        or coalesce(b.title_en, '') ilike '%' || v_raw || '%'
      )
  ),
  counted as (
    select *, count(*) over () as total_count,
           (ts_rank_val + trgm_sim) as rank
    from filtered
  )
  select c.id, c.shamela_id, c.r2_key,
         coalesce(nullif(c.title_ar, ''), c.title, c.title_en) as title_ar,
         c.title_en,
         coalesce(nullif(c.author, ''), a.name_ar, a.name_en) as author,
         case when cardinality(c.categories) > 0 then c.categories
              else array_remove(array[coalesce(c.category, cat.name_ar)], null) end as categories,
         c.description, c.language, c.year, c.pages,
         c.drive_file_id, c.drive_preview_url,
         coalesce(c.cover_url, c.cover_image) as cover_url,
         c.source_link, c.imported_at, c.file_path,
         c.total_count, c.rank
  from counted c
  left join public.authors a on a.id = c.author_id
  left join public.categories cat on cat.id = c.category_id
  order by
    case when v_raw is null then 0 else c.rank end desc,
    c.shamela_id asc nulls last,
    c.title_ar asc
  limit v_lim offset v_off;
end;
$function$;
