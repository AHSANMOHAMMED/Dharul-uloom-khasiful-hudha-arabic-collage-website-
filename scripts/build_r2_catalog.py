#!/usr/bin/env python3
"""
Build a single Gzip-compressed Shamela catalog index (`books/catalog.json`)
from Supabase `public.books` and upload it to Cloudflare R2 so the frontend
can load all 7,500+ books once and perform search, filtering, and pagination
in <5ms in memory + IndexedDB.
"""
import gzip
import json
import os
import sys
from pathlib import Path

import boto3
from botocore.config import Config
from dotenv import load_dotenv
from supabase import create_client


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

    sb = create_client(supabase_url, service_key)

    all_rows = []
    page_size = 1000
    offset = 0
    while True:
        res = (
            sb.table("books")
            .select("id, shamela_id, r2_key, title_ar, title_en, title, author, categories, category, language, year, pages")
            .eq("is_public", True)
            .order("shamela_id", desc=False)
            .range(offset, offset + page_size - 1)
            .execute()
        )
        batch = res.data or []
        if not batch:
            break
        for row in batch:
            cats = row.get("categories") or ([] if not row.get("category") else [row.get("category")])
            all_rows.append(
                {
                    "id": row["id"],
                    "s": row.get("shamela_id"),
                    "r": row.get("r2_key"),
                    "t": row.get("title_ar") or row.get("title") or row.get("title_en") or "",
                    "te": row.get("title_en"),
                    "a": row.get("author"),
                    "c": cats,
                    "l": row.get("language") or "ar",
                    "y": row.get("year"),
                    "p": row.get("pages"),
                }
            )
        if len(batch) < page_size:
            break
        offset += page_size

    raw_bytes = json.dumps(all_rows, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    gz_bytes = gzip.compress(raw_bytes, compresslevel=9)
    print(f"Catalog rows: {len(all_rows)}, raw: {len(raw_bytes)/1024:.1f} KB, gzip: {len(gz_bytes)/1024:.1f} KB")

    s3 = boto3.client(
        "s3",
        endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        region_name="auto",
        config=Config(signature_version="s3v4", connect_timeout=15, read_timeout=60),
    )
    s3.meta.events.register(
        "before-send.s3.*",
        lambda request, **kwargs: request.headers.__delitem__("Expect") if "Expect" in request.headers else None,
    )
    s3.put_object(
        Bucket=bucket,
        Key="books/catalog.json",
        Body=gz_bytes,
        ContentType="application/json; charset=utf-8",
        ContentEncoding="gzip",
        CacheControl="public, max-age=3600",
    )
    print("Uploaded books/catalog.json to R2 successfully!")


if __name__ == "__main__":
    main()
