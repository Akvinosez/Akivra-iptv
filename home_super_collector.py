#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
home_super_collector.py — Расширенный сборщик IPTV-плейлистов для домашнего Windows-ПК:
  1. Telegram (Telethon): скачивает ПРИКРЕПЛЁННЫЕ .m3u/.m3u8 файлы и текстовые ссылки
     из открытых и закрытых каналов/чатов (список из tg_channels.txt) прямо в local_sources/.
  2. Бесплатный метапоиск (DuckDuckGo + Bing): безлимитный поиск свежих .m3u/.m3u8
     без расхода квоты Serper.
  3. Headless-браузер (Playwright): обходит JS-сайты и страницы из js_sources.txt
     (включая динамические каталоги и темы форумов вроде 4PDA).

Все модули полностью автономны: если Telethon или Playwright ещё не установлены на ПК,
соответствующий модуль просто мягко пропускается без падения workflow.
"""

from __future__ import annotations

import asyncio
import gzip
import html as html_lib
import os
import sys
import re
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

LINKS_FILE = Path("links.txt")
LOCAL_SOURCES_DIR = Path("local_sources")
TG_CHANNELS_FILE = Path("tg_channels.txt")
JS_SOURCES_FILE = Path("js_sources.txt")
TG_SESSION_PATH = Path(os.environ.get("TG_SESSION_PATH", "C:/actions-runner/tg_iptv_session"))

BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

M3U_URL_RE = re.compile(
    r'https?://[^\s"\'<>()\\]+\.(?:m3u8?|m3u\.gz)(?:\?[^\s"\'<>()\\]*)?',
    re.IGNORECASE,
)
GIST_RAW_RE = re.compile(
    r'https?://gist\.githubusercontent\.com/[^\s"\'<>()\\]+/raw[^\s"\'<>()\\]*',
    re.IGNORECASE,
)
XTREAM_URL_RE = re.compile(
    r'https?://[^\s"\'<>()\\]+/get\.php\?[^\s"\'<>()\\]*type=m3u[^\s"\'<>()\\]*',
    re.IGNORECASE,
)
HLS_SINGLE_STREAM_RE = re.compile(
    r"#EXT-X-(?:TARGETDURATION|MEDIA-SEQUENCE|STREAM-INF|ENDLIST|VERSION)\b",
    re.IGNORECASE,
)
EXTINF_CHANNEL_RE = re.compile(r"^#EXTINF\s*:[^,\r\n]*,\s*\S+", re.IGNORECASE | re.MULTILINE)

DEFAULT_JS_PAGES = (
    "https://m3u.su/catalog/",
    "https://smarttvnews.ru/iptv-plejlisty-m3u/",
    "https://iptvm3u.ru/",
)

META_SEARCH_QUERIES = (
    "iptv russia playlist m3u archive 2026",
    "русские каналы iptv m3u архив catchup",
    "самообновляемый плейлист iptv m3u8 россия",
    "iptv m3u tvg-rec россия бесплатно",
    "site:github.com iptv russia m3u archive",
    "site:gitlab.com iptv m3u russian",
    "site:pastebin.com EXTM3U россия",
    "site:4pda.to iptv плейлист m3u",
)


def extract_urls(text: str) -> list[str]:
    clean = html_lib.unescape(text or "")
    out: list[str] = []
    seen: set[str] = set()
    for rx in (M3U_URL_RE, GIST_RAW_RE, XTREAM_URL_RE):
        for m in rx.finditer(clean):
            u = m.group(0).rstrip(".,;)]}")
            if u.lower() not in seen:
                seen.add(u.lower())
                out.append(u)
    return out


def http_get(url: str, timeout: int = 12, max_bytes: int = 1_500_000) -> bytes:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": BROWSER_UA,
            "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
            "Accept-Encoding": "gzip",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read(max_bytes)
        if resp.headers.get("Content-Encoding", "").lower() == "gzip" or url.lower().endswith(".gz"):
            try:
                raw = gzip.decompress(raw)
            except Exception:
                pass
        return raw


def is_valid_playlist_url(url: str) -> tuple[bool, bool]:
    try:
        raw = http_get(url, timeout=8, max_bytes=131072)
        head = raw.decode("utf-8", errors="ignore")
        up = head.upper()
        if ("#EXTM3U" not in up) and ("#EXTINF" not in up):
            return False, False
        if HLS_SINGLE_STREAM_RE.search(head):
            return False, False
        if len(EXTINF_CHANNEL_RE.findall(head)) < 3:
            return False, False
        low = head.lower()
        has_arch = (
            "catchup=" in low
            or "catchup-source=" in low
            or "ngenix.net" in low
            or bool(re.search(r'tvg-rec="(?!0")[^"]+"', low))
        )
        return True, has_arch
    except Exception:
        return False, False


def is_valid_playlist_bytes(raw: bytes) -> bool:
    head = raw[:131072].decode("utf-8", errors="ignore")
    up = head.upper()
    if ("#EXTM3U" not in up) and ("#EXTINF" not in up):
        return False
    if HLS_SINGLE_STREAM_RE.search(head):
        return False
    return len(EXTINF_CHANNEL_RE.findall(head)) >= 3


# ============================================================
# МОДУЛЬ 1: Безлимитный метапоиск (DuckDuckGo HTML + Bing)
# ============================================================
def run_free_metasearch(add_url) -> None:
    found_pages: list[str] = []
    seen_pages: set[str] = set()

    for q in META_SEARCH_QUERIES:
        # 1. DuckDuckGo HTML (без JS и без API-ключей)
        try:
            ddg_url = f"https://html.duckduckgo.com/html/?q={urllib.parse.quote(q)}"
            page = http_get(ddg_url, timeout=12).decode("utf-8", errors="ignore")
            for u in extract_urls(page):
                add_url(u)
            for m in re.finditer(r'uddg=([^&"\'<>]+)', page):
                target = urllib.parse.unquote(m.group(1))
                if target.startswith(("http://", "https://")) and target not in seen_pages:
                    seen_pages.add(target)
                    found_pages.append(target)
        except Exception as e:
            print(f"[Meta-DDG] пропущен '{q}': {e}")

        # 2. Bing Search HTML
        try:
            bing_url = f"https://www.bing.com/search?q={urllib.parse.quote(q)}&count=15"
            page = http_get(bing_url, timeout=12).decode("utf-8", errors="ignore")
            for u in extract_urls(page):
                add_url(u)
            for m in re.finditer(r'href="(https?://[^"]+)"', page):
                target = html_lib.unescape(m.group(1))
                if any(b in target.lower() for b in ("bing.com", "microsoft.com", "w3.org", "schemas.")):
                    continue
                if target not in seen_pages:
                    seen_pages.add(target)
                    found_pages.append(target)
        except Exception as e:
            print(f"[Meta-Bing] пропущен '{q}': {e}")
        time.sleep(0.7)

    # Быстрый обход найденных страниц (до 30 страниц) для вытаскивания .m3u ссылок
    def _scrape(u: str) -> list[str]:
        try:
            if u.lower().endswith((".m3u", ".m3u8", ".m3u.gz")):
                return [u]
            body = http_get(u, timeout=7, max_bytes=400_000).decode("utf-8", errors="ignore")
            return extract_urls(body)[:10]
        except Exception:
            return []

    scraped = 0
    with ThreadPoolExecutor(max_workers=15) as pool:
        for res in pool.map(_scrape, found_pages[:30]):
            for u in res:
                add_url(u)
                scraped += 1
    print(f"[MetaSearch DDG+Bing] просмотрено страниц: {min(len(found_pages), 30)}, найдено ссылок: {scraped}")


# ============================================================
# МОДУЛЬ 2: Headless Browser (Playwright) для JS-сайтов и 4PDA
# ============================================================
def run_playwright_collector(add_url) -> None:
    try:
        from playwright.sync_api import sync_playwright  # type: ignore
    except ImportError:
        print("[Playwright] не установлен — пропускаем (для включения: pip install playwright && playwright install chromium)")
        return

    pages: list[str] = list(DEFAULT_JS_PAGES)
    if JS_SOURCES_FILE.exists():
        for line in JS_SOURCES_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
            u = line.strip()
            if u.startswith(("http://", "https://")) and u not in pages:
                pages.append(u)

    found = 0
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            ctx = browser.new_context(user_agent=BROWSER_UA, locale="ru-RU")
            page = ctx.new_page()
            for url in pages[:15]:
                try:
                    page.goto(url, wait_until="domcontentloaded", timeout=15000)
                    page.wait_for_timeout(3000)
                    content = page.content()
                    for u in extract_urls(content):
                        add_url(u)
                        found += 1
                except Exception as e:
                    print(f"[Playwright] пропущен {url}: {e}")
            browser.close()
    except Exception as e:
        print(f"[Playwright] ошибка запуска браузера: {e}")
        return
    print(f"[Playwright] пройдено JS-страниц: {min(len(pages), 15)}, найдено ссылок: {found}")


# ============================================================
# МОДУЛЬ 3: Telegram Telethon (скачивает .m3u файлы и ссылки из чатов)
# ============================================================
async def _collect_telegram_async(add_url) -> None:
    try:
        from telethon import TelegramClient  # type: ignore
        from telethon.sessions import StringSession  # type: ignore
    except ImportError:
        print("[Telethon] не установлен — пропускаем (для включения: pip install telethon)")
        return

    api_id = os.environ.get("TG_API_ID", "").strip()
    api_hash = os.environ.get("TG_API_HASH", "").strip()
    session_str = os.environ.get("TG_SESSION_STRING", "").strip()
    session_file = Path(str(TG_SESSION_PATH) + ".session")
    if not (api_id and api_hash and (session_str or session_file.exists())):
        print("[Telethon] нет TG_API_ID/TG_API_HASH или сессии (TG_SESSION_STRING / файла) — пропускаем")
        return

    channels: list[str] = ["strbypas"]
    if TG_CHANNELS_FILE.exists():
        for line in TG_CHANNELS_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
            raw = line.strip()
            if not raw or raw.startswith("#"):
                continue
            if raw not in channels:
                channels.append(raw)

    LOCAL_SOURCES_DIR.mkdir(exist_ok=True)
    files_saved = 0
    links_found = 0

    session_obj = StringSession(session_str) if session_str else str(TG_SESSION_PATH)
    async with TelegramClient(session_obj, int(api_id), api_hash, use_ipv6=False) as client:
        for ch in channels[:25]:
            try:
                async for msg in client.iter_messages(ch, limit=30):
                    if msg.message:
                        for u in extract_urls(msg.message):
                            add_url(u)
                            links_found += 1
                    if msg.document:
                        fname = ""
                        for attr in msg.document.attributes:
                            if hasattr(attr, "file_name") and attr.file_name:
                                fname = attr.file_name
                                break
                        if fname.lower().endswith((".m3u", ".m3u8", ".m3u.gz")):
                            safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", f"tg_{msg.id}_{fname}")
                            dest = LOCAL_SOURCES_DIR / safe_name
                            if not dest.exists():
                                data = await client.download_media(msg.document, file=bytes)
                                if data:
                                    raw = data
                                    if fname.lower().endswith(".gz"):
                                        try:
                                            raw = gzip.decompress(raw)
                                        except Exception:
                                            pass
                                    if len(raw) <= 2_000_000 and is_valid_playlist_bytes(raw):
                                        dest.write_bytes(raw)
                                        files_saved += 1
            except Exception as e:
                print(f"[Telethon] пропущен {ch}: {e}")

    print(f"[Telethon] скачано новых .m3u файлов в local_sources/: {files_saved}, найдено ссылок: {links_found}")


def main() -> None:
    tg_only = "--telegram-only" in sys.argv
    print("=" * 60)
    print("TELEGRAM TELETHON COLLECTOR (US Cloud)" if tg_only else "HOME SUPER-COLLECTOR: DDG/Bing + Playwright + Telegram Telethon")
    print("=" * 60)

    existing_links: list[str] = []
    if LINKS_FILE.exists():
        existing_links = [
            l.strip() for l in LINKS_FILE.read_text(encoding="utf-8", errors="ignore").splitlines()
            if l.strip() and not l.strip().startswith("#")
        ]
    known_lower = {u.lower() for u in existing_links}
    candidates: list[str] = []
    cand_lower: set[str] = set()

    def add_url(u: str) -> None:
        ul = u.strip().lower()
        if not ul.startswith(("http://", "https://")):
            return
        if ul in known_lower or ul in cand_lower:
            return
        cand_lower.add(ul)
        candidates.append(u.strip())

    if not tg_only:
        run_free_metasearch(add_url)
        run_playwright_collector(add_url)
    try:
        asyncio.run(_collect_telegram_async(add_url))
    except Exception as e:
        print(f"[Telethon] ошибка: {e}")

    # Ротация local_sources/: держим не более 40 свежих .m3u файлов, чтобы репозиторий не раздувался
    if LOCAL_SOURCES_DIR.exists():
        m3u_files = sorted(
            [f for f in LOCAL_SOURCES_DIR.iterdir() if f.is_file() and f.suffix.lower() in (".m3u", ".m3u8")],
            key=lambda f: f.stat().st_mtime,
            reverse=True,
        )
        for old_f in m3u_files[40:]:
            try:
                old_f.unlink()
            except Exception:
                pass

    if not candidates:
        print("Новых ссылок-кандидатов не найдено.")
        return

    print(f"Валидация {min(len(candidates), 200)} новых ссылок с домашнего ПК...")
    valid_arch: list[str] = []
    valid_live: list[str] = []
    with ThreadPoolExecutor(max_workers=25) as pool:
        futs = {pool.submit(is_valid_playlist_url, u): u for u in candidates[:200]}
        for fut in as_completed(futs):
            u = futs[fut]
            try:
                ok, has_arch = fut.result()
                if ok:
                    (valid_arch if has_arch else valid_live).append(u)
            except Exception:
                pass

    added = valid_arch[:30] + valid_live[:30]
    if added:
        final_links = valid_arch[:30] + existing_links + valid_live[:30]
        LINKS_FILE.write_text("\n".join(final_links) + "\n", encoding="utf-8")
        print(f"Добавлено в links.txt: {len(valid_arch[:30])} с архивом + {len(valid_live[:30])} без архива")
    else:
        print("Валидных новых плейлистов не добавлено.")


if __name__ == "__main__":
    main()