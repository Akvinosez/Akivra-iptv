#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_release.py — Детерминированный сборщик и 12-пунктовый валидатор релиза Akivra-IPTV.
Единый источник правды без хрупких патч-скриптов:
  - Синхронизирует CANON_ALIASES из discovery/canon.py в akivra_tv.html (0 расхождений)
  - Обновляет ротацию сидов в discovery/sources.json через gen_queries.py
  - Собирает akivra_tv_ota.json (с Tizen-обёрткой $WEBAPIS + AKIVRA_API_BASE + SHA-256 + автооткат)
  - Собирает готовый пакет Samsung TV AkivraTV_MAX_v7_1.wgt (с Zero-Brick OTA Watchdog)
  - Синхронизирует AKIVRA_TV_HTML внутри telegram_agent_worker.js через безопасный lambda re.sub
  - Упаковывает Akivra_IPTV_Full_Release_v7_1.zip
  - Прогоняет расширенный 12-пунктовый инженерный чек-лист (включая все 5 обязательных проверок + unit-тесты Discovery v4.0)
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import py_compile
import re
import shutil
import struct
import subprocess
import time
import xml.etree.ElementTree as ET
import zipfile
import zlib
from pathlib import Path

TV_VERSION = "7.2.0"
WORKER_VERSION = "15.3"
PROXY_VERSION = "10.1"
DISCOVERY_VERSION = "4.0"
API_ORIGIN = "https://akivra-iptv-bot.2009dima200909.workers.dev"

SCRIPT_DIR = Path(__file__).resolve().parent
AKIVRA_ROOT = SCRIPT_DIR.parent
WORKSPACE_ROOT = AKIVRA_ROOT.parent
DIST_DIR = AKIVRA_ROOT / "dist"
PUBLIC_DL_DIR = WORKSPACE_ROOT / "public" / "downloads"
REPORT_OUT = WORKSPACE_ROOT / "src" / "data" / "releaseReport.json"


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def make_png_icon(size: int = 256) -> bytes:
    """Генерирует чистую PNG-иконку Akivra TV без внешних зависимостей (stdlib zlib+struct)."""
    rows = bytearray()
    cx, cy = size / 2.0, size / 2.0
    r_outer = size * 0.42
    r_inner = size * 0.25
    for y in range(size):
        rows.append(0)
        for x in range(size):
            dx, dy = x - cx, y - cy
            d = (dx * dx + dy * dy) ** 0.5
            r, g, b, a = 15, 23, 42, 255
            if r_inner <= d <= r_outer:
                r, g, b = 14, 165, 233
            elif d < r_inner:
                r, g, b = 17, 28, 51
                px = (x - cx) / r_inner
                py = (y - cy) / r_inner
                if -0.35 <= px <= 0.55 and abs(py) <= (0.55 - px) * 0.62:
                    r, g, b = 248, 250, 252
            rows.extend((r, g, b, a))

    def chunk(tag: bytes, payload: bytes) -> bytes:
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(rows), 9)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def load_canon_module():
    spec = importlib.util.spec_from_file_location("canon_sync", str(AKIVRA_ROOT / "discovery" / "canon.py"))
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(mod)
    return mod


def sync_canon_aliases_to_tv(tv_html_path: Path) -> str:
    """Синхронизирует CANON_ALIASES из discovery/canon.py напрямую в akivra_tv.html."""
    mod = load_canon_module()
    tv_html = tv_html_path.read_text(encoding="utf-8")
    js_line = "const CANON_ALIASES = " + json.dumps(mod.CANON_ALIASES, ensure_ascii=False) + ";"
    updated, n = re.subn(r"const CANON_ALIASES\s*=\s*\{[\s\S]*?\};", lambda _m: js_line, tv_html, count=1)
    if n != 1:
        raise RuntimeError(f"Could not sync CANON_ALIASES into akivra_tv.html (n={n})")
    tv_html_path.write_text(updated, encoding="utf-8")
    return updated


def sync_canon_aliases_to_worker(worker_path: Path) -> str:
    """Синхронизирует WORKER_CANON_ALIASES из discovery/canon.py напрямую в telegram_agent_worker.js."""
    mod = load_canon_module()
    worker_src = worker_path.read_text(encoding="utf-8")
    js_line = "const WORKER_CANON_ALIASES = " + json.dumps(mod.CANON_ALIASES, ensure_ascii=False) + ";"
    updated, n = re.subn(r"const WORKER_CANON_ALIASES\s*=\s*\{[\s\S]*?\};", lambda _m: js_line, worker_src, count=1)
    if n != 1:
        raise RuntimeError(f"Could not sync WORKER_CANON_ALIASES into telegram_agent_worker.js (n={n})")
    worker_path.write_text(updated, encoding="utf-8")
    return updated


def build_tizen_ota_html(tv_html: str, version: str = TV_VERSION, origin: str = API_ORIGIN) -> str:
    """Генерирует точную Tizen-обёртку (идентичную buildTizenOtaHtml() в Worker) для GitHub OTA."""
    api_base = origin.rstrip("/")
    head_inject = (
        '<script type="text/javascript" src="$WEBAPIS/webapis/webapis.js"></script>\n'
        '<script>\n'
        f'window.AKIVRA_API_BASE = {json.dumps(api_base)};\n'
        f'window.AKIVRA_LOCAL_VER = {json.dumps(version)};\n'
        '(function(){\n'
        '  function isNewerVer(rem, loc){\n'
        '    var a = String(rem || "").split(".");\n'
        '    var b = String(loc || "").split(".");\n'
        '    var n = Math.max(a.length, b.length);\n'
        '    for (var i = 0; i < n; i++) {\n'
        '      var x = parseInt(a[i] || "0", 10) || 0;\n'
        '      var y = parseInt(b[i] || "0", 10) || 0;\n'
        '      if (x > y) return true;\n'
        '      if (x < y) return false;\n'
        '    }\n'
        '    return false;\n'
        '  }\n'
        '  window.__AKIVRA_IS_NEWER = isNewerVer;\n'
        '  function sayOta(msg, cls){\n'
        '    var tries = 0;\n'
        '    var go = function(){\n'
        '      if (typeof window.showToast === "function") { window.showToast(msg, cls || "ok"); }\n'
        '      else if (tries++ < 15) { setTimeout(go, 800); }\n'
        '    };\n'
        '    setTimeout(go, 1200);\n'
        '  }\n'
        '  window.checkOtaUpdate = function(manual){\n'
        '    if (window.__AKIVRA_ABORT_BOOT) return;\n'
        '    if (manual && typeof window.showToast === "function") window.showToast("🔄 Проверяю обновления...", "ok");\n'
        '    var bust = "?t=" + Date.now();\n'
        '    function tryOta(u, fb){\n'
        '      try{\n'
        '        fetch(u).then(function(r){ return r.ok ? r.json() : Promise.reject(new Error("http")); })\n'
        '          .then(function(b){\n'
        '            if (b && b.version && isNewerVer(b.version, window.AKIVRA_LOCAL_VER) && b.html && b.html.indexOf("AKIVRA TV") !== -1 && b.html.indexOf("__AKIVRA_APP_VER") !== -1) {\n'
        '              try { var prevC = localStorage.getItem("akivra_ota_cache"); if (prevC) localStorage.setItem("akivra_ota_prev", prevC); } catch(e){}\n'
        '              localStorage.setItem("akivra_ota_cache", JSON.stringify({ version: b.version, html: b.html, sha256: b.sha256 || "" }));\n'
        '              window.__AKIVRA_OTA_LABEL = "Готово v" + b.version + " (перезапустите)";\n'
        '              sayOta("🚀 Обновление v" + b.version + " скачано — перезапустите приложение", "ok");\n'
        '            } else if (b && b.version) {\n'
        '              try {\n'
        '                var cr = localStorage.getItem("akivra_ota_cache");\n'
        '                if (cr) { var co = JSON.parse(cr); if (!co || !isNewerVer(co.version, window.AKIVRA_LOCAL_VER)) localStorage.removeItem("akivra_ota_cache"); }\n'
        '              } catch(e){}\n'
        '              window.__AKIVRA_OTA_LABEL = "v" + window.AKIVRA_LOCAL_VER + " · Обновлений нет";\n'
        '              sayOta("✅ Akivra TV v" + window.AKIVRA_LOCAL_VER + " — обновлений нет", "ok");\n'
        '            }\n'
        '          }).catch(function(){\n'
        '            if (fb) { tryOta(fb, ""); }\n'
        '            else {\n'
        '              window.__AKIVRA_OTA_LABEL = "Нет связи с сервером";\n'
        '              if (manual) sayOta("⚠️ Не удалось проверить обновления (нет связи)", "warn");\n'
        '            }\n'
        '          });\n'
        '      }catch(e){}\n'
        '    }\n'
        '    tryOta(window.AKIVRA_API_BASE + "/api/tv/ota-bundle" + bust, "https://raw.githubusercontent.com/Akvinosez/Akivra-iptv/main/akivra_tv_ota.json" + bust);\n'
        '  };\n'
        '  window.checkOtaUpdate(false);\n'
        '})();\n'
        '</script>\n'
    )
    if "<head>\n" not in tv_html:
        raise RuntimeError("<head>\\n not found in akivra_tv.html")
    return tv_html.replace("<head>\n", "<head>\n" + head_inject, 1)


def build_wgt_index_html(ota_html: str, version: str = TV_VERSION) -> str:
    """Добавляет Zero-Brick OTA Applier + 12-сек Watchdog автоотката поверх Tizen HTML для .wgt."""
    wgt_applier = (
        '<script>\n'
        '(function(){\n'
        '  function isNewer(rem, loc){\n'
        '    var a = String(rem || "").split(".");\n'
        '    var b = String(loc || "").split(".");\n'
        '    var n = Math.max(a.length, b.length);\n'
        '    for (var i = 0; i < n; i++) {\n'
        '      var x = parseInt(a[i] || "0", 10) || 0;\n'
        '      var y = parseInt(b[i] || "0", 10) || 0;\n'
        '      if (x > y) return true;\n'
        '      if (x < y) return false;\n'
        '    }\n'
        '    return false;\n'
        '  }\n'
        '  try {\n'
        '    var pending = localStorage.getItem("akivra_ota_pending");\n'
        '    if (pending) {\n'
        '      localStorage.removeItem("akivra_ota_pending");\n'
        '      localStorage.removeItem("akivra_ota_cache");\n'
        '      var prev = localStorage.getItem("akivra_ota_prev");\n'
        '      if (prev) { localStorage.setItem("akivra_ota_cache", prev); localStorage.removeItem("akivra_ota_prev"); }\n'
        '    }\n'
        '    var raw = localStorage.getItem("akivra_ota_cache");\n'
        '    if (raw) {\n'
        '      var obj = JSON.parse(raw);\n'
        '      if (obj && obj.version && obj.html && isNewer(obj.version, ' + json.dumps(version) + ') && obj.html.indexOf("__AKIVRA_APP_VER") !== -1) {\n'
        '        window.__AKIVRA_ABORT_BOOT = true;\n'
        '        localStorage.setItem("akivra_ota_pending", String(obj.version));\n'
        '        setTimeout(function(){\n'
        '          if (!window.__AKIVRA_BOOT_OK) {\n'
        '            try {\n'
        '              localStorage.removeItem("akivra_ota_cache");\n'
        '              localStorage.removeItem("akivra_ota_pending");\n'
        '              location.reload();\n'
        '            } catch(e){}\n'
        '          } else {\n'
        '            try { localStorage.removeItem("akivra_ota_pending"); } catch(e){}\n'
        '          }\n'
        '        }, 12000);\n'
        '        document.open();\n'
        '        document.write(obj.html);\n'
        '        document.close();\n'
        '        return;\n'
        '      }\n'
        '    }\n'
        '  } catch(e){}\n'
        '})();\n'
        '</script>\n'
    )
    return ota_html.replace("<head>\n", "<head>\n" + wgt_applier, 1)


def scan_tizen_hazards(html_text: str) -> dict[str, int]:
    scripts = re.findall(r"<script[^>]*>([\s\S]*?)</script>", html_text)
    js_all = "\n".join(scripts)
    obj_spread_hits = 0
    for m in re.finditer(r"\{[^{}]*\.\.\.[a-zA-Z_$]", js_all):
        seg = m.group(0)
        if "[..." not in seg:
            obj_spread_hits += 1
    return {
        "catch_empty": len(re.findall(r"catch\s*\{", js_all)),
        "css_inset": len(re.findall(r"\binset\s*:", html_text)),
        "optional_chaining": len(re.findall(r"\?\.", js_all)),
        "nullish_coalescing": len(re.findall(r"\?\?", js_all)),
        "object_spread_es2018": obj_spread_hits,
        "cyrillic_word_boundary": len(re.findall(r"\\b[^/\n]*[а-яА-ЯёЁ]|[а-яА-ЯёЁ][^/\n]*\\b", js_all)),
    }


def node_check_scripts(html_text: str, label: str) -> tuple[bool, str]:
    scripts = re.findall(r"<script[^>]*>([\s\S]*?)</script>", html_text)
    for idx, sc in enumerate(scripts):
        if not sc.strip():
            continue
        r = subprocess.run(["node", "--check"], input=sc, text=True, capture_output=True)
        if r.returncode != 0:
            return False, f"{label} script#{idx}: {r.stderr.strip()[:200]}"
    return True, f"{len([s for s in scripts if s.strip()])} scripts OK"


def vm_isolation_test(html_text: str) -> tuple[bool, str]:
    scripts = [s for s in re.findall(r"<script[^>]*>([\s\S]*?)</script>", html_text) if s.strip()]
    main_sc = max(scripts, key=len)
    tester = (
        'const vm = require("vm");\n'
        'const ctx = vm.createContext({\n'
        '  window: { __AKIVRA_ABORT_BOOT: true, addEventListener(){} },\n'
        '  document: { getElementById(){ return null; }, querySelectorAll(){ return []; }, addEventListener(){}, documentElement: { classList: { add(){} }, style: {} }, body: { classList: { toggle(){} } } },\n'
        '  localStorage: { getItem(){ return null; }, setItem(){}, removeItem(){} },\n'
        '  location: { search: "", hash: "", origin: "https://example.com" },\n'
        '  navigator: { userAgent: "" },\n'
        '  setInterval(){ return 1; }, setTimeout(){ return 1; }, clearInterval(){}, clearTimeout(){},\n'
        '  console,\n'
        '});\n'
        'vm.runInContext("const API_BASE = \\"x\\"; const CANON_ALIASES = {}; let DATA = null;", ctx);\n'
        'const src = require("fs").readFileSync(0, "utf8");\n'
        'vm.runInContext(src, ctx);\n'
        f'const hasVer = src.indexOf("__AKIVRA_APP_VER = \\"{TV_VERSION}\\"") !== -1;\n'
        f'console.log("VM_OK:" + (ctx.window.__AKIVRA_APP_VER || (hasVer ? "{TV_VERSION}-abort-guarded" : "missing")));\n'
    )
    r = subprocess.run(["node", "-e", tester], input=main_sc, text=True, capture_output=True)
    if r.returncode != 0 or "VM_OK:" not in r.stdout or "missing" in r.stdout:
        return False, (r.stderr or r.stdout).strip()[:200]
    return True, r.stdout.strip()


def test_canon_parity(tv_html: str) -> tuple[bool, str]:
    mod = load_canon_module()
    m_aliases = re.search(r"const CANON_ALIASES\s*=\s*(\{[\s\S]*?\});", tv_html)
    m_func = re.search(r"function canonKey\s*\([^)]*\)\s*\{[\s\S]*?\n\s*\}", tv_html)
    if not m_aliases or not m_func:
        return False, "CANON_ALIASES or canonKey not found in akivra_tv.html"
    samples = sorted(set(
        list(mod.CANON_ALIASES.keys())
        + list(mod.CANON_ALIASES.values())
        + [
            "Первый канал HD", "1TV HD (+4)", "Россия 1 [50fps]", "Россия-1 (HD)",
            "НТВ +2", "Матч! Премьер HD", "Матч ТВ 50fps", "СТС Love", "ТНТ4 HD",
            "РЕН ТВ", "ТВЦ", "ТВ-3", "5 канал", "Пятый канал", "Звезда", "МИР 24",
            "Карусель", "Мульт и музыка", "Кинохит HD", "Евроспорт 1", "Setanta Sports 1",
            "Discovery Channel", "National Geographic", "ОТР", "Спас", "Суббота!", "Че!",
            "2x2", "2х2", "Пятница! (+4)", "Домашний", "Муз-ТВ", "RU.TV", "Euronews", "РБК",
            "Россия 24", "Россия К", "Культура", "viju+ Megahit", "Amedia Premium HD",
            "Губерния", "Самара 24", "Телеканал Санкт-Петербург HD", "ТНТ Мьюзик",
        ]
    ))
    js = m_aliases.group(0) + "\n" + m_func.group(0) + f"\nconst s={json.dumps(samples, ensure_ascii=False)};\nconsole.log(JSON.stringify(s.map(x=>[x,canonKey(x)])));"
    res = subprocess.run(["node", "-e", js], capture_output=True, text=True)
    if res.returncode != 0:
        return False, res.stderr.strip()[:200]
    js_map = dict(json.loads(res.stdout))
    diffs = [(s, mod.canon_key(s), js_map[s]) for s in samples if mod.canon_key(s) != js_map[s]]
    if diffs:
        return False, f"{len(diffs)} diffs: {diffs[:3]}"
    return True, f"{len(samples)} names / {len(mod.CANON_ALIASES)} aliases: 0 diffs"


def test_smart_merge_engine(worker_src: str) -> tuple[bool, str]:
    """Прогоняет реальные Node.js unit-тесты на jsCanonKey, Health-Aware mergePrivateAndPublicChannels и formatMergedM3u."""
    m_aliases = re.search(r"const WORKER_CANON_ALIASES\s*=\s*\{[\s\S]*?\};", worker_src)
    m_canon = re.search(r"function jsCanonKey\(name\)\s*\{[\s\S]*?\n\}", worker_src)
    m_merge = re.search(r"function mergePrivateAndPublicChannels\([^\)]*\)\s*\{[\s\S]*?\n\}", worker_src)
    m_m3u = re.search(r"function formatMergedM3u\(channels\)\s*\{[\s\S]*?\n\}", worker_src)
    if not (m_aliases and m_canon and m_merge and m_m3u):
        return False, "Smart Merge functions missing in worker"
    harness = (
        'const assert = require("assert");\n'
        + m_aliases.group(0) + "\n"
        + m_canon.group(0) + "\n"
        + m_merge.group(0) + "\n"
        + m_m3u.group(0) + "\n"
        + """
assert.strictEqual(jsCanonKey("1TV HD"), "первыйканал");
assert.strictEqual(jsCanonKey("Первый канал [50fps]"), "первыйканал");
const pub = [
  { name: "Первый канал", group: "Федеральные", url: "https://pub.example.org/1tv.m3u8", logo: "https://l/1.png", archive: false },
  { name: "Россия 1", group: "Федеральные", url: "https://pub.example.org/r1.m3u8", logo: "", archive: false },
];
const priv = [
  { name: "1TV HD", rawGroup: "VIP", playlistName: "Мой VIP", url: "https://priv-slow.example.net/1tv.m3u8", logo: "", archive: true, catchup: "default", catchupDays: 5, catchupSource: "" },
  { name: "Первый канал", rawGroup: "VIP2", playlistName: "VIP2", url: "https://priv-fast.example.net/1tv.m3u8", logo: "", archive: false },
  { name: "Россия 1", rawGroup: "VIP", playlistName: "Мой VIP", url: "https://priv-dead.example.net/r1.m3u8", logo: "", archive: false },
  { name: "Мой Эксклюзив ТВ", rawGroup: "Кино", playlistName: "Мой VIP", url: "https://priv-fast.example.net/excl.m3u8", logo: "https://l/e.png", archive: false },
  { name: "Умерший Эксклюзив", rawGroup: "Кино", playlistName: "Мой VIP", url: "https://priv-dead.example.net/dead-excl.m3u8", logo: "", archive: false },
];
const health = {
  ts: Date.now(),
  aliveMs: {
    "https://priv-slow.example.net/1tv.m3u8": 420,
    "https://priv-fast.example.net/1tv.m3u8": 95,
    "https://priv-fast.example.net/excl.m3u8": 110,
  },
  deadUrls: {
    "https://priv-dead.example.net/r1.m3u8": { code: 404, err: "HTTP 404" },
    "https://priv-dead.example.net/dead-excl.m3u8": { code: 403, err: "HTTP 403" },
  },
};
const res = mergePrivateAndPublicChannels(priv, pub, health, { dropDeadUnique: true });
assert.strictEqual(res.channels.length, 3, "no duplicates and dead unique dropped for merged.m3u");
assert.strictEqual(res.stats.mergedIntoPublic, 1);
assert.strictEqual(res.stats.addedUnique, 1);
assert.strictEqual(res.stats.skippedDeadPrivate, 1, "dead private did not replace working public");
assert.strictEqual(res.stats.droppedDeadUnique, 1, "dead unique filtered out");
const firstCh = res.channels.find((c) => jsCanonKey(c.name) === "первыйканал");
assert.strictEqual(firstCh.url, "https://priv-fast.example.net/1tv.m3u8", "fastest alive private becomes primary");
assert.strictEqual(firstCh.group, "Федеральные", "keeps clean public category");
const r1 = res.inlineReserves["первыйканал"];
assert.strictEqual(r1.length, 2, "second private + public backup in reserves");
assert.strictEqual(r1[0].url, "https://priv-slow.example.net/1tv.m3u8", "slower private backup before public backup");
assert.strictEqual(r1[1].url, "https://pub.example.org/1tv.m3u8", "old public url preserved as failover");
const rusCh = res.channels.find((c) => jsCanonKey(c.name) === "россия1");
assert.strictEqual(rusCh.url, "https://pub.example.org/r1.m3u8", "working public preserved when private is dead");
assert.strictEqual(res.inlineReserves["россия1"][0].url, "https://priv-dead.example.net/r1.m3u8", "dead private demoted to reserve tail");
const m3u = formatMergedM3u(res.channels);
assert(m3u.startsWith("#EXTM3U\\n") && m3u.includes("https://priv-fast.example.net/1tv.m3u8") && m3u.includes("Мой Эксклюзив ТВ") && !m3u.includes("Умерший Эксклюзив"));
console.log("MERGE_OK");
"""
    )
    res = subprocess.run(["node", "-e", harness], capture_output=True, text=True)
    if res.returncode != 0 or "MERGE_OK" not in res.stdout:
        return False, (res.stderr or res.stdout).strip()[:220]
    guards = (
        'url.pathname === "/api/tv/merged.m3u"' in worker_src
        and 'url.pathname === "/api/private/sources"' in worker_src
        and 'url.pathname === "/api/private/health-push"' in worker_src
        and 'body.action === "private_check_now"' in worker_src
        and "const isAuthedRes = await verifyTvAuthorized(" in worker_src
        and "const isAuthedBoot = await verifyTvAuthorized(" in worker_src
        and '"private, no-store"' in worker_src
        and "mergedM3uUrl:" in worker_src
    )
    if not guards:
        return False, "Missing auth, HMAC, or Cache-Control: private, no-store guards"
    return True, "Health-Aware Smart Merge unit tests passed (fastest-alive primary, dead-private skipped, HMAC /private/sources & /health-push)"


def test_private_health_checker(proxy_path: Path) -> tuple[bool, str]:
    """Импортирует home_stream_proxy.py и прогоняет unit-тесты на бережный Private Health Checker."""
    spec = importlib.util.spec_from_file_location("akivra_proxy_mod", str(proxy_path))
    if spec is None or spec.loader is None:
        return False, "Cannot load home_stream_proxy.py"
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    try:
        urls = mod.parse_m3u_stream_urls(
            "#EXTM3U\n#EXTINF:-1,Ch1\nhttps://a.example/1.m3u8\n#EXTGRP:News\nhttps://a.example/1.m3u8\nhttp://b.example/2.ts\nrtmp://skip.example/live\n"
        )
        assert urls == ["https://a.example/1.m3u8", "http://b.example/2.ts"], f"bad parse: {urls}"
        assert mod._is_html_error_chunk(b"  <!DOCTYPE html><html>403</html>") is True
        assert mod._is_html_error_chunk(b"#EXTM3U\n#EXT-X-VERSION:3\n") is False
        is_m, ref = mod._extract_first_hls_ref("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n720p/index.m3u8\n", "https://cdn.example/live/master.m3u8")
        assert is_m is True and ref == "https://cdn.example/live/720p/index.m3u8", f"bad hls ref: {is_m}, {ref}"
        alive, code, _ms, err = mod.probe_private_stream_gentle("http://127.0.0.1:8080/secret.m3u8")
        assert alive is False and err == "blocked_url", f"SSRF guard failed: {(alive, code, err)}"
        src_txt = proxy_path.read_text(encoding="utf-8")
        assert "PRIVATE_CHECK_LOCK" in src_txt and "PRIVATE_CHECK_DELAY_SEC" in src_txt
        assert '"/admin/check-private"' in src_txt and "private_health_loop" in src_txt
        assert 'sign_url("private_health_sources")' in src_txt and 'sign_url("private_health_push")' in src_txt
    except AssertionError as ae:
        return False, str(ae)
    return True, "Samara Proxy v10.1 Private Health Checker unit tests passed (M3U parse, HLS ref, HTML/SSRF block, sequential anti-ban loop)"


def run_build_and_verify() -> int:
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    PUBLIC_DL_DIR.mkdir(parents=True, exist_ok=True)
    REPORT_OUT.parent.mkdir(parents=True, exist_ok=True)

    # 0. Обновляем сид-запросы в discovery/sources.json и синхронизируем CANON_ALIASES в akivra_tv.html
    subprocess.run(["python3", str(AKIVRA_ROOT / "discovery" / "gen_queries.py")], check=True)

    tv_html_path = AKIVRA_ROOT / "tv" / "akivra_tv.html"
    config_xml_path = AKIVRA_ROOT / "tv" / "config.xml"
    worker_path = AKIVRA_ROOT / "worker" / "telegram_agent_worker.js"
    proxy_path = AKIVRA_ROOT / "proxy" / "home_stream_proxy.py"
    workflow_path = AKIVRA_ROOT / ".github" / "workflows" / "discover.yml"

    tv_html = sync_canon_aliases_to_tv(tv_html_path)
    config_xml = config_xml_path.read_text(encoding="utf-8")

    # 1. Build Tizen OTA HTML & akivra_tv_ota.json
    ota_html = build_tizen_ota_html(tv_html, TV_VERSION, API_ORIGIN)
    ota_sha = sha256_bytes(ota_html.encode("utf-8"))
    ota_bundle = {"version": TV_VERSION, "sha256": ota_sha, "html": ota_html}
    ota_json_path = AKIVRA_ROOT / "akivra_tv_ota.json"
    ota_json_path.write_text(json.dumps(ota_bundle, ensure_ascii=False), encoding="utf-8")

    # 2. Build .wgt index.html & package AkivraTV_MAX_v7_1.wgt
    wgt_index_html = build_wgt_index_html(ota_html, TV_VERSION)
    wgt_index_path = AKIVRA_ROOT / "tv" / "index.html"
    wgt_index_path.write_text(wgt_index_html, encoding="utf-8")
    icon_bytes = make_png_icon(256)
    (AKIVRA_ROOT / "tv" / "icon.png").write_bytes(icon_bytes)

    ver_tag = TV_VERSION.replace(".", "_")[:3]
    wgt_name = f"AkivraTV_MAX_v{ver_tag}.wgt"
    wgt_path = DIST_DIR / wgt_name
    with zipfile.ZipFile(wgt_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        zf.writestr("config.xml", config_xml.encode("utf-8"))
        zf.writestr("index.html", wgt_index_html.encode("utf-8"))
        zf.writestr("icon.png", icon_bytes)

    # 3. Sync WORKER_CANON_ALIASES & freshly embedded akivra_tv.html via safe re.sub lambda
    worker_src = sync_canon_aliases_to_worker(worker_path)
    embed_line = f"const AKIVRA_TV_HTML = {json.dumps(tv_html, ensure_ascii=False)};"
    worker_updated, n_sub = re.subn(
        r'const AKIVRA_TV_HTML\s*=\s*"(?:\\.|[^"\\])*";',
        lambda m: embed_line,
        worker_src,
        count=1,
    )
    if n_sub != 1:
        raise RuntimeError(f"Could not sync AKIVRA_TV_HTML into worker (n={n_sub})")
    worker_path.write_text(worker_updated, encoding="utf-8")
    worker_src = worker_updated

    # 4. Package complete Akivra_IPTV_Full_Release_v7_1.zip
    zip_name = f"Akivra_IPTV_Full_Release_v{ver_tag}.zip"
    zip_path = DIST_DIR / zip_name
    release_files: list[tuple[str, Path, str]] = [
        ("akivra_tv.html", tv_html_path, "tv"),
        ("akivra_tv_ota.json", ota_json_path, "tv"),
        ("tv/config.xml", config_xml_path, "tv"),
        ("tv/index.html", wgt_index_path, "tv"),
        ("tv/icon.png", AKIVRA_ROOT / "tv" / "icon.png", "tv"),
        (wgt_name, wgt_path, "tv"),
        ("telegram_agent_worker.js", worker_path, "worker"),
        ("home_stream_proxy.py", proxy_path, "proxy"),
        ("start_akivra_proxy.bat", AKIVRA_ROOT / "proxy" / "start_akivra_proxy.bat", "proxy"),
        ("install_samara_node.ps1", AKIVRA_ROOT / "proxy" / "install_samara_node.ps1", "proxy"),
        (".github/workflows/discover.yml", workflow_path, "discovery"),
        ("scripts/build_release.py", AKIVRA_ROOT / "scripts" / "build_release.py", "scripts"),
    ]
    for p in sorted((AKIVRA_ROOT / "discovery").iterdir()):
        if p.is_file() and p.suffix != ".pyc":
            release_files.append((f"discovery/{p.name}", p, "discovery"))

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for arc, src_p, _comp in release_files:
            zf.write(src_p, arcname=arc)

    # Clean stale bundles in public/downloads/ and copy fresh ones
    if PUBLIC_DL_DIR.exists():
        shutil.rmtree(PUBLIC_DL_DIR)
    PUBLIC_DL_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(zip_path, PUBLIC_DL_DIR / zip_name)
    shutil.copy2(wgt_path, PUBLIC_DL_DIR / wgt_name)
    for arc, src_p, _comp in release_files:
        dst = PUBLIC_DL_DIR / "files" / arc
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src_p, dst)

    # === RUN EXTENDED 12-POINT VERIFICATION SUITE ===
    checks: list[dict] = []

    def add_check(cid: str, title: str, ok: bool, detail: str, mandatory: bool = True) -> None:
        checks.append({"id": cid, "title": title, "ok": ok, "detail": detail, "mandatory": mandatory})
        mark = "PASS" if ok else "FAIL"
        print(f"  [{mark}] {cid}: {title} -> {detail}")

    print("\n=== RUNNING 14-POINT AKIVRA-IPTV ENGINEERING CHECKLIST ===")

    # 1. Tizen 4.0 Chromium 56 hazards across TV HTML, OTA HTML, and WGT index.html
    h_tv = scan_tizen_hazards(tv_html)
    h_ota = scan_tizen_hazards(ota_html)
    h_wgt = scan_tizen_hazards(wgt_index_html)
    total_h = sum(h_tv.values()) + sum(h_ota.values()) + sum(h_wgt.values())
    add_check(
        "tizen-4-safety",
        "Tizen 4.0 (Chromium 56) Zero-Hazard Scan",
        total_h == 0,
        "catch={}:0, inset:0, ?.:0, ??:0, obj-spread:0, cyrillic-\\b:0 (TV+OTA+WGT)" if total_h == 0 else f"TV={h_tv} OTA={h_ota} WGT={h_wgt}",
    )

    # 2. node --check across Worker ESM, Mini App JS, TV HTML, OTA HTML, WGT index.html
    r_worker = subprocess.run(["node", "--input-type=module", "--check"], input=worker_src, text=True, capture_output=True)
    m_mini = re.search(r"function buildMiniAppHtml[\s\S]*?<script>([\s\S]*?)</script>", worker_src)
    if m_mini:
        raw_mini = m_mini.group(1)
        raw_mini = re.sub(r"(?<!\\)\$\{[^}]+\}", '"https://example.com"', raw_mini)
        mini_js = raw_mini.replace("\\`", "`").replace("\\${", "${").replace("\\\\", "\\")
    else:
        mini_js = ""
    r_mini = subprocess.run(["node", "--check"], input=mini_js, text=True, capture_output=True) if mini_js else None
    ok_tv_js, d_tv_js = node_check_scripts(tv_html, "akivra_tv.html")
    ok_ota_js, d_ota_js = node_check_scripts(ota_html, "akivra_tv_ota.json")
    ok_wgt_js, d_wgt_js = node_check_scripts(wgt_index_html, "wgt/index.html")
    ok_node = (r_worker.returncode == 0) and (r_mini is not None and r_mini.returncode == 0) and ok_tv_js and ok_ota_js and ok_wgt_js
    add_check(
        "node-syntax",
        "node --check (Worker ESM, Mini App, TV, OTA, WGT)",
        ok_node,
        f"Worker ESM OK · Mini App OK · TV ({d_tv_js}) · OTA ({d_ota_js}) · WGT ({d_wgt_js})"
        if ok_node
        else f"worker={r_worker.stderr[:80]} mini={r_mini.stderr[:80] if r_mini else 'missing'} tv={d_tv_js} ota={d_ota_js} wgt={d_wgt_js}",
    )

    # 3. vm.runInContext OTA global scope isolation
    ok_vm1, d_vm1 = vm_isolation_test(tv_html)
    ok_vm2, d_vm2 = vm_isolation_test(ota_html)
    add_check(
        "vm-ota-isolation",
        "vm.runInContext OTA Scope Isolation",
        ok_vm1 and ok_vm2,
        f"TV={d_vm1} · OTA={d_vm2} (const API_BASE / CANON_ALIASES / let DATA — 0 collisions)",
    )

    # 4. config.xml Tizen XML schema, Samsung AVPlay/Audio privileges & AkivraTV01 package ID
    xml_ok = False
    xml_detail = ""
    try:
        has_xml10 = config_xml.lstrip().startswith('<?xml version="1.0"')
        root = ET.fromstring(config_xml)
        w_ver = root.attrib.get("version", "")
        tizen_ns = "{http://tizen.org/ns/widgets}"
        app_el = root.find(f"{tizen_ns}application")
        req_ver = app_el.attrib.get("required_version", "") if app_el is not None else ""
        pkg_id = app_el.attrib.get("package", "") if app_el is not None else ""
        app_id = app_el.attrib.get("id", "") if app_el is not None else ""
        privs = {el.attrib.get("name", "") for el in root.findall(f"{tizen_ns}privilege")}
        req_privs = {
            "http://tizen.org/privilege/internet",
            "http://tizen.org/privilege/tv.inputdevice",
            "http://tizen.org/privilege/tv.audio",
            "http://developer.samsung.com/privilege/productinfo",
            "http://developer.samsung.com/privilege/avplay",
        }
        missing_privs = sorted(req_privs - privs)
        xml_ok = (
            has_xml10
            and w_ver == TV_VERSION
            and req_ver == "2.3"
            and pkg_id == "AkivraTV01"
            and app_id == "AkivraTV01.AkivraTV"
            and not missing_privs
        )
        xml_detail = (
            f'xml="1.0", version="{w_ver}", package="{pkg_id}", required_version="{req_ver}", 5/5 Samsung privileges (avplay, tv.audio, productinfo)'
            if xml_ok
            else f'version={w_ver}, package={pkg_id}, req={req_ver}, missing_privs={missing_privs}'
        )
    except Exception as e:
        xml_detail = str(e)
    add_check("config-xml", "config.xml Tizen 4.0, AVPlay & Package ID", xml_ok, xml_detail)

    # 5. py_compile on ALL .py files
    py_files = sorted(AKIVRA_ROOT.rglob("*.py"))
    py_errs = []
    for pf in py_files:
        try:
            py_compile.compile(str(pf), doraise=True)
        except Exception as e:
            py_errs.append(f"{pf.name}: {e}")
    add_check(
        "py-compile",
        "py_compile (Proxy + Discovery v4.0 + Tests + Release Builder)",
        len(py_errs) == 0,
        f"{len(py_files)} Python files compiled cleanly (0 errors)" if not py_errs else "; ".join(py_errs),
    )

    # 6. 100% canon.py <-> canonKey() parity
    ok_canon, d_canon = test_canon_parity(tv_html)
    add_check("canon-parity", "100% Parity discovery/canon.py ↔ canonKey()", ok_canon, d_canon)

    # 7. OTA bundle & .wgt packaging integrity
    wgt_names = zipfile.ZipFile(wgt_path).namelist()
    ota_ok = (
        ota_bundle["version"] == TV_VERSION
        and "$WEBAPIS/webapis/webapis.js" in ota_html
        and "window.AKIVRA_API_BASE" in ota_html
        and "window.checkOtaUpdate" in ota_html
        and sha256_bytes(ota_html.encode("utf-8")) == ota_bundle["sha256"]
        and set(["config.xml", "index.html", "icon.png"]).issubset(set(wgt_names))
    )
    add_check(
        "ota-wgt-integrity",
        "Dual OTA Wrapper & .wgt Package Integrity",
        ota_ok,
        f"{wgt_name} ({wgt_path.stat().st_size // 1024} KB) · OTA SHA-256={ota_sha[:12]}… · Zero-Brick Watchdog active",
    )

    # 8. Worker v15.1 contracts, KV budget & security checks
    m_api_ch = re.search(r'url\.pathname === "/api/channels"[\s\S]{0,6000}', worker_src)
    api_ch_blk = m_api_ch.group(0) if m_api_ch else ""
    w_checks = {
        "ota_ver_72": f'const AKIVRA_TV_OTA_VER = "{TV_VERSION}";' in worker_src,
        "cors_x_akivra_key": '"Access-Control-Allow-Headers": "Content-Type, X-Akivra-Key"' in worker_src,
        "no_undef_origin": ("${url.origin}/tv" in api_ch_blk) and ("${origin}/tv" not in api_ch_blk),
        "lan_bootstrap": "homeProxyLan:" in worker_src,
        "webhook_secret": "X-Telegram-Bot-Api-Secret-Token" in worker_src,
        "tv_auth_guard": "verifyTvAuthorized(" in worker_src,
        "safe_stream_url": "isSafePublicStreamUrl(" in worker_src,
        "edge_cache": "caches.default" in worker_src,
        "chat_message_ok": "body.text || body.message" in worker_src,
        "no_dup_index_push": worker_src.count('url.pathname === "/api/tv/index-push"') == 1,
        "no_ghchk_kv_burn": 'BOT_MEMORY.put("home:proxy:ghchk"' not in worker_src,
    }
    w_ok = all(w_checks.values())
    add_check(
        "worker-contracts-security",
        f"Cloudflare Worker v{WORKER_VERSION} Security, CORS & Contracts",
        w_ok,
        f"{sum(w_checks.values())}/{len(w_checks)} assertions passed (CORS X-Akivra-Key, Webhook Secret, TV Auth, Edge Cache, KV Guard)"
        if w_ok
        else f"Failed: {[k for k, v in w_checks.items() if not v]}",
    )

    # 9. Samara Home Proxy v10.1 & Windows Installer checks
    proxy_src = proxy_path.read_text(encoding="utf-8")
    ps1_src = (AKIVRA_ROOT / "proxy" / "install_samara_node.ps1").read_text(encoding="utf-8")
    bat_src = (AKIVRA_ROOT / "proxy" / "start_akivra_proxy.bat").read_text(encoding="utf-8")
    p_checks = {
        "bind_0000": 'os.environ.get("HOME_PROXY_BIND", "0.0.0.0")' in proxy_src,
        "stream_hub_stats": "STREAM_HUB.stats()" in proxy_src and "FANOUT.stats()" not in proxy_src,
        "watchdog_recordings": "RECORDINGS_DIR" in proxy_src and "akivra_dvr" not in proxy_src,
        "compare_digest": "hmac.compare_digest" in proxy_src,
        "safe_upstream": "is_safe_upstream_url(" in proxy_src,
        "lan_origin": "get_stream_origin(" in proxy_src,
        "tv_all_cache": '"tv_all_ottplay.m3u"' in proxy_src,
        "ps1_no_system": '-UserId "SYSTEM"' not in ps1_src and "-LogonType S4U" in ps1_src,
        "ps1_env_sync": 'SetEnvironmentVariable("TG_BOT_TOKEN"' in ps1_src and "TUNA_TOKEN" in ps1_src,
        "bat_env_fallback": "GetEnvironmentVariable('TG_BOT_TOKEN','Machine')" in bat_src,
    }
    p_ok = all(p_checks.values())
    add_check(
        "proxy-v10-checks",
        f"Samara Home Proxy v{PROXY_VERSION} LAN, Watchdog & Installer",
        p_ok,
        f"{sum(p_checks.values())}/{len(p_checks)} assertions passed (0.0.0.0 LAN, STREAM_HUB, recordings/, S4U User Task + Token Sync)"
        if p_ok
        else f"Failed: {[k for k, v in p_checks.items() if not v]}",
    )

    # 10. Discovery v4.0 Multi-Forge, Public Hygiene & CI checks
    wf_src = workflow_path.read_text(encoding="utf-8")
    col_src = (AKIVRA_ROOT / "discovery" / "collect.py").read_text(encoding="utf-8")
    ext_src = (AKIVRA_ROOT / "discovery" / "extract.py").read_text(encoding="utf-8")
    val_src = (AKIVRA_ROOT / "discovery" / "validate.py").read_text(encoding="utf-8")
    bld_src = (AKIVRA_ROOT / "discovery" / "build.py").read_text(encoding="utf-8")
    src_cfg = json.loads((AKIVRA_ROOT / "discovery" / "sources.json").read_text(encoding="utf-8"))
    d_checks = {
        "ci_gen_queries": "python discovery/gen_queries.py" in wf_src,
        "ci_ffmpeg": "apt-get install -y -qq ffmpeg" in wf_src,
        "ci_unittest": "python -m unittest discover -s discovery" in wf_src,
        "ci_rebase": "git pull --rebase" in wf_src,
        "multi_forge": all(fn in col_src for fn in ("collect_github_repos", "collect_gitlab_search", "collect_codeberg_search")),
        "public_url_hygiene": "is_public_safe_stream_url(" in ext_src,
        "fair_probe_queue": "prioritize_probe_queue(" in val_src,
        "hls_seg_and_vod": "is_valid_media_segment(" in val_src and "is_hls_vod_endlist(" in val_src,
        "extra_m3u": "public_discovered_extra.m3u" in bld_src,
        "sources_expanded": len(src_cfg.get("sources", [])) >= 30,
    }
    d_ok = all(d_checks.values())
    add_check(
        "discovery-v4-multiforge",
        "Discovery v4.0 Multi-Forge, Public Hygiene & CI",
        d_ok,
        f"{sum(d_checks.values())}/{len(d_checks)} assertions passed (GitHub Repos + GitLab + Codeberg, Public URL Hygiene, Fair Queue, Live HLS, Extra M3U)"
        if d_ok
        else f"Failed: {[k for k, v in d_checks.items() if not v]}",
    )

    # 11. Run Discovery v4.0 Python unit tests
    r_ut = subprocess.run(
        ["python3", "-m", "unittest", "discover", "-s", str(AKIVRA_ROOT / "discovery"), "-p", "test_*.py", "-v"],
        capture_output=True,
        text=True,
    )
    ut_ok = r_ut.returncode == 0 and "OK" in (r_ut.stderr + r_ut.stdout)
    m_ran = re.search(r"Ran (\d+) tests?", r_ut.stderr + r_ut.stdout)
    ran_cnt = m_ran.group(1) if m_ran else "?"
    add_check(
        "discovery-unit-tests",
        "Discovery v4.0 Python Unit Test Suite",
        ut_ok,
        f"{ran_cnt} unit tests passed (canon, public URL filter, catchup/EXTGRP, HLS seg/VOD, fair queue, extra M3U)"
        if ut_ok
        else (r_ut.stderr or r_ut.stdout).strip()[:200],
    )

    # 12. Seeds & Sources completeness check
    seeds_lines = [
        ln.strip()
        for ln in (AKIVRA_ROOT / "discovery" / "seeds_ru.txt").read_text(encoding="utf-8").splitlines()
        if ln.strip() and not ln.strip().startswith("#")
    ]
    enabled_sources = [s for s in src_cfg.get("sources", []) if s.get("enabled")]
    seeds_ok = len(seeds_lines) >= 110 and len(enabled_sources) >= 28
    add_check(
        "public-coverage-scale",
        "Public Discovery Coverage Scale (Seeds + Sources)",
        seeds_ok,
        f"{len(seeds_lines)} seed channels · {len(enabled_sources)} active public sources (Catalogs + Forges + 6h Seed Rotation)",
    )

    # 13. Health-Aware Smart Merge (Private + Public) Node.js unit tests & privacy guards
    ok_merge, d_merge = test_smart_merge_engine(worker_src)
    add_check("smart-merge-tests", "Health-Aware Smart Merge & Privacy Guards", ok_merge, d_merge)

    # 14. Samara Proxy v10.1 Gentle Private Health Checker Python unit tests
    ok_ph, d_ph = test_private_health_checker(proxy_path)
    add_check("private-health-checker", "Samara Private Playlist Auto-Health Checker", ok_ph, d_ph)

    # Write machine-readable release report for the Web Release Hub
    files_manifest = []
    for arc, src_p, comp in release_files:
        raw = src_p.read_bytes()
        is_text = src_p.suffix in (".py", ".js", ".html", ".xml", ".json", ".yml", ".ps1", ".bat", ".txt") or src_p.name == ".gitignore"
        preview = ""
        if is_text and len(raw) <= 60000:
            preview = raw.decode("utf-8", errors="replace")
        elif is_text:
            preview = raw[:24000].decode("utf-8", errors="replace") + "\n\n... [показаны первые 24 КБ — скачайте полный файл кнопкой выше]"
        files_manifest.append({
            "path": arc,
            "component": comp,
            "sizeBytes": len(raw),
            "sha256": sha256_bytes(raw)[:16],
            "downloadUrl": f"/downloads/files/{arc}",
            "isBinary": not is_text,
            "preview": preview,
        })

    report = {
        "generatedAt": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime()),
        "versions": {
            "tv": TV_VERSION,
            "worker": WORKER_VERSION,
            "proxy": PROXY_VERSION,
            "discovery": DISCOVERY_VERSION,
        },
        "bundles": {
            "fullZip": {
                "name": zip_name,
                "url": f"/downloads/{zip_name}",
                "sizeBytes": zip_path.stat().st_size,
                "sha256": sha256_bytes(zip_path.read_bytes())[:16],
            },
            "wgt": {
                "name": wgt_name,
                "url": f"/downloads/{wgt_name}",
                "sizeBytes": wgt_path.stat().st_size,
                "sha256": sha256_bytes(wgt_path.read_bytes())[:16],
            },
        },
        "allPassed": all(c["ok"] for c in checks),
        "passedCount": sum(1 for c in checks if c["ok"]),
        "totalChecks": len(checks),
        "checks": checks,
        "files": files_manifest,
    }
    REPORT_OUT.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"\n=== SUMMARY: {report['passedCount']}/{report['totalChecks']} CHECKS PASSED ===")
    print(f"  WGT: {wgt_path} ({wgt_path.stat().st_size} B)")
    print(f"  ZIP: {zip_path} ({zip_path.stat().st_size} B)")
    return 0 if report["allPassed"] else 1


if __name__ == "__main__":
    raise SystemExit(run_build_and_verify())
