#!/usr/bin/env python3
"""
Bulk-upload Shamela books (.json or .sqlite/.db) from ./data/shamela_books/
to Cloudflare R2 (Gzip-compressed at books/{book_id}.json) in parallel,
and batch-upsert book metadata into Supabase `books` in chunks of 500.

Supports resuming via R2 existence check + local checkpoint file.
Reads secrets strictly from `.env.scripts`.
"""
import gzip
import json
import os
import sqlite3
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from dotenv import load_dotenv
from supabase import create_client
from tqdm import tqdm

DATA_DIR = Path("data/shamela_books")
CHECKPOINT_FILE = Path("data/.uploaded_shamela_ids.txt")
BATCH_SIZE = 500
MAX_WORKERS = 8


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


def r2_object_exists(s3, bucket: str, key: str) -> bool:
    try:
        s3.head_object(Bucket=bucket, Key=key)
        return True
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "")
        if code in ("404", "NoSuchKey", "NotFound"):
            return False
        raise


def sqlite_to_payload(db_path: Path) -> Tuple[int, Dict[str, Any]]:
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    try:
        cur = conn.cursor()
        tables = {
            r[0]
            for r in cur.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }

        meta: Dict[str, Any] = {}
        if "book" in tables:
            row = cur.execute("SELECT * FROM book LIMIT 1").fetchone()
            if row:
                meta = dict(row)
        elif "books" in tables:
            row = cur.execute("SELECT * FROM books LIMIT 1").fetchone()
            if row:
                meta = dict(row)

        book_id = int(meta.get("id") or meta.get("book_id") or db_path.stem)
        pages_table = "page" if "page" in tables else ("pages" if "pages" in tables else None)
        pages: List[Dict[str, Any]] = []
        if pages_table:
            for idx, r in enumerate(cur.execute(f"SELECT * FROM {pages_table}").fetchall(), start=1):
                d = dict(r)
                pages.append(
                    {
                        "page_number": int(d.get("page") or d.get("page_number") or d.get("id") or idx),
                        "part": d.get("part") or d.get("juz"),
                        "content": str(d.get("content") or d.get("nass") or d.get("text") or ""),
                    }
                )

        payload = {
            "id": book_id,
            "title": str(meta.get("title") or meta.get("name") or db_path.stem),
            "author": meta.get("author"),
            "category": meta.get("category"),
            "pages": pages,
        }
        return book_id, payload
    finally:
        conn.close()


def read_book_file(path: Path) -> Tuple[int, Dict[str, Any], Dict[str, Any]]:
    if path.suffix.lower() in (".sqlite", ".db"):
        book_id, payload = sqlite_to_payload(path)
    else:
        payload = json.loads(path.read_text(encoding="utf-8"))
        meta = payload.get("book", payload) if isinstance(payload, dict) else {}
        book_id = int(meta.get("id") or meta.get("book_id") or path.stem)

    meta = payload.get("book", payload) if isinstance(payload, dict) else {}
    r2_key = f"books/{book_id}.json"
    title = str(meta.get("title") or meta.get("title_ar") or f"Book {book_id}").strip()
    category = meta.get("category")
    record = {
        "shamela_id": book_id,
        "title": title,
        "title_ar": title,
        "author": meta.get("author"),
        "category": category,
        "categories": [category] if category else [],
        "r2_key": r2_key,
        "is_public": True,
        "language": "ar",
    }
    return book_id, payload, record


def upload_one(
    s3,
    bucket: str,
    path: Path,
    uploaded_ids: set,
    skip_remote_check: bool = False,
) -> Optional[Dict[str, Any]]:
    book_id, payload, record = read_book_file(path)
    key = record["r2_key"]

    if str(book_id) in uploaded_ids:
        return record
    if not skip_remote_check and r2_object_exists(s3, bucket, key):
        append_checkpoint(str(book_id))
        return record

    raw_bytes = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    gz_bytes = gzip.compress(raw_bytes, compresslevel=9)

    s3.put_object(
        Bucket=bucket,
        Key=key,
        Body=gz_bytes,
        ContentType="application/json; charset=utf-8",
        ContentEncoding="gzip",
        CacheControl="public, max-age=31536000, immutable",
    )
    append_checkpoint(str(book_id))
    return record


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

    if not DATA_DIR.exists():
        print(f"Error: {DATA_DIR} does not exist. Place .json/.sqlite/.db books there.", file=sys.stderr)
        sys.exit(1)

    files = sorted(
        p
        for p in DATA_DIR.iterdir()
        if p.is_file() and p.suffix.lower() in (".json", ".sqlite", ".db")
    )
    if not files:
        print(f"No book files found in {DATA_DIR}.")
        return

    s3 = boto3.client(
        "s3",
        endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        region_name="auto",
        config=Config(
            signature_version="s3v4",
            connect_timeout=15,
            read_timeout=60,
            retries={"max_attempts": 5, "mode": "standard"},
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

    records: List[Dict[str, Any]] = []
    errors: List[str] = []

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        futures = {pool.submit(upload_one, s3, bucket, f, uploaded_ids): f for f in files}
        for fut in tqdm(as_completed(futures), total=len(futures), desc="Uploading to R2"):
            f = futures[fut]
            try:
                rec = fut.result()
                if rec:
                    records.append(rec)
            except Exception as exc:
                errors.append(f"{f.name}: {exc}")

    # Batch-upsert book metadata into Supabase `books` in chunks of 500
    for i in tqdm(range(0, len(records), BATCH_SIZE), desc="Upserting Supabase books"):
        chunk = records[i : i + BATCH_SIZE]
        sb.table("books").upsert(chunk, on_conflict="shamela_id").execute()

    print(f"Done. Books synced: {len(records)}, Errors: {len(errors)}")
    if errors:
        for e in errors[:20]:
            print(f"  - {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
