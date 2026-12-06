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
RESERVE_POOL_FILE = Path("reserve_pool.json")
CATEGORIES_FILE = Path("categories.json")
TV_STRIKES_FILE = Path(".tv_strikes.json")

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
LLM_MODEL = os.environ.get("LLM_MODEL", "gemini-2.5-flash").strip()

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
    "Другие русские",
}

USER_AGENT = "Mozilla/5.0 (SmartHub; SMART-TV; U; Linux/SmartTV) AppleWebKit/537.36"
BAD_CODECS = ("av01", "vp09", "vp9", "hev1", "hvc1")

# Строгая 2-я ступень проверки перед добавлением в основной плейлист (Samsung Tizen / OTT-Play FOSS)
TV_ALLOWED_VIDEO_CODECS = {"h264", "mpeg2video"}
TV_BLOCKED_AUDIO_CODECS = {"opus", "vorbis", "dts", "flac"}
TV_MIN_HEIGHT = 240
TV_MAX_SAFE_BITRATE_KBPS = 25000
TV_PROBE_TIMEOUT = 10
TV_MOTION_TIMEOUT = 14
TV_VERIFY_WORKERS = 12
DEFAULT_AUDIT_EXISTING = 80
NETWORK_STRIKE_LIMIT = 2

# Слова-маркеры заглушек ("Subscription expired", AntiFriz, бан, техработы и т.д.)
STUB_URL_KEYWORDS = (
    "expired", "antifriz", "stub", "blocked", "denied", "no_access",
    "nosub", "no_sub", "subscribe", "payment", "banned", "ban.",
    "offline", "placeholder", "maintenance", "error.m3u", "error.ts",
    "error.mp4", "plug.ts", "dummy", "limit_exceeded",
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
    for cat_name, keywords in categories.items():
        if cat_name == "Другие русские" or not keywords:
            continue
        for kw in keywords:
            if _kw_matches(kw, nl):
                return cat_name
    return "Другие русские"


_CYR_TRANSLATE = str.maketrans({"ё": "е", "і": "и", "ї": "и", "є": "е", "ґ": "г", "ў": "у"})


def canon_key(name: str) -> str:
    s = name.lower().translate(_CYR_TRANSLATE)
    s = re.sub(r"\[[^\]]*\]|\([^)]*\)", " ", s)
    s = re.sub(r"\b(hd|fhd|uhd|4k|sd|hq|ru|rus|tv|тв|orig|original|50|60|fps|hevc|h265)\b", " ", s)
    s = re.sub(r"[^a-zа-я0-9]+", "", s)
    return s.strip()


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
    return False


RU_LATIN_RE = re.compile(
    r"\b(russia|russian|russkiy|rus|ru|belarus|kazakhstan|qazaqstan|ukraine|viju|tv1000|eurosport|discovery|khl|amedia|filmbox|star cinema|epic drama)\b",
    re.IGNORECASE,
)


def is_russian_or_cis_channel(name: str, group: str) -> bool:
    blob = f"{name} {group}"
    if re.search(r"[А-Яа-яЁё]", blob):
        return True
    return bool(RU_LATIN_RE.search(blob))


# ============================================================
# LLM-РЕДАКТОР КАТЕГОРИЙ (КОНТРОЛИРУЕМАЯ АВТОНОМИЯ)
# ============================================================
def call_llm_json(system_prompt: str, user_prompt: str, timeout: int = 45) -> dict | None:
    if not LLM_API_KEY:
        return None
    payload = json.dumps(
        {
            "model": LLM_MODEL,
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


def write_m3u(path: Path, entries: list[ChannelEntry], cat_order: list[str]) -> None:
    order_map = {cat: idx for idx, cat in enumerate(cat_order)}
    entries_sorted = sorted(
        entries,
        key=lambda e: (order_map.get(e.group, len(order_map)), e.name.lower()),
    )
    out = ["#EXTM3U"]
    for e in entries_sorted:
        out.append(set_group_title(e.extinf, e.group))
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
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=STREAM_TIMEOUT) as resp:
            if resp.status != 200:
                return None
            final_url = resp.geturl()
            chunk = resp.read(65536)
    except Exception:
        return None

    elapsed = max(time.monotonic() - t0, 0.05)
    latency_ms = int(elapsed * 1000)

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
        req2 = urllib.request.Request(next_url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req2, timeout=STREAM_TIMEOUT) as resp2:
            if resp2.status != 200:
                return None
            seg = resp2.read(4096)
            if not (looks_like_video(seg) or b"#EXTM3U" in seg.upper()):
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
        if any(tag in pix_fmt for tag in ("10le", "10be", "p10", "12le", "12be")):
            reject_reason = f"несовместимый 10-bit профиль ({pix_fmt})"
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

    # Если аудиодорожки есть, хотя бы одна должна быть совместимой с Tizen
    if audio_streams:
        audio_codecs = {str(a.get("codec_name", "")).lower() for a in audio_streams}
        if audio_codecs and audio_codecs.issubset(TV_BLOCKED_AUDIO_CODECS):
            return False, {"reason": f"несовместимый аудиокодек: {','.join(sorted(audio_codecs))}", "hard_fail": True}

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


def check_stub_url_or_playlist(url: str) -> tuple[bool, str]:
    """
    Быстрый детектор заглушек по URL, редиректу и зацикленным сегментам HLS.
    Возвращает (is_clean, reason).
    """
    low_u = url.lower()
    for kw in STUB_URL_KEYWORDS:
        if kw in low_u:
            return False, f"заглушка в URL ({kw})"

    try:
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=STREAM_TIMEOUT) as resp:
            final_url = resp.geturl().lower()
            for kw in STUB_URL_KEYWORDS:
                if kw in final_url:
                    return False, f"редирект на заглушку ({kw})"
            head = resp.read(32768)
    except Exception:
        return True, ""

    text = head.decode("utf-8", errors="ignore")
    if "#EXTM3U" in text.upper():
        low_t = text.lower()
        for kw in STUB_URL_KEYWORDS:
            if kw in low_t:
                return False, f"заглушка в манифесте ({kw})"
        segs = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.strip().startswith("#")]
        if len(segs) >= 3 and len(set(segs)) == 1:
            return False, "зацикленный одиночный сегмент-заглушка"
    return True, ""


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
            "-user_agent", USER_AGENT,
            "-rw_timeout", str(int(TV_PROBE_TIMEOUT * 1_000_000)),
        ]
    cmd += [
        "-i", url,
        "-an", "-sn", "-dn",
        "-vf", "fps=1/2,scale=64:36,format=gray",
        "-frames:v", "2",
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
        # Если поток даже 2 кадра за 14 сек не отдал — он битый или мёртвый
        return False, "не удалось прочитать 2 кадра потока"

    f1 = raw[:frame_size]
    f2 = raw[frame_size : frame_size * 2]

    # 1. Проверка на полностью чёрный/синий/однотонный экран (разброс яркости < 4)
    mean1 = sum(f1) / frame_size
    var1 = sum((px - mean1) ** 2 for px in f1) / frame_size
    if var1 < 16.0:
        return False, f"однотонный/чёрный экран (std={var1**0.5:.1f})"

    # 2. Проверка на неподвижную заглушку (среднее отличие пикселей между кадрами < 1.2)
    mad = sum(abs(a - b) for a, b in zip(f1, f2)) / frame_size
    if mad < 1.2:
        return False, f"статичная заглушка/стоп-кадр (diff={mad:.2f})"

    return True, f"motion={mad:.1f}"


def verify_for_tv(url: str, base_score: float = 0.0, check_motion: bool = True) -> tuple[bool, dict]:
    """
    2-я (строгая) ступень проверки перед добавлением или при аудите основного плейлиста ТВ:
      1) проверка URL/редиректов/HLS на слова-маркеры заглушек;
      2) ffprobe: реальный кодек (H.264/MPEG2 8-bit), разрешение, звук, безопасный битрейт;
      3) ffmpeg: детектор статичных заглушек ("Subscription expired") и чёрного экрана.
    """
    t0 = time.monotonic()
    clean_url, stub_reason = check_stub_url_or_playlist(url)
    if not clean_url:
        return False, {"reason": stub_reason, "hard_fail": True}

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
            "latency_ms": int(elapsed * 1000),
            "tv_score": round(base_score + min(30.0 / elapsed, 30.0), 2),
        }

    cmd = [
        ffprobe_bin,
        "-v", "error",
        "-user_agent", USER_AGENT,
        "-rw_timeout", str(int(TV_PROBE_TIMEOUT * 1_000_000)),
        "-analyzeduration", "5000000",
        "-probesize", "2000000",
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
            return False, {"reason": "ffprobe не смог открыть поток", "hard_fail": False}
        data = json.loads(proc.stdout)
        ok, info = parse_ffprobe_tv_compat(data)
        if not ok:
            return False, info

        if check_motion:
            mot_ok, mot_reason = check_frame_motion(url)
            if not mot_ok:
                is_hard = ("заглушка" in mot_reason) or ("однотонный" in mot_reason)
                return False, {"reason": mot_reason, "hard_fail": is_hard}
            info["reason"] = f"{info['reason']} {mot_reason}"

        info["latency_ms"] = int(elapsed * 1000)
        info["tv_score"] = round(info["tv_score"] + min(25.0 / elapsed, 25.0), 2)
        return True, info
    except subprocess.TimeoutExpired:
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
            -int(x[0].get("height", 0)),
            -float(x[0].get("score", 0.0)),
        )
    )

    passed: list[tuple[dict, ChannelEntry]] = []
    last_reason = "нет кандидатов"

    for metrics, entry in filtered[:max_candidates]:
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
) -> tuple[list[ChannelEntry], int, int]:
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
        return entries, 0, 0

    priority_idx: list[int] = []
    regular_idx: list[int] = []
    for idx, e in enumerate(entries):
        k = canon_key(e.name)
        is_4k = (e.group == "4K / UHD") or bool(re.search(r"\b(4k|uhd|2160p)\b", e.name, re.IGNORECASE))
        if is_4k or tv_strikes.get(e.url, 0) > 0:
            priority_idx.append(idx)
        else:
            regular_idx.append(idx)

    day_idx = int(time.time() // 86400)
    if regular_idx:
        off = (day_idx * max_to_audit) % len(regular_idx)
        regular_rot = regular_idx[off:] + regular_idx[:off]
    else:
        regular_rot = []

    selected_idx = (priority_idx + regular_rot)[:max_to_audit]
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

    healed = 0
    removed = 0
    new_entries: list[ChannelEntry] = []

    for idx, entry in enumerate(entries):
        if idx not in results:
            new_entries.append(entry)
            continue

        ok, info = results[idx]
        if ok:
            tv_strikes.pop(entry.url, None)
            new_entries.append(entry)
            continue

        reason = info.get("reason", "сбой")
        hard_fail = bool(info.get("hard_fail", False))
        k = canon_key(entry.name)

        # Собираем запасные кандидаты из текущего прогона + reserve_pool.json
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

        bad_reserve_urls: set[str] = set()
        if hard_fail:
            bad_reserve_urls.add(entry.url)
        replacement, rep_reason, _ = select_best_tv_verified_mirrors(
            backup_candidates,
            require_archive=True if require_archive else None,
            max_candidates=3,
            hard_failed_urls=bad_reserve_urls,
        )
        if bad_reserve_urls and k in reserve_pool:
            reserve_pool[k] = [m for m in reserve_pool[k] if m.get("url") not in bad_reserve_urls]
            if not reserve_pool[k]:
                reserve_pool.pop(k, None)

        if replacement:
            replacement.group = entry.group
            tv_strikes.pop(entry.url, None)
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

    return new_entries, healed, removed

# ============================================================
# MAIN
# ============================================================
def main() -> None:
    parser = argparse.ArgumentParser(description="Expand IPTV playlists, LLM-edit categories, and maintain reserve pool")
    parser.add_argument("--max-sources", type=int, default=MAX_SOURCES_TO_SCAN)
    parser.add_argument("--max-new", type=int, default=MAX_NEW_CHANNELS_PER_RUN)
    parser.add_argument("--audit-existing", type=int, default=DEFAULT_AUDIT_EXISTING, help="Сколько существующих каналов проверять через TV-детектор")
    parser.add_argument("--skip-llm", action="store_true", help="Отключить LLM-редактор категорий")
    args = parser.parse_args()

    categories = load_categories()

    archive_entries = parse_m3u(ARCHIVE_PLAYLIST.read_text(encoding="utf-8", errors="ignore")) if ARCHIVE_PLAYLIST.exists() else []
    live_entries = parse_m3u(LIVE_PLAYLIST.read_text(encoding="utf-8", errors="ignore")) if LIVE_PLAYLIST.exists() else []

    for e in archive_entries + live_entries:
        if not e.group or e.group not in categories:
            e.group = classify_channel(e.name, categories)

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
                if not u or is_vod_entry(n, "", u):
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

    day_idx = int(time.time() // 86400)
    offset = (day_idx * args.max_sources) % max(len(all_links), 1)
    selected_sources = (all_links[offset:] + all_links[:offset])[: args.max_sources]

    print(f"Сканирование {len(selected_sources)} источников из {len(all_links)}...")

    discovered_by_key: dict[str, list[ChannelEntry]] = {}
    with ThreadPoolExecutor(max_workers=DOWNLOAD_WORKERS) as pool:
        future_map = {pool.submit(fetch_source, u): u for u in selected_sources}
        for fut in as_completed(future_map):
            try:
                body = fut.result()
            except Exception:
                continue
            for entry in parse_m3u(body):
                if not is_russian_or_cis_channel(entry.name, entry.group):
                    continue
                if is_vod_entry(entry.name, entry.group, entry.url):
                    continue
                k = canon_key(entry.name)
                if len(k) < 2:
                    continue
                bucket = discovered_by_key.setdefault(k, [])
                if len(bucket) < 12 and all(x.url != entry.url for x in bucket):
                    bucket.append(entry)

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

    # 3.5. Умный аудит уже существующих каналов (4K в приоритете + детектор заглушек + замена из резерва)
    tv_strikes: dict[str, int] = {}
    if TV_STRIKES_FILE.exists():
        try:
            tv_strikes = json.loads(TV_STRIKES_FILE.read_text(encoding="utf-8"))
        except Exception:
            tv_strikes = {}

    arch_budget = max(10, args.audit_existing // 2) if args.audit_existing > 0 else 0
    live_budget = max(0, args.audit_existing - arch_budget)
    archive_entries, arch_healed, arch_removed = audit_existing_playlist(
        archive_entries, True, reserve_pool, checked_by_key, tv_strikes, arch_budget, "архив"
    )
    live_entries, live_healed, live_removed = audit_existing_playlist(
        live_entries, False, reserve_pool, checked_by_key, tv_strikes, live_budget, "live"
    )
    active_urls = {e.url for e in archive_entries} | {e.url for e in live_entries}
    tv_strikes = {u: cnt for u, cnt in tv_strikes.items() if u in active_urls and cnt < NETWORK_STRIKE_LIMIT}
    TV_STRIKES_FILE.write_text(json.dumps(tv_strikes, ensure_ascii=False, indent=1), encoding="utf-8")

    # 4. Запускаем LLM-редактор категорий (досортировка «Другие русские», создание/очистка категорий)
    if not args.skip_llm:
        run_llm_category_editor(archive_entries + live_entries, categories)

    save_categories(categories)
    cat_order = [k for k in categories if k != "Другие русские"] + ["Другие русские"]

    write_m3u(ARCHIVE_PLAYLIST, archive_entries, cat_order)
    write_m3u(LIVE_PLAYLIST, live_entries, cat_order)
    RESERVE_POOL_FILE.write_text(
        json.dumps(reserve_pool, ensure_ascii=False, indent=1),
        encoding="utf-8",
    )

    print(
        f"Готово! Аудит: вылечено {arch_healed + live_healed}, удалено {arch_removed + live_removed} | Повышено в архив: {promoted} | Новых (TV-OK): +{added_archive} (архив), "
        f"+{added_live} (live) | Отсеяно на TV-проверке: {tv_rejected} | Пересечений: 0 | Категорий: {len(categories)} | "
        f"Каналов в reserve_pool.json: {len(reserve_pool)}"
    )


if __name__ == "__main__":
    main()