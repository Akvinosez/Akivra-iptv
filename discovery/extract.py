#!/usr/bin/env python3
"""Stage 2 (v4.0 MAX): извлечение открытых каналов, логотипов, #EXTGRP и всех метаданных архива (catchup/catchup-source/tvg-rec) + фильтр приватных/локальных URL."""
from __future__ import annotations

import hashlib
import ipaddress
import json
import re
import sys
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RAW = ROOT / "raw"
OUT = ROOT / "candidates.jsonl"

RE_ATTR = re.compile(r'([a-zA-Z0-9_-]+)="([^"]*)"')
SKIP_EXT = (".jpg", ".jpeg", ".png", ".gif", ".svg", ".webp", ".css", ".js", ".zip", ".apk", ".pdf", ".xml", ".gz")
PRIVATE_QS_KEYS = frozenset({
    "password", "pass", "pwd", "username", "user", "mac", "auth_token",
    "access_token", "apikey", "api_key", "secret", "login",
})
RE_XTREAM_CREDS = re.compile(r"/(?:live|movie|series|timeshift)/[^/?#]{3,40}/[^/?#]{3,40}/\d+", re.I)
RE_HEX_PERSONAL_TOKEN = re.compile(r"[?&](?:token|key|auth)=[a-f0-9]{24,}", re.I)


def log(msg: str) -> None:
    print("[extract] " + msg, file=sys.stderr)


def canon_url(url: str) -> str:
    return url.strip().rstrip(").,;\"'")


def is_private_or_local_host(host: str) -> bool:
    h = (host or "").strip().lower().strip("[]")
    if not h or h in ("localhost", "0.0.0.0") or h.endswith((".local", ".lan", ".internal", ".home")):
        return True
    try:
        ip = ipaddress.ip_address(h)
        return bool(ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified)
    except ValueError:
        return False


def is_public_safe_stream_url(url: str, visibility: str = "public") -> bool:
    """Для публичных источников отсекает локальные IP и чужие персональные/утекшие ссылки с логином/паролем/токеном."""
    try:
        parts = urllib.parse.urlsplit(url)
    except Exception:
        return False
    if parts.scheme.lower() not in ("http", "https"):
        return False
    if is_private_or_local_host(parts.hostname or ""):
        return False
    if visibility == "private":
        return True
    if parts.username or parts.password:
        return False
    if RE_XTREAM_CREDS.search(parts.path or ""):
        return False
    if RE_HEX_PERSONAL_TOKEN.search("?" + (parts.query or "")):
        return False
    qs = urllib.parse.parse_qs(parts.query or "", keep_blank_values=True)
    for k in qs:
        if k.lower() in PRIVATE_QS_KEYS:
            return False
    return True


def parse_archive_meta(attrs: dict[str, str]) -> dict:
    low = {k.lower(): v.strip() for k, v in attrs.items()}
    days = 0
    for key in ("catchup-days", "tvg-rec", "timeshift"):
        val = low.get(key, "")
        if val.isdigit():
            days = max(days, int(val))
    catchup = low.get("catchup", "")[:32]
    catchup_source = low.get("catchup-source", "")[:320]
    has_arch = bool(days > 0 or catchup or catchup_source)
    return {
        "has_archive": has_arch,
        "catchup_days": days,
        "catchup": catchup,
        "catchup_source": catchup_source,
    }


def parse_playlist(text: str, src: dict, seen: set[str], out: list[dict], stats: dict[str, int]) -> None:
    pending: dict | None = None
    visibility = src.get("visibility", "public")
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        up = line.upper()
        if up.startswith("#EXTINF"):
            attrs = dict(RE_ATTR.findall(line))
            low_attrs = {k.lower(): v.strip() for k, v in attrs.items()}
            name = line.rsplit(",", 1)[-1].strip() if "," in line else ""
            arch = parse_archive_meta(attrs)
            pending = {
                "name": name[:120],
                "tvg_id": low_attrs.get("tvg-id", "")[:80],
                "tvg_logo": low_attrs.get("tvg-logo", "")[:260],
                "group": low_attrs.get("group-title", "")[:60],
                **arch,
            }
            continue
        if up.startswith("#EXTGRP:"):
            grp = line.split(":", 1)[1].strip()[:60]
            if pending is not None and grp and not pending.get("group"):
                pending["group"] = grp
            continue
        if up.startswith("#EXTVLCOPT:"):
            opt = line.split(":", 1)[1].strip()
            if pending is not None:
                if opt.lower().startswith("http-user-agent="):
                    pending["http_user_agent"] = opt.split("=", 1)[1].strip()[:180]
                elif opt.lower().startswith("http-referrer="):
                    pending["http_referrer"] = opt.split("=", 1)[1].strip()[:220]
            continue
        if line.startswith("#"):
            continue
        if not line.lower().startswith(("http://", "https://")):
            pending = None
            continue
        url = canon_url(line)
        if url.split("?", 1)[0].lower().endswith(SKIP_EXT):
            pending = None
            continue
        if not is_public_safe_stream_url(url, visibility):
            stats["filtered_private_or_local"] += 1
            pending = None
            continue
        if url in seen:
            pending = None
            continue
        seen.add(url)
        rec = {
            "kind": "url",
            "key": url,
            "url": url,
            "source": src["id"],
            "trust": src.get("trust", 1),
            "visibility": visibility,
            "has_archive": False,
            "catchup_days": 0,
            "catchup": "",
            "catchup_source": "",
            "tvg_logo": "",
        }
        if pending:
            rec.update(pending)
        out.append(rec)
        pending = None


def main() -> int:
    cfg = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
    by_id = {s["id"]: s for s in cfg["sources"]}
    seen: set[str] = set()
    out: list[dict] = []
    stats = {"filtered_private_or_local": 0}
    max_cand = int(cfg["limits"].get("max_candidates", 15000))
    for blob in sorted(RAW.glob("*.txt")):
        src = by_id.get(blob.stem)
        if not src:
            continue
        text = blob.read_text(encoding="utf-8", errors="replace")
        if "#EXTM3U" in text or "#EXTINF" in text:
            parse_playlist(text, src, seen, out, stats)
        log(f"{blob.stem}: {len(out)} candidates so far")
        if len(out) >= max_cand:
            log("candidate cap reached")
            break
    with OUT.open("w", encoding="utf-8") as fh:
        for rec in out[:max_cand]:
            rec["hash"] = hashlib.sha1(rec["key"].encode()).hexdigest()[:16]
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
    log(f"total {min(len(out), max_cand)} (filtered_private_or_local={stats['filtered_private_or_local']})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
