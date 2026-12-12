#!/usr/bin/env python3
"""Stage 4 (v4.0 MAX): канонические ключи (1-в-1 с Akivra TV v7.1.0), отсев мусора и дедупликация по (canon_key, url)."""
from __future__ import annotations

import json
import sys
from pathlib import Path

from canon import canon_key

ROOT = Path(__file__).resolve().parent
IN = ROOT / "expanded.jsonl"
OUT = ROOT / "normalized.jsonl"

JUNK = (
    "тест",
    "test",
    "заглушка",
    "240p",
    "audio only",
    "demo",
    "offline",
    "not working",
    "не работает",
    "технические работы",
    "канал не доступен",
)


def is_junk(name: str) -> bool:
    n = (name or "").lower()
    return any(j in n for j in JUNK)


def main() -> int:
    stats = {"ok": 0, "no_key": 0, "junk": 0, "dups": 0}
    seen_pairs: set[tuple[str, str]] = set()
    with OUT.open("w", encoding="utf-8") as out:
        for line in IN.open(encoding="utf-8"):
            rec = json.loads(line)
            name = str(rec.get("name") or "").strip()
            if rec.get("visibility") != "private" and is_junk(name):
                stats["junk"] += 1
                continue
            key = canon_key(name)
            if not key:
                stats["no_key"] += 1
                continue
            url = str(rec.get("url") or "").strip()
            if not url:
                continue
            pair = (key, url)
            if pair in seen_pairs:
                stats["dups"] += 1
                continue
            seen_pairs.add(pair)
            rec["canon_key"] = key
            out.write(json.dumps(rec, ensure_ascii=False) + "\n")
            stats["ok"] += 1
    print(f"[normalize] {stats}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
