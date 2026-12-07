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
import io
import zipfile
import json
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
# МОДУЛЬ 3: Telegram Telethon MAX-SCALE (Web+Serper+DDG+Bing+Recs+Dialogs+ZIP/M3U, 100% read-only)
# ============================================================
TG_DISCOVERY_QUERIES = [
    "iptv m3u", "iptv плейлист", "iptv архив", "m3u8 россия",
    "бесплатный iptv", "ottplay плейлист", "iptv каналы", "iptv russia",
    "самообновляемый плейлист", "iptv 4k", "iptv спорт", "iptv кино",
    "m3u плейлисты", "tivimate плейлист", "smart tv iptv", "бесплатное тв m3u",
    "плейлист россия", "iptv catchup", "edem iptv", "ott player m3u",
    "плейлисты тв", "iptv hd", "russian iptv", "tvbox iptv",
    "плейлист с архивом", "m3u бесплатно", "iptv free ru", "iptv vip",
    "wink m3u", "iptv листы", "телевидение m3u", "iptv 2026",
    "рабочий плейлист iptv", "iptv фильмы", "iptv 18+", "iptv футболы",
]
TG_WEB_QUERIES = [
    'site:t.me "iptv" ("m3u" OR "плейлист" OR "архив")',
    'site:t.me/s/ "iptv" "m3u8" россия',
    'site:tgstat.ru "iptv" "плейлист"',
    'site:telemetr.me "iptv" "m3u"',
    'site:t.me "самообновляемый" "m3u"',
    'site:t.me "ottplay" OR "tivimate" "m3u"',
]
TG_IPTV_HINT_RE = re.compile(
    r"(?:iptv|m3u|плейлист|playlist|ott|тв|tv|stream|кабел|канал|wink|edem|tivi|эфир|кинозал)",
    re.IGNORECASE,
)
TG_MENTION_RE = re.compile(r"(?:https?://)?t\.me/(?:s/)?([A-Za-z][A-Za-z0-9_]{4,31})(?:/|\b)", re.IGNORECASE)
TG_BAD_HANDLES = {"joinchat", "addlist", "proxy", "socks", "share", "iv", "login", "contact", "faq", "telegram"}
MAX_TG_CHANNELS = 150
MAX_TG_CANDIDATES_PER_RUN = 35
MAX_WEB_PRECHECK = 120


def _normalize_tg_handle(raw: str) -> str:
    s = (raw or "").strip()
    if not s or s.startswith("#"):
        return ""
    if s.lstrip("-").isdigit():
        return s
    s = re.sub(r"^https?://t\.me/(?:s/)?", "", s, flags=re.IGNORECASE)
    s = s.lstrip("@").split("/")[0].split("?")[0].strip()
    if re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{3,31}", s) and s.lower() not in TG_BAD_HANDLES:
        return s
    return ""


def _discover_tg_channels_from_web() -> list[str]:
    """Ищет сотни публичных Telegram IPTV-каналов через Google/Serper + DDG + Bing (0 нагрузки на аккаунт Telegram)."""
    found: list[str] = []
    seen: set[str] = set()

    def _collect_text(blob: str) -> None:
        for m in TG_MENTION_RE.findall(blob or ""):
            ml = m.lower()
            if ml not in TG_BAD_HANDLES and ml not in seen:
                seen.add(ml)
                found.append(m)

    # 1. Google Serper (2 ротируемых запроса)
    serper_key = os.environ.get("SERPER_KEY", "").strip()
    rot = int(time.time() // 21600) % len(TG_WEB_QUERIES)
    web_qs = (TG_WEB_QUERIES[rot:] + TG_WEB_QUERIES[:rot])[:3]
    if serper_key:
        for q in web_qs[:2]:
            try:
                payload = json.dumps({"q": q, "num": 10}).encode("utf-8")
                req = urllib.request.Request(
                    "https://google.serper.dev/search",
                    data=payload,
                    headers={"X-API-KEY": serper_key, "Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=12) as resp:
                    data = json.loads(resp.read().decode("utf-8", errors="ignore"))
                for item in data.get("organic", []) or []:
                    _collect_text(f"{item.get('link', '')} {item.get('title', '')} {item.get('snippet', '')}")
            except Exception as e:
                print(f"[TG-Web/Serper] пропущен: {e}")

    # 2. Бесплатный DDG + Bing (без ключей и квот)
    for q in web_qs:
        enc = urllib.parse.quote_plus(q)
        for search_url in (
            f"https://html.duckduckgo.com/html/?q={enc}",
            f"https://www.bing.com/search?q={enc}&count=30",
        ):
            try:
                req = urllib.request.Request(search_url, headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=10) as resp:
                    html = resp.read(250_000).decode("utf-8", errors="ignore")
                _collect_text(html)
            except Exception:
                pass
    return found


def _web_precheck_tg_channel(handle: str) -> tuple[bool, list[str], bool]:
    """
    Сверхбыстрая предпроверка публичного канала через https://t.me/s/<handle> (0 нагрузки на Telegram API):
    возвращает (живой_и_полезный, найденные_ссылки, есть_вложения_m3u_или_zip).
    """
    url = f"https://t.me/s/{handle}"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=8) as resp:
            html = resp.read(300_000).decode("utf-8", errors="ignore")
    except Exception:
        return False, [], False
    if "tgme_channel_info" not in html:
        return False, [], False
    urls = extract_urls(html)
    has_attach = bool(re.search(r"\.(?:m3u8?|m3u\.gz|zip)\b", html, re.IGNORECASE))
    has_iptv_words = bool(TG_IPTV_HINT_RE.search(html))
    return (bool(urls) or (has_attach and has_iptv_words)), urls, has_attach


def _save_playlist_payload(raw: bytes, base_name: str, msg_id: int) -> int:
    """Сохраняет .m3u/.m3u8/.m3u.gz/.txt или распаковывает все .m3u из .zip в local_sources/."""
    saved = 0
    low = base_name.lower()
    if low.endswith(".zip"):
        if len(raw) > 3_500_000:
            return 0
        try:
            with zipfile.ZipFile(io.BytesIO(raw)) as zf:
                for info in zf.infolist()[:10]:
                    if info.is_dir() or info.file_size > 2_000_000:
                        continue
                    zn = info.filename.lower()
                    if zn.endswith((".m3u", ".m3u8", ".txt")):
                        inner = zf.read(info)
                        if is_valid_playlist_bytes(inner):
                            safe = re.sub(r"[^a-zA-Z0-9._-]+", "_", f"tg_{msg_id}_{Path(info.filename).name}")
                            if not safe.lower().endswith((".m3u", ".m3u8")):
                                safe += ".m3u"
                            dest = LOCAL_SOURCES_DIR / safe
                            if not dest.exists():
                                dest.write_bytes(inner)
                                saved += 1
        except Exception:
            return 0
        return saved

    if low.endswith(".gz"):
        try:
            raw = gzip.decompress(raw)
        except Exception:
            return 0
    if len(raw) <= 2_000_000 and is_valid_playlist_bytes(raw):
        safe = re.sub(r"[^a-zA-Z0-9._-]+", "_", f"tg_{msg_id}_{base_name}")
        if not safe.lower().endswith((".m3u", ".m3u8")):
            safe = re.sub(r"\.(?:gz|txt)$", "", safe, flags=re.IGNORECASE) + ".m3u"
        dest = LOCAL_SOURCES_DIR / safe
        if not dest.exists():
            dest.write_bytes(raw)
            saved += 1
    return saved


async def _collect_telegram_async(add_url) -> None:
    try:
        from telethon import TelegramClient, functions  # type: ignore
        from telethon.errors import FloodWaitError, UsernameInvalidError, UsernameNotOccupiedError, ChannelPrivateError  # type: ignore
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

    channels: list[str] = ["strbypass"]
    if TG_CHANNELS_FILE.exists():
        for line in TG_CHANNELS_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
            h = _normalize_tg_handle(line)
            if h and h.lower() not in {c.lower() for c in channels}:
                channels.append(h)

    LOCAL_SOURCES_DIR.mkdir(exist_ok=True)
    files_saved = 0
    links_found = 0
    discovered_mentions: list[str] = []
    dead_handles: set[str] = set()
    added_handles: list[str] = []
    channel_yield: dict[str, int] = {}
    good_entities: list = []

    async def scan_channel(client, ch: str, msg_limit: int = 35) -> tuple[int, int, object | None]:
        nonlocal files_saved, links_found
        ch_files = 0
        ch_links = 0
        entity = await client.get_entity(ch)
        async for msg in client.iter_messages(entity, limit=msg_limit):
            text_urls: list[str] = []
            if msg.message:
                text_urls.extend(extract_urls(msg.message))
            for ent_m in getattr(msg, "entities", None) or []:
                eu = getattr(ent_m, "url", None)
                if eu:
                    text_urls.extend(extract_urls(eu))
            for u in dict.fromkeys(text_urls):
                add_url(u)
                links_found += 1
                ch_links += 1
                for m in TG_MENTION_RE.findall(msg.message):
                    if m.lower() not in TG_BAD_HANDLES:
                        discovered_mentions.append(m)
            fwd = getattr(msg, "fwd_from", None)
            if fwd and getattr(fwd, "from_id", None):
                try:
                    f_ent = await client.get_entity(fwd.from_id)
                    f_un = getattr(f_ent, "username", None)
                    if f_un:
                        discovered_mentions.append(f_un)
                except Exception:
                    pass
            if msg.document:
                fname = ""
                for attr in msg.document.attributes:
                    if hasattr(attr, "file_name") and attr.file_name:
                        fname = attr.file_name
                        break
                if fname.lower().endswith((".m3u", ".m3u8", ".m3u.gz", ".zip", ".txt")):
                    fsize = getattr(msg.document, "size", 0) or 0
                    if 0 < fsize <= 3_500_000:
                        data = await client.download_media(msg.document, file=bytes)
                        if data:
                            got = _save_playlist_payload(data, fname, msg.id)
                            files_saved += got
                            ch_files += got
        return ch_files, ch_links, entity

    # 0. Сверхбыстрый веб-поиск Telegram-каналов (Google/Serper + DDG + Bing) + параллельная предпроверка через t.me/s/
    web_raw = _discover_tg_channels_from_web()
    known_low = {c.lower() for c in channels}
    web_to_check = [h for h in web_raw if h.lower() not in known_low][:MAX_WEB_PRECHECK]
    web_verified: list[str] = []
    if web_to_check:
        with ThreadPoolExecutor(max_workers=20) as wpool:
            futs = {wpool.submit(_web_precheck_tg_channel, h): h for h in web_to_check}
            for fut in as_completed(futs):
                h = futs[fut]
                try:
                    ok_w, w_urls, has_att = fut.result()
                    for wu in w_urls:
                        add_url(wu)
                        links_found += 1
                    if ok_w:
                        web_verified.append(h)
                except Exception:
                    pass
        print(f"[TG-Web-Precheck] проверено {len(web_to_check)} каналов через t.me/s/, подтверждено IPTV: {len(web_verified)}")

    session_obj = StringSession(session_str) if session_str else str(TG_SESSION_PATH)
    async with TelegramClient(session_obj, int(api_id), api_hash, use_ipv6=False) as client:
        # 1. Автоподхват ваших собственных IPTV-каналов/чатов из диалогов (read-only)
        try:
            async for dlg in client.iter_dialogs(limit=150):
                title = getattr(dlg, "name", "") or ""
                ent = getattr(dlg, "entity", None)
                uname = getattr(ent, "username", None) or ""
                if TG_IPTV_HINT_RE.search(f"{title} {uname}"):
                    ref = uname if uname else str(dlg.id)
                    if ref.lower() not in {c.lower() for c in channels}:
                        channels.append(ref)
        except Exception:
            pass

        # 2. Сканируем текущие каналы из tg_channels.txt (топ-25 глубже по 40 постов, остальные по 20)
        for idx_c, ch in enumerate(channels[:MAX_TG_CHANNELS]):
            try:
                lim = 60 if idx_c < 25 else 25
                cf, cl, ent = await scan_channel(client, ch, msg_limit=lim)
                channel_yield[ch.lower()] = cf * 5 + cl
                if (cf > 0 or cl > 0) and ent is not None:
                    good_entities.append(ent)
                await asyncio.sleep(0.7)
            except (UsernameInvalidError, UsernameNotOccupiedError, ChannelPrivateError) as e:
                print(f"[Telethon] удаляем недоступный канал {ch}: {type(e).__name__}")
                if ch.lower() != "strbypass":
                    dead_handles.add(ch.lower())
            except FloodWaitError as fw:
                print(f"[Telethon] FloodWait {fw.seconds}s — аккуратно завершаем цикл")
                break
            except Exception as e:
                msg_e = str(e)
                if "No user has" in msg_e or "Cannot find any entity" in msg_e:
                    print(f"[Telethon] удаляем несуществующий канал {ch}")
                    if ch.lower() != "strbypass":
                        dead_handles.add(ch.lower())
                else:
                    print(f"[Telethon] пропущен {ch}: {e}")

        # 3. Масштабный безопасный сбор кандидатов из 5 источников (без подписки!)
        known_low = {c.lower() for c in channels} | dead_handles
        candidates: list[str] = []
        cand_low: set[str] = set()

        def add_cand(uname: str, title: str = "", force: bool = False) -> None:
            if not uname:
                return
            ul = uname.lower()
            if ul in known_low or ul in cand_low or ul in TG_BAD_HANDLES:
                return
            if not force and not TG_IPTV_HINT_RE.search(f"{uname} {title}"):
                return
            cand_low.add(ul)
            candidates.append(uname)

        # 3A. Уже подтверждённые через t.me/s/ каналы из Google/DDG/Bing (высший приоритет!)
        for wv in web_verified:
            add_cand(wv, force=True)

        # 3B. Встроенные «Похожие каналы» Telegram (до 6 лучших каналов)
        for ent in good_entities[:6]:
            try:
                recs = await client(functions.channels.GetChannelRecommendationsRequest(channel=ent))
                for chat in getattr(recs, "chats", []) or []:
                    if getattr(chat, "broadcast", False) or getattr(chat, "megagroup", False):
                        add_cand(getattr(chat, "username", "") or "", getattr(chat, "title", "") or "")
                await asyncio.sleep(1.5)
            except FloodWaitError as fw:
                print(f"[Telethon-Recs] FloodWait {fw.seconds}s — пауза")
                break
            except Exception:
                pass

        # 3C. Глобальный поиск Telegram (8 запросов по ротации из 36)
        rot = int(time.time() // 21600) % len(TG_DISCOVERY_QUERIES)
        queries = (TG_DISCOVERY_QUERIES[rot:] + TG_DISCOVERY_QUERIES[:rot])[:8]
        for q in queries:
            try:
                res = await client(functions.contacts.SearchRequest(q=q, limit=20))
                for chat in getattr(res, "chats", []) or []:
                    if getattr(chat, "broadcast", False) or getattr(chat, "megagroup", False):
                        add_cand(getattr(chat, "username", "") or "", getattr(chat, "title", "") or "")
                await asyncio.sleep(1.8)
            except FloodWaitError as fw:
                print(f"[Telethon-Discovery] FloodWait {fw.seconds}s — останавливаем поиск")
                break
            except Exception as e:
                print(f"[Telethon-Discovery] запрос '{q}' пропущен: {e}")

        # 3D. Упоминания и пересылки (forwards) из уже проверенных IPTV-каналов
        for m in discovered_mentions:
            add_cand(m)

        # 4. Проверяем до 35 новых кандидатов (последние 15 постов) и добавляем реальные IPTV-каналы
        if candidates and len(channels) - len(dead_handles) < MAX_TG_CHANNELS:
            print(f"[Telethon-Discovery] всего кандидатов: {len(candidates)}, проверяем до {MAX_TG_CANDIDATES_PER_RUN}...")
            for cand in candidates[:MAX_TG_CANDIDATES_PER_RUN]:
                if len(channels) - len(dead_handles) + len(added_handles) >= MAX_TG_CHANNELS:
                    break
                try:
                    cf, cl, _ = await scan_channel(client, cand, msg_limit=15)
                    if cf > 0 or cl > 0:
                        added_handles.append(cand)
                        channel_yield[cand.lower()] = cf * 5 + cl
                        print(f"  [Telethon +канал] @{cand} (файлов: {cf}, ссылок: {cl}) -> добавлен в tg_channels.txt")
                    await asyncio.sleep(1.0)
                except FloodWaitError as fw:
                    print(f"[Telethon-Discovery] FloodWait {fw.seconds}s — пауза")
                    break
                except Exception:
                    pass

    # 5. Сортируем tg_channels.txt по продуктивности (самые «жирные» каналы всегда сверху!) и сохраняем
    final_channels = [c for c in channels if c.lower() not in dead_handles] + added_handles
    final_channels = sorted(
        dict.fromkeys(final_channels),
        key=lambda c: (-channel_yield.get(c.lower(), 0), c.lower()),
    )[:MAX_TG_CHANNELS]
    if added_handles or dead_handles or channel_yield:
        header = (
            "# Список Telegram-каналов с IPTV-плейлистами (автопоиск MAX-SCALE, сортировка по продуктивности, read-only)\n"
            "# Можно вручную дописать любой @username или ID закрытого чата по одному на строку\n"
        )
        TG_CHANNELS_FILE.write_text(header + "\n".join(final_channels) + "\n", encoding="utf-8")
        print(f"[Telethon] tg_channels.txt обновлён: +{len(added_handles)} новых, -{len(dead_handles)} мёртвых, всего {len(final_channels)}")

    print(f"[Telethon] скачано новых .m3u/.zip файлов в local_sources/: {files_saved}, найдено ссылок: {links_found}")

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