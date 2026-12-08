#!/usr/bin/env python3
"""
Bulk-insert Al-Munjid + Tamil dictionary entries from ./data/dictionary.json (or .csv)
into Supabase `dictionary` in chunks of 1,000, generating `arabic_plain` automatically.

Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY strictly from `.env.scripts`.
"""
import csv
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, List

from dotenv import load_dotenv
from supabase import create_client
from tqdm import tqdm

JSON_PATH = Path("data/dictionary.json")
CSV_PATH = Path("data/dictionary.csv")
BATCH_SIZE = 1000

TASHKEEL_RE = re.compile(r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
NON_ARABIC_RE = re.compile(r"[^\u0621-\u064A]")


def normalize_arabic(text: str) -> str:
    """Must match src/lib/shamela/arabic.js normalizeArabic()."""
    cleaned = TASHKEEL_RE.sub("", text or "")
    cleaned = re.sub(r"[أإآٱ]", "ا", cleaned)
    cleaned = cleaned.replace("ؤ", "و")
    cleaned = re.sub(r"[ئى]", "ي", cleaned)
    cleaned = cleaned.replace("ة", "ه")
    return NON_ARABIC_RE.sub("", cleaned)


def load_entries() -> List[Dict[str, Any]]:
    if JSON_PATH.exists():
        raw = json.loads(JSON_PATH.read_text(encoding="utf-8"))
        return raw if isinstance(raw, list) else []
    if CSV_PATH.exists():
        with CSV_PATH.open("r", encoding="utf-8-sig", newline="") as fh:
            return list(csv.DictReader(fh))
    print("Error: Place data/dictionary.json or data/dictionary.csv first.", file=sys.stderr)
    sys.exit(1)


def main() -> None:
    load_dotenv(".env.scripts")
    supabase_url = os.getenv("SUPABASE_URL", "").strip()
    service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supabase_url or not service_key:
        print("Error: Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.scripts", file=sys.stderr)
        sys.exit(1)

    raw_entries = load_entries()
    rows: List[Dict[str, Any]] = []
    for item in raw_entries:
        word = str(item.get("arabic_word") or item.get("word") or item.get("arabic") or "").strip()
        tamil = str(item.get("tamil_meaning") or item.get("tamil") or item.get("meaning_ta") or "").strip()
        arabic_def = item.get("arabic_definition") or item.get("meaning_ar") or None
        plain = normalize_arabic(word)
        if not word or not plain or not tamil:
            continue
        rows.append(
            {
                "arabic_word": word,
                "arabic_plain": plain,
                "tamil_meaning": tamil,
                "arabic_definition": str(arabic_def).strip() if arabic_def else None,
            }
        )

    sb = create_client(supabase_url, service_key)
    for i in tqdm(range(0, len(rows), BATCH_SIZE), desc="Uploading dictionary"):
        chunk = rows[i : i + BATCH_SIZE]
        sb.table("dictionary").insert(chunk).execute()

    print(f"Done. Inserted {len(rows)} dictionary entries into `dictionary`.")


if __name__ == "__main__":
    main()
