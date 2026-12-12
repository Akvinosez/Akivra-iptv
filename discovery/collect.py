#!/usr/bin/env python3
"""Stage 1 (v4.0 MAX): сбор сырых плейлистов из открытых каталогов, GitHub (Code + Repos), GitLab, Codeberg и собственных личных источников (stdlib only)."""
from __future__ import annotations

import datetime
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RAW = ROOT / "raw"
SOURCES = ROOT / "sources.json"
UA = "AkivraDiscovery/4.0 (+https://github.com/Akvinosez/Akivra-iptv)"
MAX_BYTES = 3_500_000
TIMEOUT = 25
MAX_FILES_PER_QUERY = 25
MAX_FILES_PER_REPO = 6
RU_TVG = re.compile(r'tvg-id="[a-z0-9._-]+\.(?:ru|by|kz|su)"', re.I)
RE_CYRILLIC = re.compile(r"[а-яА-ЯёЁ]{3,}")
M3U_EXT = (".m3u", ".m3u8")


def log(msg: str) -> None:
    print("[collect] " + msg, file=sys.stderr)


def fetch(url: str, headers: dict | None = None, limit: int = MAX_BYTES) -> tuple[bytes, str]:
    h = {"User-Agent": UA, "Accept": "*/*"}
    if headers:
        h.update(headers)
    req = urllib.request.Request(url, headers=h)
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        buf, total = [], 0
        while True:
            chunk = resp.read(65536)
            if not chunk:
                break
            buf.append(chunk)
            total += len(chunk)
            if total >= limit:
                break
        return b"".join(buf), resp.headers.get("Content-Type", "")


def decode(data: bytes, ctype: str) -> str:
    if "json" in ctype:
        return data.decode("utf-8", "replace")
    for enc in ("utf-8-sig", "utf-8", "cp1251"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", "replace")


def matches_requirement(txt: str, require: str | None) -> bool:
    if not require:
        return True
    if require == "tvg_id_ru":
        return bool(RU_TVG.search(txt))
    if require == "cyrillic":
        return bool(RE_CYRILLIC.search(txt))
    return True


def is_fresh_iso(stamp: str | None, max_age_days: int | None) -> bool:
    if not max_age_days or not stamp:
        return True
    cutoff = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=int(max_age_days))).isoformat()
    return str(stamp) >= cutoff


def gh(path: str, pat: str, accept: str = "application/vnd.github+json") -> bytes:
    headers = {
        "Accept": accept,
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if pat:
        headers["Authorization"] = "Bearer " + pat
    data, _ = fetch("https://api.github.com" + path, headers=headers)
    return data


def gh_retry(path: str, pat: str) -> dict | list | None:
    for attempt in range(4):
        try:
            return json.loads(gh(path, pat).decode("utf-8", "replace"))
        except urllib.error.HTTPError as exc:
            if exc.code in (403, 429):
                wait = int(exc.headers.get("Retry-After") or 0) or 15 * (attempt + 1)
                log(f"github rate limited, sleep {min(wait, 90)}s")
                time.sleep(min(wait, 90))
                continue
            if exc.code in (404, 422):
                return None
            raise
    return None


def fresh_enough(item: dict, src: dict) -> bool:
    repo = item.get("repository") or item
    stamp = repo.get("pushed_at") or repo.get("updated_at") or ""
    return is_fresh_iso(stamp, src.get("max_age_days"))


def gh_search(q: str, pat: str, pages: int = 2) -> list[dict]:
    out: list[dict] = []
    for page in range(1, pages + 1):
        res = gh_retry(f"/search/code?per_page=100&page={page}&q={urllib.parse.quote(q)}", pat)
        if not isinstance(res, dict):
            break
        items = res.get("items") or []
        out.extend(items)
        if len(items) < 100:
            break
        time.sleep(7)
    return out


def collect_github_code(src: dict, pat: str | None) -> str:
    if not pat:
        log(f"skip {src['id']}: no GH_PAT_DISCOVERY")
        return ""
    hits = [h for h in gh_search(src["query"], pat) if fresh_enough(h, src)]
    if not hits and src.get("fallback_single"):
        log(f"{src['id']}: batch empty, fallback to singles")
        for name in src["fallback_single"]:
            hits.extend(
                h for h in gh_search(f'"{name}" "#EXTM3U" size:<350000', pat, pages=1)
                if fresh_enough(h, src)
            )
            time.sleep(6.5)
    seen, uniq = set(), []
    for h in hits:
        key = (h["repository"]["full_name"], h["path"])
        if key in seen:
            continue
        seen.add(key)
        uniq.append(h)
    hits = uniq[:MAX_FILES_PER_QUERY]
    log(f"{src['id']}: {len(hits)} files matched")
    blobs = []
    for item in hits:
        repo, path = item["repository"]["full_name"], item["path"]
        try:
            data = gh(f"/repos/{repo}/contents/{urllib.parse.quote(path)}", pat, accept="application/vnd.github.raw")
            txt = decode(data, "")
            if not matches_requirement(txt, src.get("require")):
                continue
            blobs.append(f"# file: github:{repo}/{path}\n{txt}")
        except Exception as exc:
            log(f"  ! {repo}/{path}: {exc}")
        time.sleep(0.35)
    return "\n".join(blobs)


def collect_github_repos(src: dict, pat: str | None) -> str:
    """Поиск свежих публичных репозиториев на GitHub и скачивание их публичных .m3u/.m3u8."""
    max_repos = int(src.get("max_repos", 10))
    res = gh_retry(
        f"/search/repositories?q={urllib.parse.quote(src['query'])}&sort=updated&order=desc&per_page={min(30, max_repos * 2)}",
        pat or "",
    )
    if not isinstance(res, dict):
        return ""
    repos = [r for r in (res.get("items") or []) if not r.get("private") and fresh_enough(r, src)][:max_repos]
    log(f"{src['id']}: {len(repos)} public GitHub repos")
    blobs: list[str] = []
    for r in repos:
        full_name = r.get("full_name", "")
        branch = r.get("default_branch") or "main"
        if not full_name:
            continue
        tree_res = gh_retry(f"/repos/{full_name}/git/trees/{urllib.parse.quote(branch)}?recursive=1", pat or "")
        if not isinstance(tree_res, dict):
            continue
        m3u_paths = [
            t["path"]
            for t in (tree_res.get("tree") or [])
            if t.get("type") == "blob"
            and t.get("path", "").lower().endswith(M3U_EXT)
            and int(t.get("size") or 0) <= MAX_BYTES
        ][:MAX_FILES_PER_REPO]
        for path in m3u_paths:
            try:
                raw_url = f"https://raw.githubusercontent.com/{full_name}/{urllib.parse.quote(branch)}/{urllib.parse.quote(path)}"
                data, ctype = fetch(raw_url)
                txt = decode(data, ctype)
                if "#EXTINF" not in txt or not matches_requirement(txt, src.get("require")):
                    continue
                blobs.append(f"# file: github:{full_name}/{path}\n{txt}")
            except Exception as exc:
                log(f"  ! gh-repo {full_name}/{path}: {exc}")
            time.sleep(0.25)
        time.sleep(0.4)
    return "\n".join(blobs)


def collect_gitlab_search(src: dict) -> str:
    """Поиск публичных проектов с открытыми M3U-плейлистами на GitLab (без токена, только visibility=public)."""
    max_repos = int(src.get("max_repos", 10))
    q = urllib.parse.quote(src["query"])
    url = f"https://gitlab.com/api/v4/projects?search={q}&visibility=public&order_by=last_activity_at&sort=desc&per_page={min(25, max_repos * 2)}"
    try:
        data, _ = fetch(url)
        projects = json.loads(data.decode("utf-8", "replace"))
    except Exception as exc:
        log(f"{src['id']} gitlab api failed: {exc}")
        return ""
    if not isinstance(projects, list):
        return ""
    projects = [p for p in projects if is_fresh_iso(p.get("last_activity_at"), src.get("max_age_days"))][:max_repos]
    log(f"{src['id']}: {len(projects)} public GitLab projects")
    blobs: list[str] = []
    for p in projects:
        pid = p.get("id")
        branch = p.get("default_branch") or "main"
        ns = p.get("path_with_namespace") or str(pid)
        if not pid:
            continue
        try:
            tdata, _ = fetch(f"https://gitlab.com/api/v4/projects/{pid}/repository/tree?recursive=true&per_page=100")
            tree = json.loads(tdata.decode("utf-8", "replace"))
            if not isinstance(tree, list):
                continue
            m3u_paths = [
                t["path"]
                for t in tree
                if t.get("type") == "blob" and t.get("path", "").lower().endswith(M3U_EXT)
            ][:MAX_FILES_PER_REPO]
            for path in m3u_paths:
                try:
                    raw_url = f"https://gitlab.com/api/v4/projects/{pid}/repository/files/{urllib.parse.quote(path, safe='')}/raw?ref={urllib.parse.quote(branch)}"
                    raw_data, ctype = fetch(raw_url)
                    txt = decode(raw_data, ctype)
                    if "#EXTINF" not in txt or not matches_requirement(txt, src.get("require")):
                        continue
                    blobs.append(f"# file: gitlab:{ns}/{path}\n{txt}")
                except Exception as exc:
                    log(f"  ! gitlab {ns}/{path}: {exc}")
                time.sleep(0.25)
        except Exception as exc:
            log(f"  ! gitlab tree {ns}: {exc}")
        time.sleep(0.35)
    return "\n".join(blobs)


def collect_codeberg_search(src: dict) -> str:
    """Поиск публичных репозиториев с открытыми M3U-плейлистами на Codeberg (Forgejo/Gitea API)."""
    max_repos = int(src.get("max_repos", 10))
    q = urllib.parse.quote(src["query"])
    url = f"https://codeberg.org/api/v1/repos/search?q={q}&sort=updated&order=desc&limit={min(25, max_repos * 2)}"
    try:
        data, _ = fetch(url)
        payload = json.loads(data.decode("utf-8", "replace"))
    except Exception as exc:
        log(f"{src['id']} codeberg api failed: {exc}")
        return ""
    repos = payload.get("data") if isinstance(payload, dict) else []
    repos = [r for r in (repos or []) if not r.get("private") and is_fresh_iso(r.get("updated_at"), src.get("max_age_days"))][:max_repos]
    log(f"{src['id']}: {len(repos)} public Codeberg repos")
    blobs: list[str] = []
    for r in repos:
        full_name = r.get("full_name", "")
        branch = r.get("default_branch") or "main"
        if not full_name:
            continue
        try:
            tdata, _ = fetch(f"https://codeberg.org/api/v1/repos/{full_name}/git/trees/{urllib.parse.quote(branch)}?recursive=true")
            tree_obj = json.loads(tdata.decode("utf-8", "replace"))
            tree = tree_obj.get("tree") if isinstance(tree_obj, dict) else []
            m3u_paths = [
                t["path"]
                for t in (tree or [])
                if t.get("type") == "blob"
                and t.get("path", "").lower().endswith(M3U_EXT)
                and int(t.get("size") or 0) <= MAX_BYTES
            ][:MAX_FILES_PER_REPO]
            for path in m3u_paths:
                try:
                    raw_url = f"https://codeberg.org/{full_name}/raw/branch/{urllib.parse.quote(branch)}/{urllib.parse.quote(path)}"
                    raw_data, ctype = fetch(raw_url)
                    txt = decode(raw_data, ctype)
                    if "#EXTINF" not in txt or not matches_requirement(txt, src.get("require")):
                        continue
                    blobs.append(f"# file: codeberg:{full_name}/{path}\n{txt}")
                except Exception as exc:
                    log(f"  ! codeberg {full_name}/{path}: {exc}")
                time.sleep(0.25)
        except Exception as exc:
            log(f"  ! codeberg tree {full_name}: {exc}")
        time.sleep(0.35)
    return "\n".join(blobs)


def collect_personal_repo(src: dict, pat: str | None) -> str:
    if not pat:
        return ""
    listing = gh_retry(f"/repos/{src['repo']}/contents/{src['path']}", pat) or []
    if isinstance(listing, dict):
        listing = [listing]
    blobs = []
    for item in listing:
        if not item.get("path", "").lower().endswith((".m3u", ".m3u8", ".txt")):
            continue
        try:
            data = gh(
                f"/repos/{src['repo']}/contents/{urllib.parse.quote(item['path'])}",
                pat,
                accept="application/vnd.github.raw",
            )
            blobs.append(decode(data, ""))
        except Exception as exc:
            log(f"  ! {item['path']}: {exc}")
    return "\n".join(blobs)


def main() -> int:
    cfg = json.loads(SOURCES.read_text(encoding="utf-8"))
    pat = os.environ.get("GH_PAT_DISCOVERY", "").strip()
    group = os.environ.get("DISCOVERY_GROUP", "all").strip()
    RAW.mkdir(parents=True, exist_ok=True)
    for old in RAW.glob("*.txt"):
        old.unlink()
    ok = 0
    for src in cfg["sources"]:
        if not src.get("enabled"):
            continue
        if group != "all" and src.get("group", "core") != group:
            continue
        kind = src["type"]
        try:
            if kind == "github_code":
                text = collect_github_code(src, pat)
            elif kind == "github_repos":
                text = collect_github_repos(src, pat)
            elif kind == "gitlab_search":
                text = collect_gitlab_search(src)
            elif kind == "codeberg_search":
                text = collect_codeberg_search(src)
            elif kind == "personal_repo":
                text = collect_personal_repo(src, pat)
            elif kind == "personal_file":
                p = Path(src["path"])
                text = p.read_text(encoding="utf-8-sig", errors="replace") if p.exists() else ""
            elif kind in ("raw_m3u", "raw_text"):
                data, ctype = fetch(src["url"])
                text = decode(data, ctype)
            else:
                log(f"skip unsupported type {kind}")
                continue
        except Exception as exc:
            log(f"{src['id']} failed: {exc}")
            continue
        if not text.strip():
            log(f"{src['id']} empty")
            continue
        (RAW / f"{src['id']}.txt").write_text(text, encoding="utf-8")
        ok += 1
        log(f"{src['id']}: {len(text) // 1024} KiB")
        time.sleep(0.4)
    log(f"sources ok: {ok}")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
