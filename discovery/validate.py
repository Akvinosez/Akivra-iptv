#!/usr/bin/env python3
"""Stage 5 (v4.0 MAX): проверка и скоринг открытых потоков.
1) Приоритетная справедливая очередь (prioritize_probe_queue): сначала добираем зеркала для каналов каталога с <2 резервами, затем round-robin по источникам.
2) Проверка реального HLS-сегмента: MPEG-TS (0x47) / fMP4 (ftyp/moof), отсев HTML-заглушек с HTTP 200 и статичных VOD (#EXT-X-ENDLIST).
3) Карантин мёртвых доменов (5 сбоев подряд на хост -> мгновенный пропуск) + блокировка локальных/приватных IP.
4) Замер реальной скорости (Mbps) и TTFB + поддержка #EXTVLCOPT (User-Agent / Referer).
5) Глубокая проверка через ffprobe по final_url: видео+аудио, разрешение, FPS, Tizen AAC-бонус.
6) Anti-stub v2 (blackdetect + freezedetect), управляемый флагом anti_stub_check из sources.json.
7) Правило стабильности: 2 успешные пробы с интервалом >= 1 часа; кеш 3 суток только для stable.
"""
from __future__ import annotations

import concurrent.futures as cf
import json
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from collections import defaultdict, deque
from pathlib import Path

from canon import canon_key
from extract import is_private_or_local_host

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent
IN = ROOT / "normalized.jsonl"
OUT = ROOT / "validated.jsonl"
STATE = ROOT / "state" / "scores.json"
FRESH = 3 * 86400
SPLIT = 3600
FFPROBE_BIN = shutil.which("ffprobe") or ""
FFMPEG_BIN = shutil.which("ffmpeg") or ""
HOST_QUARANTINE_THRESHOLD = 5

UA_POOL = (
    "Mozilla/5.0 (SmartHub; SMART-TV; U; Linux/SmartTV) AppleWebKit/537.36",
    "TiviMate/4.7.0 (Linux; Android 11)",
    "VLC/3.0.20 LibVLC/3.0.20",
)

_HOST_LOCK = threading.Lock()
_HOST_FAIL_STREAK: dict[str, int] = {}
_QUARANTINED_HOSTS: set[str] = set()


def _host_of(url: str) -> str:
    return (urllib.parse.urlsplit(url).netloc or "").lower()


def _is_host_quarantined(url: str) -> bool:
    h = _host_of(url)
    if not h:
        return False
    with _HOST_LOCK:
        return h in _QUARANTINED_HOSTS


def _record_host_result(url: str, ok: bool) -> None:
    h = _host_of(url)
    if not h:
        return
    with _HOST_LOCK:
        if ok:
            _HOST_FAIL_STREAK[h] = 0
        else:
            cnt = _HOST_FAIL_STREAK.get(h, 0) + 1
            _HOST_FAIL_STREAK[h] = cnt
            if cnt >= HOST_QUARANTINE_THRESHOLD:
                _QUARANTINED_HOSTS.add(h)


def is_valid_media_segment(data: bytes) -> bool:
    """Проверяет, что скачанный HLS-сегмент — реальное видео (MPEG-TS / fMP4 / WebM), а не HTML-заглушка 200 OK."""
    if len(data) < 1024:
        return False
    head_low = data[:256].lstrip().lower()
    if head_low.startswith((b"<!doctype", b"<html", b"<?xml", b"{", b"[")):
        return False
    # MPEG-TS sync byte 0x47 (обычно на 0 и 188 байте)
    if data[0:1] == b"\x47" and (len(data) < 189 or data[188:189] == b"\x47"):
        return True
    # fMP4 / CMAF / ISOBMFF boxes
    if any(box in data[:64] for box in (b"ftyp", b"styp", b"moof", b"mdat", b"sidx")):
        return True
    # ID3-tagged AAC/TS segment (часто встречается в HLS)
    if data[:3] == b"ID3":
        return True
    # Фолбэк: бинарный поток (высокая доля непечатаемых байт, точно не текст/HTML)
    non_ascii = sum(1 for b in data[:512] if b < 9 or b > 126)
    return non_ascii >= 80


def is_hls_vod_endlist(manifest_text: str) -> bool:
    """Отсекает статичные VOD-ролики и зацикленные заглушки (#EXT-X-ENDLIST или #EXT-X-PLAYLIST-TYPE:VOD)."""
    up = manifest_text.upper()
    return ("#EXT-X-ENDLIST" in up) or ("#EXT-X-PLAYLIST-TYPE:VOD" in up)


def round_robin_by_source(items: list[dict]) -> list[dict]:
    """Справедливое чередование кандидатов по источникам, чтобы один крупный плейлист не вытеснял остальные."""
    by_src: dict[str, deque[dict]] = defaultdict(deque)
    for it in items:
        by_src[str(it.get("source") or "unknown")].append(it)
    keys = sorted(by_src.keys())
    out: list[dict] = []
    while keys:
        next_keys: list[str] = []
        for k in keys:
            q = by_src[k]
            if q:
                out.append(q.popleft())
            if q:
                next_keys.append(k)
        keys = next_keys
    return out


def prioritize_probe_queue(
    todo: list[dict],
    catalog_keys: set[str],
    existing_pool_counts: dict[str, int],
) -> list[dict]:
    """3-уровневая приоритизация проб:
    Tier 0: приватные каналы + каналы из каталога ТВ, у которых меньше 2 живых резервов;
    Tier 1: остальные каналы из каталога ТВ (round-robin по источникам);
    Tier 2: новые открытые каналы из интернета (round-robin по источникам).
    """
    tier0: list[dict] = []
    tier1: list[dict] = []
    tier2: list[dict] = []
    for rec in todo:
        key = str(rec.get("canon_key") or "")
        if rec.get("visibility") == "private":
            tier0.append(rec)
        elif key and key in catalog_keys and existing_pool_counts.get(key, 0) < 2:
            tier0.append(rec)
        elif key and key in catalog_keys:
            tier1.append(rec)
        else:
            tier2.append(rec)
    return round_robin_by_source(tier0) + round_robin_by_source(tier1) + round_robin_by_source(tier2)


def load_catalog_and_pool_counts() -> tuple[set[str], dict[str, int]]:
    cat_keys: set[str] = set()
    for p in (REPO / "tv_all_ottplay.m3u", REPO / "tv_archive_ottplay.m3u"):
        if not p.exists():
            continue
        for ln in p.read_text(encoding="utf-8", errors="replace").splitlines():
            if ln.startswith("#EXTINF:"):
                k = canon_key(ln.rsplit(",", 1)[-1].strip())
                if k:
                    cat_keys.add(k)
    pool_counts: dict[str, int] = {}
    pool_path = REPO / "reserve_pool.json"
    if pool_path.exists():
        try:
            raw = json.loads(pool_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for k, v in raw.items():
                    ck = canon_key(k)
                    if ck and isinstance(v, list):
                        pool_counts[ck] = max(pool_counts.get(ck, 0), len(v))
        except Exception:
            pass
    return cat_keys, pool_counts


def is_black_or_frozen_stub(url: str, ua: str = "") -> bool:
    """Быстрая 2.5-сек проверка через ffmpeg blackdetect + freezedetect: отсекает чёрный экран и зависшие заглушки."""
    if not FFMPEG_BIN:
        return False
    cmd = [
        FFMPEG_BIN, "-hide_banner", "-nostats",
        "-user_agent", ua or UA_POOL[0],
        "-rw_timeout", "5000000",
        "-t", "2.5", "-i", url,
        "-vf", "blackdetect=d=1.8:pix_th=0.10,freezedetect=n=0.003:d=2.0",
        "-an", "-f", "null", "-",
    ]
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=9)
        err = res.stderr or ""
        return ("black_duration:" in err) or ("freeze_duration:" in err)
    except Exception:
        return False


def log(msg: str) -> None:
    print("[validate] " + msg, file=sys.stderr)


def headers_for(url: str, rng: str | None = None, custom_ua: str = "", custom_ref: str = "") -> dict[str, str]:
    host = urllib.parse.urlsplit(url).netloc
    h = {
        "User-Agent": custom_ua or UA_POOL[hash(url) % len(UA_POOL)],
        "Referer": custom_ref or f"https://{host}/",
        "Origin": f"https://{host}",
        "Accept-Language": "ru-RU,ru;q=0.9",
        "Accept": "*/*",
    }
    if rng:
        h["Range"] = rng
    return h


def first_hls_child(manifest: str, base_url: str) -> str:
    for raw in manifest.splitlines():
        ln = raw.strip()
        if not ln or ln.startswith("#"):
            continue
        return urllib.parse.urljoin(base_url, ln)
    return ""


def probe_ffprobe(url: str, timeout_sec: int = 6, ua: str = "") -> dict:
    if not FFPROBE_BIN:
        return {}
    cmd = [
        FFPROBE_BIN,
        "-v", "error",
        "-user_agent", ua or UA_POOL[0],
        "-rw_timeout", str(timeout_sec * 1_000_000),
        "-show_streams",
        "-of", "json",
        url,
    ]
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_sec + 2)
        if res.returncode != 0 or not res.stdout.strip():
            return {}
        data = json.loads(res.stdout)
    except Exception:
        return {}
    streams = data.get("streams") or []
    v = next((s for s in streams if s.get("codec_type") == "video"), None)
    a = next((s for s in streams if s.get("codec_type") == "audio"), None)
    if not v:
        return {"has_video": False}
    w, h = int(v.get("width") or 0), int(v.get("height") or 0)
    res_tag = "4K" if h >= 2000 or w >= 3600 else ("1080p" if h >= 1000 else ("720p" if h >= 700 else (f"{h}p" if h else "")))
    fps = 0
    rfr = str(v.get("avg_frame_rate") or v.get("r_frame_rate") or "0/1")
    if "/" in rfr:
        try:
            num, den = rfr.split("/", 1)
            fps = int(round(float(num) / max(1.0, float(den))))
        except Exception:
            fps = 0
    v_codec = str(v.get("codec_name") or "").lower()
    a_codec = str(a.get("codec_name") or "").lower() if a else ""
    tizen_ok = v_codec in ("h264", "hevc") and a_codec in ("aac", "mp3", "mp2", "ac3", "")
    return {
        "has_video": True,
        "has_audio": bool(a),
        "audio_codec": a_codec,
        "res": res_tag,
        "fps": fps if 15 <= fps <= 120 else 0,
        "codec": f"{v_codec}+{a_codec}" if a_codec else v_codec,
        "tizen_ok": tizen_ok,
    }


def probe(
    url: str,
    ffprobe_timeout: int = 6,
    anti_stub_enabled: bool = True,
    reject_vod_endlist: bool = True,
    custom_ua: str = "",
    custom_ref: str = "",
) -> dict:
    host = urllib.parse.urlsplit(url).hostname or ""
    if is_private_or_local_host(host):
        return {"base": 0, "note": "local-blocked", "ms": 0}
    if _is_host_quarantined(url):
        return {"base": 0, "note": "host-quarantined", "ms": 0}
    try:
        req = urllib.request.Request(url, headers=headers_for(url, "bytes=0-65535", custom_ua, custom_ref))
        t0 = time.time()
        with urllib.request.urlopen(req, timeout=10) as resp:
            ttfb_ms = int((time.time() - t0) * 1000)
            final_url = resp.geturl() or url
            if is_private_or_local_host(urllib.parse.urlsplit(final_url).hostname or ""):
                return {"base": 0, "note": "redirect-local-blocked", "ms": ttfb_ms}
            head = resp.read(65536)
            ctype = (resp.headers.get("Content-Type") or "").lower()
        total_ms = max(1, int((time.time() - t0) * 1000))
    except Exception as exc:
        _record_host_result(url, False)
        return {"base": 0, "note": str(exc)[:70], "ms": 0}

    base = 0
    note = "unknown"
    mbps = round((len(head) * 8) / (total_ms / 1000.0) / 1_000_000, 2) if len(head) >= 16384 else 0.0

    if head.lstrip()[:7].upper() == b"#EXTM3U":
        text = head.decode("utf-8", "replace")
        if reject_vod_endlist and is_hls_vod_endlist(text):
            return {"base": 0, "note": "hls-vod-endlist", "ms": ttfb_ms}
        child = first_hls_child(text, final_url)
        if child:
            try:
                t1 = time.time()
                r2 = urllib.request.Request(child, headers=headers_for(child, "bytes=0-262143", custom_ua, custom_ref))
                with urllib.request.urlopen(r2, timeout=8) as resp2:
                    b2 = resp2.read(262144)
                    child_final = resp2.geturl() or child
                dt2 = max(0.05, time.time() - t1)
                if b2.lstrip()[:7].upper() == b"#EXTM3U":
                    child_txt = b2.decode("utf-8", "replace")
                    if reject_vod_endlist and is_hls_vod_endlist(child_txt):
                        return {"base": 0, "note": "hls-vod-endlist", "ms": ttfb_ms}
                    seg = first_hls_child(child_txt, child_final)
                    if seg:
                        t2 = time.time()
                        r3 = urllib.request.Request(seg, headers=headers_for(seg, "bytes=0-262143", custom_ua, custom_ref))
                        with urllib.request.urlopen(r3, timeout=8) as resp3:
                            b3 = resp3.read(262144)
                        dt3 = max(0.05, time.time() - t2)
                        if is_valid_media_segment(b3):
                            base, note = 98, "hls+live-seg"
                            mbps = round((len(b3) * 8) / dt3 / 1_000_000, 2)
                        else:
                            _record_host_result(url, False)
                            return {"base": 0, "note": "hls-bad-seg", "ms": ttfb_ms}
                elif is_valid_media_segment(b2):
                    base, note = 98, "hls+live-seg"
                    mbps = round((len(b2) * 8) / dt2 / 1_000_000, 2)
                else:
                    _record_host_result(url, False)
                    return {"base": 0, "note": "hls-bad-seg", "ms": ttfb_ms}
            except Exception:
                _record_host_result(url, False)
                return {"base": 0, "note": "hls-dead-seg", "ms": ttfb_ms}
        else:
            _record_host_result(url, False)
            return {"base": 0, "note": "hls-empty", "ms": ttfb_ms}
    elif head[:1] == b"\x47":
        base, note = 88, "ts"
    elif "mpegurl" in ctype:
        base, note = 82, "hls"
    elif any(t in ctype for t in ("video/", "octet-stream", "mp2t", "mp4")) and is_valid_media_segment(head):
        base, note = 76, ctype[:32]
    else:
        _record_host_result(url, False)
        return {"base": 0, "note": "ctype:" + (ctype[:32] or "none"), "ms": ttfb_ms}

    _record_host_result(url, True)
    meta = {"base": base, "note": note, "ms": ttfb_ms, "mbps": mbps, "final_url": final_url}
    if base >= 70 and FFPROBE_BIN:
        fp = probe_ffprobe(final_url, ffprobe_timeout, custom_ua)
        if fp:
            if fp.get("has_video") is False:
                return {"base": 0, "note": "no-video", "ms": ttfb_ms}
            meta.update(fp)
            if fp.get("tizen_ok"):
                meta["base"] += 8
            if fp.get("audio_codec") == "aac":
                meta["base"] += 4
            if fp.get("fps", 0) >= 48:
                meta["base"] += 6
            if fp.get("res") in ("4K", "1080p"):
                meta["base"] += 5
            if not fp.get("has_audio"):
                meta["base"] -= 20
    if anti_stub_enabled and base >= 80 and FFMPEG_BIN and is_black_or_frozen_stub(final_url, custom_ua):
        return {"base": 0, "note": "black-or-frozen-stub", "ms": ttfb_ms}
    if mbps >= 8.0:
        meta["base"] += 6
    elif 0 < mbps < 2.0:
        meta["base"] -= 15
    return meta


def main() -> int:
    cfg = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
    lim = cfg["limits"]
    STATE.parent.mkdir(parents=True, exist_ok=True)
    known_raw = json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {}
    known: dict[str, dict] = {k: v for k, v in known_raw.items() if isinstance(v, dict)}

    recs = [json.loads(l) for l in IN.open(encoding="utf-8")]
    now = int(time.time())
    ffprobe_to = int(lim.get("ffprobe_timeout_sec", 6))
    anti_stub_enabled = bool(lim.get("anti_stub_check", True))
    reject_vod = bool(lim.get("reject_vod_endlist", True))
    log(
        f"ffprobe={'ON (' + FFPROBE_BIN + ')' if FFPROBE_BIN else 'OFF (HTTP+HLS-seg mode)'} | "
        f"anti_stub={'ON' if (anti_stub_enabled and FFMPEG_BIN) else 'OFF'} | reject_vod={reject_vod}"
    )

    results: dict[str, dict] = {}
    todo: list[dict] = []
    for rec in recs:
        st = known.get(rec["url"])
        st = st if isinstance(st, dict) else {}
        hist = st.get("h") or []
        if st.get("stable") and hist and now - hist[-1][1] < FRESH:
            results[rec["url"]] = {
                "base": hist[-1][0],
                "note": "cached",
                "ms": st.get("ms", 0),
                "mbps": st.get("mbps", 0),
                "res": st.get("res", ""),
                "fps": st.get("fps", 0),
                "codec": st.get("codec", ""),
            }
        else:
            todo.append(rec)

    cat_keys, pool_counts = load_catalog_and_pool_counts()
    todo = prioritize_probe_queue(todo, cat_keys, pool_counts)[: int(lim.get("max_probes", 800))]
    log(f"probe {len(todo)} (prioritized), cached {len(results)}")

    if todo:
        with cf.ThreadPoolExecutor(max_workers=int(lim.get("probe_concurrency", 24))) as pool:
            futs = {
                pool.submit(
                    probe,
                    r["url"],
                    ffprobe_to,
                    anti_stub_enabled,
                    reject_vod,
                    str(r.get("http_user_agent") or ""),
                    str(r.get("http_referrer") or ""),
                ): r["url"]
                for r in todo
            }
            for fut in cf.as_completed(futs):
                url = futs[fut]
                try:
                    results[url] = fut.result()
                except Exception:
                    results[url] = {"base": 0, "note": "worker-error", "ms": 0}

    kept = stable_n = 0
    with OUT.open("w", encoding="utf-8") as out:
        for rec in recs:
            res = results.get(rec["url"])
            if not res or res.get("base", 0) < int(lim.get("min_score", 55)):
                known.pop(rec["url"], None)
                continue
            if not isinstance(known.get(rec["url"]), dict):
                known.pop(rec["url"], None)
            st = known.setdefault(rec["url"], {"h": [], "stable": False, "ms": 0})
            if res.get("note") != "cached":
                st["h"].append([res["base"], now])
                st["h"] = st["h"][-3:]
                st["ms"] = res.get("ms", 0)
                st["mbps"] = res.get("mbps", 0)
                if res.get("res"):
                    st["res"] = res["res"]
                if res.get("fps"):
                    st["fps"] = res["fps"]
                if res.get("codec"):
                    st["codec"] = res["codec"]
            h = st["h"]
            st["stable"] = len(h) >= 2 and (h[-1][1] - h[-2][1]) >= SPLIT
            if st["stable"]:
                stable_n += 1
            score = res["base"] + rec.get("trust", 1) * 3 - min(20, res.get("ms", 0) // 250)
            if rec.get("has_archive"):
                score += 10
            rec.update(
                url=res.get("final_url") or rec["url"],
                score=max(0, min(score, 150)),
                probe=res.get("note", ""),
                latency_ms=res.get("ms", 0),
                mbps=res.get("mbps", 0),
                res=res.get("res", ""),
                fps=res.get("fps", 0),
                codec=res.get("codec", ""),
                stable=st["stable"],
            )
            out.write(json.dumps(rec, ensure_ascii=False) + "\n")
            kept += 1

    STATE.write_text(json.dumps(known, ensure_ascii=False), encoding="utf-8")
    log(f"alive {kept}, stable {stable_n}, quarantined_hosts {len(_QUARANTINED_HOSTS)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
