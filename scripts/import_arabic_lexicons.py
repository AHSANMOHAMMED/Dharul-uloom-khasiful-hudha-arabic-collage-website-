#!/usr/bin/env python3
"""
Merge Al-Mu'jam al-Waseet (المعجم الوسيط) and classical/modern Arabic lexicons
from `.cache/lexicons/db.sqlite` with `data/dictionary.json` (Arabic-Tamil),
and bulk-upsert into Supabase `public.dictionary_entries` (used by the Book
Reader `lookup_arabic_word` RPC) and `public.dictionary`.

Reads credentials strictly from `.env.scripts`.
"""
import html
import json
import os
import re
import sqlite3
import sys
from pathlib import Path
from typing import Any, Dict, List

from dotenv import load_dotenv
from supabase import create_client
from tqdm import tqdm

DB_PATH = Path(".cache/lexicons/db.sqlite")
DICT_JSON = Path("data/dictionary.json")
BATCH_SIZE = 1000

TASHKEEL_RE = re.compile(r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
NON_ARABIC_RE = re.compile(r"[^\u0621-\u064A]")

LEXICONS = [
    ("mujamul_wasith", "المعجم الوسيط", 900),
    ("ghani", "معجم الغني", 700),
    ("mujamul_muashiroh", "المعجم المعاصر", 700),
    ("mujamul_shihah", "مختار الصحاح", 600),
    ("maqayeesul_luga", "مقاييس اللغة", 600),
    ("mufradat_alfajul_quran", "مفردات القرآن", 600),
    ("lisanularab", "لسان العرب", 700),
    ("mujamul_muhith", "القاموس المحيط", 600),
]


def normalize_arabic(text: str) -> str:
    cleaned = TASHKEEL_RE.sub("", text or "")
    cleaned = re.sub(r"[أإآٱ]", "ا", cleaned)
    cleaned = cleaned.replace("ؤ", "و")
    cleaned = re.sub(r"[ئى]", "ي", cleaned)
    cleaned = cleaned.replace("ة", "ه")
    return NON_ARABIC_RE.sub("", cleaned)


def clean_text(raw: str, max_len: int = 0) -> str:
    if not raw:
        return ""
    text = re.sub(r"<br\s*/?>", "\n", str(raw), flags=re.IGNORECASE)
    text = re.sub(r"</p>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if max_len and len(text) > max_len:
        text = text[:max_len].rstrip() + "…"
    return text


def main() -> None:
    load_dotenv(".env.scripts")
    supabase_url = os.getenv("SUPABASE_URL", "").strip()
    service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supabase_url or not service_key:
        print("Error: Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.scripts", file=sys.stderr)
        sys.exit(1)

    if not DB_PATH.exists():
        print(f"Error: {DB_PATH} not found.", file=sys.stderr)
        sys.exit(1)

    entries: Dict[str, Dict[str, Any]] = {}

    def ensure_entry(headword: str) -> Dict[str, Any]:
        plain = normalize_arabic(headword)
        if not plain or len(plain) > 40:
            return {}
        if plain not in entries:
            entries[plain] = {
                "arabic": headword.strip()[:120],
                "arabic_plain": plain,
                "tamil": "",
                "english": "",
                "defs": [],
                "seen_lex": set(),
            }
        return entries[plain]

    # 1. Load existing Arabic-Tamil entries from data/dictionary.json
    if DICT_JSON.exists():
        raw_json = json.loads(DICT_JSON.read_text(encoding="utf-8"))
        for item in raw_json:
            w = str(item.get("arabic_word") or "").strip()
            ta = str(item.get("tamil_meaning") or "").strip()
            ar_def = str(item.get("arabic_definition") or "").strip()
            e = ensure_entry(w)
            if not e:
                continue
            if w and len(w) >= len(e["arabic"]):
                e["arabic"] = w[:120]
            if ta and not e["tamil"]:
                e["tamil"] = ta
            if ar_def and "المعجم" not in e["seen_lex"]:
                e["seen_lex"].add("_seed")
                e["defs"].append(ar_def[:900])

    # 2. Load Al-Mu'jam al-Waseet & classical/modern Arabic lexicons
    conn = sqlite3.connect(str(DB_PATH))
    cur = conn.cursor()

    for tbl, label, max_len in LEXICONS:
        rows = cur.execute(f'SELECT word, meanings FROM "{tbl}"').fetchall()
        for raw_word, raw_meanings in tqdm(rows, desc=f"Reading {tbl}", leave=False):
            meaning = clean_text(raw_meanings, max_len=max_len)
            if not meaning:
                continue
            for part in str(raw_word or "").split("|"):
                head = clean_text(part, max_len=80)
                if not head or head == "مقدمة":
                    continue
                e = ensure_entry(head)
                if not e or label in e["seen_lex"]:
                    continue
                e["seen_lex"].add(label)
                # Prefer vocalized headword if longer/has harakat
                if len(head) > len(e["arabic"]):
                    e["arabic"] = head
                e["defs"].append(f"【{label}】\n{meaning}")

    # 3. Enrich English glosses from Hans Wehr
    for raw_word, raw_meanings in tqdm(
        cur.execute("SELECT word, meanings FROM hanswehr").fetchall(),
        desc="Reading hanswehr",
        leave=False,
    ):
        eng = clean_text(raw_meanings, max_len=350)
        if not eng:
            continue
        for part in str(raw_word or "").split("|"):
            head = clean_text(part, max_len=80)
            plain = normalize_arabic(head)
            if plain in entries and not entries[plain]["english"]:
                entries[plain]["english"] = eng

    conn.close()
    print(f"Merged unique Arabic headwords: {len(entries)}")

    sb = create_client(supabase_url, service_key)

    # 4. Upsert into `public.dictionary_entries` (used by Book Reader lookup_arabic_word RPC)
    dict_entry_rows: List[Dict[str, Any]] = []
    dict_table_rows: List[Dict[str, Any]] = []

    for plain, e in entries.items():
        combined_ar = "\n\n".join(e["defs"][:4])
        if len(combined_ar) > 2500:
            combined_ar = combined_ar[:2500].rstrip() + "…"
        if not combined_ar and not e["tamil"] and not e["english"]:
            continue

        dict_entry_rows.append(
            {
                "arabic": e["arabic"],
                "arabic_normalized": plain,
                "tamil": e["tamil"],
                "english": e["english"] or None,
                "example_ar": combined_ar or None,
                "source": "import",
                "source_ref": "mujamul_wasith+arabic_lexicons",
                "verified": False,
            }
        )
        dict_table_rows.append(
            {
                "arabic_word": e["arabic"],
                "arabic_plain": plain,
                "tamil_meaning": e["tamil"],
                "arabic_definition": combined_ar or e["english"] or None,
            }
        )

    print(f"Upserting {len(dict_entry_rows)} rows into public.dictionary_entries...")
    for i in tqdm(range(0, len(dict_entry_rows), BATCH_SIZE), desc="dictionary_entries"):
        chunk = dict_entry_rows[i : i + BATCH_SIZE]
        sb.table("dictionary_entries").upsert(
            chunk, on_conflict="arabic_normalized,tamil"
        ).execute()

    print(f"Inserting {len(dict_table_rows)} rows into public.dictionary...")
    # Clear previous import-only rows and replace cleanly or insert in chunks
    sb.table("dictionary").delete().gt("id", 69).execute()
    for i in tqdm(range(0, len(dict_table_rows), BATCH_SIZE), desc="dictionary"):
        chunk = dict_table_rows[i : i + BATCH_SIZE]
        sb.table("dictionary").insert(chunk).execute()

    print("All lexicons (Al-Mu'jam al-Waseet, Al-Ghani, Al-Mu'asir, Lisan al-Arab, Mukhtar al-Sihah, Al-Qamus al-Muhit, Maqayis, Mufradat, Hans Wehr) synced!")


if __name__ == "__main__":
    main()
