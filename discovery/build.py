#!/usr/bin/env python3
"""Stage 6 (v4.0 MAX): сборка reserve_pool.json (public), private_pool.json (KV), new_channels.json, public_discovered_extra.m3u, накопительный reliability.json + 60% Circuit Breaker."""
from __future__ import annotations

import json
import os
import sys
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

from canon import canon_key

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent
IN = ROOT / "validated.jsonl"
PUBLIC_OUT = REPO / "reserve_pool.json"
EXTRA_M3U_OUT = REPO / "public_discovered_extra.m3u"
PRIVATE_OUT = ROOT / "private_pool.json"
NEW_CH_OUT = ROOT / "new_channels.json"
STATE = ROOT / "state"
REPORT = REPO / "discovery_report.json"
CATALOG_FILES = (REPO / "tv_all_ottplay.m3u", REPO / "tv_archive_ottplay.m3u")


def log(msg: str) -> None:
    print("[build] " + msg, file=sys.stderr)


def load_json(path: Path) -> dict:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def load_catalog_keys() -> set[str]:
    keys: set[str] = set()
    for cat_path in CATALOG_FILES:
        if not cat_path.exists():
            continue
        for ln in cat_path.read_text(encoding="utf-8", errors="replace").splitlines():
            if ln.startswith("#EXTINF:"):
                k = canon_key(ln.rsplit(",", 1)[-1].strip())
                if k:
                    keys.add(k)
    return keys


def send_tg_alert(msg: str) -> None:
    tok = os.environ.get("TG_BOT_TOKEN", "").strip()
    chat = os.environ.get("TG_CHAT_ID", "").strip()
    if not tok or not chat:
        return
    try:
        body = json.dumps({"chat_id": chat, "text": msg}).encode("utf-8")
        req = urllib.request.Request(
            f"https://api.telegram.org/bot{tok}/sendMessage",
            data=body,
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=10) as r:
            r.read()
    except Exception as exc:
        log(f"tg alert failed: {exc}")


def pack_mirrors(src: dict[str, list[dict]], limit: int, max_per_host: int) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {}
    for key, items in src.items():
        items.sort(key=lambda x: (1 if x.get("has_archive") else 0, x.get("score", 0)), reverse=True)
        seen: set[str] = set()
        host_count: dict[str, int] = {}
        rows: list[dict] = []
        for it in items:
            url = it["url"]
            if url in seen:
                continue
            host = urllib.parse.urlsplit(url).netloc.lower()
            if max_per_host > 0 and host and host_count.get(host, 0) >= max_per_host:
                continue
            seen.add(url)
            if host:
                host_count[host] = host_count.get(host, 0) + 1
            row: dict = {
                "url": url,
                "score": max(0, min(150, int(it.get("score", 0)))),
                "has_archive": bool(it.get("has_archive")),
            }
            if it.get("catchup_days"):
                row["catchup_days"] = int(it["catchup_days"])
            if it.get("catchup_source"):
                row["catchup_source"] = str(it["catchup_source"])
            if it.get("catchup"):
                row["catchup"] = str(it["catchup"])
            if it.get("tvg_logo"):
                row["tvg_logo"] = str(it["tvg_logo"])
            if it.get("res"):
                row["res"] = it["res"]
            if it.get("fps"):
                row["fps"] = int(it["fps"])
            if it.get("codec"):
                row["codec"] = it["codec"]
            if it.get("mbps"):
                row["mbps"] = it["mbps"]
            rows.append(row)
            if len(rows) >= limit:
                break
        if rows:
            out[key] = rows
    return out


def _esc_m3u_attr(val: str) -> str:
    return str(val or "").replace('"', "'").replace("\n", " ").replace("\r", " ").strip()


def format_extra_m3u(new_items: list[dict]) -> str:
    """Формирует готовый M3U-плейлист из проверенных новых открытых каналов, найденных в интернете."""
    lines = ["#EXTM3U"]
    for item in new_items:
        url = str(item.get("url") or "").strip()
        name = _esc_m3u_attr(item.get("name") or item.get("key") or "Channel").replace(",", " ")
        if not url:
            continue
        attrs = []
        if item.get("tvg_id"):
            attrs.append(f'tvg-id="{_esc_m3u_attr(item["tvg_id"])}"')
        if item.get("tvg_logo"):
            attrs.append(f'tvg-logo="{_esc_m3u_attr(item["tvg_logo"])}"')
        grp = _esc_m3u_attr(item.get("group") or "Открытые каналы (Discovery)")
        attrs.append(f'group-title="{grp}"')
        if item.get("catchup"):
            attrs.append(f'catchup="{_esc_m3u_attr(item["catchup"])}"')
        if item.get("catchup_days"):
            attrs.append(f'catchup-days="{int(item["catchup_days"])}"')
        if item.get("catchup_source"):
            attrs.append(f'catchup-source="{_esc_m3u_attr(item["catchup_source"])}"')
        attr_str = (" " + " ".join(attrs)) if attrs else ""
        lines.append(f"#EXTINF:-1{attr_str},{name}")
        lines.append(url)
    return "\n".join(lines) + "\n"


def main() -> int:
    cfg = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
    lim = cfg["limits"]
    cap = int(lim.get("max_mirrors_per_key", 8))
    max_per_host = int(lim.get("max_mirrors_per_host", 2))
    cb_ratio = float(lim.get("circuit_breaker_ratio", 0.60))

    STATE.mkdir(parents=True, exist_ok=True)
    dead = load_json(STATE / "dead.json")
    alive_tel = load_json(STATE / "alive.json")
    reliability = load_json(STATE / "reliability.json")
    existing_pub = load_json(PUBLIC_OUT)

    buckets: dict[str, list[dict]] = defaultdict(list)
    private: dict[str, list[dict]] = defaultdict(list)
    per_source: dict[str, int] = defaultdict(int)
    new_cand: dict[str, list[dict]] = defaultdict(list)
    catalog_keys = load_catalog_keys()
    stats = defaultdict(int)
    alive_urls: set[str] = set()

    if IN.exists():
        for line in IN.open(encoding="utf-8"):
            rec = json.loads(line)
            url = rec.get("url", "")
            key = rec.get("canon_key", "")
            if not url or not key:
                continue
            alive_urls.add(url)
            per_source[rec.get("source", "unknown")] += 1

            rel_prev = int(reliability.get(url, 0))
            rel_next = min(20, rel_prev + 1) - min(10, int(dead.get(url, 0)) * 3)
            reliability[url] = max(-20, rel_next)

            score = int(rec.get("score", 0))
            score -= int(dead.get(url, 0)) * 20
            score += min(3, int(alive_tel.get(url, 0))) * 12
            score += max(-15, min(15, reliability[url]))
            if score <= 0:
                stats["dead_penalised"] += 1
                continue
            rec["score"] = score

            if rec.get("visibility") == "private":
                private[key].append(rec)
                stats["private_mirrors"] += 1
                continue

            if not rec.get("stable"):
                stats["unstable_skipped"] += 1
                continue

            buckets[key].append(rec)
            if catalog_keys and key not in catalog_keys:
                new_cand[key].append(rec)

    for old_key, items in existing_pub.items():
        key = canon_key(old_key)
        if not key or not isinstance(items, list):
            continue
        have = {it["url"] for it in buckets.get(key, [])}
        for pos, item in enumerate(items):
            url = item.get("url") if isinstance(item, dict) else (item if isinstance(item, str) else "")
            if not url or url in have:
                continue
            if int(dead.get(url, 0)) >= 3:
                continue
            row = dict(item) if isinstance(item, dict) else {"url": url}
            row["url"] = url
            row["score"] = max(40, int(row.get("score", 70 - pos * 3)))
            buckets[key].append(row)

    public_pool = pack_mirrors(buckets, cap, max_per_host)
    private_pool = pack_mirrors(private, cap, max_per_host)

    if existing_pub and len(public_pool) < int(len(existing_pub) * cb_ratio):
        msg = f"⚠️ Akivra Discovery Circuit Breaker: новый пул ({len(public_pool)} ключей) < {int(cb_ratio*100)}% от старого ({len(existing_pub)}). Файл reserve_pool.json не перезаписан."
        log(msg)
        send_tg_alert(msg)
        stats["circuit_breaker_tripped"] = 1
    elif public_pool:
        PUBLIC_OUT.write_text(
            json.dumps(public_pool, ensure_ascii=False, indent=1, sort_keys=True) + "\n",
            encoding="utf-8",
        )
    else:
        log("публичный пул пуст — оставляю существующий reserve_pool.json без изменений")

    PRIVATE_OUT.write_text(
        json.dumps(private_pool, ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
    )

    new_items = []
    for k, arr in new_cand.items():
        arr.sort(key=lambda x: x.get("score", 0), reverse=True)
        best = arr[0]
        new_items.append({
            "key": k,
            "name": best.get("name", k),
            "group": best.get("group", ""),
            "tvg_id": best.get("tvg_id", ""),
            "tvg_logo": best.get("tvg_logo", ""),
            "count": len(arr),
            "score": best.get("score", 0),
            "res": best.get("res", ""),
            "fps": best.get("fps", 0),
            "codec": best.get("codec", ""),
            "has_archive": bool(best.get("has_archive")),
            "catchup": best.get("catchup", ""),
            "catchup_days": int(best.get("catchup_days", 0) or 0),
            "catchup_source": best.get("catchup_source", ""),
            "url": best.get("url", ""),
        })
    new_items.sort(key=lambda x: (x["count"], x["score"]), reverse=True)
    top_new = new_items[:200]
    NEW_CH_OUT.write_text(
        json.dumps({"items": top_new}, ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
    )
    if top_new:
        EXTRA_M3U_OUT.write_text(format_extra_m3u(top_new), encoding="utf-8")

    (STATE / "yield.json").write_text(json.dumps(dict(per_source), ensure_ascii=False), encoding="utf-8")
    dead = {u: n for u, n in dead.items() if u not in alive_urls}
    (STATE / "dead.json").write_text(json.dumps(dead, ensure_ascii=False), encoding="utf-8")
    rel_trimmed = dict(list(reliability.items())[-5000:])
    (STATE / "reliability.json").write_text(json.dumps(rel_trimmed, ensure_ascii=False), encoding="utf-8")

    stats.update(
        public_keys=len(public_pool),
        public_mirrors=sum(len(v) for v in public_pool.values()),
        private_keys=len(private_pool),
        new_channels=len(new_items),
        extra_m3u_channels=len(top_new),
    )
    REPORT.write_text(json.dumps(dict(stats), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    log(
        f"public {stats['public_keys']} keys / {stats['public_mirrors']} mirrors, "
        f"private {stats['private_keys']} keys, new_channels {stats['new_channels']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
