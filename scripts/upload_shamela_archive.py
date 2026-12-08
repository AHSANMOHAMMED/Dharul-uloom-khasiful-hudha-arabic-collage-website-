#!/usr/bin/env python3
"""
Extract and upload all Shamela books directly from a downloaded Shamela archive zip
(e.g. .cache/shamela/shamela_1441_113_full.zip) to Cloudflare R2 (Gzip-compressed
at books/{book_id}.json) and batch-upsert metadata into Supabase `books`.

Supports resuming via local checkpoint file `data/.uploaded_shamela_ids.txt`.
Reads credentials strictly from `.env.scripts`.
"""
import gzip
import json
import os
import re
import sqlite3
import sys
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import boto3
from botocore.exceptions import ClientError
from dotenv import load_dotenv
from supabase import create_client
from tqdm import tqdm

DEFAULT_ZIP = Path(".cache/shamela/shamela_1441_113_full.zip")
CHECKPOINT_FILE = Path("data/.uploaded_shamela_ids.txt")
BATCH_SIZE = 500
MAX_WORKERS = 8

BOOK_DB_RE = re.compile(r"(?:^|/)database/book/\d+/(\d+)\.db$", re.IGNORECASE)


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


def load_master_catalog(zf: zipfile.ZipFile) -> Dict[int, Dict[str, Any]]:
    master_entry = next(
        (n for n in zf.namelist() if n.endswith("database/master.db")),
        None,
    )
    if not master_entry:
        return {}

    with tempfile.NamedTemporaryFile(suffix=".db") as tmp:
        tmp.write(zf.read(master_entry))
        tmp.flush()
        conn = sqlite3.connect(tmp.name)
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

        catalog: Dict[int, Dict[str, Any]] = {}
        for row in cur.execute(
            "SELECT book_id, book_name, book_category, main_author, hidden FROM book"
        ):
            if row["hidden"]:
                continue
            bid = int(row["book_id"])
            cat_id = int(row["book_category"]) if row["book_category"] else 0
            auth_id = int(row["main_author"]) if row["main_author"] else 0
            catalog[bid] = {
                "title": str(row["book_name"] or f"Book {bid}").strip(),
                "author": authors.get(auth_id) or None,
                "category": categories.get(cat_id) or None,
            }
        conn.close()
        return catalog


def read_pages_from_db_bytes(db_bytes: bytes) -> List[Dict[str, Any]]:
    with tempfile.NamedTemporaryFile(suffix=".db") as tmp:
        tmp.write(db_bytes)
        tmp.flush()
        conn = sqlite3.connect(tmp.name)
        conn.row_factory = sqlite3.Row
        try:
            cur = conn.cursor()
            tables = {
                r[0]
                for r in cur.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
            pages_table = "page" if "page" in tables else ("pages" if "pages" in tables else None)
            if not pages_table:
                return []

            pages: List[Dict[str, Any]] = []
            for idx, r in enumerate(cur.execute(f"SELECT * FROM {pages_table} ORDER BY id"), start=1):
                d = dict(r)
                content = str(
                    d.get("content")
                    or d.get("nass")
                    or d.get("text")
                    or d.get("services")
                    or ""
                ).strip()
                page_num = d.get("page") or d.get("page_number") or d.get("id") or idx
                try:
                    page_num_int = int(page_num)
                except (TypeError, ValueError):
                    page_num_int = idx
                pages.append(
                    {
                        "page_number": page_num_int,
                        "part": d.get("part") or d.get("juz"),
                        "content": content,
                    }
                )
            return pages
        finally:
            conn.close()


def upload_entry(
    s3,
    bucket: str,
    book_id: int,
    db_bytes: bytes,
    meta: Dict[str, Any],
) -> Dict[str, Any]:
    r2_key = f"books/{book_id}.json"
    title = meta.get("title") or f"Book {book_id}"
    author = meta.get("author")
    category = meta.get("category")

    pages = read_pages_from_db_bytes(db_bytes)
    payload = {
        "id": book_id,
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
    append_checkpoint(str(book_id))

    return {
        "shamela_id": book_id,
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

    zip_path = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_ZIP
    if not zip_path.exists():
        print(f"Error: Archive not found at {zip_path}", file=sys.stderr)
        sys.exit(1)

    s3 = boto3.client(
        "s3",
        endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        region_name="auto",
    )
    sb = create_client(supabase_url, service_key)
    uploaded_ids = load_checkpoint()

    with zipfile.ZipFile(zip_path, "r") as zf:
        print("Loading master catalog from archive...")
        catalog = load_master_catalog(zf)
        print(f"Catalog entries: {len(catalog)}")

        entries: List[Tuple[int, str]] = []
        for name in zf.namelist():
            m = BOOK_DB_RE.search(name)
            if m:
                bid = int(m.group(1))
                if str(bid) not in uploaded_ids:
                    entries.append((bid, name))

        print(f"Books queued for upload: {len(entries)} (already checkpointed: {len(uploaded_ids)})")
        if not entries:
            return

        records: List[Dict[str, Any]] = []
        errors: List[str] = []

        # Stream in chunks to keep memory bounded while uploading in parallel
        chunk_size = 200
        for start in tqdm(range(0, len(entries), chunk_size), desc="Archive chunks"):
            batch = entries[start : start + chunk_size]
            with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
                futures = {}
                for bid, entry_name in batch:
                    db_bytes = zf.read(entry_name)
                    meta = catalog.get(bid, {})
                    fut = pool.submit(upload_entry, s3, bucket, bid, db_bytes, meta)
                    futures[fut] = bid

                for fut in as_completed(futures):
                    bid = futures[fut]
                    try:
                        records.append(fut.result())
                    except Exception as exc:
                        errors.append(f"book {bid}: {exc}")

            if len(records) >= BATCH_SIZE:
                sb.table("books").upsert(records[:BATCH_SIZE], on_conflict="shamela_id").execute()
                records = records[BATCH_SIZE:]

        if records:
            for i in range(0, len(records), BATCH_SIZE):
                sb.table("books").upsert(records[i : i + BATCH_SIZE], on_conflict="shamela_id").execute()

    print(f"Done. Errors: {len(errors)}")
    if errors:
        for e in errors[:20]:
            print(f"  - {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
