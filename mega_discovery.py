#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
mega_discovery.py — Многоисточниковый поиск и валидация IPTV-плейлистов (.m3u / .m3u8).

Источники (без Telegram — его можно подключить отдельным шагом):
  1. GitHub Repositories Search (с GITHUB_TOKEN)
  2. GitHub Code Search (поиск #EXTINF в .m3u с GITHUB_TOKEN)
  3. GitHub Social Graph & Gists (звёзды ключевых репо + публичные Gist)
  4. GitLab Public API (публичные проекты с .m3u)
  5. Serper.dev (Google Search по всему вебу, Pastebin, форумам и каталогам)
  6. Reddit JSON API (/r/iptv и др.)
  7. Открытые каталоги (m3u.su и др.)
  8. Wayback Machine CDX API (спасение недавно умерших источников из links.txt)

Особенности:
  - Все ключи берутся ТОЛЬКО из переменных среды (GITHUB_TOKEN, SERPER_KEY).
  - Каждая найденная ссылка проверяется на HTTP 200 и наличие #EXTM3U/#EXTINF
    перед записью в links.txt.
  - Хронически мёртвые ссылки из links.txt удаляются после DEAD_STRIKE_LIMIT сбоев.
"""

from __future__ import annotations

import argparse
import gzip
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

DEFAULT_MAX_NEW = 40
DEAD_STRIKE_LIMIT = 5
VALIDATE_WORKERS = 25
HTTP_TIMEOUT = 15

USER_AGENT = (
    "Mozilla/5.0 (compatible; Akivra-IPTV-Discovery/4.0; "
    "+https://github.com/Akvinosez/Akivra-iptv)"
)

GITHUB_TOKEN = os.environ.get("GITHUB_TOKEN", "").strip()
SERPER_KEY = os.environ.get("SERPER_KEY", "").strip()

M3U_URL_RE = re.compile(r'https?://[^\s"\'<>()\\]+\.(?:m3u8?|m3u\.gz)(?:\?[^\s"\'<>()\\]*)?', re.IGNORECASE)
GIST_RAW_RE = re.compile(r'https?://gist\.githubusercontent\.com/[^\s"\'<>()\\]+/raw[^\s"\'<>()\\]*', re.IGNORECASE)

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


def github_headers() -> dict[str, str]:
    h = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if GITHUB_TOKEN:
        h["Authorization"] = f"Bearer {GITHUB_TOKEN}"
    return h


def extract_playlist_urls(text: str) -> list[str]:
    found: list[str] = []
    seen: set[str] = set()
    for rx in (M3U_URL_RE, GIST_RAW_RE):
        for m in rx.finditer(text):
            url = m.group(0).rstrip(".,;)]}")
            if url.lower() not in seen:
                seen.add(url.lower())
                found.append(url)
    return found


def inspect_playlist_url(url: str) -> tuple[bool, bool]:
    """
    Проверяет URL плейлиста и возвращает (is_valid, has_archive).
    Архив определяется по catchup / tvg-rec (не "0") / ngenix.net.
    """
    try:
        status, raw = http_request(url, timeout=10, max_bytes=65536)
        if status != 200 or not raw:
            return False, False
        head = raw.decode("utf-8", errors="ignore")
        up = head.upper()
        if ("#EXTM3U" not in up) and ("#EXTINF" not in up):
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
    """Проверяет, что URL отвечает HTTP 200 и содержит признаки M3U-плейлиста."""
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
def module_github_repos(add_candidate, seen_repos: set[str]) -> None:
    queries = [
        "iptv archive catchup m3u",
        "русские iptv архив tvg-rec m3u",
        "iptv m3u russian",
        "русские iptv каналы m3u",
        "iptv playlist m3u8 ru",
    ]
    headers = github_headers()
    for q in queries:
        url = (
            "https://api.github.com/search/repositories?"
            f"q={urllib.parse.quote(q)}&sort=updated&per_page=30"
        )
        try:
            data = json.loads(http_get_text(url, headers=headers))
        except Exception as e:
            print(f"[GitHub-Repos] ошибка для '{q}': {e}")
            continue

        for repo in data.get("items", []):
            full = repo.get("full_name", "")
            branch = repo.get("default_branch", "main")
            if not full or full.lower() in seen_repos:
                continue
            seen_repos.add(full.lower())
            for fn in COMMON_PLAYLIST_FILES:
                raw_url = f"https://raw.githubusercontent.com/{full}/{branch}/{fn}"
                if fn == "links.txt":
                    try:
                        body = http_get_text(raw_url, timeout=8)
                        for u in extract_playlist_urls(body):
                            add_candidate(u)
                    except Exception:
                        pass
                else:
                    add_candidate(raw_url)
        time.sleep(1.5)


# ============================================================
# МОДУЛЬ 2: GitHub Code Search (требует GITHUB_TOKEN)
# ============================================================
def module_github_code(add_candidate, seen_repos: set[str]) -> None:
    if not GITHUB_TOKEN:
        print("[GitHub-Code] пропущен (нет GITHUB_TOKEN)")
        return
    queries = [
        "catchup-source extension:m3u",
        "tvg-rec Россия extension:m3u",
        "#EXTINF Россия extension:m3u",
        "#EXTINF Первый extension:m3u",
    ]
    headers = github_headers()
    for q in queries:
        url = f"https://api.github.com/search/code?q={urllib.parse.quote(q)}&per_page=30"
        try:
            data = json.loads(http_get_text(url, headers=headers))
        except urllib.error.HTTPError as e:
            print(f"[GitHub-Code] лимит/доступ ({e.code}), пропускаем остаток модуля")
            return
        except Exception as e:
            print(f"[GitHub-Code] ошибка: {e}")
            continue

        for item in data.get("items", []):
            repo = item.get("repository", {})
            full = repo.get("full_name", "")
            path = item.get("path", "")
            if not full or not path:
                continue
            key = f"code:{full}/{path}".lower()
            if key in seen_repos:
                continue
            seen_repos.add(key)
            for branch in ("main", "master"):
                add_candidate(f"https://raw.githubusercontent.com/{full}/{branch}/{path}")
        time.sleep(6.0)


# ============================================================
# МОДУЛЬ 3: GitHub Social Graph & Gists
# ============================================================
def module_github_social(add_candidate, seen_repos: set[str]) -> None:
    headers = github_headers()
    seed_repos = ("iptv-org/iptv", "Spirt007/Tvru")
    for seed in seed_repos:
        try:
            stars = json.loads(
                http_get_text(
                    f"https://api.github.com/repos/{seed}/stargazers?per_page=15",
                    headers=headers,
                )
            )
        except urllib.error.HTTPError as e:
            print(f"[GitHub-Social] доступ ограничен ({e.code}), пропускаем модуль")
            return
        except Exception as e:
            print(f"[GitHub-Social] ошибка {seed}: {e}")
            continue

        for star in stars:
            login = star.get("login", "")
            user_key = f"user:{login}".lower()
            if not login or user_key in seen_repos:
                continue
            seen_repos.add(user_key)
            try:
                repos = json.loads(
                    http_get_text(
                        f"https://api.github.com/users/{login}/repos?sort=updated&per_page=20",
                        headers=headers,
                    )
                )
                for r in repos:
                    blob = f"{r.get('name', '')} {r.get('description') or ''}".lower()
                    if any(k in blob for k in ("iptv", "m3u", "tv", "playlist")):
                        full = r.get("full_name", "")
                        branch = r.get("default_branch", "main")
                        if full:
                            for fn in ("playlist.m3u", "iptv.m3u", "ru.m3u", "all.m3u"):
                                add_candidate(f"https://raw.githubusercontent.com/{full}/{branch}/{fn}")
            except Exception:
                pass
            time.sleep(0.5)


# ============================================================
# МОДУЛЬ 4: GitLab Public API
# ============================================================
def module_gitlab(add_candidate, seen_repos: set[str]) -> None:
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

        for proj in projects:
            path_ns = proj.get("path_with_namespace", "")
            branch = proj.get("default_branch") or "main"
            key = f"gitlab:{path_ns}".lower()
            if not path_ns or key in seen_repos:
                continue
            seen_repos.add(key)
            for fn in ("playlist.m3u", "iptv.m3u", "ru.m3u", "all.m3u"):
                add_candidate(f"https://gitlab.com/{path_ns}/-/raw/{branch}/{fn}")
        time.sleep(1.0)


# ============================================================
# МОДУЛЬ 5: Serper.dev (Google Search по всему вебу + Pastebin + Gist)
# ============================================================
def module_serper(add_candidate) -> None:
    if not SERPER_KEY:
        print("[Serper] пропущен (нет SERPER_KEY)")
        return

    queries = [
        "русские каналы iptv плейлист m3u архив",
        "iptv russia archive playlist m3u catchup",
        "site:gist.github.com EXTM3U iptv russia",
        "site:pastebin.com EXTM3U iptv russia",
        "site:reddit.com/r/iptv m3u playlist",
        "iptv russia playlist m3u8 2026",
    ]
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
                    add_candidate(f"https://pastebin.com/raw/{paste_id}")
            elif "gist.github.com/" in link:
                add_candidate(link.rstrip("/") + "/raw")
            elif link.lower().endswith((".m3u", ".m3u8", ".m3u.gz")):
                add_candidate(link)
            else:
                for u in extract_playlist_urls(snippet):
                    add_candidate(u)
                # Пробуем вытащить ссылки со страницы каталога/форума
                try:
                    page = http_get_text(link, timeout=8)
                    for u in extract_playlist_urls(page)[:10]:
                        add_candidate(u)
                except Exception:
                    pass
        time.sleep(1.5)


# ============================================================
# МОДУЛЬ 6: Reddit JSON API
# ============================================================
def module_reddit(add_candidate) -> None:
    endpoints = (
        "https://www.reddit.com/r/iptv/new.json?limit=40",
        "https://www.reddit.com/r/IPTVGroupBuy/new.json?limit=25",
    )
    for url in endpoints:
        try:
            text = http_get_text(url, timeout=12)
            for u in extract_playlist_urls(text):
                add_candidate(u)
        except Exception as e:
            print(f"[Reddit] ошибка {url}: {e}")
        time.sleep(1.5)


# ============================================================
# МОДУЛЬ 7: Открытые каталоги
# ============================================================
def module_catalogs(add_candidate) -> None:
    pages = (
        "https://m3u.su/",
        "https://m3u.su/catalog/",
    )
    for page in pages:
        try:
            html = http_get_text(page, timeout=12)
            for u in extract_playlist_urls(html):
                add_candidate(u)
        except Exception as e:
            print(f"[Catalogs] пропущен {page}: {e}")


# ============================================================
# МОДУЛЬ 8: Wayback Machine (спасение умерших .m3u источников)
# ============================================================
def module_wayback(add_candidate, dead_sources: dict[str, int]) -> None:
    candidates = [u for u, strikes in dead_sources.items() if strikes >= 2][:15]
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
                add_candidate(f"https://web.archive.org/web/{ts}id_/{orig}")
        except Exception as e:
            print(f"[Wayback] ошибка {dead_url}: {e}")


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

    # В приоритете проверяем уже имевшие страйки + ротацию по дню года
    day_offset = (int(time.time() // 86400) * sample_limit) % max(len(existing_links), 1)
    to_check = list(dict.fromkeys(
        [u for u in existing_links if dead_sources.get(u, 0) > 0]
        + existing_links[day_offset : day_offset + sample_limit]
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
        else:
            kept.append(u)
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

    candidates: list[str] = []
    candidates_lower: set[str] = set()

    def add_candidate(url: str) -> None:
        u = url.strip()
        ul = u.lower()
        if not u or not ul.startswith(("http://", "https://")):
            return
        if ul in known_lower or ul in candidates_lower:
            return
        candidates_lower.add(ul)
        candidates.append(u)

    print("=" * 60)
    print("MEGA-DISCOVERY: старт (8 рабочих источников)")
    print(
        f"Текущих ссылок: {len(existing_links)} | "
        f"GITHUB_TOKEN: {'OK' if GITHUB_TOKEN else 'нет'} | "
        f"SERPER_KEY: {'OK' if SERPER_KEY else 'нет'}"
    )
    print("=" * 60)

    module_github_repos(add_candidate, seen_repos)
    module_github_code(add_candidate, seen_repos)
    module_github_social(add_candidate, seen_repos)
    module_gitlab(add_candidate, seen_repos)
    module_serper(add_candidate)
    module_catalogs(add_candidate)
    module_wayback(add_candidate, dead_sources)

    print(f"Найдено уникальных кандидатов до валидации: {len(candidates)}")

    valid_archive: list[str] = []
    valid_live: list[str] = []
    with ThreadPoolExecutor(max_workers=VALIDATE_WORKERS) as pool:
        future_map = {pool.submit(inspect_playlist_url, u): u for u in candidates[:300]}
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

    # Приоритет: сначала все архивные до лимита, затем добираем обычные
    chosen_archive = valid_archive[: args.max]
    chosen_live = valid_live[: max(0, args.max - len(chosen_archive))]
    valid_new = chosen_archive + chosen_live

    removed_count = 0
    if not args.skip_audit:
        existing_links, removed_count = audit_existing_links(existing_links, dead_sources)

    # Архивные источники ставим в начало links.txt, обычные — в конец
    final_links = chosen_archive + existing_links + chosen_live
    LINKS_FILE.write_text("\n".join(final_links) + ("\n" if final_links else ""), encoding="utf-8")

    # Ограничиваем размер .discovered_repos.json чтобы не раздувался бесконечно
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