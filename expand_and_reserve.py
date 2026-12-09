#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
expand_and_reserve.py — Автоклассификация новых каналов по категориям,
LLM-редактор категорий (GitHub Models), добавление в tv_archive_ottplay.m3u /
tv_live_only_ottplay.m3u без дублей и ведение постоянного резервного пула
зеркал (reserve_pool.json).

Особенности:
  - Однопроходная загрузка источников (не N * M запросов).
  - Категории хранятся в categories.json — можно редактировать вручную или через LLM.
  - LLM-редактор (бесплатный GitHub Models, gpt-4o-mini через GITHUB_TOKEN):
      * сортирует каналы из «Другие русские» по подходящим категориям;
      * дописывает новые ключевые слова в categories.json для мгновенной сортировки в будущем;
      * создаёт новые категории (только если накопилось >= 5 подходящих каналов и всего <= 25 групп);
      * удаляет пустые/лишние категории, не трогая защищённые (PINNED_CATEGORIES).
  - Проверяет потоки на совместимость с Samsung Tizen (отбрасывает AV1/VP9/HEVC
    и зашифрованные #EXT-X-KEY), проверяет реальные видео-байты и качество.
  - Хранит до 6 проверенных запасных зеркал на каждый канал в reserve_pool.json.
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

# ============================================================
# ФАЙЛЫ И ЛИМИТЫ
# ============================================================
LINKS_FILE = Path("links.txt")
ARCHIVE_PLAYLIST = Path("tv_archive_ottplay.m3u")
LIVE_PLAYLIST = Path("tv_live_only_ottplay.m3u")
COMBINED_PLAYLIST = Path("tv_all_ottplay.m3u")
RESERVE_POOL_FILE = Path("reserve_pool.json")
CATEGORIES_FILE = Path("categories.json")
TV_STRIKES_FILE = Path(".tv_strikes.json")
TV_VERIFIED_FILE = Path(".tv_verified_at.json")
URL_STABILITY_FILE = Path(".url_stability.json")
FAVORITES_TV_FILE = Path(".favorites_tv.json")
SOURCE_STATS_FILE = Path(".source_stats.json")
BLOCKED_CHANNELS_FILE = Path(".blocked_channels.txt")
LOCAL_SOURCES_DIR = Path("local_sources")

MAX_MIRRORS_PER_CHANNEL = 6
MAX_SOURCES_TO_SCAN = 120
MAX_NEW_CHANNELS_PER_RUN = 40
CHECK_WORKERS = 60
DOWNLOAD_WORKERS = 25
STREAM_TIMEOUT = 4.0
SOURCE_TIMEOUT = 10.0

# LLM-редактор категорий (Google AI Studio / Gemini API по умолчанию; можно переопределить через env)
LLM_API_KEY = os.environ.get("LLM_API_KEY", "").strip()
LLM_BASE_URL = os.environ.get(
    "LLM_BASE_URL",
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
).strip()
LLM_MODEL = os.environ.get("LLM_MODEL", "gemini-3.5-flash-lite").strip()

MAX_TOTAL_CATEGORIES = 25
MIN_CHANNELS_FOR_NEW_CAT = 5
LLM_BATCH_SIZE = 40
LLM_MAX_CHANNELS_PER_RUN = 120

# Защищённые категории: LLM не имеет права их удалять или переименовывать
PINNED_CATEGORIES = {
    "Самара",
    "Федеральные",
    "4K / UHD",
    "Новости",
    "Кино и сериалы",
    "Спорт",
    "Детские и мультфильмы",
    "18+",
    "Другие русские",
}

USER_AGENT = "Mozilla/5.0 (SmartHub; SMART-TV; U; Linux/SmartTV) AppleWebKit/537.36"
WINK_USER_AGENT = "WINK"


def ua_for_url(url: str) -> str:
    return WINK_USER_AGENT if "ngenix.net" in url.lower() else USER_AGENT


def is_shared_token_url(url: str) -> bool:
    """Определяет чужие токенные ссылки (/iptv/ТОКЕН/, /~, token=), которые могут банить при переключении каналов."""
    ul = url.lower()
    if "ngenix.net" in ul:
        return False
    return bool(re.search(r"/(?:iptv|s)/[a-z0-9]{10,}/|/~[a-z0-9]{8,}/|[?&](?:token|key|auth)=", ul))


def has_expiring_token(url: str) -> bool:
    """Распознаёт ссылки с временными/протухающими токенами (живут 15-60 мин и часто вызывают бан архива)."""
    ul = (url or "").lower()
    if not ul or "ngenix.net" in ul:
        return False
    if is_shared_token_url(ul):
        return True
    return bool(
        re.search(
            r"[?&](?:exp|expires|wmsauthsign|md5|sig|signature|hash|hdnea|e|t|s)=",
            ul,
        )
    )


def url_host(url: str) -> str:
    """Возвращает нормализованный домен/хост (без порта) для проверки разнесения резерва по разным серверам."""
    try:
        h = (urllib.parse.urlparse(url).hostname or "").lower().strip()
        return h
    except Exception:
        return ""


def extract_token_key(url: str) -> tuple[str, str]:
    """Выделяет связку (домен, токен) для мгновенной блокировки протухших подписок на лету."""
    u = urllib.parse.urlparse(url)
    host = u.netloc.lower()
    path = u.path
    for pat in (
        r"/iptv/([^/]+)/",
        r"/s/([^/]+)/",
        r"/~([^/]+)/",
        r"/stream/([^/]+)/",
        r"/play/\d+/([^/]+)/",
        r"/play/([A-Za-z0-9_-]{8,})/",
        r"/key/([^/]+)/",
        r"^/([A-Za-z0-9_-]{10,})/\d+/",
    ):
        m = re.search(pat, path, re.IGNORECASE)
        if m:
            return (host, m.group(1))
    qs = urllib.parse.parse_qs(u.query)
    for k in ("token", "key", "auth", "wmsAuthSign"):
        if k in qs and qs[k]:
            return (host, qs[k][0][:32])
    return (host, "")


class TokenCircuitBreaker:
    """Автоблокировка протухших токенов/серверов на лету (после 3 заглушек или 10 отказов подряд)."""
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._hard_fails: dict[tuple[str, str], int] = {}
        self._net_fails: dict[tuple[str, str], int] = {}
        self._ok: dict[tuple[str, str], int] = {}
        self.tripped: dict[tuple[str, str], str] = {}

    def is_tripped(self, url: str) -> str:
        tk = extract_token_key(url)
        if not tk[0]:
            return ""
        with self._lock:
            return self.tripped.get(tk, "")

    def record_ok(self, url: str) -> None:
        tk = extract_token_key(url)
        if not tk[0]:
            return
        with self._lock:
            self._ok[tk] = self._ok.get(tk, 0) + 1
            self._net_fails[tk] = 0

    def record_fail(self, url: str, hard_fail: bool, reason: str = "") -> None:
        tk = extract_token_key(url)
        if not tk[0] or "ngenix.net" in tk[0]:
            return
        with self._lock:
            if tk in self.tripped:
                return
            if hard_fail and tk[1]:
                # Для конкретного токена: 3 заглушки/подписки истекли = весь токен протух
                self._hard_fails[tk] = self._hard_fails.get(tk, 0) + 1
                if self._hard_fails[tk] >= 3:
                    self.tripped[tk] = f"протухший токен ({tk[0]}: {reason})"
            elif not hard_fail:
                self._net_fails[tk] = self._net_fails.get(tk, 0) + 1
                limit = 8 if tk[1] else 15
                if self._ok.get(tk, 0) == 0 and self._net_fails[tk] >= limit:
                    self.tripped[tk] = f"мёртвый сервер/токен ({tk[0]})"


CIRCUIT_BREAKER = TokenCircuitBreaker()
BAD_CODECS = ("av01", "vp09", "vp9", "hev1", "hvc1")

# Строгая 2-я ступень проверки перед добавлением в основной плейлист (Samsung Tizen / OTT-Play FOSS)
TV_ALLOWED_VIDEO_CODECS = {"h264", "mpeg2video"}
TV_BLOCKED_AUDIO_CODECS = {"opus", "vorbis", "dts", "flac"}
TV_MIN_HEIGHT = 240
TV_MAX_SAFE_BITRATE_KBPS = 25000
TV_PROBE_TIMEOUT = 7
TV_MOTION_TIMEOUT = 12
TV_VERIFY_WORKERS = int(os.environ.get("TV_VERIFY_WORKERS", "12"))
DEFAULT_AUDIT_EXISTING = 1200
NETWORK_STRIKE_LIMIT = 2
MAX_UPGRADES_PER_RUN = 20
TV_MAX_HTTP_LATENCY_MS = 3000
EVAL_MAX_LATENCY_MS = 3200
TV_SAFE_PIX_FMTS = {"yuv420p", "yuvj420p", "nv12"}

# Слова-маркеры заглушек ("Subscription expired", AntiFriz, бан, техработы и т.д.)
STUB_URL_KEYWORDS = (
    "expired", "antifriz", "af-stream", "af-play", "cinerama.uz",
    "stub", "zaglushka", "blocked", "denied", "no_access",
    "nosub", "no_sub", "subscribe", "subscription", "payment", "banned", "ban.",
    "offline", "placeholder", "maintenance", "error.m3u", "error.ts",
    "error.mp4", "plug.ts", "dummy", "limit_exceeded",
    "invalid_key", "wrong_key", "bad_key", "no_key", "key_error", "error_key",
    "auth_error", "auth_fail", "access_denied", "ottclub.tv/error", "403.ts", "404.ts",
)

# Фильтр VOD-фильмов/мультиков, чтобы они не замусоривали live-плейлисты и reserve_pool.json
VOD_URL_MARKERS = (
    "/hls-vod/", "/vod/", "/film/", "/movie/", "/movies/", "/serial/",
    "ashdi.vip", "anwap.be", "mvzd.ru/content/", "tizam.cc", "kinoleha.net",
    "tom-dzherri.net", "video.drive-movie.com", "dmi3y-tv.online/hls/film/",
    "marionetka.com/player/",
)
VOD_FILE_EXTS = (".mp4", ".mkv", ".avi", ".mov", ".webm")
RESERVE_TTL_DAYS = 21
MAX_PROMOTE_PER_RUN = 25

# Стоп-слова, которые LLM не имеет права добавлять в categories.json
LLM_KEYWORD_STOPWORDS = {
    "red", "star", "zone", "drama", "eco", "zoom", "enter", "live", "plus",
    "new", "top", "best", "pro", "max", "hit", "tv", "hd", "fhd", "uhd",
    "4k", "rus", "ru", "ua", "kz", "by", "channel", "канал", "новый",
}

# Базовые правила категорий (при первом запуске сохраняются в categories.json)
DEFAULT_CATEGORIES: dict[str, list[str]] = {
    "Самара": [
        "самара", "самарск", "губерния", "скат", "гис", "тольятти", "лада-медиа", "лада медиа",
    ],
    "4K / UHD": [
        "4k", "uhd", "ultra hd", "2160p",
    ],
    "Федеральные": [
        "первый канал", "россия 1", "россия-1", "россия 1 ", "нтв", "пятый канал",
        "россия к", "культура", "отр", "тв центр", "твц", "рен тв", "рен-тв",
        "стс", "тнт", "домашний", "тв-3", "тв3", "пятница", "звезда", "мир",
        "муз-тв", "спас", "матч тв", "россия 24", "карусель", "че!",
    ],
    "Новости": [
        "новост", "россия 24", "россия24", "известия", "рбк", "москва 24",
        "euronews", "евроньюс", "rt ", "мир 24", "360 новости", "соловьев",
    ],
    "Кино и сериалы": [
        "кино", "фильм", "сериал", "cinema", "movie", "боевик", "драма",
        "детектив", "ужас", "фантастик", "комеди", "голливуд", "hollywood",
        "кинопремьера", "киносемья", "кинохит", "киносвидание", "киномикс",
        "наше новое кино", "родное кино", "мужское кино", "дом кино", "мосфильм",
        "viju", "tv1000", "amc", "amedia", "start", "kion", "окко", "иви",
    ],
    "Кинозалы и марафоны": [
        "кинозал", "марафон", "bcu", "yosso", "mm ", "kinozal", "top kino",
    ],
    "Фильмы (VOD)": [
        "vod фильм", "фильм:",
    ],
    "Сериалы (VOD)": [
        "vod сериал", "сериал:",
    ],
    "Спорт": [
        "спорт", "матч", "футбол", "хоккей", "кхл", "khl", "eurosport",
        "setanta", "бокс", "mma", "ufc", "боец", "арена", "игра", "премьер",
        "страна спорт", "бильярд", "теннис", "авто плюс", "драйв", "моторспорт",
    ],
    "Познавательные и природа": [
        "познават", "наука", "история", "discovery", "national geographic",
        "nat geo", "живая планета", "моя планета", "природа", "animal planet",
        "viasat explore", "viasat history", "viasat nature", "охота и рыбалка",
        "диалоги о рыбалке", "дикий", "загородный", "усадьба", "еда", "кухня",
        "здоровье", "доктор", "психология", "оружие", "техно", "нано", "космос",
    ],
    "Детские и мультфильмы": [
        "детск", "мульт", "карусель", "дисней", "disney", "nickelodeon",
        "nick jr", "ti-ji", "tiji", "gulli", "cartoon", "солнце", "о!",
        "рыжий", "малыш", "уникум", "супергерои", "союзмультфильм", "в гостях у сказки",
    ],
    "Развлекательные и юмор": [
        "развлеч", "юмор", "квн", "анекдот", "2x2", "2х2", "стендап",
        "тнт4", "стс love", "суббота", "ю ", "ю-тв", "сарафан", "камеди", "comedy",
    ],
    "Музыка": [
        "музык", "music", "mtv", "бридж", "bridge", "шансон", "ru.tv", "ру.тв",
        "муз-тв", "тнт music", "жара", "europa plus", "европа плюс", "1hd",
        "mezz", "mezzo", "vh1", "retro", "хит", "hits", "lale", "ля-минор",
    ],
    "Региональные РФ": [
        "урал", "сибир", "кузбасс", "воронеж", "тула", "перм", "калининград",
        "ставропол", "кубань", "татарстан", "тнв", "бст", "башкортостан",
        "санкт-петербург", "лентв", "москва доверие", "отв", "екатеринбург",
        "новосибирск", "нижний новгород", "ростов", "дон 24", "крым 24", "казань",
    ],
    "СНГ (Беларусь, Казахстан, Украина и др.)": [
        "беларус", "онт", "ств", "казах", "хабар", "qazaqstan", "ктк",
        "украин", "интер", "1+1", "узбек", "армян", "грузи", "молдов", "азербайдж",
    ],
    "Религиозные": [
        "православ", "союз", "спас", "царьград", "вера", "надежда", "tbn", "тбн",
    ],
    "Веб-камеры": [
        "webcam", "веб-кам", "вебкам", "камера ", "cam ",
    ],
    "18+": [
        "18+", "adult", "xxx", "erotic", "эротик", "brazzers", "playboy",
        "hustler", "penthouse", "redlight", "blue hustler", "ню арт", "ночной",
    ],
    "Другие русские": [],
}


@dataclass
class ChannelEntry:
    name: str
    extinf: str
    url: str
    group: str
    has_archive: bool
    extra_lines: list[str]


# ============================================================
# КАТЕГОРИИ И НОРМАЛИЗАЦИЯ ИМЁН
# ============================================================
def load_categories() -> dict[str, list[str]]:
    if CATEGORIES_FILE.exists():
        try:
            data = json.loads(CATEGORIES_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data:
                # Гарантируем наличие «Другие русские» в самом конце
                data.setdefault("Другие русские", [])
                return data
        except Exception:
            pass
    save_categories(DEFAULT_CATEGORIES)
    return {k: list(v) for k, v in DEFAULT_CATEGORIES.items()}


def save_categories(categories: dict[str, list[str]]) -> None:
    # «Другие русские» всегда в конце списка категорий
    ordered = {k: v for k, v in categories.items() if k != "Другие русские"}
    ordered["Другие русские"] = categories.get("Другие русские", [])
    CATEGORIES_FILE.write_text(
        json.dumps(ordered, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def _kw_matches(kw: str, name_lower: str) -> bool:
    kwl = kw.lower().strip()
    if not kwl:
        return False
    # Для коротких ключей (<= 4 символов) проверяем границы слова, чтобы "мир" не ловил "владимир", а "еда" — "победа"
    if len(kwl) <= 4 and re.fullmatch(r"[a-zа-яёіїєґў0-9+-]+", kwl):
        return bool(re.search(rf"(?<![a-zа-яёіїєґў0-9]){re.escape(kwl)}(?![a-zа-яёіїєґў0-9])", name_lower))
    return kwl in name_lower


def classify_channel(name: str, categories: dict[str, list[str]]) -> str:
    nl = f" {name.lower()} "
    # 18+ всегда проверяется первым, чтобы взрослые каналы никогда не смешивались с обычными
    adult_kws = categories.get("18+") or DEFAULT_CATEGORIES.get("18+", [])
    for kw in adult_kws:
        if _kw_matches(kw, nl):
            return "18+"
    for cat_name, keywords in categories.items():
        if cat_name == "Другие русские" or not keywords:
            continue
        for kw in keywords:
            if _kw_matches(kw, nl):
                return cat_name
    return "Другие русские"


_CYR_TRANSLATE = str.maketrans({"ё": "е", "і": "и", "ї": "и", "є": "е", "ґ": "г", "ў": "у"})


EPG_HEADER = '#EXTM3U url-tvg="http://epg.one/epg2.xml.gz" tvg-shift=0'

CANON_ALIASES = {
    "1": "первыйканал",
    "первый": "первыйканал",
    "5": "пятыйканал",
    "пятый": "пятыйканал",
    "твц": "твцентр",
    "россиякультура": "россияк",
    "культура": "россияк",
    "3": "тв3",
    "стслав": "стсlove",
    "матч": "матчтв",
    "рен": "рентв",
}


def canon_key(name: str) -> str:
    nl = name.lower().translate(_CYR_TRANSLATE)
    has_plus1 = bool(re.search(r"(?<!\d)\+1\b", nl))
    s = re.sub(r"(?<!\d)\+1\b", " ", nl)
    s = re.sub(r"\[[^\]]*\]|\([^)]*\)", " ", s)
    s = re.sub(r"\b(hd|fhd|uhd|4k|sd|hq|ru|rus|tv|тв|канал|orig|original|50|60|fps|hevc|h265)\b", " ", s)
    s = re.sub(r"[^a-zа-я0-9]+", "", s).strip()
    s = CANON_ALIASES.get(s, s)
    return f"{s}_p1" if (s and has_plus1) else s


def clean_channel_name(name: str) -> str:
    """Убирает технический мусор из названия канала для красивого вида и точного подбора EPG/логотипов."""
    s = (name or "").strip()
    s = re.sub(r"^(?:\[|\(|\|)?\s*(?:RU|RUS|РФ)\s*(?:\]|\)|\||:|-)\s*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\s*[\(\[]\s*(?:1080p|720p|576p|480p|360p|50fps|60fps|25fps|h\.?264|hevc|orig|original)\s*[\)\]]", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\s+\|\s*(?:RU|RUS)\b", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\s{2,}", " ", s).strip(" -|")
    return s or name.strip()


def is_vod_url(url: str) -> bool:
    ul = url.lower().split("?", 1)[0]
    if ul.endswith(VOD_FILE_EXTS):
        return True
    full_ul = url.lower()
    return any(m in full_ul for m in VOD_URL_MARKERS)


def is_vod_entry(name: str, group: str, url: str) -> bool:
    if is_vod_url(url):
        return True
    gl = (group or "").lower()
    if any(m in gl for m in ("vod", "фильмы (vod)", "сериалы (vod)", "видеотека")):
        return True
    nl = (name or "").lower().strip()
    if nl.startswith(("фильм:", "сериал:", "vod ")):
        return True
    if re.search(r"\b(\d+\s*сезон|\d+\s*серия|серия\s*\d+)\b", nl):
        return True
    if re.search(r"[\[\(][^\]\)]*/(?:19\d\d|20[0-2]\d)[\]\)]", nl):
        return True
    return False


# Фильтр региона (Самара / МСК+1): оставляем основные (МСК/+0), самарские и +1; убираем +2..+12 и чужие регионы РФ
SAMARA_KEEP_KW = (
    "самара", "самарск", "тольятти", "сызрань", "губерния", "скат",
    "гис", "лада-медиа", "лада медиа", "новокуйбышевск", "жигулевск", "жигулёвск",
)
WRONG_TZ_RE = re.compile(
    r"(?:(?<!\d)\s*[\(\[]?(?:мск|msk|utc|gmt)?\s*\+(?:[2-9]|1[0-2])[\)\]]?(?=\s|$|\()|"
    r"\s*[\(\[]\s*(?:владивосток|хабаровск|магадан|камчатка|сахалин|якутск|иркутск|"
    r"красноярск|томск|новосибирск|омск|барнаул|кемерово|уфа|екатеринбург|пермь|"
    r"челябинск|тюмень|сургут|нижневартовск|калининград|урал|сибирь|дальний восток)\s*[\)\]])",
    re.IGNORECASE,
)
OTHER_RF_REGION_KW = (
    "белогорь", "белгород", "волгоград", "кавказ", "ставропол", "кубан", "дон 24",
    "крым 24", "татарстан", "тнв", "башкортостан", "бст", "лентв", "санкт-петербург",
    "москва доверие", "екатеринбург", "новосибирск", "нижний новгород", "ростов",
    "казань", "омск", "томск", "красноярск", "иркутск", "хабаровск", "владивосток",
    "кузбасс", "воронеж", "тула", "тульск", "пермь", "пермск", "калининград",
    "сургут", "кызыл", "новокузнецк", "архыз", "калмык", "сочи", "приморь",
    "забайкал", "рязан", "свердлов", "челябинск", "тюмен", "югра", "ямал",
    "камчатк", "сахалин", "магадан", "якут", "бурят", "алтай", "барнаул",
    "кемеров", "липецк", "курск", "брянск", "смоленск", "калуг", "тверь", "тверск",
    "ярослав", "костром", "иваново", "пенз", "саратов", "ульяновск", "оренбург",
    "астрахан", "чечн", "дагестан", "осети", "ингуш", "карел", "мурманск",
    "архангельск", "вологд", "псков", "новгород", "подмосков", "удмурт", "ижевск",
    "чуваш", "чебоксар", "марий", "мордов", "киров", "коми", "сыктывкар", "курган",
    "хакас", "абакан", "благовещенск", "биробиджан", "элист", "великие луки",
    "тосно", "нижневартовск", "гтрк ", "отв ", "ткр ", "ртк ", "нтк ", "атв ",
)


UNWANTED_TAG_RE = re.compile(
    r"[\(\[]\s*(?:not\s*24/7|geo-?blocked|offline|test)\s*[\)\]]",
    re.IGNORECASE,
)
WEBCAM_FILTER_KW = (
    "webcam", "веб-кам", "вебкам", "камера ", "cam ", "перекресток", "перекрёсток",
    "вечный огонь", "вид на ", "набережная", "площадь ", "аэропорт ",
)


def is_wrong_region_or_tz(name: str, group: str = "") -> bool:
    nl = f" {(name or '').lower()} "
    gl = (group or "").strip()
    if UNWANTED_TAG_RE.search(name or ""):
        return True
    if gl == "Веб-камеры" or any(k in nl for k in WEBCAM_FILTER_KW):
        return True
    if any(k in nl for k in SAMARA_KEEP_KW):
        return False
    if WRONG_TZ_RE.search(name or ""):
        return True
    if gl == "Региональные РФ":
        return True
    if any(k in nl for k in OTHER_RF_REGION_KW):
        return True
    return False


NON_RU_CYRILLIC_RE = re.compile(r"[ІіЇїЄєҐґЎўӘәҒғҚқҢңӨөҰұҮүҺһҖҗҲҳҶҷ]")

FOREIGN_TAG_RE = re.compile(
    r"(?:^|[\s(\[|:_-])(?:"
    r"ua|ukr|ukraine|by|belarus|kz|qazaq|uz|uzb|az|azer|am|armen|ge|georg|md|moldov|"
    r"lv|lt|ee|pl|de|fr|it|es|tr|ar|lu|luxembourg|lëtzebuerg|letzebuerg|"
    r"nl|be|ch|at|cz|sk|ro|bg|rs|hr|gr|pt|se|no|fi|dk|il|in|cn|jp|kr|ir|ae|kg|tj|tm|"
    r"uk|us|en|eng|deu|fra|pol|tur|ara"
    r")(?:$|[\s)\]|:_-])",
    re.IGNORECASE,
)

FOREIGN_GROUP_OR_NAME_KW = (
    "украин", "україн", "укр ", "беларус", "белорус", "казахстан", "казах", "qazaq",
    "узбекистан", "узбек", "азербайджан", "армени", "грузи", "молдов", "молдав",
    "прибалтик", "балтия", "литва", "латвия", "эстония", "польш", "герман",
    "франц", "итали", "испан", "турци", "турецк", "израил", "люксембург",
    "зарубеж", "иностран", "международн", "foreign", "international",
    "ukraine", "belarus", "kazakh", "uzbek", "azerbaijan", "armenia", "georgia",
    "moldova", "latvia", "lithuania", "estonia", "poland", "germany", "france",
    "turkey", "israel", "luxembourg", "letzebuerg", "lëtzebuerg",
)

FOREIGN_CHANNEL_EXACT_RE = re.compile(
    r"(?:^|\b)(?:"
    r"1\+1|2\+2|ictv|стб|новий|новый канал|интер|інтер|тет|к1|к2|нтн|униан|уніан|"
    r"прямой|прямий|еспресо|эспресо|суспільне|суспильне|перший|рада|бігуді|бигуди|"
    r"плюсплюс|пиксель|піксель|сонце|квартал тв|xsport|футбол\s*[123]\s*ua|"
    r"онт|беларусь\s*[1-5]|ств\s*беларусь|хабар|qazaqstan|ктк|31\s*канал|ел\s*арна|"
    r"rtl|zdf|ard|tf1|rai\s*[1-5]?|bbc|cnn|al\s*jazeera|trt|polsat|tvp|tvn|"
    r"chamber\s*tv|lrt|ltv|etv|bfm|cnews|arte|prosieben|sat\.?1|vox|kabel\s*eins|"
    r"canal\+|france\s*[2345]|france\s*24|deutsche\s*welle|nhk|cctv|cgtn|arirang|kbs|mbc|sbs"
    r")(?:\b|$)",
    re.IGNORECASE,
)

RU_EURO_EXCEPTIONS = ("европа плюс", "europa plus", "евроньюс", "euronews", "евроспорт", "eurosport", "еврокино")

RU_LATIN_WHITELIST_RE = re.compile(
    r"\b(?:"
    r"russia|russian|russkiy|viju|tv\s*1000|vip\s*(?:premiere|megahit|comedy|serial)|"
    r"amedia|discovery|nat\s*geo|national\s*geographic|animal\s*planet|tlc|hgtv|"
    r"investigation\s*discovery|eurosport|setanta|khl|ufc|nhl|nba|fox|sony|sci-?fi|"
    r"hollywood|cinema|filmbox|epic\s*drama|star\s*cinema|star\s*family|bolt|"
    r"paramount|comedy\s*central|cartoon\s*network|nickelodeon|nick\s*jr|nicktoons|"
    r"boomerang|tiji|ti\s*ji|gulli|disney|mtv|vh1|mezzo|bridge|europa\s*plus|"
    r"fashion|world\s*fashion|rtg|ocean-?tv|2x2|bcu|yosso|kino|match|tnt|sts|ntv|"
    r"ren|tv3|start|kion|okko|ivi|premier|wink|ctc|domashniy|karusel|spas|zvezda|"
    r"mir|rbc|brazzers|playboy|hustler|redlight|vivid|dorcel|erox|pink\s*o|babes|"
    r"penthouse|private|xxl|nuart|candyman|o-la-la|xxx|erotic|adult"
    r")\b",
    re.IGNORECASE,
)

FOREIGN_AUDIO_LANGS = {
    "ukr", "uk", "ltz", "lb", "deu", "de", "ger", "fra", "fr", "fre",
    "pol", "pl", "tur", "tr", "ara", "ar", "kaz", "kk", "bel", "be",
    "uzb", "uz", "aze", "az", "arm", "hy", "geo", "ka", "ron", "ro",
    "bul", "bg", "ces", "cs", "slk", "sk", "hun", "hu", "ita", "it",
    "spa", "es", "por", "pt", "nld", "nl", "dut", "swe", "sv", "nor", "no",
    "fin", "fi", "dan", "da", "ell", "el", "heb", "he", "hin", "hi",
    "zho", "zh", "jpn", "ja", "kor", "ko", "lit", "lt", "lav", "lv", "est", "et",
}


def is_foreign_or_non_russian(name: str, group: str = "") -> bool:
    """Строгий фильтр: оставляет только русскоязычные каналы (убирает Украину, Люксембург, Европу, СНГ)."""
    n = (name or "").strip()
    g = (group or "").strip()
    nl = n.lower()
    gl = g.lower()
    blob = f"{nl} {gl}"

    # 1. Нерусская кириллица (украинские ї/і/є/ґ, казахские, белорусские и т.д.)
    if NON_RU_CYRILLIC_RE.search(n) or NON_RU_CYRILLIC_RE.search(g):
        return True

    # 2. Явные иностранные/украинские/СНГ названия каналов
    if FOREIGN_CHANNEL_EXACT_RE.search(n):
        return True

    # 3. Явные иностранные группы и ключевые слова стран
    if any(k in blob for k in FOREIGN_GROUP_OR_NAME_KW):
        return True
    if "европ" in gl and not any(ex in nl for ex in RU_EURO_EXCEPTIONS):
        return True

    # 4. Коды стран/языков в названии или группе (UA, LU, DE, FR, PL, KZ, BY и т.д.)
    #    Исключаем безопасные совпадения вроде "TV1000" / "RUS" / "RU"
    if FOREIGN_TAG_RE.search(n) or (g and FOREIGN_TAG_RE.search(g)):
        # Не блокируем русские каналы, если случайно встретилось слово "in" / "at" / "no" / "it" внутри обычного названия
        # Проверяем более строго: только в скобках/префиксе/суффиксе или явные коды
        strict_tag = re.search(
            r"(?:^|[\s(\[|:])(?:ua|ukr|by|kz|uz|az|am|ge|md|lv|lt|ee|pl|de|fr|tr|ar|lu|nl|ch|cz|sk|ro|bg|rs|hr|gr|pt|se|fi|dk|il|cn|jp|kr|ir|ae|kg|tj|tm|uk|us|en|eng|deu|fra|pol|tur|ara)(?:$|[\s)\]|:])|"
            r"[\(\[](?:it|es|in|at|no|be|us|uk|en|ua|lu|de|fr|pl|by|kz)[\)\]]|"
            r"^(?:it|es|be|at|no|lu|ua|de|fr|pl|tr|by|kz)\s*[:|\-]",
            f"{n} | {g}",
            re.IGNORECASE,
        )
        if strict_tag:
            return True

    # 5. Проверяем ИМЕННО название канала (не группу!): если в названии есть русская кириллица — ОК
    if re.search(r"[А-Яа-яЁё]", n):
        return False

    # 6. Если название полностью на латинице — пускаем ТОЛЬКО известные русскоязычные/18+ бренды
    return not bool(RU_LATIN_WHITELIST_RE.search(n))



def load_blocked_channel_keys() -> set[str]:
    if not BLOCKED_CHANNELS_FILE.exists():
        return set()
    keys: set[str] = set()
    for ln in BLOCKED_CHANNELS_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
        s = ln.strip()
        if s and not s.startswith("#"):
            k = canon_key(s)
            if k:
                keys.add(k)
    return keys

def is_russian_or_cis_channel(name: str, group: str) -> bool:
    return not is_foreign_or_non_russian(name, group)


# ============================================================
# LLM-РЕДАКТОР КАТЕГОРИЙ (КОНТРОЛИРУЕМАЯ АВТОНОМИЯ)
# ============================================================
def call_llm_json(system_prompt: str, user_prompt: str, timeout: int = 45, _model_override: str | None = None) -> dict | None:
    if not LLM_API_KEY:
        return None
    active_model = _model_override or LLM_MODEL
    payload = json.dumps(
        {
            "model": active_model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.1,
            "max_tokens": 3000,
        },
        ensure_ascii=False,
    ).encode("utf-8")

    req = urllib.request.Request(
        LLM_BASE_URL,
        data=payload,
        headers={
            "Authorization": f"Bearer {LLM_API_KEY}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "Akivra-IPTV/4.0",
        },
        method="POST",
    )
    raw_text = ""
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw_bytes = resp.read()
            if resp.headers.get("Content-Encoding", "").lower() == "gzip":
                try:
                    raw_bytes = gzip.decompress(raw_bytes)
                except Exception:
                    pass
            raw_text = raw_bytes.decode("utf-8", errors="ignore")
        if not raw_text.strip():
            print("[LLM] пустой ответ от API")
            return None
        body = json.loads(raw_text)
        content = (body.get("choices", [{}])[0].get("message", {}).get("content") or "").strip()
        if not content:
            print(f"[LLM] пустой content в ответе: {raw_text[:250]}")
            return None
        if content.startswith("```"):
            content = re.sub(r"^```(?:json)?\s*", "", content)
            content = re.sub(r"\s*```$", "", content)
        start = content.find("{")
        end = content.rfind("}")
        if start != -1 and end != -1 and end > start:
            content = content[start : end + 1]
        return json.loads(content)
    except urllib.error.HTTPError as e:
        err_body = ""
        try:
            err_body = e.read().decode("utf-8", errors="ignore")[:300]
        except Exception:
            pass
        if e.code == 404 and active_model != "gemini-3.5-flash-lite" and "generativelanguage.googleapis.com" in LLM_BASE_URL:
            print(f"[LLM] модель {active_model} недоступна (404) — пробуем gemini-3.5-flash-lite...")
            return call_llm_json(system_prompt, user_prompt, timeout=timeout, _model_override="gemini-3.5-flash-lite")
        print(f"[LLM] HTTP {e.code} (оставляем текущие категории): {err_body or e}")
        return None
    except json.JSONDecodeError as e:
        print(f"[LLM] невалидный JSON ({e}); сырой ответ: {repr(raw_text[:250])}")
        return None
    except Exception as e:
        print(f"[LLM] запрос не удался (оставляем текущие категории): {e}")
        return None


def apply_llm_batch_decision(
    result: dict,
    batch_entries: list[ChannelEntry],
    categories: dict[str, list[str]],
) -> tuple[int, int, int]:
    """
    Применяет ответ LLM с жёсткой валидацией:
      - не создаёт категории, если в них попало < MIN_CHANNELS_FOR_NEW_CAT каналов
        или превышен лимит MAX_TOTAL_CATEGORIES;
      - не удаляет защищённые категории;
      - дописывает новые ключевые слова в categories.json.
    Возвращает (перемещено_каналов, создано_категорий, добавлено_ключевых_слов).
    """
    if not isinstance(result, dict):
        return 0, 0, 0

    assignments = result.get("assignments") if isinstance(result.get("assignments"), dict) else {}
    proposed_new = result.get("new_categories") if isinstance(result.get("new_categories"), dict) else {}
    add_keywords = result.get("add_keywords") if isinstance(result.get("add_keywords"), dict) else {}

    # 1. Проверяем предложенные новые категории: разрешаем только при >= MIN_CHANNELS_FOR_NEW_CAT
    created_cats = 0
    for new_cat, kws in proposed_new.items():
        if not isinstance(new_cat, str):
            continue
        clean_cat = new_cat.strip()
        if not clean_cat or len(clean_cat) > 40 or clean_cat in categories:
            continue
        if len(categories) >= MAX_TOTAL_CATEGORIES:
            break
        assigned_count = sum(1 for target in assignments.values() if target == clean_cat)
        if assigned_count >= MIN_CHANNELS_FOR_NEW_CAT:
            clean_kws = [
                str(k).strip().lower()
                for k in (kws if isinstance(kws, list) else [])
                if isinstance(k, str) and len(k.strip()) >= 3
            ][:15]
            categories[clean_cat] = list(dict.fromkeys(clean_kws))
            created_cats += 1

    # 2. Добавляем новые ключевые слова в существующие категории
    added_kws = 0
    for cat_name, kws in add_keywords.items():
        if cat_name not in categories or cat_name == "Другие русские" or not isinstance(kws, list):
            continue
        existing_lower = {k.lower() for k in categories[cat_name]}
        for kw in kws:
            if not isinstance(kw, str):
                continue
            clean_kw = kw.strip().lower()
            if (
                len(clean_kw) >= 4
                and clean_kw not in existing_lower
                and clean_kw not in LLM_KEYWORD_STOPWORDS
            ):
                categories[cat_name].append(clean_kw)
                existing_lower.add(clean_kw)
                added_kws += 1

    # 3. Применяем назначения к каналам (только в реально существующие категории)
    moved = 0
    for entry in batch_entries:
        target = assignments.get(entry.name)
        if isinstance(target, str) and target in categories and target != entry.group:
            entry.group = target
            moved += 1

    return moved, created_cats, added_kws


def prune_empty_categories(
    all_entries: list[ChannelEntry],
    categories: dict[str, list[str]],
) -> int:
    """Удаляет пустые незащищённые категории (0 каналов)."""
    counts: dict[str, int] = {cat: 0 for cat in categories}
    for e in all_entries:
        if e.group in counts:
            counts[e.group] += 1

    removed = 0
    for cat in list(categories.keys()):
        if cat in PINNED_CATEGORIES:
            continue
        if counts.get(cat, 0) == 0:
            del categories[cat]
            removed += 1
    return removed


def run_llm_category_editor(
    all_entries: list[ChannelEntry],
    categories: dict[str, list[str]],
) -> None:
    if not LLM_API_KEY:
        print("[LLM] пропущен (нет LLM_API_KEY в GitHub Secrets)")
        return

    uncategorized = [e for e in all_entries if e.group == "Другие русские"]
    if not uncategorized:
        removed = prune_empty_categories(all_entries, categories)
        if removed:
            print(f"[LLM] удалено пустых категорий: {removed}")
        return

    # Уникальные названия для экономии токенов (обновим все дубликаты в live/archive)
    unique_names: list[str] = []
    seen_names: set[str] = set()
    for e in uncategorized:
        if e.name not in seen_names:
            seen_names.add(e.name)
            unique_names.append(e.name)

    target_names = unique_names[:LLM_MAX_CHANNELS_PER_RUN]
    total_moved = 0
    total_created = 0
    total_kws = 0

    system_prompt = (
        "Ты редактор категорий IPTV-плейлиста. Отвечай СТРОГО валидным JSON без markdown.\n"
        "Формат ответа:\n"
        "{\n"
        '  "assignments": {"Точное название канала": "Название категории"},\n'
        '  "new_categories": {"Новая категория": ["ключевое слово 1", "ключевое слово 2"]},\n'
        '  "add_keywords": {"Существующая категория": ["новое ключевое слово"]}\n'
        "}\n"
        "Правила:\n"
        "1. Предпочитай существующие категории. Если канал совсем непонятен — оставь 'Другие русские'.\n"
        f"2. Предлагай новую категорию в new_categories ТОЛЬКО если в текущем списке минимум "
        f"{MIN_CHANNELS_FOR_NEW_CAT} каналов явно относятся к ней и ни одна старая не подходит.\n"
        "3. В add_keywords добавляй только точные бренды/названия телеканалов (>= 4 символов) в нижнем регистре. "
        "ЗАПРЕЩЕНО добавлять общие английские слова (red, star, zone, eco, zoom, enter) и случайные слова из названий фильмов."
    )

    for start in range(0, len(target_names), LLM_BATCH_SIZE):
        batch_names = target_names[start : start + LLM_BATCH_SIZE]
        batch_name_set = set(batch_names)
        batch_entries = [e for e in uncategorized if e.name in batch_name_set]

        user_prompt = json.dumps(
            {
                "existing_categories": list(categories.keys()),
                "channels_to_classify": batch_names,
            },
            ensure_ascii=False,
        )

        result = call_llm_json(system_prompt, user_prompt)
        if not result:
            break

        moved, created, kws = apply_llm_batch_decision(result, batch_entries, categories)
        total_moved += moved
        total_created += created
        total_kws += kws

    removed = prune_empty_categories(all_entries, categories)
    print(
        f"[LLM] итог: рассортировано каналов={total_moved}, "
        f"создано категорий={total_created}, "
        f"добавлено ключевых слов={total_kws}, "
        f"удалено пустых категорий={removed}"
    )


# ============================================================
# ПАРСИНГ И ЗАПИСЬ M3U
# ============================================================
def detect_archive(extinf: str, url: str) -> bool:
    low_ext = extinf.lower()
    low_url = url.lower()
    if "ngenix.net" in low_url:
        return True
    if "catchup=" in low_ext or "catchup-source=" in low_ext:
        return True
    m = re.search(r'tvg-rec="([^"]+)"', extinf, re.IGNORECASE)
    if m and m.group(1).strip() not in ("", "0"):
        return True
    return False


def _probe_archive_url(test_u: str) -> bool | None:
    """Проверяет тестовый URL архива: True=отдаёт видео/M3U8, False=явный отказ/HTML, None=таймаут/сеть."""
    try:
        req = urllib.request.Request(test_u, headers={"User-Agent": ua_for_url(test_u)})
        with urllib.request.urlopen(req, timeout=min(STREAM_TIMEOUT, 6)) as resp:
            if resp.status in (401, 403, 404, 410, 429):
                return False
            if resp.status != 200:
                return False
            chunk = resp.read(8192)
            up = chunk.upper()
            if b"<HTML" in up or b"<!DOCTYPE" in up:
                return False
            return looks_like_video(chunk) or (b"#EXTM3U" in up)
    except urllib.error.HTTPError as he:
        if he.code in (401, 403, 404, 410, 429):
            return False
        return None
    except Exception:
        return None


def verify_real_catchup(extinf: str, url: str) -> bool:
    """
    Настоящая проверка архива за 1 час назад:
    - Для ngenix.net (WINK) возвращает True.
    - Если есть catchup-source: подставляет метку времени (now - 3600) и проверяет отдачу.
    - Если catchup-source нет, но это Flussonic (index.m3u8/mono.m3u8/video.m3u8): пробует реальный архивный URL.
    """
    low_url = (url or "").lower()
    if "ngenix.net" in low_url:
        return True
    ts_start = int(time.time()) - 3600
    ts_end = ts_start + 1800
    dt_s = datetime.fromtimestamp(ts_start, tz=timezone.utc)
    cs = get_attr(extinf, "catchup-source")
    if cs:
        test_u = cs
        for tok, val in (
            ("${start}", str(ts_start)),
            ("{utc}", str(ts_start)),
            ("${timestamp}", str(ts_start)),
            ("${end}", str(ts_end)),
            ("{utcend}", str(ts_end)),
            ("${duration}", "1800"),
            ("${offset}", "3600"),
            ("${Y}", dt_s.strftime("%Y")),
            ("${m}", dt_s.strftime("%m")),
            ("${d}", dt_s.strftime("%d")),
            ("${H}", dt_s.strftime("%H")),
            ("${M}", dt_s.strftime("%M")),
            ("${S}", dt_s.strftime("%S")),
        ):
            test_u = test_u.replace(tok, val)
        if "{" in test_u or "}" in test_u:
            return True
        if not test_u.lower().startswith(("http://", "https://")):
            test_u = urllib.parse.urljoin(url, test_u)
        res = _probe_archive_url(test_u)
        return res if res is not None else False

    # Без catchup-source: пробуем стандартный Flussonic-архив (index-UTC-1800.m3u8 / archive-UTC-1800.m3u8)
    m_fl = re.search(r"/(index|mono|video|playlist)\.m3u8(\?.*)?$", url, re.IGNORECASE)
    if m_fl:
        base_prefix = url[: m_fl.start()]
        qs = m_fl.group(2) or ""
        fname = m_fl.group(1)
        for cand_name in (f"{fname}-{ts_start}-1800.m3u8", f"archive-{ts_start}-1800.m3u8"):
            r = _probe_archive_url(f"{base_prefix}/{cand_name}{qs}")
            if r is True:
                return True
            if r is None:
                return True  # не бракуем при сетевом таймауте
        return False

    # Для shift/append без catchup-source пробуем ?utc=...
    sep = "&" if "?" in url else "?"
    r = _probe_archive_url(f"{url}{sep}utc={ts_start}&lutc={int(time.time())}")
    if r is False:
        return False
    return True


def normalize_catchup_attrs(extinf: str, url: str, has_archive: bool) -> str:
    """
    Авто-подбор точного протокола catchup под OTT-Play FOSS (Samsung Smart TV),
    чтобы архив не зависал на стыках передач из-за кривого catchup="default".
    """
    if not has_archive:
        return extinf
    left, right = split_extinf_header_name(extinf)
    if left == extinf:
        return extinf
    low_url = (url or "").lower()
    if "ngenix.net" in low_url:
        return extinf

    cur_cu = get_attr(left, "catchup").lower()
    cur_cs = get_attr(left, "catchup-source")
    cur_days = get_attr(left, "catchup-days") or get_attr(left, "tvg-rec")

    # Определяем оптимальный протокол по формату URL
    target_cu = cur_cu
    if not cur_cu or cur_cu == "default":
        if cur_cs:
            target_cu = "append" if cur_cs.startswith(("?", "&")) else "default"
        elif re.search(r"/(?:index|mono|video|playlist|tracks-[^/]+)\.m3u8", low_url):
            target_cu = "flussonic"
        elif "timeshift" in low_url or "/mpegts" in low_url:
            target_cu = "shift"
        else:
            target_cu = "flussonic"

    if target_cu and target_cu != cur_cu:
        if re.search(r'catchup="[^"]*"', left, re.IGNORECASE):
            left = re.sub(r'catchup="[^"]*"', f'catchup="{target_cu}"', left, count=1, flags=re.IGNORECASE)
        else:
            left = f'{left} catchup="{target_cu}"'

    days_val = cur_days if (cur_days and cur_days.isdigit() and int(cur_days) > 0) else "3"
    if not re.search(r'catchup-days="[^"]*"', left, re.IGNORECASE):
        left = f'{left} catchup-days="{days_val}"'
    if not re.search(r'tvg-rec="[^"]*"', left, re.IGNORECASE):
        left = f'{left} tvg-rec="{days_val}"'

    return f"{left},{right}"


def get_attr(extinf: str, attr: str) -> str:
    m = re.search(rf'{attr}="([^"]*)"', extinf, re.IGNORECASE)
    return m.group(1).strip() if m else ""


def split_extinf_header_name(extinf: str) -> tuple[str, str]:
    """Безопасно делит #EXTINF на (заголовок_с_атрибутами, название_канала), игнорируя запятые внутри кавычек."""
    in_quotes = False
    comma_idx = -1
    for idx, ch in enumerate(extinf):
        if ch == '"':
            in_quotes = not in_quotes
        elif ch == "," and not in_quotes:
            comma_idx = idx
            break
    if comma_idx == -1:
        comma_idx = extinf.rfind(",")
    if comma_idx == -1:
        return extinf, "Unknown"
    return extinf[:comma_idx], extinf[comma_idx + 1 :].strip() or "Unknown"


def set_group_title(extinf: str, group: str) -> str:
    safe_group = group.replace('"', "'")
    if re.search(r'group-title="[^"]*"', extinf, re.IGNORECASE):
        return re.sub(r'group-title="[^"]*"', f'group-title="{safe_group}"', extinf, count=1, flags=re.IGNORECASE)
    left, right = split_extinf_header_name(extinf)
    if left != extinf:
        return f'{left} group-title="{safe_group}",{right}'
    return extinf


def parse_m3u(text: str) -> list[ChannelEntry]:
    entries: list[ChannelEntry] = []
    lines = text.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i].strip()
        if line.upper().startswith("#EXTINF"):
            extinf = line
            extra: list[str] = []
            i += 1
            url = ""
            while i < len(lines):
                cur = lines[i].strip()
                if not cur:
                    i += 1
                    continue
                if cur.startswith("#"):
                    if cur.upper().startswith("#EXTINF"):
                        i -= 1
                        break
                    extra.append(cur)
                    i += 1
                    continue
                url = cur
                break
            if url and url.lower().startswith(("http://", "https://")):
                _, name = split_extinf_header_name(extinf)
                group = get_attr(extinf, "group-title")
                entries.append(
                    ChannelEntry(
                        name=name,
                        extinf=extinf,
                        url=url,
                        group=group,
                        has_archive=detect_archive(extinf, url),
                        extra_lines=extra,
                    )
                )
        i += 1
    return entries


def replace_extinf_name(extinf: str, new_name: str) -> str:
    left, _ = split_extinf_header_name(extinf)
    if left != extinf:
        return f"{left},{new_name}"
    return extinf


EPG_QUALITY_STRIP_RE = re.compile(
    r"\s*(?:\b(?:full\s*hd|fhd|uhd|4k|hd|sd|hq|orig|original|50fps|60fps|25fps|50|60|hevc|h265|vip|tv\+)?\b|\[[^\]]*\]|\([^)]*(?:hd|fps|orig|hevc)[^)]*\))\s*$",
    re.IGNORECASE,
)


def make_epg_name(clean_name: str) -> str:
    """Чистое название канала для точного сопоставления с http://epg.one/epg2.xml.gz."""
    s = (clean_name or "").strip()
    for _ in range(3):
        ns = EPG_QUALITY_STRIP_RE.sub("", s).strip(" -|")
        if not ns or ns == s:
            break
        s = ns
    return s or clean_name


def normalize_epg_attrs(extinf: str, clean_name: str) -> str:
    """
    Чистит битые/чужие tvg-id (числовые ID и префиксы чужих провайдеров),
    которые ломают EPG в OTT-Play FOSS («Нет телепрограммы для этого канала»),
    и проставляет чистый tvg-name для точного подхвата из epg.one.
    """
    epg_name = make_epg_name(clean_name).replace('"', "'")
    left, right = split_extinf_header_name(extinf)
    if left == extinf:
        return extinf

    # Удаляем мусорный tvg-id (чисто цифровой, слишком короткий или от чужого провайдера)
    m_id = re.search(r'\s*tvg-id="([^"]*)"', left, re.IGNORECASE)
    if m_id:
        tid = m_id.group(1).strip()
        if (
            not tid
            or re.fullmatch(r"\d+", tid)
            or re.match(r"^(?:edem|ilook|ott|cbilling|ua|ext|ch|id|channel)[_-]", tid, re.IGNORECASE)
            or NON_RU_CYRILLIC_RE.search(tid)
        ):
            left = left[: m_id.start()] + left[m_id.end() :]

    # Проставляем или обновляем tvg-name на чистое имя без HD/50fps/ORIG
    if re.search(r'tvg-name="[^"]*"', left, re.IGNORECASE):
        left = re.sub(r'tvg-name="[^"]*"', f'tvg-name="{epg_name}"', left, count=1, flags=re.IGNORECASE)
    else:
        left = f'{left} tvg-name="{epg_name}"'

    return f"{left},{right}"



# ============================================================
# УМНАЯ СОРТИРОВКА КАТЕГОРИЙ И КАНАЛОВ ПО ВАЖНОСТИ
# ============================================================
CATEGORY_PRIORITY: list[str] = [
    "Федеральные",
    "Самара",
    "Кино и сериалы",
    "Спорт",
    "Новости",
    "Познавательные",
    "Развлекательные",
    "Детские и мультфильмы",
    "4K / UHD",
    "Кинозалы и марафоны",
    "Музыка",
    "Религиозные",
    "Магазин на диване",
]

# Флагманские каналы по важности внутри категорий (идут первыми, сначала с архивом)
TOP_CHANNELS_BY_CAT: dict[str, list[str]] = {
    "Федеральные": [
        "первый канал", "россия 1", "матч тв", "нтв", "пятый канал",
        "россия к", "культура", "россия 24", "карусель", "отр",
        "тв центр", "твц", "рен тв", "спас", "стс", "домашний",
        "тв-3", "тв3", "пятница", "звезда", "мир", "тнт", "муз-тв",
        "ю", "че!", "суббота", "тнт4", "стс love", "2x2", "солнце",
    ],
    "Самара": [
        "самара 24", "губерния", "самара-гис", "самара гис", "скат",
        "тольятти 24", "лада-медиа", "лада медиа",
    ],
    "Кино и сериалы": [
        "кинопремьера", "кинохит", "киносемья", "киномикс", "киносвидание",
        "кинокомедия", "киносерия", "мужское кино", "наше новое кино",
        "родное кино", "дом кино премиум", "дом кино", "мосфильм",
        "viju+ premiere", "viju+ megahit", "viju+ comedy", "viju+ serial",
        "viju tv1000 русское", "viju tv1000 action", "viju tv1000",
        "tv1000 русское кино", "tv1000 action", "tv1000",
        "amedia premium", "amedia hit", "amedia 1", "amedia 2",
        "start air", "start world", "kion", "кинотв", "нст",
    ],
    "Спорт": [
        "матч тв", "матч! премьер", "матч премьер",
        "матч! футбол 1", "матч футбол 1", "матч! футбол 2", "матч футбол 2",
        "матч! футбол 3", "матч футбол 3", "матч! арена", "матч арена",
        "матч! игра", "матч игра", "матч! страна", "матч страна",
        "матч! боец", "матч боец", "кхл prime", "кхл",
        "eurosport 1", "eurosport 2", "setanta sports 1", "setanta sports 2",
        "ufc тв", "ufc", "бокс тв", "старт триумф", "старт",
    ],
    "Новости": [
        "россия 24", "известия", "рбк", "москва 24", "мир 24", "euronews", "евроньюс", "rt",
    ],
    "Познавательные": [
        "discovery channel", "discovery", "national geographic", "nat geo wild",
        "animal planet", "моя планета", "наука", "история", "живая планета",
        "viasat history", "viasat explore", "viasat nature", "дикий",
        "охота и рыбалка", "tlc", "hgtv", "rtg",
    ],
    "Развлекательные": [
        "тнт4", "стс love", "суббота", "че!", "ю", "2x2", "квн тв", "сарафан", "анекдот тв",
    ],
    "Детские и мультфильмы": [
        "карусель", "мульт", "мультиландия", "союзмультфильм", "в гостях у сказки",
        "nickelodeon", "cartoon network", "детский мир", "о!", "мама", "tiji", "gulli",
    ],
    "Музыка": [
        "муз-тв", "тнт music", "ru.tv", "европа плюс тв", "bridge tv",
        "жара", "mtv", "шансон тв", "ля-минор",
    ],
}


def build_category_order(categories: dict[str, list[str]]) -> list[str]:
    """Сортирует категории по важности: главные вверху, «Другие русские» внизу, «18+» строго в самом конце."""
    tail = {"Другие русские", "18+"}
    ordered: list[str] = []
    for c in CATEGORY_PRIORITY:
        if c in categories and c not in ordered:
            ordered.append(c)
    extras = sorted(c for c in categories if c not in ordered and c not in tail)
    ordered.extend(extras)
    if "Другие русские" in categories:
        ordered.append("Другие русские")
    if "18+" in categories:
        ordered.append("18+")
    return ordered


def _channel_quality_tier(name: str) -> int:
    nl = (name or "").lower()
    if re.search(r"\b(4k|uhd|2160p)\b", nl):
        return 0
    if re.search(r"\b(fhd|full\s*hd|1080p?)\b", nl):
        return 1
    if re.search(r"\b(hd|720p?)\b", nl):
        return 2
    return 3


def _channel_flagship_rank(name: str, group: str) -> int:
    nl = clean_channel_name(name).lower().replace("ё", "е")
    # Убираем +1 и технические суффиксы для точного сопоставления базового имени канала
    base = re.sub(r"\s*(?:\+1|\b(?:4k|uhd|fhd|hd|sd|hq|orig|50fps|60fps|hevc)\b)\s*", " ", nl)
    base = re.sub(r"\s{2,}", " ", base).strip(" -|")
    top_list = TOP_CHANNELS_BY_CAT.get(group, [])
    for idx, kw in enumerate(top_list):
        kw_n = kw.replace("ё", "е")
        if base == kw_n or base.startswith(kw_n + " ") or (len(kw_n) >= 5 and kw_n in base):
            # Точное совпадение (без "+1") чуть выше "+1" версии
            plus_penalty = 1 if "+1" in nl else 0
            return idx * 2 + plus_penalty
    return 9999


def channel_sort_key(e: ChannelEntry, order_map: dict[str, int]) -> tuple:
    """Порядок внутри плейлиста: важность категории -> наличие архива -> важность канала -> качество (HD) -> алфавит."""
    return (
        order_map.get(e.group, len(order_map)),
        0 if e.has_archive else 1,
        _channel_flagship_rank(e.name, e.group),
        _channel_quality_tier(e.name),
        clean_channel_name(e.name).lower(),
    )


def write_m3u(path: Path, entries: list[ChannelEntry], cat_order: list[str]) -> None:
    order_map = {cat: idx for idx, cat in enumerate(cat_order)}
    entries_sorted = sorted(
        entries,
        key=lambda e: channel_sort_key(e, order_map),
    )
    out = [EPG_HEADER]
    for e in entries_sorted:
        clean_name = clean_channel_name(e.name)
        ext = set_group_title(replace_extinf_name(e.extinf, clean_name), e.group)
        ext = normalize_epg_attrs(ext, clean_name)
        out.append(ext)
        for ex in e.extra_lines:
            out.append(ex)
        out.append(e.url)
    path.write_text("\n".join(out) + "\n", encoding="utf-8")


# ============================================================
# ЗАГРУЗКА ИСТОЧНИКОВ И ПРОВЕРКА ПОТОКОВ
# ============================================================
def fetch_source(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=SOURCE_TIMEOUT) as resp:
        raw = resp.read(5_000_000)
        if resp.headers.get("Content-Encoding", "").lower() == "gzip" or url.lower().endswith(".gz"):
            try:
                raw = gzip.decompress(raw)
            except Exception:
                pass
        return raw.decode("utf-8", errors="ignore")


def looks_like_video(chunk: bytes) -> bool:
    if len(chunk) < 16:
        return False
    if chunk[0] == 0x47 and (len(chunk) < 189 or chunk[188] == 0x47):
        return True
    if any(sig in chunk[:64] for sig in (b"ftyp", b"styp", b"moof", b"ID3", b"FLV")):
        return True
    return False


def evaluate_stream(url: str, require_live: bool = True) -> dict | None:
    """
    1-я проверка для добавления потока в общий резервный пул и первичного рейтинга качества.
    Возвращает словарь метрик {"score", "height", "bitrate_kbps", "latency_ms"} или None.
    """
    if require_live and is_vod_url(url):
        return None
    t0 = time.monotonic()
    try:
        req = urllib.request.Request(url, headers={"User-Agent": ua_for_url(url)})
        with urllib.request.urlopen(req, timeout=STREAM_TIMEOUT) as resp:
            if resp.status != 200:
                return None
            final_url = resp.geturl()
            chunk = resp.read(65536)
    except Exception:
        return None

    elapsed = max(time.monotonic() - t0, 0.05)
    latency_ms = int(elapsed * 1000)
    if latency_ms > EVAL_MAX_LATENCY_MS:
        return None

    if looks_like_video(chunk):
        score = round(80.0 + min(30.0 / elapsed, 30.0), 2)
        return {"score": score, "height": 0, "bitrate_kbps": 0, "latency_ms": latency_ms}

    text = chunk.decode("utf-8", errors="ignore")
    if "#EXTM3U" not in text.upper():
        return None

    low = text.lower()
    if "#ext-x-key" in low:
        return None
    if any(c in low for c in BAD_CODECS):
        return None
    if require_live and "#ext-x-endlist" in low:
        return None

    max_h = 0
    max_bw_kbps = 0
    score = 50.0
    res_matches = re.findall(r"RESOLUTION=\d+x(\d+)", text, re.IGNORECASE)
    if res_matches:
        max_h = max(int(h) for h in res_matches)
        score += min(max_h / 5.0, 440.0)
    bw_matches = re.findall(r"BANDWIDTH=(\d+)", text, re.IGNORECASE)
    if bw_matches:
        max_bw = max(int(b) for b in bw_matches)
        max_bw_kbps = max_bw // 1000
        score += min(max_bw / 100_000.0, 100.0)

    next_url = ""
    for line in text.splitlines():
        ln = line.strip()
        if ln and not ln.startswith("#"):
            next_url = urllib.parse.urljoin(final_url, ln)
            break
    if not next_url:
        return None

    try:
        req2 = urllib.request.Request(next_url, headers={"User-Agent": ua_for_url(next_url)})
        with urllib.request.urlopen(req2, timeout=STREAM_TIMEOUT) as resp2:
            if resp2.status != 200:
                return None
            seg = resp2.read(16384)
            if looks_like_video(seg):
                pass
            elif b"#EXTM3U" in seg.upper():
                seg_txt = seg.decode("utf-8", errors="ignore").lower()
                if "#ext-x-key" in seg_txt or "#ext-x-map" in seg_txt or any(c in seg_txt for c in BAD_CODECS):
                    return None
                if require_live and "#ext-x-endlist" in seg_txt:
                    return None
            else:
                return None
    except Exception:
        return None

    score += min(30.0 / elapsed, 30.0)
    return {
        "score": round(score, 2),
        "height": max_h,
        "bitrate_kbps": max_bw_kbps,
        "latency_ms": latency_ms,
    }


def parse_ffprobe_tv_compat(probe_json: dict) -> tuple[bool, dict]:
    """
    Проверяет вывод ffprobe на реальную совместимость с ТВ (Samsung Tizen / OTT-Play FOSS)
    и возвращает (ok, info_dict) с реальным разрешением, битрейтом и tv_score для отбора лучшего.
    """
    streams = probe_json.get("streams")
    if not isinstance(streams, list) or not streams:
        return False, {"reason": "нет дорожек"}

    video_streams = [st for st in streams if st.get("codec_type") == "video"]
    audio_streams = [st for st in streams if st.get("codec_type") == "audio"]

    if not video_streams:
        return False, {"reason": "нет видеодорожки"}

    # Выбираем лучшую по разрешению совместимую видеодорожку (строго 8-bit для Samsung Tizen)
    valid_videos = []
    reject_reason = ""
    for vs in video_streams:
        vcodec = str(vs.get("codec_name", "")).lower()
        pix_fmt = str(vs.get("pix_fmt", "")).lower()
        h = int(vs.get("height") or 0)
        w = int(vs.get("width") or 0)
        br = int(vs.get("bit_rate") or 0)
        if vcodec not in TV_ALLOWED_VIDEO_CODECS:
            reject_reason = f"несовместимый видеокодек: {vcodec or 'unknown'}"
            continue
        vprofile = str(vs.get("profile", "")).lower()
        vlevel = int(vs.get("level") or 0)
        if any(badp in vprofile for badp in ("10", "4:2:2", "4:4:4", "high 4")):
            reject_reason = f"несовместимый H.264 профиль для Tizen ({vprofile})"
            continue
        if vcodec == "h264" and vlevel > 51:
            reject_reason = f"слишком высокий уровень H.264 для Tizen (level {vlevel})"
            continue
        if pix_fmt and pix_fmt not in TV_SAFE_PIX_FMTS:
            reject_reason = f"несовместимый профиль цвета для ТВ ({pix_fmt})"
            continue
        if h < TV_MIN_HEIGHT or w < 320:
            reject_reason = f"битое разрешение: {w}x{h}"
            continue
        if br > TV_MAX_SAFE_BITRATE_KBPS * 1000:
            reject_reason = f"слишком высокий битрейт для ТВ ({br // 1000}k)"
            continue
        valid_videos.append((h, br, w, vcodec))

    if not valid_videos:
        first_v = video_streams[0]
        return False, {
            "reason": reject_reason or (
                f"несовместимое видео: {first_v.get('codec_name', 'unknown')} "
                f"{first_v.get('width', 0)}x{first_v.get('height', 0)}"
            ),
            "hard_fail": True,
        }

    valid_videos.sort(reverse=True)
    height, v_bitrate, width, vcodec = valid_videos[0]

    # Если аудиодорожки есть, хотя бы одна должна быть совместимой с Tizen и не исключительно иностранной
    if audio_streams:
        audio_codecs = {str(a.get("codec_name", "")).lower() for a in audio_streams}
        if audio_codecs and audio_codecs.issubset(TV_BLOCKED_AUDIO_CODECS):
            return False, {"reason": f"несовместимый аудиокодек: {','.join(sorted(audio_codecs))}", "hard_fail": True}
        audio_langs = {
            str((a.get("tags") or {}).get("language", "")).strip().lower()
            for a in audio_streams
        }
        explicit_langs = {lg for lg in audio_langs if lg and lg not in ("und", "mul", "zxx", "qaa")}
        if explicit_langs and "rus" not in explicit_langs and "ru" not in explicit_langs:
            if explicit_langs.issubset(FOREIGN_AUDIO_LANGS):
                return False, {
                    "reason": f"нерусская аудиодорожка ({','.join(sorted(explicit_langs))})",
                    "hard_fail": True,
                }

    fmt_br = int((probe_json.get("format") or {}).get("bit_rate") or 0)
    bitrate_kbps = (v_bitrate or fmt_br) // 1000
    # Итоговый рейтинг качества ТВ-потока: разрешение (главный вес) + битрейт + бонус H.264
    tv_score = round(
        height * 1.0
        + min(bitrate_kbps / 100.0, 120.0)
        + (40.0 if vcodec == "h264" else 0.0),
        2,
    )
    return True, {
        "reason": f"{vcodec} {width}x{height}" + (f" {bitrate_kbps}k" if bitrate_kbps else ""),
        "vcodec": vcodec,
        "width": width,
        "height": height,
        "bitrate_kbps": bitrate_kbps,
        "tv_score": tv_score,
    }


def _fallback_python_tv_check(url: str) -> tuple[bool, str]:
    """Усиленная повторная проверка на чистом Python, если ffprobe не установлен."""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=STREAM_TIMEOUT + 2.0) as resp:
            if resp.status != 200:
                return False, f"HTTP {resp.status}"
            final_url = resp.geturl()
            chunk = resp.read(131072)
    except Exception as e:
        return False, f"сеть: {e}"

    if looks_like_video(chunk) and len(chunk) >= 32768:
        return True, "direct-ts-ok"

    text = chunk.decode("utf-8", errors="ignore")
    if "#EXTM3U" not in text.upper():
        return False, "не M3U8"
    low = text.lower()
    if "#ext-x-key" in low or any(c in low for c in BAD_CODECS):
        return False, "DRM или запрещённый кодек"

    # Если master-плейлист — спускаемся в первый вариант
    lines = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.strip().startswith("#")]
    if not lines:
        return False, "пустой плейлист"

    target = urllib.parse.urljoin(final_url, lines[0])
    try:
        req2 = urllib.request.Request(target, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req2, timeout=STREAM_TIMEOUT + 2.0) as resp2:
            if resp2.status != 200:
                return False, f"вариант HTTP {resp2.status}"
            body2 = resp2.read(131072)
    except Exception as e:
        return False, f"вариант: {e}"

    if looks_like_video(body2) and len(body2) >= 16384:
        return True, "hls-segment-ok"

    text2 = body2.decode("utf-8", errors="ignore")
    if "#EXTM3U" in text2.upper():
        segs = [ln.strip() for ln in text2.splitlines() if ln.strip() and not ln.strip().startswith("#")]
        if len(segs) < 2:
            return False, "меньше 2 сегментов"
        seg_url = urllib.parse.urljoin(target, segs[-1])
        try:
            req3 = urllib.request.Request(seg_url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req3, timeout=STREAM_TIMEOUT + 2.0) as resp3:
                seg_bytes = resp3.read(65536)
                if resp3.status == 200 and looks_like_video(seg_bytes) and len(seg_bytes) >= 16384:
                    return True, "hls-2stage-ok"
        except Exception as e:
            return False, f"сегмент: {e}"
    return False, "нет видеоданных"


def check_stub_url_or_playlist(url: str) -> tuple[bool, str, int]:
    """
    Быстрый детектор заглушек по URL, редиректу, шифрованию и зацикленным сегментам HLS.
    Возвращает (is_clean, reason, http_latency_ms).
    """
    low_u = url.lower()
    if ".mpd" in low_u.split("?", 1)[0] or not low_u.startswith(("http://", "https://")):
        return False, "неподдерживаемый формат/протокол (ошибка 3 на ТВ)", 0
    for kw in STUB_URL_KEYWORDS:
        if kw in low_u:
            return False, f"заглушка в URL ({kw})", 0

    t_http = time.monotonic()
    ua = ua_for_url(url)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": ua})
        with urllib.request.urlopen(req, timeout=STREAM_TIMEOUT) as resp:
            http_ms = int((time.monotonic() - t_http) * 1000)
            final_url = resp.geturl().lower()
            for kw in STUB_URL_KEYWORDS:
                if kw in final_url:
                    return False, f"редирект на заглушку ({kw})", http_ms
            head = resp.read(32768)
    except Exception:
        return True, "", 0

    text = head.decode("utf-8", errors="ignore")
    if "#EXTM3U" in text.upper():
        low_t = text.lower()
        for kw in STUB_URL_KEYWORDS:
            if kw in low_t:
                return False, f"заглушка в манифесте ({kw})", http_ms
        if "#ext-x-key" in low_t or "#ext-x-map" in low_t:
            return False, "шифрование/fMP4 (ошибка 3 на ТВ)", http_ms
        segs = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.strip().startswith("#")]
        if len(segs) >= 3 and len(set(segs)) == 1:
            return False, "зацикленный одиночный сегмент-заглушка", http_ms
        # Если это master-плейлист, проверяем первый вариант на #EXT-X-KEY / #EXT-X-MAP / заглушку
        if "#ext-x-stream-inf" in low_t and segs:
            v_url = urllib.parse.urljoin(final_url, segs[0])
            if any(kw in v_url.lower() for kw in STUB_URL_KEYWORDS):
                return False, "заглушка в варианте HLS", http_ms
            try:
                req_v = urllib.request.Request(v_url, headers={"User-Agent": ua})
                with urllib.request.urlopen(req_v, timeout=STREAM_TIMEOUT) as rv:
                    vt = rv.read(16384).decode("utf-8", errors="ignore").lower()
                    if "#ext-x-key" in vt or "#ext-x-map" in vt:
                        return False, "шифрование/fMP4 в варианте (ошибка 3 на ТВ)", http_ms
                    vsegs = [ln.strip() for ln in vt.splitlines() if ln.strip() and not ln.strip().startswith("#")]
                    if len(vsegs) >= 3 and len(set(vsegs)) == 1:
                        return False, "зацикленная заглушка в варианте", http_ms
            except Exception:
                pass
    return True, "", http_ms


def check_frame_motion(url: str) -> tuple[bool, str]:
    """
    Умный детектор статичных заглушек ("AntiFriz — Subscription expired",
    "Канал недоступен", чёрный экран) через ffmpeg:
    извлекает 2 уменьшенных кадра (64x36 gray) с интервалом ~3 секунды
    и проверяет, есть ли реальное движение и картинка в эфире.
    """
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return True, "ffmpeg-skip"

    frame_size = 64 * 36  # 2304 байта на кадр
    cmd = [ffmpeg_bin, "-v", "error"]
    if url.lower().startswith(("http://", "https://")):
        cmd += [
            "-user_agent", ua_for_url(url),
            "-rw_timeout", str(int(TV_PROBE_TIMEOUT * 1_000_000)),
        ]
    cmd += [
        "-i", url,
        "-an", "-sn", "-dn",
        "-vf", "fps=1/1.5,scale=64:36,format=gray",
        "-frames:v", "3",
        "-f", "rawvideo",
        "pipe:1",
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            timeout=TV_MOTION_TIMEOUT,
        )
    except subprocess.TimeoutExpired:
        return False, "таймаут чтения кадров (зависший поток)"
    except Exception:
        return True, "motion-skip"

    raw = proc.stdout
    if len(raw) < frame_size * 2:
        return False, "не удалось прочитать кадры потока"

    f1 = raw[:frame_size]
    f_last = raw[frame_size * 2 : frame_size * 3] if len(raw) >= frame_size * 3 else raw[frame_size : frame_size * 2]

    # 1. Проверка на полностью чёрный/синий/однотонный экран
    mean1 = sum(f1) / frame_size
    var1 = sum((px - mean1) ** 2 for px in f1) / frame_size
    if var1 < 16.0:
        return False, f"однотонный/чёрный экран (std={var1**0.5:.1f})"

    # 2. Проверка на неподвижную или слабо-мигающую заглушку (должно меняться > 3% пикселей)
    diffs = [abs(a - b) for a, b in zip(f1, f_last)]
    mad = sum(diffs) / frame_size
    changed_pct = (sum(1 for d in diffs if d >= 8) * 100.0) / frame_size
    if mad < 1.5 or changed_pct < 3.0:
        return False, f"статичная заглушка/стоп-кадр (diff={mad:.2f}, chg={changed_pct:.1f}%)"

    return True, f"motion={mad:.1f}"


def verify_for_tv(url: str, base_score: float = 0.0, check_motion: bool = True) -> tuple[bool, dict]:
    """
    2-я (строгая) ступень проверки перед добавлением или при аудите основного плейлиста ТВ:
      1) проверка URL/редиректов/HLS на слова-маркеры заглушек;
      2) ffprobe: реальный кодек (H.264/MPEG2 8-bit), разрешение, звук, безопасный битрейт;
      3) ffmpeg: детектор статичных заглушек ("Subscription expired") и чёрного экрана.
    """
    tripped_reason = CIRCUIT_BREAKER.is_tripped(url)
    if tripped_reason:
        is_hard_trip = "протухший токен" in tripped_reason
        return False, {"reason": tripped_reason, "hard_fail": is_hard_trip}

    t0 = time.monotonic()
    clean_url, stub_reason, http_ms = check_stub_url_or_playlist(url)
    if not clean_url:
        CIRCUIT_BREAKER.record_fail(url, hard_fail=True, reason=stub_reason)
        return False, {"reason": stub_reason, "hard_fail": True}
    # Отсекаем зависающие серверы сразу по реальному HTTP-отклику (ДО тяжёлых ffprobe/ffmpeg!)
    if http_ms > TV_MAX_HTTP_LATENCY_MS:
        return False, {"reason": f"слишком долгий HTTP-отклик ({http_ms} мс > {TV_MAX_HTTP_LATENCY_MS} мс)", "hard_fail": False}

    ffprobe_bin = shutil.which("ffprobe")
    if not ffprobe_bin:
        ok, reason = _fallback_python_tv_check(url)
        elapsed = max(time.monotonic() - t0, 0.05)
        if not ok:
            return False, {"reason": reason, "hard_fail": False}
        return True, {
            "reason": reason,
            "height": 0,
            "bitrate_kbps": 0,
            "latency_ms": http_ms or int(elapsed * 1000),
            "tv_score": round(base_score + min(30.0 / elapsed, 30.0), 2),
        }

    cmd = [
        ffprobe_bin,
        "-v", "error",
        "-user_agent", ua_for_url(url),
        "-rw_timeout", str(int(TV_PROBE_TIMEOUT * 1_000_000)),
        "-analyzeduration", "3000000",
        "-probesize", "1500000",
        "-show_entries", "stream=codec_type,codec_name,pix_fmt,width,height,bit_rate:format=bit_rate",
        "-of", "json",
        url,
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=TV_PROBE_TIMEOUT + 3,
        )
        elapsed = max(time.monotonic() - t0, 0.05)
        if proc.returncode != 0 or not proc.stdout.strip():
            CIRCUIT_BREAKER.record_fail(url, hard_fail=False, reason="ffprobe")
            return False, {"reason": "ffprobe не смог открыть поток", "hard_fail": False}
        data = json.loads(proc.stdout)
        ok, info = parse_ffprobe_tv_compat(data)
        if not ok:
            CIRCUIT_BREAKER.record_fail(url, hard_fail=bool(info.get("hard_fail")), reason=info.get("reason", ""))
            return False, info

        if check_motion:
            mot_ok, mot_reason = check_frame_motion(url)
            if not mot_ok:
                is_hard = ("заглушка" in mot_reason) or ("однотонный" in mot_reason)
                CIRCUIT_BREAKER.record_fail(url, hard_fail=is_hard, reason=mot_reason)
                return False, {"reason": mot_reason, "hard_fail": is_hard}
            info["reason"] = f"{info['reason']} {mot_reason}"

        CIRCUIT_BREAKER.record_ok(url)
        latency_ms = http_ms or int(elapsed * 1000)
        info["latency_ms"] = latency_ms
        info["tv_score"] = round(info["tv_score"] + min(40.0 / max(latency_ms / 1000.0, 0.05), 40.0), 2)
        return True, info
    except subprocess.TimeoutExpired:
        CIRCUIT_BREAKER.record_fail(url, hard_fail=False, reason="таймаут")
        return False, {"reason": "таймаут ffprobe", "hard_fail": False}
    except Exception as e:
        return False, {"reason": f"ошибка ffprobe: {e}", "hard_fail": False}


def select_best_tv_verified_mirrors(
    scored_list: list[tuple[dict, ChannelEntry]],
    require_archive: bool | None = None,
    max_candidates: int = 4,
    hard_failed_urls: set[str] | None = None,
) -> tuple[ChannelEntry | None, str, list[tuple[dict, ChannelEntry]]]:
    """
    Прогоняет через строгую TV-проверку до max_candidates лучших зеркал канала,
    сравнивает ВСЕ прошедшие проверку зеркала между собой по реальному качеству
    (архив -> реальное разрешение -> битрейт -> скорость) и возвращает:
      (лучшее_зеркало, описание_качества, отсортированный_список_всех_TV_годных_зеркал).
    """
    filtered = [
        (metrics, e) for metrics, e in scored_list
        if require_archive is None or e.has_archive == require_archive
    ]
    filtered.sort(
        key=lambda x: (
            -int(x[1].has_archive),
            int(has_expiring_token(x[1].url)),
            -int(x[0].get("height", 0)),
            -float(x[0].get("score", 0.0)),
        )
    )

    passed: list[tuple[dict, ChannelEntry]] = []
    last_reason = "нет кандидатов"

    clean_filtered = [x for x in filtered if not CIRCUIT_BREAKER.is_tripped(x[1].url)]
    for metrics, entry in clean_filtered[:max_candidates]:
        ok, tv_info = verify_for_tv(entry.url, base_score=float(metrics.get("score", 0.0)))
        if ok:
            merged_info = {
                "score": tv_info.get("tv_score", metrics.get("score", 0.0)),
                "height": tv_info.get("height") or metrics.get("height", 0),
                "bitrate_kbps": tv_info.get("bitrate_kbps") or metrics.get("bitrate_kbps", 0),
                "latency_ms": tv_info.get("latency_ms") or metrics.get("latency_ms", 0),
                "reason": tv_info.get("reason", "ok"),
                "tv_verified": True,
            }
            passed.append((merged_info, entry))
        else:
            last_reason = tv_info.get("reason", "не прошёл TV-проверку")
            if hard_failed_urls is not None and tv_info.get("hard_fail"):
                hard_failed_urls.add(entry.url)

    if not passed:
        return None, last_reason, []

    # Отбираем лучшего среди всех прошедших TV-проверку зеркал этого канала
    passed.sort(
        key=lambda x: (
            -int(x[1].has_archive),
            int(has_expiring_token(x[1].url)),
            -int(x[0].get("height", 0)),
            -int(x[0].get("bitrate_kbps", 0)),
            -float(x[0].get("score", 0.0)),
        )
    )
    best_info, best_entry = passed[0]
    return best_entry, best_info["reason"], passed



def audit_existing_playlist(
    entries: list[ChannelEntry],
    require_archive: bool,
    reserve_pool: dict[str, list[dict]],
    checked_by_key: dict[str, list[tuple[dict, ChannelEntry]]],
    tv_strikes: dict[str, int],
    max_to_audit: int,
    label: str,
    allow_hd_upgrade: bool = True,
    tv_verified_at: dict[str, int] | None = None,
) -> tuple[list[ChannelEntry], int, int, int]:
    """
    Умная проверка уже существующих каналов основного плейлиста:
      - в первую очередь проверяет 4K / UHD и каналы, уже получившие страйк;
      - далее проверяет порцию остальных каналов по суточной ротации;
      - если канал битый, несовместимый (HEVC 10-bit) или показывает заглушку ->
        ищет замену в reserve_pool.json и свежих зеркалах (через verify_for_tv);
      - если замены нет: при явной заглушке/несовместимом кодеке убирает сразу,
        при сетевой ошибке — после NETWORK_STRIKE_LIMIT запусков подряд.
    Возвращает (обновлённый_список, заменено, удалено).
    """
    if not entries or max_to_audit <= 0:
        return entries, 0, 0, 0

    priority_idx: list[int] = []
    regular_idx: list[int] = []
    for idx, e in enumerate(entries):
        k = canon_key(e.name)
        is_4k = (e.group == "4K / UHD") or bool(re.search(r"\b(4k|uhd|2160p)\b", e.name, re.IGNORECASE))
        if is_4k or tv_strikes.get(e.url, 0) > 0:
            priority_idx.append(idx)
        else:
            regular_idx.append(idx)

    # Умный отбор по памяти проверок: сначала никогда не проверенные и самые давно проверенные
    v_map = tv_verified_at if tv_verified_at is not None else {}
    regular_sorted = sorted(regular_idx, key=lambda i: (int(v_map.get(entries[i].url, 0)), i))
    selected_idx = (priority_idx + regular_sorted)[:max_to_audit]
    print(f"Умный аудит существующих каналов [{label}]: {len(selected_idx)} из {len(entries)} (приоритетных 4K/страйков: {len(priority_idx)})...")

    results: dict[int, tuple[bool, dict]] = {}
    with ThreadPoolExecutor(max_workers=TV_VERIFY_WORKERS) as pool:
        futs = {pool.submit(verify_for_tv, entries[i].url, 0.0, True): i for i in selected_idx}
        for fut in as_completed(futs):
            idx = futs[fut]
            try:
                results[idx] = fut.result()
            except Exception as exc:
                results[idx] = (False, {"reason": str(exc), "hard_fail": False})

    # Параллельный подбор замен для всех сбойных каналов (чтобы не зависать в 1 поток)
    heal_jobs: dict[int, tuple[str, list[tuple[dict, ChannelEntry]], bool]] = {}
    for idx, (ok, info) in results.items():
        if ok:
            continue
        entry = entries[idx]
        k = canon_key(entry.name)
        hard_fail = bool(info.get("hard_fail", False))
        backup_candidates: list[tuple[dict, ChannelEntry]] = []
        seen_urls = {entry.url}
        for m, ce in checked_by_key.get(k, []):
            if ce.url not in seen_urls:
                seen_urls.add(ce.url)
                backup_candidates.append((m, ce))
        for r in reserve_pool.get(k, []):
            ru = r.get("url", "")
            if ru and ru not in seen_urls:
                seen_urls.add(ru)
                ce = ChannelEntry(
                    name=entry.name,
                    extinf=entry.extinf,
                    url=ru,
                    group=entry.group,
                    has_archive=bool(r.get("has_archive", require_archive)),
                    extra_lines=list(entry.extra_lines),
                )
                backup_candidates.append((r, ce))
        if backup_candidates:
            heal_jobs[idx] = (k, backup_candidates, hard_fail)

    heal_outcomes: dict[int, tuple[ChannelEntry | None, str, set[str]]] = {}
    if heal_jobs:
        def _run_heal(job_idx: int):
            _, cands, _ = heal_jobs[job_idx]
            bad_u: set[str] = set()
            rep, rep_r, _ = select_best_tv_verified_mirrors(
                cands,
                require_archive=True if require_archive else None,
                max_candidates=3,
                hard_failed_urls=bad_u,
            )
            return job_idx, rep, rep_r, bad_u

        with ThreadPoolExecutor(max_workers=TV_VERIFY_WORKERS) as hpool:
            for fut in as_completed([hpool.submit(_run_heal, j) for j in heal_jobs]):
                try:
                    j_idx, rep, rep_r, bad_u = fut.result()
                    heal_outcomes[j_idx] = (rep, rep_r, bad_u)
                except Exception:
                    pass

    healed = 0
    removed = 0
    upgraded = 0
    new_entries: list[ChannelEntry] = []

    for idx, entry in enumerate(entries):
        if idx not in results:
            new_entries.append(entry)
            continue

        ok, info = results[idx]
        if ok and require_archive and not verify_real_catchup(entry.extinf, entry.url):
            ok = False
            info = {"reason": "фейковый архив (catchup-source не отдаёт запись)", "hard_fail": True}
        if ok:
            tv_strikes.pop(entry.url, None)
            if tv_verified_at is not None:
                tv_verified_at[entry.url] = int(time.time())
            cur_h = int(info.get("height") or 0)
            if allow_hd_upgrade and upgraded < MAX_UPGRADES_PER_RUN and 0 < cur_h < 1080:
                k = canon_key(entry.name)
                hd_cands: list[tuple[dict, ChannelEntry]] = []
                for m in reserve_pool.get(k, []):
                    mu = str(m.get("url") or "").strip()
                    mh = int(m.get("height") or 0)
                    if (
                        mu
                        and mu != entry.url
                        and m.get("tv_verified")
                        and mh >= 1080
                        and (not require_archive or m.get("has_archive"))
                    ):
                        hd_cands.append((
                            m,
                            ChannelEntry(
                                name=entry.name,
                                extinf=entry.extinf,
                                url=mu,
                                group=entry.group,
                                has_archive=bool(m.get("has_archive", require_archive)),
                                extra_lines=list(entry.extra_lines),
                            ),
                        ))
                if hd_cands:
                    best_hd, hd_reason, _ = select_best_tv_verified_mirrors(
                        hd_cands,
                        require_archive=True if require_archive else None,
                        max_candidates=2,
                    )
                    if best_hd:
                        best_hd.group = entry.group
                        new_entries.append(best_hd)
                        upgraded += 1
                        print(f"  [UPGRADE-HD {label}] {entry.name}: {cur_h}p -> {hd_reason}")
                        continue
            new_entries.append(entry)
            continue

        reason = info.get("reason", "сбой")
        hard_fail = bool(info.get("hard_fail", False))
        k = canon_key(entry.name)

        replacement, rep_reason, bad_reserve_urls = heal_outcomes.get(idx, (None, "", set()))
        if hard_fail:
            bad_reserve_urls.add(entry.url)
        if bad_reserve_urls and k in reserve_pool:
            reserve_pool[k] = [m for m in reserve_pool[k] if m.get("url") not in bad_reserve_urls]
            if not reserve_pool[k]:
                reserve_pool.pop(k, None)

        if replacement:
            replacement.group = entry.group
            tv_strikes.pop(entry.url, None)
            if tv_verified_at is not None:
                tv_verified_at[replacement.url] = int(time.time())
            new_entries.append(replacement)
            healed += 1
            print(f"  [HEAL-TV {label}] {entry.name}: '{reason}' -> заменён из резерва ({rep_reason})")
        else:
            strikes = NETWORK_STRIKE_LIMIT if hard_fail else (tv_strikes.get(entry.url, 0) + 1)
            if strikes >= NETWORK_STRIKE_LIMIT:
                tv_strikes.pop(entry.url, None)
                removed += 1
                print(f"  [REMOVE-TV {label}] {entry.name}: удалён ({reason}, замены нет)")
            else:
                tv_strikes[entry.url] = strikes
                new_entries.append(entry)
                print(f"  [STRIKE {strikes}/{NETWORK_STRIKE_LIMIT} {label}] {entry.name}: {reason}")

    return new_entries, healed, removed, upgraded

# ============================================================
# MAIN
# ============================================================
def main() -> None:
    parser = argparse.ArgumentParser(description="Expand IPTV playlists, LLM-edit categories, and maintain reserve pool")
    parser.add_argument("--max-sources", type=int, default=MAX_SOURCES_TO_SCAN)
    parser.add_argument("--max-new", type=int, default=MAX_NEW_CHANNELS_PER_RUN)
    parser.add_argument("--audit-existing", type=int, default=DEFAULT_AUDIT_EXISTING, help="Сколько live-каналов проверять через TV-детектор")
    parser.add_argument("--no-full-archive-audit", action="store_true", help="Проверять только порцию архива вместо 100%%")
    parser.add_argument("--skip-llm", action="store_true", help="Отключить LLM-редактор категорий")
    parser.add_argument("--llm-only", action="store_true", help="Только LLM-сортировка категорий (для запуска в облаке США)")
    args = parser.parse_args()

    categories = load_categories()

    archive_entries = parse_m3u(ARCHIVE_PLAYLIST.read_text(encoding="utf-8", errors="ignore")) if ARCHIVE_PLAYLIST.exists() else []
    live_entries = parse_m3u(LIVE_PLAYLIST.read_text(encoding="utf-8", errors="ignore")) if LIVE_PLAYLIST.exists() else []

    for e in archive_entries + live_entries:
        if not e.group or e.group not in categories:
            e.group = classify_channel(e.name, categories)

    if args.llm_only:
        tv_strikes: dict[str, int] = {}
        if TV_STRIKES_FILE.exists():
            try:
                raw_st = json.loads(TV_STRIKES_FILE.read_text(encoding="utf-8"))
                if isinstance(raw_st, dict):
                    tv_strikes = {str(k): int(v) for k, v in raw_st.items()}
            except Exception:
                tv_strikes = {}
        tv_verified_at: dict[str, int] = {}
        if TV_VERIFIED_FILE.exists():
            try:
                raw_v = json.loads(TV_VERIFIED_FILE.read_text(encoding="utf-8"))
                if isinstance(raw_v, dict):
                    tv_verified_at = {str(k): int(v) for k, v in raw_v.items()}
            except Exception:
                tv_verified_at = {}

        run_llm_category_editor(archive_entries + live_entries, categories)
        save_categories(categories)
        cat_order = build_category_order(categories)
        write_m3u(ARCHIVE_PLAYLIST, archive_entries, cat_order)
        write_m3u(LIVE_PLAYLIST, live_entries, cat_order)

        order_map = {cat: idx for idx, cat in enumerate(cat_order)}
        clean_arch = [e for e in archive_entries if tv_strikes.get(e.url, 0) == 0]
        clean_live = [e for e in live_entries if tv_strikes.get(e.url, 0) == 0]
        verified_live = [e for e in clean_live if tv_verified_at.get(e.url, 0) > 0]
        if len(verified_live) >= 50:
            clean_live = verified_live
        arch_sorted = sorted(clean_arch, key=lambda e: channel_sort_key(e, order_map))
        live_sorted = sorted(clean_live, key=lambda e: channel_sort_key(e, order_map))
        combined_lines = [EPG_HEADER]
        for e in arch_sorted + live_sorted:
            clean_name = clean_channel_name(e.name)
            ext = set_group_title(replace_extinf_name(e.extinf, clean_name), e.group)
            ext = normalize_epg_attrs(ext, clean_name)
            combined_lines.append(ext)
            for ex in e.extra_lines:
                combined_lines.append(ex)
            combined_lines.append(e.url)
        COMBINED_PLAYLIST.write_text("\n".join(combined_lines) + "\n", encoding="utf-8")
        print(f"[LLM-Only] Готово! Категорий: {len(categories)} | Архив: {len(archive_entries)} | Live: {len(live_entries)}")
        return

    blocked_keys = load_blocked_channel_keys()
    before_reg = len(archive_entries) + len(live_entries)
    archive_entries = [
        e for e in archive_entries
        if not is_wrong_region_or_tz(e.name, e.group)
        and not is_foreign_or_non_russian(e.name, e.group)
        and canon_key(e.name) not in blocked_keys
    ]
    live_entries = [
        e for e in live_entries
        if not is_wrong_region_or_tz(e.name, e.group)
        and not is_foreign_or_non_russian(e.name, e.group)
        and canon_key(e.name) not in blocked_keys
    ]
    dropped_reg = before_reg - (len(archive_entries) + len(live_entries))
    if dropped_reg:
        print(f"[Регион/язык] удалено нерусских и несамарских каналов: {dropped_reg}")

    # Никаких искусственных лимитов на число каналов: остаются все, кто проходит 100% проверку работоспособности

    archive_keys = {canon_key(e.name) for e in archive_entries if canon_key(e.name)}
    live_entries = [e for e in live_entries if canon_key(e.name) not in archive_keys]
    live_keys = {canon_key(e.name) for e in live_entries if canon_key(e.name)}
    all_existing_keys = archive_keys | live_keys

    def sanitize_reserve_pool(raw_pool: dict[str, list[dict]]) -> tuple[dict[str, list[dict]], int]:
        """Очищает reserve_pool.json от VOD-фильмов, устаревших (> RESERVE_TTL_DAYS) зеркал и переиндексирует ключи."""
        cleaned: dict[str, dict[str, dict]] = {}
        cutoff_ts = time.time() - RESERVE_TTL_DAYS * 86400
        dropped = 0
        for old_k, items in raw_pool.items():
            if not isinstance(items, list):
                continue
            for m in items:
                if not isinstance(m, dict):
                    continue
                u = str(m.get("url") or "").strip()
                n = str(m.get("name") or "").strip()
                if not u or is_vod_entry(n, "", u) or is_wrong_region_or_tz(n, "") or is_foreign_or_non_russian(n, ""):
                    dropped += 1
                    continue
                chk = str(m.get("checked_at") or "")
                if chk:
                    try:
                        dt = datetime.fromisoformat(chk.replace("Z", "+00:00"))
                        if dt.timestamp() < cutoff_ts:
                            dropped += 1
                            continue
                    except Exception:
                        pass
                new_k = canon_key(n) if n else old_k
                if len(new_k) < 2:
                    dropped += 1
                    continue
                cleaned.setdefault(new_k, {})[u] = m
        out: dict[str, list[dict]] = {}
        for k, by_url in cleaned.items():
            out[k] = sorted(
                by_url.values(),
                key=lambda m: (
                    -int(m.get("has_archive", False)),
                    -int(m.get("tv_verified", False)),
                    -int(m.get("height", 0)),
                    -int(m.get("bitrate_kbps", 0)),
                    -float(m.get("score", 0.0)),
                ),
            )[:MAX_MIRRORS_PER_CHANNEL]
        return out, dropped

    reserve_pool: dict[str, list[dict]] = {}
    if RESERVE_POOL_FILE.exists():
        try:
            raw_pool = json.loads(RESERVE_POOL_FILE.read_text(encoding="utf-8"))
            if isinstance(raw_pool, dict):
                reserve_pool, dropped_vod = sanitize_reserve_pool(raw_pool)
                if dropped_vod:
                    print(f"[Reserve] автоочистка пула: убрано {dropped_vod} VOD/устаревших зеркал, осталось {len(reserve_pool)} каналов")
        except Exception:
            reserve_pool = {}

    if not LINKS_FILE.exists():
        print("Файл links.txt не найден — выход.")
        return

    all_links = [
        line.strip()
        for line in LINKS_FILE.read_text(encoding="utf-8", errors="ignore").splitlines()
        if line.strip() and not line.strip().startswith("#")
    ]

    source_stats: dict[str, dict] = {}
    if SOURCE_STATS_FILE.exists():
        try:
            raw_ss = json.loads(SOURCE_STATS_FILE.read_text(encoding="utf-8"))
            if isinstance(raw_ss, dict):
                source_stats = raw_ss
        except Exception:
            source_stats = {}

    # Рейтинг источников: половина бюджета — лучшие по отдаче русских/архивных каналов, половина — ротация остальных
    top_quota = args.max_sources // 2
    scored_sources = sorted(
        [u for u in all_links if u in source_stats],
        key=lambda u: -(
            int(source_stats[u].get("arch", 0)) * 3
            + int(source_stats[u].get("ru", 0))
            - int(source_stats[u].get("fails", 0)) * 50
        ),
    )
    top_selected = scored_sources[:top_quota]
    top_set = set(top_selected)
    rest_links = [u for u in all_links if u not in top_set]

    day_idx = int(time.time() // 86400)
    rot_need = max(0, args.max_sources - len(top_selected))
    offset = (day_idx * max(rot_need, 1)) % max(len(rest_links), 1)
    rot_selected = (rest_links[offset:] + rest_links[:offset])[:rot_need] if rest_links else []
    selected_sources = top_selected + rot_selected

    print(f"Сканирование {len(selected_sources)} источников из {len(all_links)} (топ-рейтинг: {len(top_selected)}, ротация: {len(rot_selected)})...")

    discovered_by_key: dict[str, list[ChannelEntry]] = {}
    with ThreadPoolExecutor(max_workers=DOWNLOAD_WORKERS) as pool:
        future_map = {pool.submit(fetch_source, u): u for u in selected_sources}
        for fut in as_completed(future_map):
            src_url = future_map[fut]
            try:
                body = fut.result()
            except Exception:
                st = source_stats.setdefault(src_url, {"ru": 0, "arch": 0, "fails": 0})
                st["fails"] = int(st.get("fails", 0)) + 1
                continue
            ru_cnt = 0
            arch_cnt = 0
            for entry in parse_m3u(body):
                if not is_russian_or_cis_channel(entry.name, entry.group):
                    continue
                if is_vod_entry(entry.name, entry.group, entry.url):
                    continue
                if is_wrong_region_or_tz(entry.name, entry.group):
                    continue
                ru_cnt += 1
                if entry.has_archive:
                    arch_cnt += 1
                k = canon_key(entry.name)
                if len(k) < 2:
                    continue
                bucket = discovered_by_key.setdefault(k, [])
                if len(bucket) < 12 and all(x.url != entry.url for x in bucket):
                    bucket.append(entry)
            source_stats[src_url] = {"ru": ru_cnt, "arch": arch_cnt, "fails": 0}

    all_links_set = set(all_links)
    source_stats = {u: v for u, v in source_stats.items() if u in all_links_set}
    SOURCE_STATS_FILE.write_text(json.dumps(source_stats, ensure_ascii=False, indent=1), encoding="utf-8")

    # Также автоматически подхватываем локальные .m3u/.m3u8 файлы из local_sources/ (Telegram Telethon и ручные файлы)
    if LOCAL_SOURCES_DIR.exists():
        local_files = [
            p for p in LOCAL_SOURCES_DIR.iterdir()
            if p.is_file() and p.name.lower().endswith((".m3u", ".m3u8", ".m3u.gz"))
        ]
        if local_files:
            local_cnt = 0
            for lf in local_files:
                try:
                    raw_b = lf.read_bytes()
                    if lf.name.lower().endswith(".gz"):
                        raw_b = gzip.decompress(raw_b)
                    body = raw_b.decode("utf-8", errors="ignore")
                    for entry in parse_m3u(body):
                        if not is_russian_or_cis_channel(entry.name, entry.group):
                            continue
                        if is_vod_entry(entry.name, entry.group, entry.url):
                            continue
                        if is_wrong_region_or_tz(entry.name, entry.group):
                            continue
                        k = canon_key(entry.name)
                        if len(k) < 2:
                            continue
                        bucket = discovered_by_key.setdefault(k, [])
                        if len(bucket) < 12 and all(x.url != entry.url for x in bucket):
                            bucket.append(entry)
                            local_cnt += 1
                except Exception:
                    continue
            print(f"[LocalSources] обработано локальных файлов: {len(local_files)}, добавлено кандидатов: {local_cnt}")

    print(f"Собрано уникальных каналов-кандидатов: {len(discovered_by_key)}")

    # В каждом ведре кандидатов сначала ставим потоки с архивом
    for k, bucket in discovered_by_key.items():
        bucket.sort(key=lambda e: -int(e.has_archive))

    urls_to_check: dict[str, tuple[str, ChannelEntry]] = {}
    for k in all_existing_keys:
        for entry in discovered_by_key.get(k, [])[:6]:
            urls_to_check.setdefault(entry.url, (k, entry))

    new_keys = [k for k in discovered_by_key if k not in all_existing_keys]
    # Приоритет проверки новых каналов: сначала те, у кого есть архив, затем по числу источников
    new_keys.sort(
        key=lambda k: (
            -int(any(e.has_archive for e in discovered_by_key[k])),
            -len(discovered_by_key[k]),
        )
    )
    for k in new_keys[: args.max_new * 4]:
        for entry in discovered_by_key[k][:4]:
            urls_to_check.setdefault(entry.url, (k, entry))

    print(f"1-я проверка (для общего резервного пула): {len(urls_to_check)} URL...")
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    checked_by_key: dict[str, list[tuple[dict, ChannelEntry]]] = {}

    with ThreadPoolExecutor(max_workers=CHECK_WORKERS) as pool:
        future_map = {pool.submit(evaluate_stream, u): (u, meta) for u, meta in urls_to_check.items()}
        for fut in as_completed(future_map):
            _, (k, entry) = future_map[fut]
            try:
                metrics = fut.result()
            except Exception:
                metrics = None
            if metrics is not None:
                checked_by_key.setdefault(k, []).append((metrics, entry))

    def upsert_reserve(k: str, items: list[tuple[dict, ChannelEntry]]) -> None:
        """Обновляет резервный пул канала с автоматическим отбором до 6 лучших зеркал по качеству."""
        existing_mirrors = {m["url"]: m for m in reserve_pool.get(k, []) if isinstance(m, dict) and "url" in m}
        for info, entry in items:
            prev = existing_mirrors.get(entry.url, {})
            existing_mirrors[entry.url] = {
                "url": entry.url,
                "name": entry.name,
                "score": float(info.get("score", 0.0)),
                "height": int(info.get("height", 0)) or int(prev.get("height", 0)),
                "bitrate_kbps": int(info.get("bitrate_kbps", 0)) or int(prev.get("bitrate_kbps", 0)),
                "latency_ms": int(info.get("latency_ms", 0)),
                "has_archive": entry.has_archive,
                "tv_verified": bool(info.get("tv_verified", prev.get("tv_verified", False))),
                "checked_at": now_iso,
            }
        merged = sorted(
            existing_mirrors.values(),
            key=lambda m: (
                -int(m.get("has_archive", False)),
                -int(m.get("tv_verified", False)),
                -int(m.get("height", 0)),
                -int(m.get("bitrate_kbps", 0)),
                -float(m.get("score", 0.0)),
            ),
        )[:MAX_MIRRORS_PER_CHANNEL]
        reserve_pool[k] = merged

    # Все рабочие потоки после 1-й проверки попадают в общий резервный пул с отбором по качеству
    for k, scored_list in checked_by_key.items():
        upsert_reserve(k, scored_list)

    # 1. Автоповышение (live -> архив) в параллельном пуле (с ограничением MAX_PROMOTE_PER_RUN)
    promoted = 0
    tv_rejected = 0
    promote_jobs: list[tuple[int, str, ChannelEntry, list[tuple[dict, ChannelEntry]]]] = []
    for idx, entry in enumerate(live_entries):
        k = canon_key(entry.name)
        arch_candidates = [x for x in checked_by_key.get(k, []) if x[1].has_archive]
        if arch_candidates and k not in archive_keys:
            promote_jobs.append((idx, k, entry, arch_candidates))

    promoted_indices: set[int] = set()
    if promote_jobs:
        with ThreadPoolExecutor(max_workers=TV_VERIFY_WORKERS) as pool:
            futs = {
                pool.submit(select_best_tv_verified_mirrors, cands, True): (idx, k, entry)
                for idx, k, entry, cands in promote_jobs[:MAX_PROMOTE_PER_RUN]
            }
            for fut in as_completed(futs):
                idx, k, entry = futs[fut]
                try:
                    best_arch, reason, passed_list = fut.result()
                except Exception:
                    best_arch, reason, passed_list = None, "ошибка", []
                if best_arch and k not in archive_keys:
                    upsert_reserve(k, passed_list)
                    best_arch.group = entry.group or classify_channel(best_arch.name, categories)
                    archive_entries.append(best_arch)
                    archive_keys.add(k)
                    promoted_indices.add(idx)
                    promoted += 1
                    print(f"  [TV-OK ↑ архив] {best_arch.name} ({reason}, проверено зеркал: {len(passed_list)})")
                else:
                    tv_rejected += 1

    live_entries = [e for idx, e in enumerate(live_entries) if idx not in promoted_indices]
    live_keys = {canon_key(e.name) for e in live_entries if canon_key(e.name)}

    # 2. Новые каналы: проходят ВСЕ проверки -> если зеркал несколько, отбираются между собой по качеству ->
    #    победитель идёт в основной плейлист, остальные TV-годные зеркала остаются в reserve_pool.json
    added_archive = 0
    added_live = 0

    # Проход 1: новые каналы с архивом
    arch_new_keys = [
        k for k in new_keys
        if k not in archive_keys and any(e.has_archive for _, e in checked_by_key.get(k, []))
    ]
    print(f"2-я ступень TV-проверки и отбор лучшего качества (архивные новинки): {len(arch_new_keys)} каналов...")
    pool = ThreadPoolExecutor(max_workers=TV_VERIFY_WORKERS)
    try:
        futs = {
            pool.submit(select_best_tv_verified_mirrors, checked_by_key[k], True): k
            for k in arch_new_keys[: args.max_new * 2]
        }
        for fut in as_completed(futs):
            k = futs[fut]
            if added_archive >= args.max_new:
                for pending in futs:
                    pending.cancel()
                break
            best, reason, passed_list = fut.result()
            if best:
                upsert_reserve(k, passed_list)
                best.group = classify_channel(best.name, categories)
                archive_entries.append(best)
                archive_keys.add(k)
                added_archive += 1
                print(f"  [TV-OK + архив] {best.name} -> {best.group} ({reason}, из {len(passed_list)} TV-зеркал)")
            else:
                tv_rejected += 1
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    # Проход 2: новые каналы без архива (на остаток лимита, без пересечений с архивом)
    slots_left = max(0, args.max_new - added_archive)
    if slots_left > 0:
        live_new_keys = [
            k for k in new_keys
            if k not in archive_keys and k not in live_keys
            and any(not e.has_archive for _, e in checked_by_key.get(k, []))
        ]
        print(f"2-я ступень TV-проверки и отбор лучшего качества (live-новинки): {len(live_new_keys)} каналов...")
        pool = ThreadPoolExecutor(max_workers=TV_VERIFY_WORKERS)
        try:
            futs = {
                pool.submit(select_best_tv_verified_mirrors, checked_by_key[k], False): k
                for k in live_new_keys[: slots_left * 2]
            }
            for fut in as_completed(futs):
                k = futs[fut]
                if added_live >= slots_left:
                    for pending in futs:
                        pending.cancel()
                    break
                best, reason, passed_list = fut.result()
                if best:
                    upsert_reserve(k, passed_list)
                    best.group = classify_channel(best.name, categories)
                    live_entries.append(best)
                    live_keys.add(k)
                    added_live += 1
                    print(f"  [TV-OK + live] {best.name} -> {best.group} ({reason}, из {len(passed_list)} TV-зеркал)")
                else:
                    tv_rejected += 1
        finally:
            pool.shutdown(wait=False, cancel_futures=True)

    # 3. Финальная жёсткая дедупликация: 0 дублей внутри и 0 пересечений между архивом и live
    dedup_archive: list[ChannelEntry] = []
    seen_arch: set[str] = set()
    for e in archive_entries:
        k = canon_key(e.name)
        if k and k not in seen_arch:
            seen_arch.add(k)
            dedup_archive.append(e)
    archive_entries = dedup_archive

    dedup_live: list[ChannelEntry] = []
    seen_live: set[str] = set()
    for e in live_entries:
        k = canon_key(e.name)
        if k and k not in seen_arch and k not in seen_live:
            seen_live.add(k)
            dedup_live.append(e)
    live_entries = dedup_live

    # 3.5. Умный аудит: память проверок + автоблокировка протухших токенов + лечение перед удалением + Rollback Guard
    orig_archive_snapshot = list(archive_entries)
    orig_live_snapshot = list(live_entries)

    tv_strikes: dict[str, int] = {}
    if TV_STRIKES_FILE.exists():
        try:
            tv_strikes = json.loads(TV_STRIKES_FILE.read_text(encoding="utf-8"))
        except Exception:
            tv_strikes = {}

    tv_verified_at: dict[str, int] = {}
    if TV_VERIFIED_FILE.exists():
        try:
            raw_v = json.loads(TV_VERIFIED_FILE.read_text(encoding="utf-8"))
            if isinstance(raw_v, dict):
                tv_verified_at = {str(k): int(v) for k, v in raw_v.items()}
        except Exception:
            tv_verified_at = {}

    # Быстрая 100% предпроверка ВСЕХ live-каналов с попыткой лечения из резерва ДО удаления
    fast_live_healed = 0
    fast_live_removed = 0
    if live_entries:
        print(f"Быстрая 100% проверка живости и скорости всех live-каналов ({len(live_entries)} шт)...")
        fast_ok: dict[int, bool] = {}

        def _fast_live_check(u: str) -> bool:
            if CIRCUIT_BREAKER.is_tripped(u):
                return False
            clean, reason, http_ms = check_stub_url_or_playlist(u)
            if not clean:
                CIRCUIT_BREAKER.record_fail(u, hard_fail=True, reason=reason)
                return False
            if http_ms > TV_MAX_HTTP_LATENCY_MS:
                CIRCUIT_BREAKER.record_fail(u, hard_fail=False, reason="slow")
                return False
            ok_ev = evaluate_stream(u, require_live=True) is not None
            if ok_ev:
                CIRCUIT_BREAKER.record_ok(u)
            else:
                CIRCUIT_BREAKER.record_fail(u, hard_fail=False, reason="dead")
            return ok_ev

        with ThreadPoolExecutor(max_workers=CHECK_WORKERS) as fpool:
            fmap = {fpool.submit(_fast_live_check, e.url): i for i, e in enumerate(live_entries)}
            for fut in as_completed(fmap):
                idx = fmap[fut]
                try:
                    fast_ok[idx] = bool(fut.result())
                except Exception:
                    fast_ok[idx] = False

        # Для провалившихся на 2-м страйке сначала пытаемся найти замену в reserve_pool (параллельно)
        fast_heal_jobs: dict[int, list[tuple[dict, ChannelEntry]]] = {}
        for idx, e in enumerate(live_entries):
            if fast_ok.get(idx, False):
                continue
            if tv_strikes.get(e.url, 0) + 1 >= NETWORK_STRIKE_LIMIT:
                k = canon_key(e.name)
                cands: list[tuple[dict, ChannelEntry]] = []
                seen_u = {e.url}
                for m, ce in checked_by_key.get(k, []):
                    if ce.url not in seen_u:
                        seen_u.add(ce.url)
                        cands.append((m, ce))
                for r in reserve_pool.get(k, []):
                    ru = str(r.get("url") or "").strip()
                    if ru and ru not in seen_u:
                        seen_u.add(ru)
                        cands.append((r, ChannelEntry(e.name, e.extinf, ru, e.group, bool(r.get("has_archive", False)), list(e.extra_lines))))
                if cands:
                    fast_heal_jobs[idx] = cands

        fast_healed_map: dict[int, ChannelEntry] = {}
        if fast_heal_jobs:
            with ThreadPoolExecutor(max_workers=TV_VERIFY_WORKERS) as fhpool:
                futs = {
                    fhpool.submit(select_best_tv_verified_mirrors, cands, None, 2): idx
                    for idx, cands in list(fast_heal_jobs.items())[:120]
                }
                for fut in as_completed(futs):
                    idx = futs[fut]
                    try:
                        rep, _, _ = fut.result()
                        if rep:
                            rep.group = live_entries[idx].group
                            fast_healed_map[idx] = rep
                    except Exception:
                        pass

        survived_live: list[ChannelEntry] = []
        for idx, e in enumerate(live_entries):
            if fast_ok.get(idx, False):
                survived_live.append(e)
            elif idx in fast_healed_map:
                rep = fast_healed_map[idx]
                tv_strikes.pop(e.url, None)
                tv_verified_at[rep.url] = int(time.time())
                survived_live.append(rep)
                fast_live_healed += 1
            else:
                st = tv_strikes.get(e.url, 0) + 1
                if st >= NETWORK_STRIKE_LIMIT:
                    tv_strikes.pop(e.url, None)
                    fast_live_removed += 1
                else:
                    tv_strikes[e.url] = st
                    survived_live.append(e)
        live_entries = survived_live
        if fast_live_healed or fast_live_removed:
            print(f"  [Fast-Live] вылечено из резерва: {fast_live_healed}, удалено мёртвых: {fast_live_removed}, осталось: {len(live_entries)}")

    arch_budget = (
        max(10, args.audit_existing // 2)
        if args.no_full_archive_audit
        else len(archive_entries)
    )
    live_budget = max(0, args.audit_existing)
    archive_entries, arch_healed, arch_removed, arch_upgraded = audit_existing_playlist(
        archive_entries, True, reserve_pool, checked_by_key, tv_strikes, arch_budget, "архив", True, tv_verified_at
    )
    live_entries, live_healed, live_removed, live_upgraded = audit_existing_playlist(
        live_entries, False, reserve_pool, checked_by_key, tv_strikes, live_budget, "live", True, tv_verified_at
    )
    live_healed += fast_live_healed
    live_removed += fast_live_removed

    # Rollback Guard: срабатывает ТОЛЬКО при реальном обрыве интернета (когда выжило <15 архивных или <50 live-каналов),
    # но НЕ мешает массовой зачистке мёртвых/иностранных/заглушек, если сотни рабочих каналов прошли проверку
    if len(orig_archive_snapshot) >= 30 and len(archive_entries) < min(15, int(len(orig_archive_snapshot) * 0.15)):
        print(f"[GUARD] Аварийная защита (обрыв сети): архив просел с {len(orig_archive_snapshot)} до {len(archive_entries)} — оставляем прошлую копию!")
        archive_entries = orig_archive_snapshot
    if len(orig_live_snapshot) >= 50 and len(live_entries) < min(50, int(len(orig_live_snapshot) * 0.1)):
        print(f"[GUARD] Аварийная защита (обрыв сети): live просел с {len(orig_live_snapshot)} до {len(live_entries)} — оставляем прошлую копию!")
        live_entries = orig_live_snapshot

    # Вычищаем протухшие токены Circuit Breaker прямо из reserve_pool.json
    if CIRCUIT_BREAKER.tripped:
        purged_cb = 0
        for k in list(reserve_pool.keys()):
            kept_m = [m for m in reserve_pool[k] if not CIRCUIT_BREAKER.is_tripped(str(m.get("url") or ""))]
            purged_cb += len(reserve_pool[k]) - len(kept_m)
            if kept_m:
                reserve_pool[k] = kept_m
            else:
                reserve_pool.pop(k, None)
        print(f"[CircuitBreaker] заблокировано протухших токенов/серверов: {len(CIRCUIT_BREAKER.tripped)}, очищено из резерва: {purged_cb} зеркал")

    active_urls = {e.url for e in archive_entries} | {e.url for e in live_entries}
    tv_strikes = {u: cnt for u, cnt in tv_strikes.items() if u in active_urls and cnt < NETWORK_STRIKE_LIMIT}
    TV_STRIKES_FILE.write_text(json.dumps(tv_strikes, ensure_ascii=False, indent=1), encoding="utf-8")
    tv_verified_at = {u: ts for u, ts in tv_verified_at.items() if u in active_urls}
    TV_VERIFIED_FILE.write_text(json.dumps(tv_verified_at, ensure_ascii=False, indent=1), encoding="utf-8")

    # 3B. История стабильности источников (.url_stability.json) для папки «⭐ Стабильные»
    now_ts = int(time.time())
    url_stability: dict[str, dict] = {}
    if URL_STABILITY_FILE.exists():
        try:
            raw_us = json.loads(URL_STABILITY_FILE.read_text(encoding="utf-8"))
            if isinstance(raw_us, dict):
                url_stability = raw_us
        except Exception:
            url_stability = {}
    new_stability: dict[str, dict] = {}
    for u in active_urls:
        prev = url_stability.get(u) if isinstance(url_stability.get(u), dict) else {}
        if tv_strikes.get(u, 0) > 0:
            new_stability[u] = {"first_ok": now_ts, "last_ok": int(prev.get("last_ok", 0)), "streak": 0}
        else:
            first_ok = int(prev.get("first_ok") or tv_verified_at.get(u) or now_ts)
            streak = int(prev.get("streak") or 0) + 1
            new_stability[u] = {"first_ok": first_ok, "last_ok": now_ts, "streak": streak}
    URL_STABILITY_FILE.write_text(json.dumps(new_stability, ensure_ascii=False, indent=1), encoding="utf-8")

    # 4. Запускаем LLM-редактор категорий (досортировка «Другие русские», создание/очистка категорий)
    if not args.skip_llm:
        run_llm_category_editor(archive_entries + live_entries, categories)

    save_categories(categories)
    cat_order = build_category_order(categories)

    write_m3u(ARCHIVE_PLAYLIST, archive_entries, cat_order)
    write_m3u(LIVE_PLAYLIST, live_entries, cat_order)

    # Общий плейлист:
    # 1) ❤️ Мои каналы (из .favorites_tv.json, синхронизируется с Telegram-ботом)
    # 2) ⭐ Стабильные (проверенные без сбоев 3+ дня/прогона и без временных токенов)
    # 3) Основные категории: строго сначала архив, затем live
    # 4) 🛡 Резерв (запасные зеркала строго с ДРУГОГО сервера/домена из reserve_pool.json)
    order_map = {cat: idx for idx, cat in enumerate(cat_order)}
    clean_arch = [e for e in archive_entries if tv_strikes.get(e.url, 0) == 0]
    clean_live = [e for e in live_entries if tv_strikes.get(e.url, 0) == 0]
    verified_live = [e for e in clean_live if tv_verified_at.get(e.url, 0) > 0]
    if len(verified_live) >= 50:
        clean_live = verified_live
    arch_sorted = sorted(clean_arch, key=lambda e: channel_sort_key(e, order_map))
    live_sorted = sorted(clean_live, key=lambda e: channel_sort_key(e, order_map))
    all_main_entries = arch_sorted + live_sorted

    combined_lines = [EPG_HEADER]

    def _emit_entry(entry: ChannelEntry, group_override: str | None = None, name_override: str | None = None, url_override: str | None = None) -> None:
        c_name = clean_channel_name(entry.name)
        disp_name = name_override or c_name
        grp = group_override or entry.group
        u_final = url_override or entry.url
        ext = set_group_title(replace_extinf_name(entry.extinf, disp_name), grp)
        ext = normalize_epg_attrs(ext, c_name)
        ext = normalize_catchup_attrs(ext, u_final, entry.has_archive)
        combined_lines.append(ext)
        for ex in entry.extra_lines:
            combined_lines.append(ex)
        combined_lines.append(u_final)

    # Блок 1: ❤️ Мои каналы (синхронизация с Telegram-ботом)
    fav_keys: list[str] = []
    fav_matched_entries: list[ChannelEntry] = []
    if FAVORITES_TV_FILE.exists():
        try:
            raw_fav = json.loads(FAVORITES_TV_FILE.read_text(encoding="utf-8"))
            if isinstance(raw_fav, list):
                fav_keys = [canon_key(str(x)) for x in raw_fav if str(x).strip()]
        except Exception:
            fav_keys = []
    if fav_keys:
        by_ck = {canon_key(clean_channel_name(e.name)): e for e in all_main_entries}
        seen_fav: set[str] = set()
        for fk in fav_keys:
            if fk in by_ck and fk not in seen_fav:
                seen_fav.add(fk)
                fav_matched_entries.append(by_ck[fk])
                _emit_entry(by_ck[fk], group_override="❤️ Мои каналы")

    # Блок 2: ⭐ Стабильные (без временных токенов, 0 страйков, 3+ дня или 3+ чистых прогона)
    stable_entries: list[ChannelEntry] = []
    for e in arch_sorted + live_sorted:
        if has_expiring_token(e.url):
            continue
        st_rec = new_stability.get(e.url, {})
        age_days = (now_ts - int(st_rec.get("first_ok", now_ts))) / 86400.0
        streak = int(st_rec.get("streak", 0))
        if (age_days >= 3.0 or streak >= 3) and (e.has_archive or len(stable_entries) < 80):
            stable_entries.append(e)
    # Если база стабильности только стартовала (< 15 каналов), берём лучшие архивные без временных токенов
    if len(stable_entries) < 15:
        seen_st = {e.url for e in stable_entries}
        for e in arch_sorted:
            if e.url not in seen_st and not has_expiring_token(e.url):
                stable_entries.append(e)
                seen_st.add(e.url)
                if len(stable_entries) >= 40:
                    break
    for e in stable_entries[:80]:
        _emit_entry(e, group_override="⭐ Стабильные")

    # Блок 3: Все основные категории (архив -> live)
    for e in all_main_entries:
        _emit_entry(e)

    # Блок 4: 🛡 Резерв (строго с ДРУГОГО домена/сервера для Избранных + Архивных + Флагманов)
    reserve_targets: list[ChannelEntry] = []
    seen_rt: set[str] = set()
    for e in fav_matched_entries + arch_sorted + [x for x in live_sorted if _channel_flagship_rank(x.name, x.group) < 20]:
        ck = canon_key(clean_channel_name(e.name))
        if ck not in seen_rt:
            seen_rt.add(ck)
            reserve_targets.append(e)

    reserve_added_cnt = 0
    for e in reserve_targets:
        ck = canon_key(clean_channel_name(e.name))
        mirrors = reserve_pool.get(ck) or []
        if not mirrors:
            continue
        main_host = url_host(e.url)
        # Отбираем только зеркала с ДРУГОГО домена/сервера и не в Circuit Breaker
        diff_host_mirrors = []
        for m in mirrors:
            mu = str(m.get("url") or "").strip()
            if not mu or mu == e.url or CIRCUIT_BREAKER.is_tripped(mu):
                continue
            mh = url_host(mu)
            if main_host and mh == main_host:
                continue
            diff_host_mirrors.append(m)
        if not diff_host_mirrors:
            continue
        diff_host_mirrors.sort(
            key=lambda m: (
                -int(bool(m.get("has_archive", False))),
                int(has_expiring_token(str(m.get("url") or ""))),
                -float(m.get("score", 0.0)),
            )
        )
        best_r = diff_host_mirrors[0]
        ru = str(best_r.get("url") or "").strip()
        r_arch = bool(best_r.get("has_archive", False))
        r_ext = str(best_r.get("extinf") or e.extinf)
        r_entry = ChannelEntry(
            name=e.name,
            extinf=r_ext,
            url=ru,
            group="🛡 Резерв",
            has_archive=r_arch,
            extra_lines=list(e.extra_lines),
        )
        c_name = clean_channel_name(e.name)
        _emit_entry(r_entry, group_override="🛡 Резерв", name_override=f"{c_name} [Резерв]", url_override=ru)
        reserve_added_cnt += 1

    print(f"[Archive-Shield] ❤️ Мои каналы: {len(fav_matched_entries)} | ⭐ Стабильные: {min(len(stable_entries), 80)} | 🛡 Резерв (другой сервер): {reserve_added_cnt}")
    COMBINED_PLAYLIST.write_text("\n".join(combined_lines) + "\n", encoding="utf-8")
    RESERVE_POOL_FILE.write_text(
        json.dumps(reserve_pool, ensure_ascii=False, indent=1),
        encoding="utf-8",
    )

    summary_msg = (
        f"Готово! Аудит: вылечено {arch_healed + live_healed}, HD-апгрейд {arch_upgraded + live_upgraded}, удалено {arch_removed + live_removed} | Повышено в архив: {promoted} | Новых (TV-OK): +{added_archive} (архив), "
        f"+{added_live} (live) | Отсеяно на TV-проверке: {tv_rejected} | Пересечений: 0 | Категорий: {len(categories)} | "
        f"Каналов в reserve_pool.json: {len(reserve_pool)}"
    )
    print(summary_msg)

    tg_bot = os.environ.get("TG_BOT_TOKEN", "").strip()
    tg_chat = os.environ.get("TG_CHAT_ID", "").strip()
    if tg_bot and tg_chat:
        try:
            tg_text = (
                f"📺 Akivra-IPTV обновлён!\n"
                f"• Архив: {len(archive_entries)} | Live: {len(live_entries)} | Всего: {len(archive_entries) + len(live_entries)}\n"
                f"• Вылечено: {arch_healed + live_healed} | HD-апгрейд: {arch_upgraded + live_upgraded} | Удалено: {arch_removed + live_removed}\n"
                f"• Новых TV-OK: +{added_archive} (архив), +{added_live} (live)"
            )
            req = urllib.request.Request(
                f"https://api.telegram.org/bot{tg_bot}/sendMessage",
                data=json.dumps({"chat_id": tg_chat, "text": tg_text}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            urllib.request.urlopen(req, timeout=10).read()
        except Exception as e:
            print(f"[TG-Notify] не удалось отправить отчёт: {e}")


if __name__ == "__main__":
    main()