#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
mega_discovery.py — Многоисточниковый поиск и валидация IPTV-плейлистов (.m3u / .m3u8).

Источники (8 рабочих модулей):
  1. GitHub Repositories Search (с GITHUB_TOKEN + fallback без токена при 403)
  2. GitHub Code Search (поиск #EXTINF в .m3u с GH_PAT / GITHUB_TOKEN)
  3. GitHub Social Graph & Gists (звёзды ключевых репо + публичные репозитории)
  4. GitLab Public API (публичные проекты с .m3u)
  5. Serper.dev (Google Search по всему вебу, Pastebin, форумам и каталогам)
  6. Reddit JSON API (/r/iptv и /r/IPTVGroupBuy)
  7. Открытые каталоги (m3u.su и др.)
  8. Wayback Machine CDX API (спасение недавно умерших плейлистов из links.txt)

Особенности:
  - Приоритетная очередь валидации: реально найденные ссылки (Serper, Reddit,
    Catalogs, Wayback, GitHub Code, links.txt) проверяются ДО угаданных путей.
  - Строгая проверка: отличает настоящий плейлист (>= 3 каналов #EXTINF)
    от одиночного HLS-видеопотока (#EXT-X-TARGETDURATION / #EXT-X-STREAM-INF).
  - Автоочистка .dead_sources.json от уже удалённых ссылок и одиночных потоков.
"""

from __future__ import annotations

import argparse
import gzip
import html as html_lib
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

# ============================================================
# НАСТРОЙКИ
# ============================================================
LINKS_FILE = Path("links.txt")
STATE_FILE = Path(".discovered_repos.json")
DEAD_SOURCES_FILE = Path(".dead_sources.json")
TG_CHANNELS_FILE = Path("tg_channels.txt")

DEFAULT_TG_CHANNELS = (
    "strbypas",
    "iptv_aggregator",
    "iptv_free_m3u",
    "freeiptv_ru",
    "m3u_iptv",
    "iptvplaylist_ru",
    "iptv_m3u_free",
)

DEFAULT_MAX_NEW = 100
DEAD_STRIKE_LIMIT = 5
VALIDATE_WORKERS = 40
HTTP_TIMEOUT = 15
MAX_PRIORITY_VALIDATE = 700
MAX_GUESSED_VALIDATE = 400
MIN_PLAYLIST_CHANNELS = 3

USER_AGENT = (
    "Mozilla/5.0 (compatible; Akivra-IPTV-Discovery/4.1; "
    "+https://github.com/Akvinosez/Akivra-iptv)"
)

# Если задан персональный GH_PAT — используем его для Code Search/Social (меньше 403/429)
GH_PAT = os.environ.get("GH_PAT", "").strip()
GITHUB_TOKEN = GH_PAT or os.environ.get("GITHUB_TOKEN", "").strip()
SERPER_KEY = os.environ.get("SERPER_KEY", "").strip()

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

COMMON_PLAYLIST_FILES = (
    "links.txt",
    "playlist.m3u",
    "Playlist.m3u",
    "iptv.m3u",
    "IPTV.m3u",
    "ru.m3u",
    "rus.m3u",
    "Rus.m3u",
    "all.m3u",
    "channels.m3u",
    "mega.m3u",
)


# ============================================================
# HTTP-УТИЛИТЫ
# ============================================================
def http_request(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    data: bytes | None = None,
    timeout: int = HTTP_TIMEOUT,
    max_bytes: int = 2_000_000,
) -> tuple[int, bytes]:
    req_headers = {"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read(max_bytes)
        if resp.headers.get("Content-Encoding", "").lower() == "gzip" or url.lower().endswith(".gz"):
            try:
                raw = gzip.decompress(raw)
            except Exception:
                pass
        return resp.status, raw


def http_get_text(url: str, headers: dict[str, str] | None = None, timeout: int = HTTP_TIMEOUT) -> str:
    _, raw = http_request(url, headers=headers, timeout=timeout)
    return raw.decode("utf-8", errors="ignore")


def github_headers(use_token: bool = True) -> dict[str, str]:
    h = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if use_token and GITHUB_TOKEN:
        h["Authorization"] = f"Bearer {GITHUB_TOKEN}"
    return h


def github_get_json(url: str, *, require_token: bool = False) -> dict | list:
    """Делает GET к GitHub API; при 403/401 на публичных ручках пробует без токена."""
    try:
        return json.loads(http_get_text(url, headers=github_headers(use_token=True)))
    except urllib.error.HTTPError as e:
        if not require_token and e.code in (401, 403) and GITHUB_TOKEN:
            return json.loads(http_get_text(url, headers=github_headers(use_token=False)))
        raise


def extract_playlist_urls(text: str) -> list[str]:
    unescaped = html_lib.unescape(text)
    found: list[str] = []
    seen: set[str] = set()
    for rx in (M3U_URL_RE, GIST_RAW_RE, XTREAM_URL_RE):
        for m in rx.finditer(unescaped):
            url = m.group(0).rstrip(".,;)]}")
            if url.lower() not in seen:
                seen.add(url.lower())
                found.append(url)
    return found


def is_single_stream_url(url: str) -> bool:
    """Быстрая эвристика для отсева прямых потоков одного канала (не плейлистов)."""
    ul = url.lower()
    if re.search(r"/(?:live|hls|hlsx|bpk-tv|play|iptv)/[^/]+/(?:index|playlist|mono|video|pl)\.m3u8", ul):
        return True
    if re.search(r"https?://\d+\.\d+\.\d+\.\d+(?::\d+)?/(?:live|play|bpk-tv)/", ul):
        return True
    return False


def inspect_playlist_url(url: str) -> tuple[bool, bool]:
    """
    Проверяет URL плейлиста и возвращает (is_valid_playlist, has_archive).
    Отличает настоящий M3U-плейлист (>= 3 каналов #EXTINF) от одиночного HLS-потока.
    """
    try:
        status, raw = http_request(url, timeout=10, max_bytes=131072)
        if status != 200 or not raw:
            return False, False
        head = raw.decode("utf-8", errors="ignore")
        up = head.upper()
        if ("#EXTM3U" not in up) and ("#EXTINF" not in up):
            return False, False
        # Отсекаем одиночные HLS-медиаплейлисты / master-манифесты одного канала
        if HLS_SINGLE_STREAM_RE.search(head):
            return False, False
        # Требуем минимум MIN_PLAYLIST_CHANNELS записей каналов с названиями
        if len(EXTINF_CHANNEL_RE.findall(head)) < MIN_PLAYLIST_CHANNELS:
            return False, False
        low = head.lower()
        has_archive = (
            "catchup=" in low
            or "catchup-source=" in low
            or "ngenix.net" in low
            or bool(re.search(r'tvg-rec="(?!0")[^"]+"', low))
        )
        return True, has_archive
    except Exception:
        return False, False


def is_valid_playlist_url(url: str) -> bool:
    ok, _ = inspect_playlist_url(url)
    return ok


# ============================================================
# СОСТОЯНИЕ
# ============================================================
def load_json_file(path: Path, default):
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return default


def load_links() -> list[str]:
    if not LINKS_FILE.exists():
        return []
    lines = []
    seen = set()
    for line in LINKS_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
        u = line.strip()
        if u and not u.startswith("#") and u.lower() not in seen:
            seen.add(u.lower())
            lines.append(u)
    return lines


# ============================================================
# МОДУЛЬ 1: GitHub Repositories Search
# ============================================================
def module_github_repos(add_priority, add_guessed, seen_repos: set[str]) -> None:
    queries = [
        "iptv archive catchup m3u",
        "русские iptv архив tvg-rec m3u",
        "iptv m3u russian",
        "русские iptv каналы m3u",
        "iptv playlist m3u8 ru",
    ]
    for q in queries:
        url = (
            "https://api.github.com/search/repositories?"
            f"q={urllib.parse.quote(q)}&sort=updated&per_page=30"
        )
        try:
            data = github_get_json(url, require_token=False)
        except Exception as e:
            print(f"[GitHub-Repos] ошибка для '{q}': {e}")
            continue

        for repo in data.get("items", []):
            full = repo.get("full_name", "")
            branch = repo.get("default_branch", "main")
            if not full or full.lower() in seen_repos:
                continue
            seen_repos.add(full.lower())
            # Извлекаем все реальные ссылки из README.md и links.txt репозитория
            for meta_fn in ("README.md", "readme.md", "links.txt"):
                try:
                    body = http_get_text(f"https://raw.githubusercontent.com/{full}/{branch}/{meta_fn}", timeout=7)
                    for u in extract_playlist_urls(body):
                        add_priority(u)
                except Exception:
                    pass
            for fn in COMMON_PLAYLIST_FILES:
                if fn == "links.txt":
                    continue
                add_guessed(f"https://raw.githubusercontent.com/{full}/{branch}/{fn}")
        time.sleep(1.5)


# ============================================================
# МОДУЛЬ 2: GitHub Code Search (требует GITHUB_TOKEN / GH_PAT)
# ============================================================
def module_github_code(add_priority, seen_repos: set[str]) -> None:
    if not GITHUB_TOKEN:
        print("[GitHub-Code] пропущен (нет GITHUB_TOKEN)")
        return
    queries = [
        "catchup-source extension:m3u",
        "tvg-rec Россия extension:m3u",
        "#EXTINF Россия extension:m3u",
        "#EXTINF Первый extension:m3u",
    ]
    for q in queries:
        url = f"https://api.github.com/search/code?q={urllib.parse.quote(q)}&per_page=30"
        try:
            data = github_get_json(url, require_token=True)
        except urllib.error.HTTPError as e:
            if e.code in (403, 429):
                print(
                    f"[GitHub-Code] лимит/доступ ({e.code}) — для глобального Code Search "
                    "в Actions нужен секрет GH_PAT; пропускаем остаток модуля"
                )
                return
            print(f"[GitHub-Code] HTTP {e.code}, пропускаем запрос")
            continue
        except Exception as e:
            print(f"[GitHub-Code] ошибка: {e}")
            continue

        for item in data.get("items", []):
            repo = item.get("repository", {})
            full = repo.get("full_name", "")
            path = item.get("path", "")
            branch = repo.get("default_branch") or ""
            if not full or not path:
                continue
            key = f"code:{full}/{path}".lower()
            if key in seen_repos:
                continue
            seen_repos.add(key)
            branches = (branch,) if branch else ("main", "master")
            for br in branches:
                add_priority(f"https://raw.githubusercontent.com/{full}/{br}/{path}")
        time.sleep(6.0)


# ============================================================
# МОДУЛЬ 3: GitHub Social Graph
# ============================================================
def module_github_social(add_guessed, seen_repos: set[str]) -> None:
    seed_repos = ("iptv-org/iptv", "Spirt007/Tvru")
    for seed in seed_repos:
        try:
            stars = github_get_json(
                f"https://api.github.com/repos/{seed}/stargazers?per_page=15",
                require_token=False,
            )
        except urllib.error.HTTPError as e:
            print(f"[GitHub-Social] доступ ограничен ({e.code}) для {seed}, пропускаем модуль")
            return
        except Exception as e:
            print(f"[GitHub-Social] ошибка {seed}: {e}")
            continue

        if not isinstance(stars, list):
            continue

        for star in stars:
            login = star.get("login", "")
            user_key = f"user:{login}".lower()
            if not login or user_key in seen_repos:
                continue
            seen_repos.add(user_key)
            try:
                repos = github_get_json(
                    f"https://api.github.com/users/{login}/repos?sort=updated&per_page=20",
                    require_token=False,
                )
                if not isinstance(repos, list):
                    continue
                for r in repos:
                    blob = f"{r.get('name', '')} {r.get('description') or ''}".lower()
                    if any(k in blob for k in ("iptv", "m3u", "tv", "playlist")):
                        full = r.get("full_name", "")
                        branch = r.get("default_branch", "main")
                        if full:
                            for fn in ("playlist.m3u", "iptv.m3u", "ru.m3u", "all.m3u"):
                                add_guessed(f"https://raw.githubusercontent.com/{full}/{branch}/{fn}")
            except urllib.error.HTTPError as e:
                if e.code in (403, 429):
                    print(f"[GitHub-Social] лимит ({e.code}), завершаем модуль досрочно")
                    return
            except Exception:
                pass
            time.sleep(0.5)


# ============================================================
# МОДУЛЬ 4: GitLab Public API
# ============================================================
def module_gitlab(add_priority, add_guessed, seen_repos: set[str]) -> None:
    for q in ("iptv", "russian iptv", "m3u"):
        url = (
            "https://gitlab.com/api/v4/projects?"
            f"search={urllib.parse.quote(q)}&visibility=public&order_by=last_activity_at&per_page=20"
        )
        try:
            projects = json.loads(http_get_text(url))
        except Exception as e:
            print(f"[GitLab] ошибка '{q}': {e}")
            continue

        if not isinstance(projects, list):
            continue

        for proj in projects:
            path_ns = proj.get("path_with_namespace", "")
            branch = proj.get("default_branch") or "main"
            key = f"gitlab:{path_ns}".lower()
            if not path_ns or key in seen_repos:
                continue
            seen_repos.add(key)
            try:
                readme = http_get_text(f"https://gitlab.com/{path_ns}/-/raw/{branch}/README.md", timeout=7)
                for u in extract_playlist_urls(readme):
                    add_priority(u)
            except Exception:
                pass
            for fn in ("playlist.m3u", "iptv.m3u", "ru.m3u", "all.m3u"):
                add_guessed(f"https://gitlab.com/{path_ns}/-/raw/{branch}/{fn}")
        time.sleep(1.0)


# ============================================================
# МОДУЛЬ 5: Serper.dev (Google Search по всему вебу + Pastebin + Gist)
# ============================================================
def module_serper(add_priority) -> None:
    if not SERPER_KEY:
        print("[Serper] пропущен (нет SERPER_KEY)")
        return

    all_queries = [
        "filetype:m3u EXTM3U Россия",
        "filetype:m3u8 EXTM3U Первый канал",
        "русские каналы iptv плейлист m3u архив",
        "iptv russia archive playlist m3u catchup",
        "site:gist.github.com EXTM3U iptv russia",
        "site:pastebin.com EXTM3U iptv russia",
        "site:paste.ee iptv m3u",
        "site:dpaste.org iptv m3u",
        "site:reddit.com/r/iptv m3u playlist",
        "iptv russia playlist m3u8 2026",
        "site:t.me/s iptv m3u playlist",
        "site:t.me/s плейлист m3u архив",
        "site:4pda.to iptv плейлист m3u архив",
        "site:telegra.ph iptv m3u плейлист",
        "site:rentry.co iptv m3u",
        "site:codeberg.org iptv m3u",
        "site:gitlab.com iptv russia m3u",
        "site:vk.com iptv m3u плейлист",
        "site:dropbox.com iptv russia m3u",
        "raw.githubusercontent.com catchup m3u russia",
        "самообновляемый плейлист iptv m3u 2026",
        "плейлист iptv архив ngenix m3u",
        "site:bitbucket.org iptv m3u",
        "site:controlc.com iptv m3u",
    ]
    # Берём по 8 разных запросов за прогон по кругу — покрывает все 24 направления и бережёт лимит Serper
    run_slot = int(time.time() // 14400)
    per_run = 8
    start_idx = (run_slot * per_run) % len(all_queries)
    queries = (all_queries[start_idx:] + all_queries[:start_idx])[:per_run]
    for q in queries:
        payload = json.dumps({"q": q, "num": 10}).encode("utf-8")
        try:
            _, raw = http_request(
                "https://google.serper.dev/search",
                method="POST",
                headers={
                    "X-API-KEY": SERPER_KEY,
                    "Content-Type": "application/json",
                },
                data=payload,
                timeout=15,
            )
            data = json.loads(raw.decode("utf-8", errors="ignore"))
        except urllib.error.HTTPError as e:
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="ignore")[:200]
            except Exception:
                pass
            print(f"[Serper] HTTP {e.code} для '{q}': {err_body or e}")
            continue
        except Exception as e:
            print(f"[Serper] ошибка для '{q}': {e}")
            continue

        for item in data.get("organic", []):
            link = item.get("link", "")
            snippet = item.get("snippet", "")
            if not link:
                continue
            if "pastebin.com/" in link and "/raw/" not in link:
                paste_id = link.rstrip("/").split("/")[-1]
                if paste_id.isalnum():
                    add_priority(f"https://pastebin.com/raw/{paste_id}")
            elif "gist.github.com/" in link:
                add_priority(link.rstrip("/") + "/raw")
            elif link.lower().endswith((".m3u", ".m3u8", ".m3u.gz")):
                add_priority(link)
            else:
                for u in extract_playlist_urls(snippet):
                    add_priority(u)
                try:
                    page = http_get_text(link, timeout=8)
                    for u in extract_playlist_urls(page)[:10]:
                        add_priority(u)
                except Exception:
                    pass
        time.sleep(1.5)


# ============================================================
# МОДУЛЬ 6: Reddit JSON API
# ============================================================
def module_reddit(add_priority) -> None:
    endpoints = (
        "https://www.reddit.com/r/iptv/new.json?limit=40",
        "https://www.reddit.com/r/IPTVGroupBuy/new.json?limit=25",
    )
    for url in endpoints:
        try:
            text = http_get_text(url, timeout=12)
            for u in extract_playlist_urls(text):
                add_priority(u)
        except Exception as e:
            print(f"[Reddit] пропущен {url}: {e}")
        time.sleep(1.5)


# ============================================================
# МОДУЛЬ 7: Открытые каталоги
# ============================================================
def module_catalogs(add_priority) -> None:
    pages = (
        "https://m3u.su/",
        "https://m3u.su/catalog/",
        "https://smarttvnews.ru/apps/iptvchannels.m3u",
        "https://smarttvnews.ru/iptv-plejlisty-m3u/",
        "https://iptvm3u.ru/",
        "https://webarmen.com/my/iptv/",
        "https://raw.githubusercontent.com/iptv-org/iptv/master/README.md",
        "https://raw.githubusercontent.com/Free-TV/IPTV/master/README.md",
    )
    seed_playlists = (
        "https://iptv-org.github.io/iptv/countries/ru.m3u",
        "https://iptv-org.github.io/iptv/languages/rus.m3u",
        "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_russia.m3u8",
    )
    for u in seed_playlists:
        add_priority(u)
    for page in pages:
        try:
            html = http_get_text(page, timeout=12)
            for u in extract_playlist_urls(html):
                add_priority(u)
        except Exception as e:
            print(f"[Catalogs] пропущен {page}: {e}")


# ============================================================
# МОДУЛЬ 10: GitHub Public Gists (свежие публичные .m3u/.m3u8)
# ============================================================
def module_github_gists(add_priority, seen_repos: set[str]) -> None:
    try:
        gists = github_get_json("https://api.github.com/gists/public?per_page=100", require_token=False)
    except Exception as e:
        print(f"[GitHub-Gists] пропущен: {e}")
        return
    if not isinstance(gists, list):
        return
    found = 0
    for g in gists:
        gid = g.get("id", "")
        gkey = f"gist:{gid}".lower()
        if not gid or gkey in seen_repos:
            continue
        files = g.get("files") or {}
        matched = False
        for fname, finfo in files.items():
            fl = fname.lower()
            raw_u = (finfo or {}).get("raw_url", "")
            if raw_u and (fl.endswith((".m3u", ".m3u8")) or "iptv" in fl or "playlist" in fl):
                add_priority(raw_u)
                found += 1
                matched = True
        if matched:
            seen_repos.add(gkey)
    print(f"[GitHub-Gists] найдено свежих Gist-плейлистов: {found}")


# ============================================================
# МОДУЛЬ 11: Codeberg.org Public API (открытые IPTV-репозитории)
# ============================================================
def module_codeberg(add_priority, add_guessed, seen_repos: set[str]) -> None:
    found_repos = 0
    for q in ("iptv", "m3u", "russian tv"):
        url = f"https://codeberg.org/api/v1/repos/search?q={urllib.parse.quote(q)}&limit=25&sort=updated"
        try:
            data = json.loads(http_get_text(url, timeout=12))
        except Exception as e:
            print(f"[Codeberg] пропущен '{q}': {e}")
            continue
        for repo in data.get("data", []):
            full = repo.get("full_name", "")
            branch = repo.get("default_branch") or "main"
            key = f"codeberg:{full}".lower()
            if not full or key in seen_repos:
                continue
            seen_repos.add(key)
            found_repos += 1
            try:
                readme = http_get_text(f"https://codeberg.org/{full}/raw/branch/{branch}/README.md", timeout=7)
                for u in extract_playlist_urls(readme):
                    add_priority(u)
            except Exception:
                pass
            for fn in ("playlist.m3u", "iptv.m3u", "ru.m3u", "all.m3u", "channels.m3u"):
                add_guessed(f"https://codeberg.org/{full}/raw/branch/{branch}/{fn}")
        time.sleep(0.8)
    print(f"[Codeberg] проверено новых репозиториев: {found_repos}")


# ============================================================
# МОДУЛЬ 12: GitHub Topics & свежие форки ключевых IPTV-репо
# ============================================================
def module_github_topics_and_forks(add_priority, add_guessed, seen_repos: set[str]) -> None:
    topic_queries = (
        "topic:iptv-playlist",
        "topic:m3u8 iptv",
        "topic:iptv-channels",
    )
    found = 0
    for q in topic_queries:
        url = f"https://api.github.com/search/repositories?q={urllib.parse.quote(q)}&sort=updated&per_page=25"
        try:
            data = github_get_json(url, require_token=False)
        except Exception:
            continue
        for repo in data.get("items", []):
            full = repo.get("full_name", "")
            branch = repo.get("default_branch", "main")
            if not full or full.lower() in seen_repos:
                continue
            seen_repos.add(full.lower())
            found += 1
            for meta_fn in ("README.md", "links.txt", "sources.txt"):
                try:
                    body = http_get_text(f"https://raw.githubusercontent.com/{full}/{branch}/{meta_fn}", timeout=6)
                    for u in extract_playlist_urls(body):
                        add_priority(u)
                except Exception:
                    pass
            for fn in ("playlist.m3u", "iptv.m3u", "ru.m3u", "all.m3u"):
                add_guessed(f"https://raw.githubusercontent.com/{full}/{branch}/{fn}")
        time.sleep(1.0)

    # Свежие форки популярных IPTV-репозиториев (люди часто коммитят туда рабочие зеркала)
    for seed in ("Spirt007/Tvru", "Free-TV/IPTV"):
        try:
            forks = github_get_json(
                f"https://api.github.com/repos/{seed}/forks?sort=newest&per_page=15",
                require_token=False,
            )
            if not isinstance(forks, list):
                continue
            for fk in forks:
                full = fk.get("full_name", "")
                branch = fk.get("default_branch", "main")
                key = f"fork:{full}".lower()
                if not full or key in seen_repos:
                    continue
                seen_repos.add(key)
                found += 1
                for fn in ("Rus.m3u", "playlist.m3u", "iptv.m3u", "links.txt"):
                    raw_u = f"https://raw.githubusercontent.com/{full}/{branch}/{fn}"
                    if fn == "links.txt":
                        try:
                            for u in extract_playlist_urls(http_get_text(raw_u, timeout=6)):
                                add_priority(u)
                        except Exception:
                            pass
                    else:
                        add_guessed(raw_u)
        except Exception:
            pass
    print(f"[GitHub-Topics/Forks] обработано новых репо/форков: {found}")


# ============================================================
# МОДУЛЬ 13: Bitbucket Public API v2
# ============================================================
def module_bitbucket(add_priority, add_guessed, seen_repos: set[str]) -> None:
    found = 0
    for kw in ("iptv", "m3u"):
        q_expr = f'name~"{kw}"'
        url = (
            "https://api.bitbucket.org/2.0/repositories?"
            f"q={urllib.parse.quote(q_expr)}&sort=-updated_on&pagelen=20"
        )
        try:
            data = json.loads(http_get_text(url, timeout=12))
        except Exception as e:
            print(f"[Bitbucket] пропущен '{kw}': {e}")
            continue
        for repo in data.get("values", []):
            full = repo.get("full_name", "")
            branch = (repo.get("mainbranch") or {}).get("name") or "master"
            key = f"bb:{full}".lower()
            if not full or key in seen_repos:
                continue
            seen_repos.add(key)
            found += 1
            try:
                readme = http_get_text(f"https://bitbucket.org/{full}/raw/{branch}/README.md", timeout=6)
                for u in extract_playlist_urls(readme):
                    add_priority(u)
            except Exception:
                pass
            for fn in ("playlist.m3u", "iptv.m3u", "ru.m3u", "all.m3u"):
                add_guessed(f"https://bitbucket.org/{full}/raw/{branch}/{fn}")
        time.sleep(0.8)
    print(f"[Bitbucket] проверено новых репозиториев: {found}")


# ============================================================
# МОДУЛЬ 8: Wayback Machine (спасение недавно умерших .m3u плейлистов)
# ============================================================
def module_wayback(add_priority, dead_sources: dict[str, int], active_links: set[str]) -> None:
    # Берём только реальные плейлисты (не одиночные IP-потоки), которые ещё есть в links.txt
    candidates = [
        u for u, strikes in dead_sources.items()
        if 2 <= strikes < DEAD_STRIKE_LIMIT
        and u.lower() in active_links
        and not is_single_stream_url(u)
    ][:12]
    for dead_url in candidates:
        cdx_url = (
            "https://web.archive.org/cdx/search/cdx?"
            f"url={urllib.parse.quote(dead_url, safe='')}"
            "&output=json&filter=statuscode:200&limit=2&from=2025"
        )
        try:
            rows = json.loads(http_get_text(cdx_url, timeout=12))
            for row in rows[1:]:
                ts, orig = row[1], row[2]
                add_priority(f"https://web.archive.org/web/{ts}id_/{orig}")
        except Exception as e:
            print(f"[Wayback] пропущен {dead_url}: {e}")


# ============================================================
# МОДУЛЬ 9: Открытые Telegram-каналы через веб-превью (t.me/s/...)
# ============================================================
def load_tg_channels() -> list[str]:
    channels: list[str] = list(DEFAULT_TG_CHANNELS)
    if TG_CHANNELS_FILE.exists():
        for line in TG_CHANNELS_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
            raw = line.strip()
            if not raw or raw.startswith("#"):
                continue
            raw = re.sub(r"^https?://t\.me/(?:s/)?", "", raw, flags=re.IGNORECASE).lstrip("@").split("/")[0].strip()
            if raw and raw.lower() not in {c.lower() for c in channels}:
                channels.append(raw)
    return channels


def module_telegram_web(add_priority) -> None:
    channels = load_tg_channels()
    tg_headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
    }
    total_found = 0
    for ch in channels:
        url = f"https://t.me/s/{ch}"
        try:
            page = http_get_text(url, headers=tg_headers, timeout=12)
            urls = extract_playlist_urls(page)
            for u in urls:
                add_priority(u)
            total_found += len(urls)
        except Exception as e:
            print(f"[Telegram-Web] пропущен @{ch}: {e}")
        time.sleep(0.8)
    print(f"[Telegram-Web] проверено каналов: {len(channels)}, найдено ссылок: {total_found}")


# ============================================================
# ОЧИСТКА ХРОНИЧЕСКИ МЁРТВЫХ ИСТОЧНИКОВ В links.txt
# ============================================================
def audit_existing_links(
    existing_links: list[str],
    dead_sources: dict[str, int],
    sample_limit: int = 80,
) -> tuple[list[str], int]:
    """Проверяет порцию ссылок из links.txt и удаляет те, что мертвы >= DEAD_STRIKE_LIMIT раз."""
    if not existing_links:
        return [], 0

    day_offset = (int(time.time() // 86400) * sample_limit) % max(len(existing_links), 1)
    rotated = existing_links[day_offset:] + existing_links[:day_offset]
    to_check = list(dict.fromkeys(
        [u for u in existing_links if dead_sources.get(u, 0) > 0]
        + rotated[:sample_limit]
    ))[:sample_limit]

    with ThreadPoolExecutor(max_workers=VALIDATE_WORKERS) as pool:
        future_map = {pool.submit(is_valid_playlist_url, u): u for u in to_check}
        for fut in as_completed(future_map):
            u = future_map[fut]
            ok = False
            try:
                ok = fut.result()
            except Exception:
                ok = False
            if ok:
                dead_sources.pop(u, None)
            else:
                dead_sources[u] = dead_sources.get(u, 0) + 1

    removed = 0
    kept = []
    for u in existing_links:
        if dead_sources.get(u, 0) >= DEAD_STRIKE_LIMIT:
            removed += 1
            dead_sources.pop(u, None)
        else:
            kept.append(u)

    # Автоочистка .dead_sources.json от уже удалённых из links.txt ссылок и одиночных потоков
    kept_set = set(kept)
    stale_keys = [u for u in dead_sources if u not in kept_set]
    for u in stale_keys:
        dead_sources.pop(u, None)

    return kept, removed


# ============================================================
# MAIN
# ============================================================
def main() -> None:
    parser = argparse.ArgumentParser(description="Multi-source IPTV playlist discovery")
    parser.add_argument("--max", type=int, default=DEFAULT_MAX_NEW, help="Лимит новых валидных ссылок")
    parser.add_argument("--skip-audit", action="store_true", help="Не проверять старые ссылки на очистку")
    args = parser.parse_args()

    existing_links = load_links()
    known_lower = {u.lower() for u in existing_links}
    seen_repos: set[str] = set(load_json_file(STATE_FILE, []))
    dead_sources: dict[str, int] = load_json_file(DEAD_SOURCES_FILE, {})

    priority_candidates: list[str] = []
    guessed_candidates: list[str] = []
    candidates_lower: set[str] = set()

    def _add_to(target: list[str], url: str) -> None:
        u = url.strip()
        ul = u.lower()
        if not u or not ul.startswith(("http://", "https://")):
            return
        if is_single_stream_url(u):
            return
        if ul in known_lower or ul in candidates_lower:
            return
        candidates_lower.add(ul)
        target.append(u)

    def add_priority(url: str) -> None:
        _add_to(priority_candidates, url)

    def add_guessed(url: str) -> None:
        _add_to(guessed_candidates, url)

    print("=" * 60)
    print("MEGA-DISCOVERY: старт (14 источников: GitHub/Topics/Forks/Gists/GitLab/Codeberg/Bitbucket/Serper-24/Telegram/Catalogs/Wayback)")
    print(
        f"Текущих ссылок: {len(existing_links)} | "
        f"GITHUB_TOKEN: {'PAT' if GH_PAT else ('OK' if GITHUB_TOKEN else 'нет')} | "
        f"SERPER_KEY: {'OK' if SERPER_KEY else 'нет'}"
    )
    print("=" * 60)

    module_github_repos(add_priority, add_guessed, seen_repos)
    module_github_code(add_priority, seen_repos)
    module_github_social(add_guessed, seen_repos)
    module_github_topics_and_forks(add_priority, add_guessed, seen_repos)
    module_github_gists(add_priority, seen_repos)
    module_gitlab(add_priority, add_guessed, seen_repos)
    module_codeberg(add_priority, add_guessed, seen_repos)
    module_bitbucket(add_priority, add_guessed, seen_repos)
    module_serper(add_priority)
    module_reddit(add_priority)
    module_catalogs(add_priority)
    module_telegram_web(add_priority)
    module_wayback(add_priority, dead_sources, known_lower)

    to_validate = (
        priority_candidates[:MAX_PRIORITY_VALIDATE]
        + guessed_candidates[:MAX_GUESSED_VALIDATE]
    )
    print(
        f"Найдено уникальных кандидатов до валидации: "
        f"{len(priority_candidates)} приоритетных + {len(guessed_candidates)} угаданных "
        f"(проверяем {len(to_validate)})"
    )

    valid_archive: list[str] = []
    valid_live: list[str] = []
    with ThreadPoolExecutor(max_workers=VALIDATE_WORKERS) as pool:
        future_map = {pool.submit(inspect_playlist_url, u): u for u in to_validate}
        for fut in as_completed(future_map):
            u = future_map[fut]
            try:
                ok, has_arch = fut.result()
                if ok:
                    if has_arch:
                        valid_archive.append(u)
                    else:
                        valid_live.append(u)
            except Exception:
                pass

    chosen_archive = valid_archive[: args.max]
    chosen_live = valid_live[: max(0, args.max - len(chosen_archive))]
    valid_new = chosen_archive + chosen_live

    removed_count = 0
    if not args.skip_audit:
        existing_links, removed_count = audit_existing_links(existing_links, dead_sources)
    else:
        # Даже при --skip-audit чистим .dead_sources.json от уже отсутствующих в links.txt ссылок
        kept_set = set(existing_links)
        for u in [k for k in dead_sources if k not in kept_set]:
            dead_sources.pop(u, None)

    final_links = chosen_archive + existing_links + chosen_live
    LINKS_FILE.write_text("\n".join(final_links) + ("\n" if final_links else ""), encoding="utf-8")

    STATE_FILE.write_text(
        json.dumps(sorted(seen_repos)[-15000:], ensure_ascii=False, indent=1),
        encoding="utf-8",
    )
    DEAD_SOURCES_FILE.write_text(
        json.dumps(dead_sources, ensure_ascii=False, indent=1),
        encoding="utf-8",
    )

    print("-" * 60)
    print(
        f"Готово! Добавлено источников: {len(chosen_archive)} с архивом + {len(chosen_live)} без архива | "
        f"Удалено мёртвых: {removed_count} | Всего в links.txt: {len(final_links)}"
    )
    for u in valid_new[:20]:
        print("  +", u)


if __name__ == "__main__":
    main()