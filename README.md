&lt;div align=&quot;center&quot;&gt;

# 📺 Akivra-IPTV

**Автономная гибридная экосистема сбора, 100% TV-аудита, ИИ-сортировки, самолечения и управления русскоязычными IPTV-плейлистами для Samsung Smart TV (Tizen) и OTT-Play FOSS**

[Cloud Mega-Discovery](https://www.google.com/search?q=https://github.com/Akvinosez/Akivra-iptv/actions/workflows/cloud_discovery.yml)
[Daily Mega-Discovery](https://www.google.com/search?q=https://github.com/Akvinosez/Akivra-iptv/actions/workflows/discover_and_expand.yml)
[Auto-Heal Playlists](https://www.google.com/search?q=https://github.com/Akvinosez/Akivra-iptv/actions/workflows/update_playlist.yml)
[AI Maintainer](https://www.google.com/search?q=https://github.com/Akvinosez/Akivra-iptv/actions/workflows/ai_maintainer.yml)







&lt;/div&gt;

## 🚀 Быстрое подключение

### 1. Прямая ссылка для телевизора (OTT-Play FOSS)
Скопируйте единый плейлист — внутри автоматически собраны сначала **все проверенные каналы с архивом (⏪)**, затем **live-каналы (📡)** без дублей и пересечений:

```text
https://raw.githubusercontent.com/Akvinosez/Akivra-iptv/main/tv_all_ottplay.m3u
```

- **Телепрограмма (EPG):** подключается автоматически из заголовка плейлиста (`http://epg.one/epg2.xml.gz`, `tvg-shift=0`).
- **Рекомендуемый плеер (Samsung Tizen):** `Настройки → Плеер → Тип плеера → Samsung / Tizen (AVPlay)`.

### 2. Интерактивный Telegram-бот и Mini App
Откройте [@akivra\_iptv\_bot](https://www.google.com/search?q=https://t.me/akivra_iptv_bot) — прямо внутри Telegram доступны:
- **Полноэкранное Mini App (`Akivra IPTV`)** с живым телегидом *«Что сейчас идёт»* и поиском по фильмам, передачам и каналам;
- **⭐ Личное «Избранное»** с персональной вечной самообновляемой ссылкой `/my/<ID>.m3u` и QR-кодом;
- **📦 Генератор `.m3u`** (можно скачать готовый файл по любой категории прямо в чат);
- **🎯 Охотник за каналами** — подписка на уведомление, когда нужный канал появится в плейлисте.

## 📊 Актуальное состояние плейлистов

&lt;!-- AUTO_STATS_START --&gt;
**Последняя автопроверка:** обновляется автоматически по расписанию (Самара, UTC+4)

| Плейлист | Назначение | Прямая ссылка |
|---|---|---|
| `tv_all_ottplay.m3u` | **Единый плейлист для ТВ** (сначала архив → затем live) | [Открыть Raw](https://www.google.com/search?q=https%3A%2F%2Fwww.google.com%2Furl%3Fsa%3DE%26source%3Dgmail%26q%3Dhttps%3A%2F%2Fraw.githubusercontent.com%2FAkvinosez%2FAkivra-iptv%2Fmain%2Ftv_all_ottplay.m3u) |
| `tv_archive_ottplay.m3u` | Только каналы с проверенным архивом (catchup) | [Открыть Raw](https://www.google.com/search?q=https://raw.githubusercontent.com/Akvinosez/Akivra-iptv/main/tv_archive_ottplay.m3u) |
| `tv_live_only_ottplay.m3u` | Каналы прямого эфира без архива | [Открыть Raw](https://www.google.com/search?q=https://raw.githubusercontent.com/Akvinosez/Akivra-iptv/main/tv_live_only_ottplay.m3u) |
&lt;!-- AUTO_STATS_END --&gt;

## 🏗 Архитектура экосистемы

Система объединяет **облако США** (обход зарубежных блокировок поиска, Telegram и Google Gemini), **домашний ПК в Самаре без VPN** (реальная проверка видеопотоков под домашнего провайдера) и **Cloudflare Workers** (круглосуточный бот, Mini App и сторож 24/7):

```mermaid
flowchart TB
    subgraph CLOUD["☁️ GitHub Actions (US Cloud)"]
        M["Mega-Discovery (14 источников)<br/>+ Telegram Telethon (read-only)"]
        G["Google Gemini<br/>ИИ-категоризация + AI Maintainer (PR)"]
        E["build_epg_now.py<br/>12-часовой телегид epg_now.json"]
    end

    REPO[("📦 GitHub Repository<br/>Akvinosez/Akivra-iptv")]

    subgraph HOME["🖥 Домашний ПК (Самара, без VPN)"]
        A["Self-Hosted Runner<br/>FFprobe + FFmpeg 100% TV-аудит<br/>+ Auto-Heal резервных зеркал"]
        P["Home Stream Proxy<br/>(Cloudflare Tunnel для VIP-эфира)"]
    end

    subgraph EDGE["⚡ Cloudflare Workers + KV (24/7)"]
        B["Telegram Bot + Mini App<br/>ИИ-агент с бесконечной памятью<br/>Сторож 24/7 + Охотник за каналами"]
    end

    TV["📺 Samsung Smart TV (Tizen)<br/>OTT-Play FOSS + epg.one"]
    TG["📱 Telegram (@akivra_iptv_bot)"]

    CLOUD --> REPO
    REPO --> HOME
    A --> REPO
    REPO --> TV
    REPO --> B
    P -.->|VIP HTTPS Stream| B
    B <--> TG
```

## 🧠 Ключевые технологии и фильтры

### 📺 Движок проверки и фильтрации (`expand_and_reserve.py`)
- **Аппаратная совместимость Samsung Tizen (`ffprobe` + `ffmpeg`):** допускаются только 8-bit потоки `H.264` (до Level 5.1) и `MPEG-2` (`yuv420p` / `yuvj420p` / `nv12`). Автоматически отсеиваются `HEVC/AV1/VP9`, 10-bit/4:2:2, DRM-шифрование (`#EXT-X-KEY`, `#EXT-X-MAP`) и `.mpd`.
- **Детектор заглушек и `TokenCircuitBreaker`:** `ffmpeg` анализирует реальное движение между кадрами — удаляет чёрные экраны, стоп-кадры и статичные заглушки (*«Subscription expired»*, *«Неверный ключ — OTTCLUB»*, *AntiFriz*), автоматически блокирует протухшие токены и вычищает их из `reserve_pool.json`.
- **Региональный и языковой фильтр (Самара, UTC+4):** оставляет федеральные (`+0`), самарские (`+1`) и каналы Самарской области (*Губерния, Самара-ГИС, СКАТ, Тольятти 24, Лада-Медиа*); удаляет чужие пояса (`+2..+12`), чужие регионы РФ, веб-камеры, VOD и нерусскоязычные потоки (включая проверку языка аудиодорожки в `ffprobe`).
- **Умная сортировка и вечный бан-лист:** категории выстроены по важности (`Федеральные → Самара → Кино и сериалы → Спорт → Новости → ... → 18+` строго в конце), внутри каждой категории первыми идут **архивные** и **флагманские** каналы (`4K → FHD → HD → SD`). Поддерживается ручной бан-лист `.blocked_channels.txt`.
- **Нормализация EPG и самолечение:** очистка мусорных `tvg-id`, чистый `tvg-name` под `epg.one`, до 6 проверенных запасных зеркал на канал в `reserve_pool.json`.

### 📱 Telegram-бот, Mini App и AI Maintainer
- **5-вкладочное Telegram Mini App:** `📺 Каналы` (живой телегид с прогресс-барами, поиск по фильмам/передачам, фильтр `⏪`/`HD`, `⚡ Тест топ-10`, `▶` предпросмотр, `📱 QR`, `🎲` случайный канал), `⭐ Избранное` (`/my/<ID>.m3u` + `🎯 Охотник за каналом`), `📊 Аналитика` (графики категорий, новинки за 24ч, 14-дневная динамика, лента коммитов), `🤖 ИИ` и `⚡ Пульт` (для админа).
- **Разделение ролей и VIP-доступ:** гости пользуются всеми бесплатными функциями без нагрузки на домашний ПК и лимиты Gemini; доступ к просмотру через домашний сервер выдаётся по заявке в 1 тап.
- **ИИ-Агент и AI Maintainer (`ai_maintainer.py`):** бесконечная двухуровневая память в Cloudflare KV, распознавание голоса и фото экрана ТВ через Gemini Multimodal, а также безопасный ИИ-разработчик, который вносит улучшения исключительно через **Pull Requests** с автопроверкой синтаксиса и кнопками **Merge / Close** прямо в Telegram.

## 🕒 Расписание автоматизации (Самара, UTC+4)

Все обновления на домашнем ПК вынесены строго за пределы вечерних часов просмотра ТВ:

| Воркфлоу / Триггер | Площадка | Расписание (Самара, UTC+4) | Назначение |
|---|---|---|---|
| **Cloud Mega-Discovery** | ☁️ GitHub Cloud (US) | Будни `10:17`, `14:17` · Вых. `03:53` | Поиск по 14 источникам + Telegram Telethon + Gemini + `epg_now.json` + отчёт в Telegram |
| **Daily Mega-Discovery & Expansion** | 🖥 Домашний ПК | Будни `10:37`, `14:37` · Вых. `04:13` | Локальный сборщик + 100% TV-аудит (`ffprobe`/`ffmpeg`) + сборка `tv_all_ottplay.m3u` |
| **Auto-Heal & Update** | 🖥 Домашний ПК | Будни `09:17`, `11:17`, `13:17`, `15:17` · Вых. `04:43`, `05:43` | Быстрая проверка и мгновенная замена упавших зеркал из резерва + обновление статистики `README.md` |
| **AI Maintainer (PR Agent)** | ☁️ GitHub Cloud (US) | Воскресенье `05:30` (и по команде из бота) | Плановый ИИ-аудит кода и конфигов с открытием проверенных Pull Requests |
| **Сторож 24/7 & Охотник** | ⚡ Cloudflare Cron | Каждые 6 часов (`0 */6 * * *`) | Мониторинг сбоев, проверка списка ожидания (Watchlist), снимки истории и новинок за 24ч |

&lt;details&gt;
&lt;summary&gt;&lt;b&gt;📂 Структура репозитория&lt;/b&gt;&lt;/summary&gt;

| Файл / папка | Описание |
|---|---|
| `tv_all_ottplay.m3u` | Итоговый объединённый плейлист для ТВ (сначала архив → затем live) |
| `tv_archive_ottplay.m3u` / `tv_live_only_ottplay.m3u` | Раздельные плейлисты архивных и live-каналов |
| `epg_now.json` | Компактный 12-часовой телегид из `epg.one` для Mini App и ИИ-агента |
| `expand_and_reserve.py` | Главный движок TV-аудита, фильтров, резервного пула, умной сортировки и Gemini |
| `mega_discovery.py` | Поисковик источников по 14 площадкам (GitHub, GitLab, Gists, Serper, Wayback и др.) |
| `home_super_collector.py` | Сборщик Telegram Telethon (MAX-SCALE read-only + `.m3u`/`.zip`) + DDG/Bing + Playwright |
| `build_epg_now.py` | Потоковый генератор `epg_now.json` из `epg.one` |
| `ai_maintainer.py` | Безопасный ИИ-разработчик (PR-only + `py_compile` / JSON проверки) |
| `categories.json` / `reserve_pool.json` | Правила категорий и база проверенных запасных зеркал |
| `links.txt` / `tg_channels.txt` | Базы веб-источников и Telegram-каналов с автоочисткой |
| `.github/workflows/` | 4 автоматических воркфлоу (`cloud_discovery`, `discover_and_expand`, `update_playlist`, `ai_maintainer`) |

&lt;/details&gt;