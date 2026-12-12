#!/usr/bin/env python3
"""Артефакт строго из публичных записей: приватные ссылки не попадают в артефакт ни в каком виде."""
from __future__ import annotations

import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "artifact"
OUT.mkdir(parents=True, exist_ok=True)

for name in ("candidates.jsonl", "validated.jsonl"):
    src_p = ROOT / name
    if not src_p.exists():
        continue
    kept = dropped = 0
    with src_p.open(encoding="utf-8") as src, (OUT / name).open("w", encoding="utf-8") as fh:
        for line in src:
            rec = json.loads(line)
            if rec.get("visibility") == "private":
                dropped += 1
                continue
            fh.write(line)
            kept += 1
    print(f"[redact] {name}: {kept} public, {dropped} private skipped")

rep = ROOT.parent / "discovery_report.json"
if rep.exists():
    shutil.copy(rep, OUT / "discovery_report.json")
