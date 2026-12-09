#!/usr/bin/env python3
"""
Extract and upload all Shamela v4 books from the extracted Shamela catalog
(.cache/shamela/extracted/shamela_4/database/master.db) + local Shamela
Elasticsearch index (http://127.0.0.1:19200/page/_search) to Cloudflare R2
(Gzip-compressed at books/{book_id}.json) and batch-upsert metadata into
Supabase `books`.

Supports resuming via local checkpoint file `data/.uploaded_shamela_ids.txt`.
Reads credentials strictly from `.env.scripts`.
"""
import argparse
import gzip
import html
import json
import os
import re
import sqlite3
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Dict, List

import boto3
from botocore.config import Config
from dotenv import load_dotenv
from supabase import create_client
from tqdm import tqdm

DEFAULT_MASTER_DB = Path(".cache/shamela/extracted/shamela_4/database/master.db")
CHECKPOINT_FILE = Path("data/.uploaded_shamela_ids.txt")
ES_HOST = os.getenv("SHAMELA_ES_HOST", "http://127.0.0.1:19200").rstrip("/")
NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
BATCH_SIZE = 250
MAX_WORKERS = 2


def clean_html(raw: str) -> str:
    if not raw:
        return ""
    text = re.sub(r"<br\s*/?>", "\n", raw, flags=re.IGNORECASE)
    text = re.sub(r"</p>", "\n\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def load_checkpoint() -> set:
    if not CHECKPOINT_FILE.exists():
        return set()
    return {
        line.strip()
        for line in CHECKPOINT_FILE.read_text(encoding="utf-8").splitlines()
        if line.strip()
    }


def append_checkpoint(book_id: str) -> None:
    CHECKPOINT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with CHECKPOINT_FILE.open("a", encoding="utf-8") as fh:
        fh.write(f"{book_id}\n")


def load_master_catalog(master_db: Path) -> List[Dict[str, Any]]:
    conn = sqlite3.connect(str(master_db))
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    authors = {
        int(r["author_id"]): str(r["author_name"] or "").strip()
        for r in cur.execute("SELECT author_id, author_name FROM author")
    }
    categories = {
        int(r["category_id"]): str(r["category_name"] or "").strip()
        for r in cur.execute("SELECT category_id, category_name FROM category")
    }

    books: List[Dict[str, Any]] = []
    for row in cur.execute(
        "SELECT book_id, book_name, book_category, main_author, hidden FROM book ORDER BY book_id"
    ):
        if row["hidden"]:
            continue
        bid = int(row["book_id"])
        cat_id = int(row["book_category"]) if row["book_category"] else 0
        auth_id = int(row["main_author"]) if row["main_author"] else 0
        books.append(
            {
                "book_id": bid,
                "title": str(row["book_name"] or f"Book {bid}").strip(),
                "author": authors.get(auth_id) or None,
                "category": categories.get(cat_id) or None,
            }
        )
    conn.close()
    return books


def fetch_book_pages_es(book_id: int) -> List[Dict[str, Any]]:
    pages: List[Dict[str, Any]] = []
    search_after = None

    while True:
        body: Dict[str, Any] = {
            "query": {"term": {"book_id": book_id}},
            "size": 5000,
            "sort": [{"page_id": "asc"}],
            "_source": ["page", "page_id", "page_number", "part"],
        }
        if search_after is not None:
            body["search_after"] = search_after

        req = urllib.request.Request(
            f"{ES_HOST}/page/_search",
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with NO_PROXY_OPENER.open(req, timeout=60) as resp:
            data = json.loads(resp.read().decode("utf-8"))

        hits = data.get("hits", {}).get("hits", [])
        if not hits:
            break

        for hit in hits:
            src = hit.get("_source") or {}
            content = clean_html(str(src.get("page") or ""))
            if not content:
                continue
            page_num = src.get("page_number") or src.get("page_id") or (len(pages) + 1)
            try:
                page_num_int = int(page_num)
            except (TypeError, ValueError):
                page_num_int = len(pages) + 1
            pages.append(
                {
                    "page_number": page_num_int,
                    "part": str(src["part"]) if src.get("part") is not None else None,
                    "content": content,
                }
            )

        if len(hits) < 5000:
            break
        search_after = hits[-1].get("sort")
        if not search_after:
            break

    return pages


def upload_one(s3, bucket: str, book: Dict[str, Any]) -> Dict[str, Any]:
    bid = book["book_id"]
    r2_key = f"books/{bid}.json"
    title = book["title"]
    author = book["author"]
    category = book["category"]

    pages = fetch_book_pages_es(bid)
    payload = {
        "id": bid,
        "title": title,
        "author": author,
        "category": category,
        "pages": pages,
    }
    raw_bytes = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    gz_bytes = gzip.compress(raw_bytes, compresslevel=6)

    s3.put_object(
        Bucket=bucket,
        Key=r2_key,
        Body=gz_bytes,
        ContentType="application/json; charset=utf-8",
        ContentEncoding="gzip",
        CacheControl="public, max-age=31536000, immutable",
    )
    append_checkpoint(str(bid))

    return {
        "shamela_id": bid,
        "title": title,
        "title_ar": title,
        "author": author,
        "category": category,
        "categories": [category] if category else [],
        "r2_key": r2_key,
        "pages": len(pages),
        "is_public": True,
        "language": "ar",
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--master-db", type=Path, default=DEFAULT_MASTER_DB)
    parser.add_argument("--limit", type=int, default=0)
    args = parser.parse_args()

    load_dotenv(".env.scripts")
    account_id = os.getenv("R2_ACCOUNT_ID", "").strip()
    access_key = os.getenv("R2_ACCESS_KEY_ID", "").strip()
    secret_key = os.getenv("R2_SECRET_ACCESS_KEY", "").strip()
    bucket = os.getenv("R2_BUCKET_NAME", "shamela-books").strip()
    supabase_url = os.getenv("SUPABASE_URL", "").strip()
    service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()

    if not all([account_id, access_key, secret_key, supabase_url, service_key]):
        print("Error: Missing R2 or Supabase credentials in .env.scripts", file=sys.stderr)
        sys.exit(1)

    if not args.master_db.exists():
        print(f"Error: master.db not found at {args.master_db}", file=sys.stderr)
        sys.exit(1)

    # Verify Elasticsearch is reachable
    with NO_PROXY_OPENER.open(f"{ES_HOST}/_cluster/health", timeout=10) as resp:
        health = json.loads(resp.read().decode("utf-8"))
        print(f"Elasticsearch status: {health.get('status')}")

    s3 = boto3.client(
        "s3",
        endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        region_name="auto",
        config=Config(
            signature_version="s3v4",
            connect_timeout=30,
            read_timeout=600,
            retries={"max_attempts": 10, "mode": "adaptive"},
        ),
    )
    s3.meta.events.register(
        "before-send.s3.*",
        lambda request, **kwargs: request.headers.__delitem__("Expect")
        if "Expect" in request.headers
        else None,
    )
    sb = create_client(supabase_url, service_key)
    uploaded_ids = load_checkpoint()

    catalog = load_master_catalog(args.master_db)
    pending = [b for b in catalog if str(b["book_id"]) not in uploaded_ids]
    if args.limit > 0:
        pending = pending[: args.limit]

    print(f"Catalog total: {len(catalog)}, Pending upload: {len(pending)}, Already uploaded: {len(uploaded_ids)}")
    if not pending:
        return

    records: List[Dict[str, Any]] = []
    errors: List[str] = []

    def upsert_with_retry(batch_records: List[Dict[str, Any]]) -> None:
        import time as _time
        for attempt in range(5):
            try:
                sb.table("books").upsert(batch_records, on_conflict="shamela_id").execute()
                return
            except Exception:
                if attempt == 4:
                    raise
                _time.sleep(2 ** attempt)

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        futures = {pool.submit(upload_one, s3, bucket, b): b["book_id"] for b in pending}
        for fut in tqdm(as_completed(futures), total=len(futures), desc="Uploading Shamela to R2"):
            bid = futures[fut]
            try:
                records.append(fut.result())
                if len(records) >= BATCH_SIZE:
                    upsert_with_retry(records[:BATCH_SIZE])
                    records = records[BATCH_SIZE:]
            except Exception as exc:
                errors.append(f"book {bid}: {exc}")

    if records:
        for i in range(0, len(records), BATCH_SIZE):
            upsert_with_retry(records[i : i + BATCH_SIZE])

    print(f"Done. Errors: {len(errors)}")
    if errors:
        for e in errors[:20]:
            print(f"  - {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
