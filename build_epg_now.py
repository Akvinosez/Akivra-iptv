#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_epg_now.py — Быстрый потоковый генератор компактного телегида epg_now.json (на 12 часов вперёд)
из http://epg.one/epg2.xml.gz только для каналов, которые реально есть в tv_all_ottplay.m3u.
Mini App и Telegram-бот сами вычисляют текущую передачу по Date.now(), поэтому телегид точен каждую минуту.
"""

from __future__ import annotations

import gzip
import io
import json
import re
import time
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

EPG_URL = "http://epg.one/epg2.xml.gz"
PLAYLIST_FILE = Path("tv_all_ottplay.m3u")
OUT_FILE = Path("epg_now.json")


def norm_name(s: str) -> str:
    s = (s or "").lower().replace("ё", "е")
    s = re.sub(r"\b(full\s*hd|fhd|uhd|4k|hd|sd|hq|orig|original|50fps|60fps|hevc)\b", " ", s)
    s = re.sub(r"[^a-zа-я0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def parse_xmltv_ts(raw: str) -> int:
    # Формат XMLTV: 20261208060000 +0300
    m = re.match(r"^(\d{14})\s*([+-]\d{4})?", (raw or "").strip())
    if not m:
        return 0
    dt = datetime.strptime(m.group(1), "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc)
    ts = int(dt.timestamp())
    tz = m.group(2)
    if tz:
        sign = 1 if tz[0] == "+" else -1
        off = sign * (int(tz[1:3]) * 3600 + int(tz[3:5]) * 60)
        ts -= off
    return ts


def main() -> None:
    if not PLAYLIST_FILE.exists():
        print("[EPG] tv_all_ottplay.m3u не найден — пропуск.")
        return

    wanted_norms: set[str] = set()
    for ln in PLAYLIST_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
        if not ln.startswith("#EXTINF"):
            continue
        m_tn = re.search(r'tvg-name="([^"]+)"', ln, re.IGNORECASE)
        if m_tn:
            k = norm_name(m_tn.group(1))
            if k:
                wanted_norms.add(k)
        comma = ln.rfind(",")
        if comma != -1:
            k2 = norm_name(ln[comma + 1 :].strip())
            if k2:
                wanted_norms.add(k2)

    if not wanted_norms:
        print("[EPG] Нет каналов для сопоставления.")
        return

    print(f"[EPG] Загружаем {EPG_URL} для {len(wanted_norms)} уникальных названий каналов...")
    req = urllib.request.Request(EPG_URL, headers={"User-Agent": "Akivra-IPTV/8.0"})
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            gz_bytes = resp.read()
    except Exception as e:
        print(f"[EPG] Не удалось скачать EPG: {e}")
        return

    now_ts = int(time.time())
    win_start = now_ts - 3600       # -1 час (для уже идущих передач)
    win_end = now_ts + 12 * 3600    # +12 часов вперёд

    id_to_norms: dict[str, list[str]] = {}
    schedule: dict[str, list[list]] = {}

    try:
        with gzip.GzipFile(fileobj=io.BytesIO(gz_bytes)) as gzf:
            for event, elem in ET.iterparse(gzf, events=("end",)):
                tag = elem.tag
                if tag == "channel":
                    cid = (elem.attrib.get("id") or "").strip()
                    if cid:
                        matched: list[str] = []
                        for dn in elem.findall("display-name"):
                            k = norm_name(dn.text or "")
                            if k in wanted_norms and k not in matched:
                                matched.append(k)
                        if matched:
                            id_to_norms[cid] = matched
                    elem.clear()
                elif tag == "programme":
                    cid = (elem.attrib.get("channel") or "").strip()
                    norms = id_to_norms.get(cid)
                    if norms:
                        s_ts = parse_xmltv_ts(elem.attrib.get("start", ""))
                        e_ts = parse_xmltv_ts(elem.attrib.get("stop", ""))
                        if e_ts >= win_start and s_ts <= win_end and e_ts > s_ts:
                            t_el = elem.find("title")
                            title = (t_el.text or "").strip() if t_el is not None else ""
                            if title:
                                item = [s_ts, e_ts, title[:70]]
                                for k in norms:
                                    arr = schedule.setdefault(k, [])
                                    if len(arr) < 16:
                                        arr.append(item)
                    elem.clear()
    except Exception as e:
        print(f"[EPG] Ошибка парсинга XMLTV: {e}")
        return

    for k in schedule:
        schedule[k].sort(key=lambda x: x[0])

    out = {"updated": now_ts, "programs": schedule}
    OUT_FILE.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size_kb = OUT_FILE.stat().st_size // 1024
    print(f"[EPG] Готово! epg_now.json сохранён: {len(schedule)} каналов, {size_kb} КБ (на 12 часов вперёд).")


if __name__ == "__main__":
    main()