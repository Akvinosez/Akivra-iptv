#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
home_stream_proxy.py — Домашний Iron Relay + HLS-прокси + DVR + Local-First Cache (Akivra-IPTV v10.0 MAX).
Работает на домашнем мини-ПК в Самаре (Windows 10/11 / Linux) по прямой LAN и через Tuna / Pinggy / Cloudflared.

Запуск:
  set TG_BOT_TOKEN=ваш_токен_бота
  python home_stream_proxy.py
"""

from __future__ import annotations

import atexit
import base64
import hashlib
import hmac
import html as html_mod
import ipaddress
import json
import os
import queue
import re
import shutil
import signal
import socket
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PROXY_VERSION = "10.1"
PORT = int(os.environ.get("HOME_PROXY_PORT", "8787"))
BIND_HOST = os.environ.get("HOME_PROXY_BIND", "0.0.0.0").strip() or "0.0.0.0"
WORKER_URL = os.environ.get("WORKER_URL", "https://akivra-iptv-bot.2009dima200909.workers.dev").rstrip("/")
TG_BOT_TOKEN = os.environ.get("TG_BOT_TOKEN", "").strip()
GH_PAT = os.environ.get("GH_PAT", "").strip()
GH_REPO = os.environ.get("GH_REPO", "Akvinosez/Akivra-iptv").strip()
MIN_FREE_DISK_GB = float(os.environ.get("MIN_FREE_DISK_GB", "5.0"))
MAX_DVR_FILES = int(os.environ.get("MAX_DVR_FILES", "30"))
MAX_CONCURRENT_CONNS = int(os.environ.get("MAX_CONCURRENT_CONNS", "64"))
PRIVATE_CHECK_INTERVAL_SEC = int(os.environ.get("PRIVATE_CHECK_INTERVAL_SEC", "21600"))
PRIVATE_CHECK_DELAY_SEC = float(os.environ.get("PRIVATE_CHECK_DELAY_SEC", "0.35"))
PRIVATE_CHECK_TIMEOUT_SEC = float(os.environ.get("PRIVATE_CHECK_TIMEOUT_SEC", "7.0"))
PRIVATE_CHECK_MAX_URLS = int(os.environ.get("PRIVATE_CHECK_MAX_URLS", "800"))

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
LOCAL_CACHE_DIR = os.path.join(BASE_DIR, "akivra_local_cache")
RECORDINGS_DIR = os.path.join(BASE_DIR, "recordings")
os.makedirs(RECORDINGS_DIR, exist_ok=True)
os.makedirs(LOCAL_CACHE_DIR, exist_ok=True)

# Строгий TLS для Telegram / GitHub API, мягкий — только для IPTV-потоков с самоподписанными сертификатами
SSL_CTX_STRICT = ssl.create_default_context()
SSL_CTX_STREAM = ssl._create_unverified_context()

START_TIME = time.time()
FFMPEG_BIN = shutil.which("ffmpeg") or ""
CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

PUBLIC_TUNNEL_URL = ""
LAST_TUNNEL_ERROR = ""
ACTIVE_TUNNEL_PROC: subprocess.Popen | None = None
TUNNEL_LOCK = threading.Lock()
SHUTDOWN_EVENT = threading.Event()
CONN_SEMAPHORE = threading.BoundedSemaphore(MAX_CONCURRENT_CONNS)

ROTATING_UAS = [
    "Mozilla/5.0 (SmartHub; SMART-TV; U; Linux/SmartTV) AppleWebKit/537.36",
    "TiviMate/4.7.0 (Linux; Android 11)",
    "VLC/3.0.20 LibVLC/3.0.20",
]


def sign_url(payload: str) -> str:
    secret = (TG_BOT_TOKEN or "akivra").encode("utf-8")
    digest = hmac.new(secret, payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return digest[:24]


def verify_sig(provided: str, expected_payload: str) -> bool:
    if not provided:
        return False
    expected = sign_url(expected_payload)
    return hmac.compare_digest(str(provided).strip(), expected)


def ua_for(url: str) -> str:
    if "ngenix.net" in url.lower():
        return "WINK"
    return ROTATING_UAS[0]


def get_free_disk_gb() -> float:
    try:
        usage = shutil.disk_usage(RECORDINGS_DIR)
        return round(usage.free / (1024 ** 3), 2)
    except Exception:
        return 0.0


def get_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except Exception:
        return ""


def get_lan_url() -> str:
    ip = get_lan_ip()
    return f"http://{ip}:{PORT}" if ip else ""


def is_private_ip_str(ip_str: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip_str.strip("[]"))
        return addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_reserved or addr.is_multicast
    except ValueError:
        return False


def is_safe_upstream_url(raw_url: str) -> bool:
    """Блокирует проксирование внутренних/служебных адресов (защита домашней сети через публичный туннель)."""
    try:
        parsed = urllib.parse.urlparse(raw_url)
        if parsed.scheme not in ("http", "https"):
            return False
        host = (parsed.hostname or "").strip().lower()
        if not host or host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
            return False
        if is_private_ip_str(host):
            return False
        # Проверяем DNS-резолв, чтобы исключить домены, указывающие на 127.0.0.1 / 192.168.x.x / 169.254.x.x
        try:
            infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
            for info in infos:
                ip = info[4][0]
                if is_private_ip_str(ip):
                    return False
        except OSError:
            # Пусть сам upstream-запрос вернёт аккуратную сетевую ошибку, если DNS временно недоступен
            pass
        return True
    except Exception:
        return False


def is_direct_lan_request(handler: BaseHTTPRequestHandler) -> bool:
    """Определяет, пришёл ли запрос напрямую из домашней LAN (а не через публичный Tuna/Cloudflared туннель)."""
    # Если есть заголовки reverse proxy / туннеля — это внешний трафик
    if handler.headers.get("X-Forwarded-For") or handler.headers.get("X-Forwarded-Host") or handler.headers.get("CF-Connecting-IP"):
        return False
    client_ip = handler.client_address[0] if handler.client_address else ""
    return is_private_ip_str(client_ip)


def get_stream_origin(handler: BaseHTTPRequestHandler) -> str:
    """Сохраняет LAN-трафик внутри LAN (не заворачивает HLS-сегменты обратно в интернет через Tuna)."""
    host = (handler.headers.get("Host") or "").strip()
    if is_direct_lan_request(handler) and host:
        return f"http://{host}"
    with TUNNEL_LOCK:
        if PUBLIC_TUNNEL_URL:
            return PUBLIC_TUNNEL_URL
    proto = handler.headers.get("X-Forwarded-Proto") or "https"
    return f"{proto}://{host or f'127.0.0.1:{PORT}'}"


def send_tg_proxy_alert(msg: str) -> None:
    chat = os.environ.get("TG_CHAT_ID", "").strip()
    if not TG_BOT_TOKEN or not chat:
        return
    try:
        body = json.dumps({"chat_id": chat, "text": msg}).encode("utf-8")
        req = urllib.request.Request(
            f"https://api.telegram.org/bot{TG_BOT_TOKEN}/sendMessage",
            data=body,
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=8, context=SSL_CTX_STRICT) as r:
            r.read()
    except Exception:
        pass


def refresh_local_cache_once() -> None:
    """Кэширует полный каталог, резервный пул и EPG локально для мгновенного оффлайн-старта ТВ."""
    try:
        os.makedirs(LOCAL_CACHE_DIR, exist_ok=True)
        for fname in ("tv_all_ottplay.m3u", "tv_archive_ottplay.m3u", "reserve_pool.json", "epg_now.json"):
            url = f"https://raw.githubusercontent.com/{GH_REPO}/main/{fname}"
            req = urllib.request.Request(url, headers={"User-Agent": f"AkivraProxy/{PROXY_VERSION}"})
            try:
                with urllib.request.urlopen(req, timeout=15, context=SSL_CTX_STRICT) as r:
                    data = r.read(8_000_000)
                if data:
                    tmp_path = os.path.join(LOCAL_CACHE_DIR, fname + ".tmp")
                    dst_path = os.path.join(LOCAL_CACHE_DIR, fname)
                    with open(tmp_path, "wb") as f:
                        f.write(data)
                    os.replace(tmp_path, dst_path)
            except Exception:
                continue
    except Exception:
        pass


def watchdog_and_cache_loop() -> None:
    last_cache = 0.0
    while not SHUTDOWN_EVENT.is_set():
        try:
            # 1) Защита диска (< MIN_FREE_DISK_GB): удаляем старейшие записи в реальной папке RECORDINGS_DIR
            if os.path.isdir(RECORDINGS_DIR) and get_free_disk_gb() < MIN_FREE_DISK_GB:
                active_ids = set(DVR_MGR.active_ids())
                ts_files = sorted(
                    [
                        os.path.join(RECORDINGS_DIR, fn)
                        for fn in os.listdir(RECORDINGS_DIR)
                        if fn.endswith(".ts") and fn not in active_ids
                    ],
                    key=lambda p: os.path.getmtime(p),
                )
                for fp in ts_files[:3]:
                    try:
                        os.remove(fp)
                        print(f"[Watchdog] Мало места (<{MIN_FREE_DISK_GB} ГБ), удалена старая запись: {os.path.basename(fp)}")
                    except Exception:
                        pass

            # 2) Обновление локального оффлайн-кэша каждые 30 минут
            if time.time() - last_cache > 1800:
                refresh_local_cache_once()
                last_cache = time.time()
        except Exception:
            pass
        SHUTDOWN_EVENT.wait(30)


class StreamFanoutChannel:
    """Iron Relay v10.0: 1 upstream (FFmpeg авто-реконнект + мульти-зеркальный failover + опциональный AAC + RAM ring-buffer) -> N клиентов."""

    def __init__(self, key: str, urls: list[str], transcode_audio: bool = False) -> None:
        self.key = key
        self.urls = [u for u in urls if u] or []
        self.transcode_audio = transcode_audio
        self.clients: list[queue.Queue[bytes | None]] = []
        self.ring: deque[bytes] = deque(maxlen=32)
        self.lock = threading.Lock()
        self.running = True
        self.content_type = "video/mp2t"
        self.active_proc: subprocess.Popen | None = None
        self.active_mirror_idx = 0
        self.bytes_total = 0
        self.thread = threading.Thread(target=self._pump, daemon=True)
        self.thread.start()

    def subscribe(self) -> queue.Queue[bytes | None]:
        q: queue.Queue[bytes | None] = queue.Queue(maxsize=96)
        with self.lock:
            for old_chunk in self.ring:
                try:
                    q.put_nowait(old_chunk)
                except queue.Full:
                    break
            self.clients.append(q)
        return q

    def unsubscribe(self, q: queue.Queue[bytes | None]) -> bool:
        proc_to_kill = None
        with self.lock:
            if q in self.clients:
                self.clients.remove(q)
            if not self.clients:
                self.running = False
                proc_to_kill = self.active_proc
        if proc_to_kill:
            _terminate_proc(proc_to_kill)
        return not self.running

    def stop(self) -> None:
        with self.lock:
            self.running = False
            proc = self.active_proc
        if proc:
            _terminate_proc(proc)

    def _broadcast(self, chunk: bytes | None) -> None:
        with self.lock:
            if chunk is not None:
                self.ring.append(chunk)
                self.bytes_total += len(chunk)
            targets = list(self.clients)
        for q in targets:
            try:
                q.put_nowait(chunk)
            except queue.Full:
                try:
                    q.get_nowait()
                    q.put_nowait(chunk)
                except Exception:
                    pass

    def _ua_for_attempt(self, url: str, attempt: int) -> str:
        if "ngenix.net" in url.lower():
            return "WINK"
        return ROTATING_UAS[attempt % len(ROTATING_UAS)]

    def _pump_ffmpeg(self, url: str, ua: str) -> int:
        cmd = [
            FFMPEG_BIN, "-hide_banner", "-loglevel", "error",
            "-fflags", "+genpts+discardcorrupt",
            "-user_agent", ua,
            "-reconnect", "1", "-reconnect_streamed", "1",
            "-reconnect_at_eof", "1", "-reconnect_on_network_error", "1",
            "-reconnect_on_http_error", "4xx,5xx", "-reconnect_delay_max", "4",
            "-rw_timeout", "12000000",
            "-i", url,
            "-c:v", "copy",
        ]
        if self.transcode_audio:
            cmd += ["-c:a", "aac", "-b:a", "192k", "-ac", "2"]
        else:
            cmd += ["-c:a", "copy"]
        cmd += ["-mpegts_flags", "+resend_headers+initial_discontinuity", "-f", "mpegts", "pipe:1"]

        proc = None
        total_bytes = 0
        try:
            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                bufsize=65536,
                creationflags=CREATE_NO_WINDOW,
            )
            with self.lock:
                self.active_proc = proc
            while self.running and not SHUTDOWN_EVENT.is_set() and proc.stdout:
                chunk = proc.stdout.read(32768)
                if not chunk:
                    break
                total_bytes += len(chunk)
                self._broadcast(chunk)
        except Exception:
            pass
        finally:
            with self.lock:
                if self.active_proc is proc:
                    self.active_proc = None
            if proc:
                _terminate_proc(proc)
        return total_bytes

    def _pump_urllib(self, url: str, ua: str) -> int:
        total_bytes = 0
        try:
            req = urllib.request.Request(url, headers={"User-Agent": ua, "Accept": "*/*"})
            with urllib.request.urlopen(req, timeout=12, context=SSL_CTX_STREAM) as resp:
                self.content_type = resp.headers.get("Content-Type") or "video/mp2t"
                while self.running and not SHUTDOWN_EVENT.is_set():
                    chunk = resp.read(32768)
                    if not chunk:
                        break
                    total_bytes += len(chunk)
                    self._broadcast(chunk)
        except Exception:
            pass
        return total_bytes

    def _pump(self) -> None:
        idx = 0
        attempt = 0
        try:
            while self.running and not SHUTDOWN_EVENT.is_set() and self.urls:
                self.active_mirror_idx = idx % len(self.urls)
                cur_url = self.urls[self.active_mirror_idx]
                ua = self._ua_for_attempt(cur_url, attempt)
                t0 = time.monotonic()
                if FFMPEG_BIN:
                    got = self._pump_ffmpeg(cur_url, ua)
                else:
                    got = self._pump_urllib(cur_url, ua)
                if not self.running or SHUTDOWN_EVENT.is_set():
                    break
                elapsed = time.monotonic() - t0
                if got > 262144 and elapsed > 20.0:
                    attempt += 1
                    time.sleep(0.8)
                    continue
                idx += 1
                attempt += 1
                time.sleep(1.5 if idx % len(self.urls) == 0 else 0.3)
        finally:
            self.running = False
            self._broadcast(None)
            STREAM_HUB.cleanup(self.key, self)


class StreamFanoutHub:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._channels: dict[str, StreamFanoutChannel] = {}

    def subscribe(self, urls: list[str], transcode_audio: bool = False) -> tuple[StreamFanoutChannel, queue.Queue[bytes | None]]:
        key = ("aac|" if transcode_audio else "ts|") + (urls[0] if urls else "")
        with self._lock:
            ch = self._channels.get(key)
            if not ch or not ch.running:
                ch = StreamFanoutChannel(key, urls, transcode_audio=transcode_audio)
                self._channels[key] = ch
            q = ch.subscribe()
            return ch, q

    def unsubscribe(self, ch: StreamFanoutChannel, q: queue.Queue[bytes | None]) -> None:
        empty = ch.unsubscribe(q)
        if empty:
            self.cleanup(ch.key, ch)

    def cleanup(self, key: str, ch: StreamFanoutChannel) -> None:
        with self._lock:
            if self._channels.get(key) is ch:
                del self._channels[key]

    def stop_all(self) -> None:
        with self._lock:
            chans = list(self._channels.values())
            self._channels.clear()
        for ch in chans:
            ch.stop()

    def stats(self) -> dict:
        with self._lock:
            active_list = list(self._channels.values())
            return {
                "active_streams": len(active_list),
                "total_clients": sum(len(c.clients) for c in active_list),
                "total_mb": round(sum(c.bytes_total for c in active_list) / (1024 * 1024), 1),
            }


class LocalEventBus:
    """Мгновенная шина Server-Sent Events (SSE) для команд пульта с задержкой <100 мс."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subs: list[queue.Queue[str]] = []

    def subscribe(self) -> queue.Queue[str]:
        q: queue.Queue[str] = queue.Queue(maxsize=32)
        with self._lock:
            self._subs.append(q)
        return q

    def unsubscribe(self, q: queue.Queue[str]) -> None:
        with self._lock:
            if q in self._subs:
                self._subs.remove(q)

    def publish(self, payload: str) -> int:
        with self._lock:
            subs = list(self._subs)
        for q in subs:
            try:
                q.put_nowait(payload)
            except queue.Full:
                pass
        return len(subs)

    def count(self) -> int:
        with self._lock:
            return len(self._subs)


class DvrManager:
    """Lossless FFmpeg (-c copy) DVR рекордер для Akivra TV (работает по LAN и через Tuna)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._active: dict[str, dict] = {}

    def _safe_slug(self, s: str) -> str:
        clean = re.sub(r"[^a-zA-Z0-9а-яА-ЯёЁ_-]+", "_", (s or "channel").strip())
        return clean.strip("_")[:40] or "channel"

    def active_ids(self) -> list[str]:
        with self._lock:
            return list(self._active.keys())

    def _prune_old(self) -> None:
        try:
            active_set = set(self.active_ids())
            files = [
                os.path.join(RECORDINGS_DIR, fn)
                for fn in os.listdir(RECORDINGS_DIR)
                if fn.endswith(".ts") and fn not in active_set
            ]
            files.sort(key=lambda p: os.path.getmtime(p))
            while len(files) > MAX_DVR_FILES:
                old = files.pop(0)
                try:
                    os.remove(old)
                except Exception:
                    pass
        except Exception:
            pass

    def start(self, channel: str, stream_url: str, title: str = "", duration_min: int = 120) -> dict:
        if not FFMPEG_BIN:
            return {"ok": False, "error": "ffmpeg не найден в PATH на мини-ПК"}
        if not is_safe_upstream_url(stream_url):
            return {"ok": False, "error": "недопустимый URL потока"}
        dur_sec = max(60, min(4 * 3600, int(duration_min or 120) * 60))
        ts_str = time.strftime("%Y%m%d_%H%M%S")
        rec_id = f"{ts_str}_{self._safe_slug(channel)}.ts"
        out_path = os.path.join(RECORDINGS_DIR, rec_id)
        cmd = [
            FFMPEG_BIN, "-hide_banner", "-loglevel", "error", "-y",
            "-user_agent", ua_for(stream_url),
            "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5",
            "-i", stream_url,
            "-t", str(dur_sec),
            "-c", "copy",
            "-f", "mpegts", out_path,
        ]
        try:
            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=CREATE_NO_WINDOW,
            )
        except Exception as e:
            return {"ok": False, "error": str(e)}
        meta = {
            "id": rec_id,
            "channel": channel,
            "title": title or channel,
            "startedAt": int(time.time()),
            "durationMin": dur_sec // 60,
            "proc": proc,
            "path": out_path,
        }
        with self._lock:
            self._active[rec_id] = meta
        self._prune_old()
        return {"ok": True, "id": rec_id, "channel": channel, "durationMin": dur_sec // 60}

    def stop(self, rec_id: str = "") -> dict:
        stopped = []
        with self._lock:
            keys = [rec_id] if (rec_id and rec_id in self._active) else list(self._active.keys())
            procs: list[subprocess.Popen] = []
            for k in keys:
                info = self._active.pop(k, None)
                if not info:
                    continue
                proc = info.get("proc")
                if proc and proc.poll() is None:
                    procs.append(proc)
                stopped.append(k)
        for proc in procs:
            _terminate_proc(proc)
        return {"ok": True, "stopped": stopped}

    def delete(self, rec_id: str) -> dict:
        base = os.path.basename(rec_id or "")
        if not base.endswith(".ts") or "/" in base or "\\" in base:
            return {"ok": False, "error": "bad_id"}
        self.stop(base)
        fp = os.path.realpath(os.path.join(RECORDINGS_DIR, base))
        root = os.path.realpath(RECORDINGS_DIR)
        if not fp.startswith(root + os.sep):
            return {"ok": False, "error": "forbidden_path"}
        if os.path.exists(fp):
            try:
                os.remove(fp)
                return {"ok": True, "deleted": base}
            except Exception as e:
                return {"ok": False, "error": str(e)}
        return {"ok": False, "error": "not_found"}

    def list_all(self) -> dict:
        active_out = []
        with self._lock:
            done_keys = []
            for k, info in self._active.items():
                proc = info.get("proc")
                if proc and proc.poll() is not None:
                    done_keys.append(k)
                else:
                    active_out.append({
                        "id": k,
                        "channel": info.get("channel", ""),
                        "title": info.get("title", ""),
                        "startedAt": info.get("startedAt", 0),
                        "durationMin": info.get("durationMin", 120),
                    })
            for k in done_keys:
                self._active.pop(k, None)

        files_out = []
        try:
            for fn in sorted(os.listdir(RECORDINGS_DIR), reverse=True):
                if not fn.endswith(".ts"):
                    continue
                fp = os.path.join(RECORDINGS_DIR, fn)
                try:
                    st = os.stat(fp)
                    files_out.append({
                        "id": fn,
                        "sizeMb": round(st.st_size / (1024 * 1024), 1),
                        "mtime": int(st.st_mtime),
                    })
                except Exception:
                    pass
        except Exception:
            pass
        return {"ok": True, "ffmpeg": bool(FFMPEG_BIN), "active": active_out, "files": files_out[:50]}


def _terminate_proc(proc: subprocess.Popen | None) -> None:
    if not proc or proc.poll() is not None:
        return
    try:
        proc.terminate()
        proc.wait(timeout=2)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def cleanup_all_children() -> None:
    SHUTDOWN_EVENT.set()
    STREAM_HUB.stop_all()
    DVR_MGR.stop("")
    _terminate_proc(ACTIVE_TUNNEL_PROC)


DVR_MGR = DvrManager()
STREAM_HUB = StreamFanoutHub()
EVENT_BUS = LocalEventBus()
atexit.register(cleanup_all_children)

PRIVATE_CHECK_LOCK = threading.Lock()
PRIVATE_HEALTH_STATE: dict = {
    "running": False,
    "checkedAt": "",
    "totalChecked": 0,
    "aliveCount": 0,
    "deadCount": 0,
    "playlists": 0,
    "lastError": "",
}


def parse_m3u_stream_urls(text: str) -> list[str]:
    """Извлекает уникальные http(s) URL потоков из текста M3U плейлиста с сохранением порядка."""
    out: list[str] = []
    seen: set[str] = set()
    for raw_ln in (text or "").splitlines():
        ln = raw_ln.strip()
        if not ln or ln.startswith("#"):
            continue
        low = ln.lower()
        if not (low.startswith("http://") or low.startswith("https://")):
            continue
        if ln not in seen:
            seen.add(ln)
            out.append(ln)
    return out


def _is_html_error_chunk(chunk: bytes) -> bool:
    head = (chunk or b"")[:256].lstrip().lower()
    return head.startswith(b"<!doctype html") or head.startswith(b"<html") or head.startswith(b"<head")


def _extract_first_hls_ref(m3u_text: str, base_url: str) -> tuple[bool, str]:
    """Возвращает (is_master, first_absolute_url) из HLS манифеста."""
    is_master = "#EXT-X-STREAM-INF" in m3u_text
    for raw_ln in m3u_text.splitlines():
        ln = raw_ln.strip()
        if not ln or ln.startswith("#"):
            continue
        return is_master, urllib.parse.urljoin(base_url, ln)
    return is_master, ""


def probe_private_stream_gentle(url: str, timeout: float = PRIVATE_CHECK_TIMEOUT_SEC) -> tuple[bool, int, int, str]:
    """
    Бережная проверка одного приватного потока (1 соединение, Range<=64KB, проверка HLS-сегмента).
    Возвращает: (alive, http_status, latency_ms, error_text).
    """
    if not is_safe_upstream_url(url):
        return False, 0, 0, "blocked_url"
    t0 = time.monotonic()
    hdrs = {
        "User-Agent": ua_for(url),
        "Accept": "*/*",
        "Range": "bytes=0-65535",
        "Connection": "close",
    }
    try:
        req = urllib.request.Request(url, headers=hdrs)
        with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX_STREAM) as resp:
            final_url = resp.geturl() or url
            if not is_safe_upstream_url(final_url):
                return False, 0, int((time.monotonic() - t0) * 1000), "blocked_redirect"
            status = int(getattr(resp, "status", 200) or 200)
            chunk = resp.read(32768)
            ms = max(1, int((time.monotonic() - t0) * 1000))
            if status < 200 or status >= 400:
                return False, status, ms, f"HTTP {status}"
            if _is_html_error_chunk(chunk):
                return False, status, ms, "html_page"

            # HLS-манифест: проверяем вложенный вариант (если master) и 1 реальный медиа-сегмент
            if b"#EXTM3U" in chunk[:128]:
                m3u_txt = chunk.decode("utf-8", errors="ignore")
                is_master, ref_url = _extract_first_hls_ref(m3u_txt, final_url)
                if not ref_url:
                    return False, status, ms, "empty_m3u8"
                if is_master:
                    if not is_safe_upstream_url(ref_url):
                        return False, 0, ms, "blocked_variant"
                    vreq = urllib.request.Request(ref_url, headers=hdrs)
                    with urllib.request.urlopen(vreq, timeout=timeout, context=SSL_CTX_STREAM) as vr:
                        v_final = vr.geturl() or ref_url
                        v_txt = vr.read(32768).decode("utf-8", errors="ignore")
                    _, ref_url = _extract_first_hls_ref(v_txt, v_final)
                    if not ref_url:
                        return False, status, ms, "empty_variant"
                if not is_safe_upstream_url(ref_url):
                    return False, 0, ms, "blocked_segment"
                sreq = urllib.request.Request(ref_url, headers=hdrs)
                with urllib.request.urlopen(sreq, timeout=timeout, context=SSL_CTX_STREAM) as sr:
                    s_status = int(getattr(sr, "status", 200) or 200)
                    s_bytes = sr.read(8192)
                    ms = max(1, int((time.monotonic() - t0) * 1000))
                    if s_status < 200 or s_status >= 400:
                        return False, s_status, ms, f"seg HTTP {s_status}"
                    if _is_html_error_chunk(s_bytes) or len(s_bytes) < 188:
                        return False, s_status, ms, "bad_segment"
                    return True, s_status, ms, ""

            # Прямой MPEG-TS / медиа-поток
            if len(chunk) < 188:
                return False, status, ms, "empty_stream"
            return True, status, ms, ""
    except urllib.error.HTTPError as he:
        return False, int(he.code), max(1, int((time.monotonic() - t0) * 1000)), f"HTTP {he.code}"
    except Exception as e:
        return False, 0, max(1, int((time.monotonic() - t0) * 1000)), str(e)[:64]


def run_private_health_check_once(reason: str = "scheduled") -> dict:
    """
    Последовательная (анти-бан) автопроверка личных приватных плейлистов с домашнего IP Самары.
    1. Забирает список приватных плейлистов из Worker (/api/private/sources под HMAC TG_BOT_TOKEN).
    2. Проверяет потоки по 1 за раз с паузой PRIVATE_CHECK_DELAY_SEC.
    3. Отправляет отчёт обратно в закрытый Cloudflare KV (/api/private/health-push под HMAC TG_BOT_TOKEN).
    """
    if not TG_BOT_TOKEN:
        return {"ok": False, "error": "no_tg_bot_token"}
    if not PRIVATE_CHECK_LOCK.acquire(blocking=False):
        return {"ok": True, "status": "already_running"}

    PRIVATE_HEALTH_STATE["running"] = True
    PRIVATE_HEALTH_STATE["lastError"] = ""
    try:
        src_req = urllib.request.Request(
            f"{WORKER_URL}/api/private/sources",
            headers={
                "X-Akivra-Sig": sign_url("private_health_sources"),
                "User-Agent": f"Akivra-Home-Proxy/{PROXY_VERSION}",
            },
            method="GET",
        )
        with urllib.request.urlopen(src_req, timeout=15, context=SSL_CTX_STRICT) as r:
            src_data = json.loads(r.read().decode("utf-8", errors="ignore") or "{}")
        playlists = src_data.get("playlists") if isinstance(src_data, dict) else []
        if not isinstance(playlists, list) or not playlists:
            PRIVATE_HEALTH_STATE.update({"playlists": 0, "totalChecked": 0, "aliveCount": 0, "deadCount": 0})
            return {"ok": True, "status": "no_private_playlists"}

        print(f"[PrivateHealth] Старт бережной проверки ({reason}): {len(playlists)} приватных плейлистов...")
        probe_cache: dict[str, tuple[bool, int, int, str]] = {}
        dead_urls: dict[str, dict] = {}
        alive_ms: dict[str, int] = {}
        pl_reports: list[dict] = []
        probed_total = 0

        for pl in playlists[:20]:
            if SHUTDOWN_EVENT.is_set():
                break
            pl_name = str(pl.get("name") or "Приват").strip()[:60]
            pl_url = str(pl.get("url") or "").strip()
            if not is_safe_upstream_url(pl_url):
                pl_reports.append({"name": pl_name, "ok": False, "total": 0, "alive": 0, "dead": 0, "avgMs": 0, "error": "blocked_url"})
                continue
            try:
                preq = urllib.request.Request(pl_url, headers={"User-Agent": ua_for(pl_url), "Accept": "*/*"})
                with urllib.request.urlopen(preq, timeout=12, context=SSL_CTX_STREAM) as pr:
                    m3u_txt = pr.read(4_000_000).decode("utf-8", errors="ignore")
            except Exception as e:
                pl_reports.append({"name": pl_name, "ok": False, "total": 0, "alive": 0, "dead": 0, "avgMs": 0, "error": str(e)[:80]})
                continue

            stream_urls = parse_m3u_stream_urls(m3u_txt)
            alive_c = 0
            dead_c = 0
            ms_sum = 0
            for u in stream_urls:
                if SHUTDOWN_EVENT.is_set() or probed_total >= PRIVATE_CHECK_MAX_URLS:
                    break
                if u in probe_cache:
                    ok, code, ms, err = probe_cache[u]
                else:
                    ok, code, ms, err = probe_private_stream_gentle(u)
                    probe_cache[u] = (ok, code, ms, err)
                    probed_total += 1
                    if PRIVATE_CHECK_DELAY_SEC > 0:
                        SHUTDOWN_EVENT.wait(PRIVATE_CHECK_DELAY_SEC)
                if ok:
                    alive_c += 1
                    ms_sum += ms
                    alive_ms[u] = ms
                else:
                    dead_c += 1
                    dead_urls[u] = {"code": code, "err": err}

            checked_pl = alive_c + dead_c
            avg_ms = int(ms_sum / alive_c) if alive_c > 0 else 0
            pl_reports.append({
                "name": pl_name,
                "ok": checked_pl > 0 and alive_c > 0,
                "total": checked_pl,
                "alive": alive_c,
                "dead": dead_c,
                "avgMs": avg_ms,
                "error": "" if alive_c > 0 else ("empty_playlist" if checked_pl == 0 else f"0/{checked_pl} живых"),
            })

        checked_at = time.strftime("%Y-%m-%d %H:%M")
        report = {
            "checkedAt": checked_at,
            "via": "samara-pc",
            "totalChecked": len(probe_cache),
            "aliveCount": len(alive_ms),
            "deadCount": len(dead_urls),
            "playlists": pl_reports,
            "deadUrls": dead_urls,
            "aliveMs": alive_ms,
        }
        push_body = json.dumps(report, ensure_ascii=False).encode("utf-8")
        push_req = urllib.request.Request(
            f"{WORKER_URL}/api/private/health-push",
            data=push_body,
            headers={
                "Content-Type": "application/json; charset=utf-8",
                "X-Akivra-Sig": sign_url("private_health_push"),
                "User-Agent": f"Akivra-Home-Proxy/{PROXY_VERSION}",
            },
            method="POST",
        )
        with urllib.request.urlopen(push_req, timeout=20, context=SSL_CTX_STRICT) as pr:
            _ = pr.read(512)

        PRIVATE_HEALTH_STATE.update({
            "checkedAt": checked_at,
            "totalChecked": len(probe_cache),
            "aliveCount": len(alive_ms),
            "deadCount": len(dead_urls),
            "playlists": len(pl_reports),
            "lastError": "",
        })
        print(f"[PrivateHealth] Готово: проверено {len(probe_cache)} потоков (✅ {len(alive_ms)} / ❌ {len(dead_urls)})")
        return {"ok": True, "checked": len(probe_cache), "alive": len(alive_ms), "dead": len(dead_urls)}
    except Exception as e:
        PRIVATE_HEALTH_STATE["lastError"] = str(e)[:120]
        print(f"[PrivateHealth] Ошибка проверки: {e}")
        return {"ok": False, "error": str(e)[:120]}
    finally:
        PRIVATE_HEALTH_STATE["running"] = False
        PRIVATE_CHECK_LOCK.release()


def private_health_loop() -> None:
    """Фоновый цикл бережной автопроверки приватных плейлистов (старт через 90с, затем каждые 6ч)."""
    if SHUTDOWN_EVENT.wait(90):
        return
    while not SHUTDOWN_EVENT.is_set():
        run_private_health_check_once("scheduled")
        if SHUTDOWN_EVENT.wait(max(900, PRIVATE_CHECK_INTERVAL_SEC)):
            break


def render_dashboard_html(admin_token: str) -> str:
    uptime_min = int((time.time() - START_TIME) // 60)
    with TUNNEL_LOCK:
        pub = PUBLIC_TUNNEL_URL or "не подключён"
        err = LAST_TUNNEL_ERROR or "нет"
    lan = get_lan_url() or f"http://127.0.0.1:{PORT}"
    st = STREAM_HUB.stats()
    dvr = DVR_MGR.list_all()
    active_cnt = st.get("active_streams", 0)
    clients_cnt = st.get("total_clients", 0)
    total_mb = st.get("total_mb", 0.0)
    sse_cnt = EVENT_BUS.count()
    free_gb = get_free_disk_gb()
    ff_txt = f"OK ({os.path.basename(FFMPEG_BIN)})" if FFMPEG_BIN else "НЕ НАЙДЕН (winget install Gyan.FFmpeg)"
    cache_ok = os.path.exists(os.path.join(LOCAL_CACHE_DIR, "tv_all_ottplay.m3u"))
    return f"""<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Akivra Proxy v{PROXY_VERSION} MAX — Самара</title>
<style>
body{{margin:0;padding:20px;font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#0b1220;color:#e2e8f0;}}
.wrap{{max-width:720px;margin:0 auto;}}
h1{{font-size:20px;margin:0 0 14px;color:#38bdf8;}}
.card{{background:#111c33;border:1px solid #1e293b;border-radius:12px;padding:14px 16px;margin-bottom:12px;}}
.row{{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid #1e293b;font-size:14px;}}
.row:last-child{{border-bottom:0;}}
.k{{color:#94a3b8;}}
.v{{font-weight:600;text-align:right;word-break:break-all;font-variant-numeric:tabular-nums;}}
.ok{{color:#4ade80;}} .warn{{color:#fbbf24;}} .err{{color:#f87171;}}
button{{background:#2563eb;color:#fff;border:0;border-radius:8px;padding:10px 14px;font-size:14px;cursor:pointer;margin-right:8px;margin-top:4px;}}
button:hover{{background:#1d4ed8;}}
</style></head><body><div class="wrap">
<h1>🛡 Akivra Home Proxy v{PROXY_VERSION} MAX (Самара)</h1>
<div class="card">
  <div class="row"><span class="k">Аптайм</span><span class="v">{uptime_min} мин</span></div>
  <div class="row"><span class="k">Бинд / порт</span><span class="v ok">{html_mod.escape(BIND_HOST)}:{PORT}</span></div>
  <div class="row"><span class="k">FFmpeg Iron Relay</span><span class="v {'ok' if FFMPEG_BIN else 'err'}">{html_mod.escape(ff_txt)}</span></div>
  <div class="row"><span class="k">Локальный адрес (для ТВ)</span><span class="v ok">{html_mod.escape(lan)}</span></div>
  <div class="row"><span class="k">Внешний туннель</span><span class="v">{html_mod.escape(pub)}</span></div>
  <div class="row"><span class="k">Последняя ошибка туннеля</span><span class="v {'err' if err != 'нет' else 'ok'}">{html_mod.escape(err)}</span></div>
  <div class="row"><span class="k">Активные потоки / клиенты</span><span class="v">{active_cnt} / {clients_cnt} ({total_mb} МБ)</span></div>
  <div class="row"><span class="k">Подключённые пульты (LAN SSE)</span><span class="v">{sse_cnt}</span></div>
  <div class="row"><span class="k">DVR записи (активных / файлов)</span><span class="v">{len(dvr.get('active', []))} / {len(dvr.get('files', []))}</span></div>
  <div class="row"><span class="k">Локальный оффлайн-кэш</span><span class="v {'ok' if cache_ok else 'warn'}">{'Готов (tv_all_ottplay.m3u)' if cache_ok else 'Загружается...'}</span></div>
  <div class="row"><span class="k">Автопроверка приватных</span><span class="v {'warn' if PRIVATE_HEALTH_STATE.get('running') else 'ok'}">{'Идёт проверка...' if PRIVATE_HEALTH_STATE.get('running') else (f"✅ {PRIVATE_HEALTH_STATE.get('aliveCount', 0)} / ❌ {PRIVATE_HEALTH_STATE.get('deadCount', 0)} ({PRIVATE_HEALTH_STATE.get('checkedAt')})" if PRIVATE_HEALTH_STATE.get('checkedAt') else 'Ожидает цикл (раз в 6ч)')}</span></div>
  <div class="row"><span class="k">Свободно на диске (recordings)</span><span class="v {'warn' if free_gb < 10 else 'ok'}">{free_gb} ГБ (watchdog &lt; {MIN_FREE_DISK_GB} ГБ)</span></div>
</div>
<div class="card">
  <button onclick="fetch('/admin/restart-tunnel',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify({{auth:'{html_mod.escape(admin_token)}'}})}}).then(()=>setTimeout(()=>location.reload(),1500))">🔄 Перезапустить туннель</button>
  <button onclick="fetch('/admin/refresh-cache',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify({{auth:'{html_mod.escape(admin_token)}'}})}}).then(()=>setTimeout(()=>location.reload(),1200))">📦 Обновить оффлайн-кэш</button>
  <button onclick="fetch('/admin/check-private',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify({{auth:'{html_mod.escape(admin_token)}'}})}}).then(()=>setTimeout(()=>location.reload(),1200))">🩺 Проверить приватные</button>
  <button onclick="location.reload()">↻ Обновить</button>
</div>
</div></body></html>"""


class StreamProxyHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 30

    def log_message(self, fmt: str, *args) -> None:
        pass

    def _send_cors_headers(self, ctype: str = "application/json; charset=utf-8", status: int = 200, clen: int | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Cache-Control", "no-store")
        if clen is not None:
            self.send_header("Content-Length", str(clen))
        self.end_headers()

    def _send_json(self, obj: dict, status: int = 200) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._send_cors_headers("application/json; charset=utf-8", status, len(body))
        self.wfile.write(body)

    def _read_json_body(self, max_len: int = 32768) -> dict:
        clen = int(self.headers.get("Content-Length") or "0")
        raw = self.rfile.read(min(max(clen, 0), max_len)).decode("utf-8", errors="ignore")
        try:
            parsed = json.loads(raw or "{}")
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}

    def _lan_or_sig(self, qs: dict, expected_payload: str) -> bool:
        if is_direct_lan_request(self):
            return True
        sig = (qs.get("s") or [""])[0] or (self.headers.get("X-Akivra-Sig") or "")
        return verify_sig(sig, expected_payload)

    def do_OPTIONS(self) -> None:
        self._send_cors_headers("text/plain", 204, 0)

    def do_POST(self) -> None:
        if not CONN_SEMAPHORE.acquire(blocking=False):
            self._send_json({"ok": False, "error": "too_many_connections"}, 503)
            return
        try:
            self._handle_post()
        finally:
            CONN_SEMAPHORE.release()

    def _handle_post(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        obj = self._read_json_body()

        if parsed.path == "/admin/restart-tunnel":
            if not verify_sig(str(obj.get("auth") or ""), "home_proxy_admin"):
                self._send_json({"ok": False, "error": "forbidden"}, 403)
                return
            _terminate_proc(ACTIVE_TUNNEL_PROC)
            self._send_json({"ok": True})
            return

        if parsed.path == "/admin/refresh-cache":
            if not verify_sig(str(obj.get("auth") or ""), "home_proxy_admin"):
                self._send_json({"ok": False, "error": "forbidden"}, 403)
                return
            threading.Thread(target=refresh_local_cache_once, daemon=True).start()
            self._send_json({"ok": True})
            return

        if parsed.path == "/admin/check-private":
            if not verify_sig(str(obj.get("auth") or ""), "home_proxy_admin"):
                self._send_json({"ok": False, "error": "forbidden"}, 403)
                return
            if PRIVATE_HEALTH_STATE.get("running"):
                self._send_json({"ok": True, "status": "already_running"})
                return
            threading.Thread(target=run_private_health_check_once, args=("manual",), daemon=True).start()
            self._send_json({"ok": True, "status": "started"})
            return

        if parsed.path in ("/dvr/start", "/dvr/stop", "/dvr/delete"):
            if not verify_sig(str(obj.get("auth") or ""), "home_proxy_dvr"):
                self._send_json({"ok": False, "error": "forbidden"}, 403)
                return
            if parsed.path == "/dvr/start":
                res = DVR_MGR.start(
                    channel=str(obj.get("channel") or "Channel"),
                    stream_url=str(obj.get("url") or ""),
                    title=str(obj.get("title") or ""),
                    duration_min=int(obj.get("durationMin") or 120),
                )
            elif parsed.path == "/dvr/stop":
                res = DVR_MGR.stop(str(obj.get("id") or ""))
            else:
                res = DVR_MGR.delete(str(obj.get("id") or ""))
            self._send_json(res, 200 if res.get("ok") else 400)
            return

        if parsed.path == "/push":
            if not verify_sig(str(obj.get("auth") or ""), "home_proxy_push"):
                self._send_json({"ok": False, "error": "forbidden"}, 403)
                return
            cmd = obj.get("cmd") or {}
            cnt = EVENT_BUS.publish(json.dumps(cmd, ensure_ascii=False))
            self._send_json({"ok": True, "delivered": cnt})
            return

        self._send_json({"ok": False, "error": "not_found"}, 404)

    def do_GET(self) -> None:
        if not CONN_SEMAPHORE.acquire(blocking=False):
            self._send_json({"ok": False, "error": "too_many_connections"}, 503)
            return
        try:
            self._handle_get()
        finally:
            CONN_SEMAPHORE.release()

    def _handle_get(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query)

        if parsed.path == "/dashboard":
            if not self._lan_or_sig(qs, "home_proxy_admin"):
                body = b"Forbidden (LAN only or ?s= token required)"
                self._send_cors_headers("text/plain; charset=utf-8", 403, len(body))
                self.wfile.write(body)
                return
            body = render_dashboard_html(sign_url("home_proxy_admin")).encode("utf-8")
            self._send_cors_headers("text/html; charset=utf-8", 200, len(body))
            self.wfile.write(body)
            return

        if parsed.path == "/local/bootstrap":
            if not self._lan_or_sig(qs, "home_proxy_bootstrap"):
                self._send_json({"ok": False, "error": "forbidden"}, 403)
                return
            m3u_p = os.path.join(LOCAL_CACHE_DIR, "tv_all_ottplay.m3u")
            if not os.path.exists(m3u_p):
                m3u_p = os.path.join(LOCAL_CACHE_DIR, "tv_archive_ottplay.m3u")
            rp_p = os.path.join(LOCAL_CACHE_DIR, "reserve_pool.json")
            epg_p = os.path.join(LOCAL_CACHE_DIR, "epg_now.json")
            m3u_txt = ""
            reserves_obj: dict = {}
            epg_obj: dict = {}
            if os.path.exists(m3u_p):
                with open(m3u_p, "r", encoding="utf-8", errors="replace") as f:
                    m3u_txt = f.read()
            if os.path.exists(rp_p):
                try:
                    with open(rp_p, "r", encoding="utf-8") as f:
                        reserves_obj = json.load(f)
                except Exception:
                    reserves_obj = {}
            if os.path.exists(epg_p):
                try:
                    with open(epg_p, "r", encoding="utf-8") as f:
                        epg_obj = json.load(f)
                except Exception:
                    epg_obj = {}
            self._send_json({
                "ok": bool(m3u_txt),
                "version": PROXY_VERSION,
                "lanUrl": get_lan_url(),
                "m3u": m3u_txt,
                "reserves": reserves_obj,
                "epg": epg_obj,
            })
            return

        if parsed.path in ("/health", "/status"):
            with TUNNEL_LOCK:
                turl = PUBLIC_TUNNEL_URL
            info = {
                "ok": True,
                "version": PROXY_VERSION,
                "lan_url": get_lan_url(),
                "via": "home-pc",
                "uptime_sec": int(time.time() - START_TIME),
                "ffmpeg": bool(FFMPEG_BIN),
                "free_disk_gb": get_free_disk_gb(),
                "tunnel": turl if is_direct_lan_request(self) else bool(turl),
                "private_health": dict(PRIVATE_HEALTH_STATE),
                **STREAM_HUB.stats(),
            }
            self._send_json(info)
            return

        if parsed.path == "/dvr/list":
            if not self._lan_or_sig(qs, "home_proxy_dvr"):
                self._send_json({"ok": False, "error": "forbidden"}, 403)
                return
            self._send_json(DVR_MGR.list_all())
            return

        if parsed.path == "/dvr/play":
            rec_id = os.path.basename((qs.get("id") or [""])[0])
            sig = (qs.get("s") or [""])[0]
            if not rec_id.endswith(".ts") or not verify_sig(sig, "dvr:" + rec_id):
                body = b"Forbidden"
                self._send_cors_headers("text/plain", 403, len(body))
                self.wfile.write(body)
                return
            fp = os.path.realpath(os.path.join(RECORDINGS_DIR, rec_id))
            root = os.path.realpath(RECORDINGS_DIR)
            if not fp.startswith(root + os.sep) or not os.path.exists(fp):
                body = b"Not Found"
                self._send_cors_headers("text/plain", 404, len(body))
                self.wfile.write(body)
                return
            fsize = os.path.getsize(fp)
            rng = self.headers.get("Range") or ""
            start, end = 0, max(0, fsize - 1)
            status = 200
            if rng.startswith("bytes="):
                m = re.match(r"bytes=(\d*)-(\d*)", rng)
                if m:
                    if m.group(1):
                        start = min(int(m.group(1)), max(0, fsize - 1))
                    if m.group(2):
                        end = min(int(m.group(2)), max(0, fsize - 1))
                    if start > end:
                        start = 0
                    status = 206
            length = max(0, end - start + 1)
            self.send_response(status)
            self.send_header("Content-Type", "video/mp2t")
            self.send_header("Accept-Ranges", "bytes")
            if status == 206:
                self.send_header("Content-Range", f"bytes {start}-{end}/{fsize}")
            self.send_header("Content-Length", str(length))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                with open(fp, "rb") as fobj:
                    fobj.seek(start)
                    rem = length
                    while rem > 0 and not SHUTDOWN_EVENT.is_set():
                        chunk = fobj.read(min(65536, rem))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        rem -= len(chunk)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                pass
            return

        if parsed.path == "/events":
            if not self._lan_or_sig(qs, "home_proxy_events"):
                body = b"Forbidden"
                self._send_cors_headers("text/plain", 403, len(body))
                self.wfile.write(body)
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Connection", "keep-alive")
            self.end_headers()
            q = EVENT_BUS.subscribe()
            try:
                self.wfile.write(b": connected\n\n")
                self.wfile.flush()
                while not SHUTDOWN_EVENT.is_set():
                    try:
                        msg = q.get(timeout=20)
                        self.wfile.write(f"data: {msg}\n\n".encode("utf-8"))
                    except queue.Empty:
                        self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                pass
            finally:
                EVENT_BUS.unsubscribe(q)
            return

        target = (qs.get("u") or [""])[0]
        backups = [b for b in (qs.get("b") or []) if is_safe_upstream_url(b)][:5]
        all_urls = [target] + [b for b in backups if b != target]
        sig = (qs.get("s") or [""])[0]
        if not is_safe_upstream_url(target):
            body = b"Bad or forbidden URL"
            self._send_cors_headers("text/plain", 400, len(body))
            self.wfile.write(body)
            return
        sig_ok = verify_sig(sig, "|".join(all_urls)) or (len(all_urls) == 1 and verify_sig(sig, target))
        if not sig_ok:
            body = b"Forbidden"
            self._send_cors_headers("text/plain", 403, len(body))
            self.wfile.write(body)
            return

        if parsed.path == "/ping":
            t0 = time.monotonic()
            try:
                req = urllib.request.Request(target, headers={"User-Agent": ua_for(target), "Accept": "*/*"})
                with urllib.request.urlopen(req, timeout=6, context=SSL_CTX_STREAM) as r:
                    _ = r.read(1024)
                    ms = int((time.monotonic() - t0) * 1000)
                    alive = 200 <= r.status < 400
                    self._send_json({"alive": alive, "status": r.status, "ms": ms, "via": "home-pc"})
            except urllib.error.HTTPError as he:
                ms = int((time.monotonic() - t0) * 1000)
                self._send_json({"alive": False, "status": he.code, "ms": ms, "via": "home-pc"})
            except Exception:
                ms = int((time.monotonic() - t0) * 1000)
                self._send_json({"alive": False, "status": 0, "ms": ms, "via": "home-pc"})
            return

        if parsed.path == "/proxy":
            transcode_audio = (qs.get("transcode_audio") or ["0"])[0] in ("1", "true", "yes")
            use_fanout = (qs.get("fanout") or ["0"])[0] in ("1", "true", "yes")
            is_m3u8_url = target.lower().split("?", 1)[0].endswith(".m3u8") or "m3u8" in target.lower()

            # Единый Iron Relay: и fanout=1, и transcode_audio=1 идут через STREAM_HUB с мульти-зеркальным failover!
            if (use_fanout or transcode_audio) and (FFMPEG_BIN or (use_fanout and not is_m3u8_url)):
                ch, q = STREAM_HUB.subscribe(all_urls, transcode_audio=transcode_audio)
                self.send_response(200)
                self.send_header("Content-Type", ch.content_type)
                kind = "iron-relay-aac" if (FFMPEG_BIN and transcode_audio) else ("iron-relay" if FFMPEG_BIN else "mpegts-fanout")
                self.send_header("X-Stream-Kind", kind)
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Expose-Headers", "X-Stream-Kind")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Connection", "close")
                self.end_headers()
                self.close_connection = True
                try:
                    while not SHUTDOWN_EVENT.is_set():
                        chunk = q.get(timeout=28)
                        if chunk is None:
                            break
                        self.wfile.write(chunk)
                        self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError, queue.Empty):
                    pass
                finally:
                    STREAM_HUB.unsubscribe(ch, q)
                return

            try:
                req = urllib.request.Request(target, headers={"User-Agent": ua_for(target), "Accept": "*/*"})
                with urllib.request.urlopen(req, timeout=12, context=SSL_CTX_STREAM) as resp:
                    final_url = resp.geturl() or target
                    if not is_safe_upstream_url(final_url):
                        body = b"Blocked redirect"
                        self._send_cors_headers("text/plain", 403, len(body))
                        self.wfile.write(body)
                        return
                    ctype = (resp.headers.get("Content-Type") or "").lower()
                    path_low = final_url.lower().split("?", 1)[0]
                    clen_hdr = resp.headers.get("Content-Length")
                    clen_val = int(clen_hdr) if (clen_hdr and clen_hdr.isdigit()) else 0

                    is_m3u8 = "mpegurl" in ctype or "text/plain" in ctype or path_low.endswith(".m3u8")
                    first_chunk = resp.read(32768)
                    if not is_m3u8 and b"#EXTM3U" in first_chunk[:128]:
                        is_m3u8 = True

                    if is_m3u8:
                        rest = resp.read(1_000_000)
                        text = (first_chunk + rest).decode("utf-8", errors="ignore")
                        origin = get_stream_origin(self)
                        out_lines: list[str] = []
                        for raw_ln in text.splitlines():
                            ln = raw_ln.strip()
                            if not ln:
                                out_lines.append("")
                                continue
                            if ln.startswith("#"):
                                if 'URI="' in ln:
                                    def _rep(m: re.Match) -> str:
                                        abs_u = urllib.parse.urljoin(final_url, m.group(1))
                                        px = f"{origin}/proxy?u={urllib.parse.quote(abs_u, safe='')}&s={sign_url(abs_u)}"
                                        return f'URI="{px}"'
                                    out_lines.append(re.sub(r'URI="([^"]+)"', _rep, ln))
                                else:
                                    out_lines.append(ln)
                                continue
                            abs_u = urllib.parse.urljoin(final_url, ln)
                            out_lines.append(f"{origin}/proxy?u={urllib.parse.quote(abs_u, safe='')}&s={sign_url(abs_u)}")
                        data = ("\n".join(out_lines) + "\n").encode("utf-8")
                        self.send_response(200)
                        self.send_header("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8")
                        self.send_header("X-Stream-Kind", "hls")
                        self.send_header("Access-Control-Allow-Origin", "*")
                        self.send_header("Access-Control-Expose-Headers", "X-Stream-Kind")
                        self.send_header("Cache-Control", "no-store")
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                        return

                    out_ct = resp.headers.get("Content-Type") or "video/mp2t"
                    is_finite_seg = (0 < clen_val <= 12_000_000) or path_low.endswith((".ts", ".m4s", ".aac", ".mp4", ".key"))
                    if is_finite_seg:
                        data = first_chunk + resp.read(12_000_000)
                        self._send_cors_headers(out_ct, resp.status, len(data))
                        self.wfile.write(data)
                        return

                    self.send_response(200)
                    self.send_header("Content-Type", out_ct)
                    self.send_header("X-Stream-Kind", "mpegts")
                    self.send_header("Access-Control-Allow-Origin", "*")
                    self.send_header("Access-Control-Expose-Headers", "X-Stream-Kind")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Connection", "close")
                    self.end_headers()
                    self.close_connection = True
                    try:
                        if first_chunk:
                            self.wfile.write(first_chunk)
                            self.wfile.flush()
                        while not SHUTDOWN_EVENT.is_set():
                            chunk = resp.read(32768)
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                            self.wfile.flush()
                    except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                        pass
                    return
            except urllib.error.HTTPError as he:
                body = f"Upstream HTTP {he.code}".encode("utf-8")
                self._send_cors_headers("text/plain", he.code, len(body))
                self.wfile.write(body)
                return
            except Exception as e:
                body = f"Proxy error: {e}".encode("utf-8")
                self._send_cors_headers("text/plain", 502, len(body))
                self.wfile.write(body)
                return

        body = f"Akivra Home Proxy v{PROXY_VERSION} OK".encode("utf-8")
        self._send_cors_headers("text/plain", 200, len(body))
        self.wfile.write(body)


def register_tunnel_with_worker(tunnel_url: str) -> None:
    if not TG_BOT_TOKEN:
        print("[WARN] Нет TG_BOT_TOKEN — невозможно зарегистрировать туннель в воркере!")
        return
    auth = sign_url("home_proxy_register")
    payload = json.dumps({"url": tunnel_url, "lanUrl": get_lan_url(), "auth": auth}).encode("utf-8")
    req = urllib.request.Request(
        f"{WORKER_URL}/api/home-proxy",
        data=payload,
        headers={"Content-Type": "application/json", "User-Agent": f"Akivra-Home-Proxy/{PROXY_VERSION}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15, context=SSL_CTX_STRICT) as r:
            print(f"[OK] Туннель зарегистрирован в воркере ({r.status}): {tunnel_url} (LAN: {get_lan_url()})")
    except Exception as e:
        print(f"[WARN] Не удалось зарегистрировать туннель в воркере: {e}")


def sync_tunnel_to_github(tunnel_url: str) -> None:
    """Сохраняет адрес туннеля и LAN URL в GitHub (.home_proxy_state.json)."""
    if not GH_PAT or not tunnel_url:
        return
    api_url = f"https://api.github.com/repos/{GH_REPO}/contents/.home_proxy_state.json"
    headers = {
        "Authorization": f"Bearer {GH_PAT}",
        "Accept": "application/vnd.github+json",
        "User-Agent": f"AkivraHomeProxy/{PROXY_VERSION}",
        "Content-Type": "application/json",
    }
    sha = None
    lan_u = get_lan_url()
    try:
        req = urllib.request.Request(api_url, headers=headers)
        with urllib.request.urlopen(req, timeout=10, context=SSL_CTX_STRICT) as r:
            cur = json.loads(r.read().decode("utf-8"))
            sha = cur.get("sha")
            old_raw = base64.b64decode(cur.get("content", "")).decode("utf-8", errors="ignore")
            try:
                old_obj = json.loads(old_raw)
                if (
                    old_obj.get("url") == tunnel_url
                    and old_obj.get("lanUrl", "") == lan_u
                    and (int(time.time() * 1000) - int(old_obj.get("ts", 0))) < 30 * 60 * 1000
                ):
                    return
            except Exception:
                pass
    except urllib.error.HTTPError as he:
        if he.code != 404:
            print(f"[WARN] GitHub sync read HTTP {he.code}")
            return
    except Exception as e:
        print(f"[WARN] GitHub sync read error: {e}")
        return

    payload_obj = {"url": tunnel_url, "lanUrl": lan_u, "ts": int(time.time() * 1000)}
    content_b64 = base64.b64encode(json.dumps(payload_obj, ensure_ascii=False).encode("utf-8")).decode("ascii")
    body = {"message": "auto: update home proxy tunnel [skip ci]", "content": content_b64}
    if sha:
        body["sha"] = sha
    try:
        req = urllib.request.Request(api_url, data=json.dumps(body).encode("utf-8"), headers=headers, method="PUT")
        with urllib.request.urlopen(req, timeout=12, context=SSL_CTX_STRICT) as r:
            print(f"[OK] Адрес туннеля синхронизирован через GitHub ({r.status}): {tunnel_url}")
    except Exception as e:
        print(f"[WARN] Не удалось записать туннель в GitHub: {e}")


def heartbeat_loop() -> None:
    while not SHUTDOWN_EVENT.is_set():
        SHUTDOWN_EVENT.wait(600)
        if SHUTDOWN_EVENT.is_set():
            break
        with TUNNEL_LOCK:
            u = PUBLIC_TUNNEL_URL
        if u:
            register_tunnel_with_worker(u)


def ensure_ssh_key() -> str:
    ssh_dir = os.path.join(os.path.expanduser("~"), ".ssh")
    key_path = os.path.join(ssh_dir, "akivra_ed25519")
    if os.path.exists(key_path):
        return key_path
    keygen = shutil.which("ssh-keygen")
    if not keygen:
        return ""
    try:
        os.makedirs(ssh_dir, exist_ok=True)
        subprocess.run(
            [keygen, "-t", "ed25519", "-N", "", "-f", key_path, "-q"],
            check=False,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=CREATE_NO_WINDOW,
        )
        return key_path if os.path.exists(key_path) else ""
    except Exception:
        return ""


def notify_tunnel_url(found_url: str) -> None:
    global PUBLIC_TUNNEL_URL
    with TUNNEL_LOCK:
        changed = found_url != PUBLIC_TUNNEL_URL
        PUBLIC_TUNNEL_URL = found_url
    if not changed:
        return
    print(f"\n[Tunnel] ГОТОВО! Активный HTTPS-адрес: {found_url}")
    print(f"[Tunnel] Локальный LAN-адрес для ТВ: {get_lan_url()}")
    print(f"[>>>] Если бот не обновился сам: /sethome {found_url}\n")
    threading.Thread(target=sync_tunnel_to_github, args=(found_url,), daemon=True).start()
    threading.Thread(target=register_tunnel_with_worker, args=(found_url,), daemon=True).start()


def run_tuna_tunnel() -> None:
    global LAST_TUNNEL_ERROR, ACTIVE_TUNNEL_PROC
    tuna_bin = shutil.which("tuna")
    if not tuna_bin:
        LAST_TUNNEL_ERROR = "tuna не найден (winget install yruslan.tuna)"
        print("[ERR] " + LAST_TUNNEL_ERROR)
        return
    ansi_re = re.compile(r"\x1b\[[0-9;]*[a-zA-Z]")
    url_re = re.compile(r"https://[a-z0-9.-]+\.(?:2na\.am|ru\.tuna\.am|tuna\.am)", re.IGNORECASE)
    fail_streak = 0
    while not SHUTDOWN_EVENT.is_set():
        print(f"[Tunnel:Tuna] Запускаем российский туннель Tuna -> http://127.0.0.1:{PORT} ...")
        proc = subprocess.Popen(
            [tuna_bin, "http", str(PORT)],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="ignore",
            creationflags=CREATE_NO_WINDOW,
        )
        ACTIVE_TUNNEL_PROC = proc
        found_this_run = False
        err_lines: list[str] = []
        assert proc.stdout is not None
        for line in proc.stdout:
            clean_ln = ansi_re.sub("", line).strip()
            if not clean_ln:
                continue
            m = url_re.search(clean_ln)
            if m:
                found_this_run = True
                fail_streak = 0
                with TUNNEL_LOCK:
                    LAST_TUNNEL_ERROR = ""
                notify_tunnel_url(m.group(0).rstrip("/"))
            elif any(w in clean_ln.lower() for w in ("err", "fail", "token", "auth", "denied", "limit", "warn")):
                err_lines.append(clean_ln[:180])
        rc = proc.wait()
        if SHUTDOWN_EVENT.is_set():
            break
        if not found_this_run:
            fail_streak += 1
            reason = err_lines[-1] if err_lines else f"код выхода {rc} (проверьте: tuna config save-token <TOKEN>)"
            with TUNNEL_LOCK:
                LAST_TUNNEL_ERROR = reason
            print(f"[Tunnel:Tuna] Ошибка: {reason}")
            if fail_streak == 3:
                send_tg_proxy_alert(f"⚠️ Tuna на мини-ПК не подключается: {reason}\nДомашний ТВ продолжает работать по LAN: {get_lan_url()}")
        backoff = min(30, 5 * max(1, fail_streak))
        print(f"[Tunnel:Tuna] Переподключение через {backoff} сек... (LAN активен: {get_lan_url()})")
        SHUTDOWN_EVENT.wait(backoff)


def run_pinggy_tunnel() -> None:
    global ACTIVE_TUNNEL_PROC
    ssh_bin = shutil.which("ssh")
    if not ssh_bin:
        print("[ERR] ssh не найден в системе!")
        return
    key_path = ensure_ssh_key()
    url_re = re.compile(r"https://[a-z0-9.-]+\.(?:pinggy-free\.link|free\.pinggy\.link|free\.pinggy\.net)", re.IGNORECASE)
    while not SHUTDOWN_EVENT.is_set():
        print(f"[Tunnel:Pinggy] Запускаем SSH-туннель (порт 443) -> http://127.0.0.1:{PORT} ...")
        cmd = [
            ssh_bin, "-p", "443", "-T",
            "-o", "StrictHostKeyChecking=no",
            "-o", "UserKnownHostsFile=NUL" if os.name == "nt" else "/dev/null",
            "-o", "ServerAliveInterval=30",
            "-o", "ServerAliveCountMax=3",
            "-o", "ExitOnForwardFailure=yes",
            "-o", "BatchMode=yes",
        ]
        if key_path:
            cmd += ["-i", key_path]
        cmd += ["-R", f"0:127.0.0.1:{PORT}", "free@a.pinggy.io"]
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="ignore",
            creationflags=CREATE_NO_WINDOW,
        )
        ACTIVE_TUNNEL_PROC = proc
        assert proc.stdout is not None
        for line in proc.stdout:
            m = url_re.search(line)
            if m:
                notify_tunnel_url(m.group(0).rstrip("/"))
        proc.wait()
        if SHUTDOWN_EVENT.is_set():
            break
        print("[Tunnel:Pinggy] Перезапуск через 5 сек...")
        SHUTDOWN_EVENT.wait(5)


def run_cloudflared_tunnel() -> None:
    global ACTIVE_TUNNEL_PROC
    cf_bin = shutil.which("cloudflared")
    if not cf_bin:
        print("[ERR] cloudflared не найден!")
        return
    url_re = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com", re.IGNORECASE)
    while not SHUTDOWN_EVENT.is_set():
        print(f"[Tunnel:Cloudflare] Запускаем cloudflared (HTTP/2) -> http://127.0.0.1:{PORT} ...")
        proc = subprocess.Popen(
            [cf_bin, "tunnel", "--protocol", "http2", "--url", f"http://127.0.0.1:{PORT}", "--no-autoupdate"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="ignore",
            creationflags=CREATE_NO_WINDOW,
        )
        ACTIVE_TUNNEL_PROC = proc
        assert proc.stdout is not None
        for line in proc.stdout:
            m = url_re.search(line)
            if m:
                notify_tunnel_url(m.group(0).rstrip("/"))
        proc.wait()
        if SHUTDOWN_EVENT.is_set():
            break
        print("[Tunnel:Cloudflare] Перезапуск через 5 сек...")
        SHUTDOWN_EVENT.wait(5)


def detect_tunnel_mode() -> str:
    mode = os.environ.get("TUNNEL_MODE", "auto").strip().lower()
    for i, a in enumerate(sys.argv[1:]):
        if a == "--mode" and i + 2 < len(sys.argv):
            mode = sys.argv[i + 2].strip().lower()
        elif a.startswith("--mode="):
            mode = a.split("=", 1)[1].strip().lower()
    if mode != "auto":
        return mode
    if shutil.which("tuna"):
        return "tuna"
    if shutil.which("ssh"):
        return "pinggy"
    if shutil.which("cloudflared"):
        return "cloudflared"
    return "local"


class AkivraHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main() -> None:
    if not TG_BOT_TOKEN:
        print("Укажите переменную окружения TG_BOT_TOKEN перед запуском!")
        sys.exit(1)

    mode = detect_tunnel_mode()
    server = AkivraHTTPServer((BIND_HOST, PORT), StreamProxyHandler)

    def _on_sig(signum, frame):
        print(f"\n[Shutdown] Получен сигнал {signum}, останавливаем Home Proxy...")
        cleanup_all_children()
        threading.Thread(target=server.shutdown, daemon=True).start()

    for sig in (signal.SIGINT, getattr(signal, "SIGTERM", None)):
        if sig is not None:
            try:
                signal.signal(sig, _on_sig)
            except Exception:
                pass

    lan_u = get_lan_url() or f"http://127.0.0.1:{PORT}"
    print(f"=== Akivra-IPTV Home Proxy v{PROXY_VERSION} MAX (Самара) запущен на http://{BIND_HOST}:{PORT} [режим: {mode}] ===")
    print(f"[Dashboard] Статус в домашней сети (телефон/ПК): {lan_u}/dashboard")
    print(f"[Local-First] Оффлайн-кэш для ТВ: {lan_u}/local/bootstrap")

    threading.Thread(target=heartbeat_loop, daemon=True).start()
    threading.Thread(target=watchdog_and_cache_loop, daemon=True).start()
    threading.Thread(target=private_health_loop, daemon=True).start()

    if mode == "tuna":
        threading.Thread(target=run_tuna_tunnel, daemon=True).start()
    elif mode == "pinggy":
        threading.Thread(target=run_pinggy_tunnel, daemon=True).start()
    elif mode == "cloudflared":
        threading.Thread(target=run_cloudflared_tunnel, daemon=True).start()
    else:
        print("[Tunnel] Локальный режим (без встроенного туннеля).")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        cleanup_all_children()
        server.server_close()


if __name__ == "__main__":
    main()
