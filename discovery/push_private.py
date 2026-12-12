#!/usr/bin/env python3
"""Безопасная отправка private_pool.json и new_channels.json в Cloudflare KV под HMAC тела."""
from __future__ import annotations

import hashlib
import hmac
import os
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WORKER = os.environ.get("WORKER_URL", "https://akivra-iptv-bot.2009dima200909.workers.dev").rstrip("/")
TOKEN = os.environ.get("TG_BOT_TOKEN", "").strip().encode("utf-8")

if not TOKEN:
    print("[push] TG_BOT_TOKEN not set, skip")
    raise SystemExit(0)


def push_file(path: Path, kind: str) -> None:
    if not path.exists():
        return
    body = path.read_bytes()
    if not body.strip() or body.strip() == b"{}":
        return
    sig = hmac.new(TOKEN, body, hashlib.sha256).hexdigest()
    req = urllib.request.Request(
        f"{WORKER}/api/tv/index-push?kind={kind}",
        data=body,
        method="POST",
        headers={"Content-Type": "application/json", "X-Akivra-Sig": sig},
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        print(f"[push:{kind}] {r.status} {r.read()[:160].decode('utf-8', 'replace')}")


push_file(ROOT / "private_pool.json", "private")
push_file(ROOT / "new_channels.json", "new_channels")
