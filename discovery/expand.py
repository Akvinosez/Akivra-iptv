#!/usr/bin/env python3
"""Stage 3 (v4.0 MAX): разворачивание вложенных публичных M3U-плейлистов с сохранением catchup/tvg-logo/#EXTGRP и фильтром публичных URL."""
from __future__ import annotations

import concurrent.futures as cf
import json
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

from extract import is_public_safe_stream_url, parse_archive_meta

ROOT = Path(__file__).resolve().parent
IN = ROOT / "candidates.jsonl"
OUT = ROOT / "expanded.jsonl"
STATE = ROOT / "state"

UA_POOL = (
    "Mozilla/5.0 (SmartHub; SMART-TV; U; Linux/SmartTV) AppleWebKit/537.36",
    "TiviMate/4.7.0 (Linux; Android 11)",
    "VLC/3.0.20 LibVLC/3.0.20",
)
STREAM_PATH = re.compile(r"/(live|movie|series|hls|stream|vod)/", re.I)
SKIP_EXT = (".ts", ".mp4", ".mkv", ".avi", ".jpg", ".png", ".aac", ".mp3")
MEDIA_MANIFEST = ("#EXT-X-TARGETDURATION", "#EXT-X-MEDIA-SEQUENCE", "#EXT-X-DISCONTINUITY")
MASTER_MANIFEST = ("#EXT-X-STREAM-INF", "#EXT-X-MEDIA:")
RE_ATTR = re.compile(r'([a-zA-Z0-9_-]+)="([^"]*)"')


def log(msg: str) -> None:
    print("[expand] " + msg, file=sys.stderr)


def needs_fetch(rec: dict) -> bool:
    url = rec.get("url", "")
    if not url:
        return False
    path = url.split("?")[0].lower()
    if path.endswith(SKIP_EXT) or STREAM_PATH.search(path):
        return False
    if path.endswith((".m3u", ".m3u8")) and not rec.get("name"):
        return True
    return False


def classify(text: str) -> str:
    """channels — плейлист каналов; master/media — HLS, оставляем как есть."""
    if not text.lstrip().upper().startswith("#EXTM3U"):
        return "none"
    if any(m in text for m in MASTER_MANIFEST):
        return "master"
    if any(m in text for m in MEDIA_MANIFEST):
        return "media"
    if "#EXTINF" in text:
        return "channels"
    return "none"


def grab(url: str) -> str:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": UA_POOL[hash(url) % len(UA_POOL)], "Accept": "*/*"},
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.read(700_000).decode("utf-8", "replace")


def split_channels(text: str, rec: dict, cap: int) -> list[dict]:
    out, pending = [], None
    base_url = rec.get("url", "")
    visibility = rec.get("visibility", "public")
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        up = line.upper()
        if up.startswith("#EXTINF"):
            attrs = dict(RE_ATTR.findall(line))
            low = {k.lower(): v.strip() for k, v in attrs.items()}
            arch = parse_archive_meta(attrs)
            pending = {
                "name": line.rsplit(",", 1)[-1].strip()[:120],
                "tvg_id": low.get("tvg-id", "")[:80],
                "tvg_logo": low.get("tvg-logo", "")[:260],
                "group": low.get("group-title", "")[:60],
                **arch,
            }
            continue
        if up.startswith("#EXTGRP:"):
            grp = line.split(":", 1)[1].strip()[:60]
            if pending is not None and grp and not pending.get("group"):
                pending["group"] = grp
            continue
        if line.startswith("#"):
            continue
        target_url = urllib.parse.urljoin(base_url, line)
        if not is_public_safe_stream_url(target_url, visibility):
            pending = None
            continue
        child = dict(rec)
        child.update(kind="url", key=target_url, url=target_url, parent=rec.get("source", ""))
        if pending:
            child.update(pending)
        out.append(child)
        pending = None
        if len(out) >= cap:
            break
    return out


def handle(rec: dict, cap: int) -> list[dict]:
    if not is_public_safe_stream_url(rec.get("url", ""), rec.get("visibility", "public")):
        return []
    text = grab(rec["url"])
    if classify(text) != "channels":
        return []
    return split_channels(text, rec, cap)


def main() -> int:
    cfg = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
    lim = cfg["limits"]
    recs = [json.loads(l) for l in IN.open(encoding="utf-8")][: int(lim.get("max_candidates", 15000))]

    yield_path = STATE / "yield.json"
    yields = json.loads(yield_path.read_text(encoding="utf-8")) if yield_path.exists() else {}
    recs.sort(key=lambda r: (r.get("visibility") == "private", yields.get(r.get("source", ""), 0)), reverse=True)

    cap = int(lim.get("max_channels_per_playlist", 400))
    budget = int(lim.get("max_expand_fetches", 200))
    jobs = [r for r in recs if needs_fetch(r)][:budget]
    targets = {id(r) for r in jobs}
    log(f"fetch {len(jobs)}, passthrough {len(recs) - len(jobs)}")

    grown: dict[int, list[dict]] = {}
    if jobs:
        with cf.ThreadPoolExecutor(max_workers=int(lim.get("expand_concurrency", 16))) as pool:
            futs = {pool.submit(handle, r, cap): r for r in jobs}
            for fut in cf.as_completed(futs):
                rec = futs[fut]
                try:
                    grown[id(rec)] = fut.result()
                except Exception:
                    grown[id(rec)] = []

    kept = 0
    seen_urls: set[str] = set()
    with OUT.open("w", encoding="utf-8") as out:
        for rec in recs:
            children = grown.get(id(rec)) if id(rec) in targets else None
            rows = children if children else [rec]
            for row in rows:
                u = row.get("url", "")
                if not u or u in seen_urls:
                    continue
                seen_urls.add(u)
                out.write(json.dumps(row, ensure_ascii=False) + "\n")
                kept += 1
    log(f"{kept} channel records")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
