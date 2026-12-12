#!/usr/bin/env python3
"""Генератор узких OR-запросов из seeds_ru.txt с ротацией окна по дням (v4.0 MAX — обходит все 130+ каналов без перегруза API)."""
from __future__ import annotations

import datetime
import json
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RAW = (ROOT / "seeds_ru.txt").read_text(encoding="utf-8-sig")

names: list[str] = []
for line in RAW.splitlines():
    n = re.sub(r"\s+", " ", line).strip().strip('"').strip(",")
    if len(n) < 2 or n.startswith("#") or n in names:
        continue
    names.append(n)

# 14 батчей по 2 канала = 28 каналов за прогон -> полный обход 130+ каналов за ~5 циклов (~30 часов при расписании каждые 6 часов)
MAX_QUERIES, BATCH = 14, 2
WINDOW = MAX_QUERIES * BATCH
now_utc = datetime.datetime.now(datetime.timezone.utc)
# Слот меняется каждые 6 часов (4 слота в сутки), чтобы каждый cron-запуск искал свежую порцию каналов
default_slot = now_utc.timetuple().tm_yday * 4 + (now_utc.hour // 6)
slot = int(os.environ.get("SEED_ROTATION_SLOT") or default_slot)

if len(names) > WINDOW:
    offset = (slot * WINDOW) % len(names)
    rotated = (names[offset:] + names[:offset])[:WINDOW]
else:
    rotated = names[:WINDOW]

cfg = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
cfg["sources"] = [s for s in cfg["sources"] if not s["id"].startswith("seed-")]

for i in range(0, len(rotated), BATCH):
    batch = rotated[i : i + BATCH]
    q = "(" + " OR ".join(f'"{n}"' for n in batch) + ') "#EXTM3U" size:<350000'
    cfg["sources"].append({
        "id": f"seed-{i:03d}",
        "type": "github_code",
        "group": "seeds",
        "enabled": True,
        "trust": 4,
        "max_age_days": 180,
        "query": q,
        "fallback_single": batch,
    })

cfg["sources"].append({
    "id": "seed-tvgid-ru",
    "type": "github_code",
    "group": "seeds",
    "enabled": True,
    "trust": 5,
    "max_age_days": 240,
    "require": "tvg_id_ru",
    "query": '"tvg-id" "#EXTM3U" size:<350000',
})

cfg["sources"].append({
    "id": "seed-catchup-ru",
    "type": "github_code",
    "group": "seeds",
    "enabled": True,
    "trust": 5,
    "max_age_days": 180,
    "require": "cyrillic",
    "query": '("catchup=" OR "tvg-rec=") "#EXTM3U" size:<350000',
})

(ROOT / "sources.json").write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"[gen_queries] slot={slot} rotated {len(rotated)}/{len(names)} names into {len(rotated)//BATCH + 2} queries")
