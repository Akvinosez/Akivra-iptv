#!/usr/bin/env python3
"""Загрузка телеметрии dead:map + alive:map из Cloudflare Worker."""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATE = ROOT / "state"
STATE.mkdir(parents=True, exist_ok=True)
WORKER = os.environ.get("WORKER_URL", "https://akivra-iptv-bot.2009dima200909.workers.dev").rstrip("/")
TOKEN = os.environ.get("TG_BOT_TOKEN", "").strip().encode("utf-8")

if not TOKEN:
    print("[telemetry] TG_BOT_TOKEN not set, skip")
    raise SystemExit(0)

payload = b"telemetry-export"
sig = hmac.new(TOKEN, payload, hashlib.sha256).hexdigest()
req = urllib.request.Request(
    WORKER + "/api/tv/telemetry-export",
    headers={"X-Akivra-Sig": sig, "X-Akivra-Payload": payload.decode()},
)
with urllib.request.urlopen(req, timeout=20) as r:
    data = json.loads(r.read().decode("utf-8"))

dead = {u: int(n) for u, n in (data.get("dead") or {}).items() if int(n) > 0}
alive = {u: int(n) for u, n in (data.get("alive") or {}).items() if int(n) > 0}
(STATE / "dead.json").write_text(json.dumps(dead, ensure_ascii=False), encoding="utf-8")
(STATE / "alive.json").write_text(json.dumps(alive, ensure_ascii=False), encoding="utf-8")
print(f"[telemetry] dead={len(dead)}, alive={len(alive)}")
