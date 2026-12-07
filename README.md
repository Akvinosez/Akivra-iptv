&lt;div align=&quot;center&quot;&gt;

# 📺 Akivra-IPTV

**Автоматическая гибридная система сбора, глубокой TV-проверки, ИИ-сортировки и самолечения русскоязычных IPTV-плейлистов для Samsung Smart TV (Tizen) и OTT-Play FOSS**

[Cloud Mega-Discovery](https://www.google.com/search?q=https://github.com/Akvinosez/Akivra-iptv/actions/workflows/cloud_discovery.yml)
[Daily Mega-Discovery](https://www.google.com/search?q=https://github.com/Akvinosez/Akivra-iptv/actions/workflows/discover_and_expand.yml)
[Auto-Heal Playlists](https://www.google.com/search?q=https://github.com/Akvinosez/Akivra-iptv/actions/workflows/update_playlist.yml)






&lt;/div&gt;

## 🚀 Быстрое подключение в OTT-Play FOSS

Скопируйте единую ссылку плейлиста в настройки **OTT-Play FOSS** на телевизоре (внутри автоматически собраны сначала **все каналы с архивом**, затем **live-каналы** без пересечений):

```text
https://raw.githubusercontent.com/Akvinosez/Akivra-iptv/main/tv_all_ottplay.m3u
```

- **Телепрограмма (EPG):** подключается автоматически из заголовка плейлиста (`http://epg.one/epg2.xml.gz`, `tvg-shift=0`).
- **Рекомендуемые настройки плеера (Samsung Tizen):** `Настройки → Плеер → Тип плеера → Samsung / Tizen (AVPlay)`.

## 📊 Актуальное состояние плейлистов

&lt;!-- AUTO_STATS_START --&gt;
**Последняя автопроверка:** обновляется автоматически по расписанию (Самара, UTC+4)

| Плейлист | Назначение | Прямая ссылка |
|---|---|---|
| `tv_all_ottplay.m3u` | **Единый плейлист для ТВ** (сначала архив → затем live) | [Открыть Raw](https://www.google.com/search?q=https%3A%2F%2Fwww.google.com%2Furl%3Fsa%3DE%26source%3Dgmail%26q%3Dhttps%3A%2F%2Fraw.githubusercontent.com%2FAkvinosez%2FAkivra-iptv%2Fmain%2Ftv_all_ottplay.m3u) |
| `tv_archive_ottplay.m3u` | Только каналы с проверенным архивом (catchup) | [Открыть Raw](https://www.google.com/search?q=https://raw.githubusercontent.com/Akvinosez/Akivra-iptv/main/tv_archive_ottplay.m3u) |
| `tv_live_only_ottplay.m3u` | Каналы прямого эфира без архива | [Открыть Raw](https://www.google.com/search?q=https://raw.githubusercontent.com/Akvinosez/Akivra-iptv/main/tv_live_only_ottplay.m3u) |
&lt;!-- AUTO_STATS_END --&gt;

## 🏗 Гибридная архитектура (Облако США + Домашний ПК)

Система разделена на два контура, чтобы обойти зарубежные блокировки поиска и API, но проверять реальную работу видеопотоков **без VPN** — ровно через домашнего провайдера в Самаре:

```mermaid
flowchart LR
    A["☁️ US Cloud (GitHub Actions)<br/>14 веб-источников + Telegram Telethon<br/>+ Google Gemini (сортировка категорий)"] -->|links.txt, local_sources/, categories.json| B[("📦 GitHub Repo<br/>Akivra-iptv")]
    B -->|pull| C["🖥 Home PC (Self-Hosted Runner)<br/>Без VPN · Реальный интернет Самары<br/>FFprobe + FFmpeg (100% TV-аудит) + Auto-Heal"]
    C -->|tv_all_ottplay.m3u| B
    B -->|raw URL| D["📺 Samsung Smart TV (Tizen)<br/>OTT-Play FOSS + epg.one"]
```

## 🧠 Ключевые возможности и фильтры

- **100% проверка совместимости с Samsung Tizen (`ffprobe` + `ffmpeg`):**
  - Пропускаются только аппаратно совместимые 8-bit потоки (`H.264` до Level 5.1 / `MPEG-2`, цветовые профили `yuv420p` / `yuvj420p` / `nv12`).
  - Автоматически отсеиваются HEVC/AV1/VP9, 10-bit/4:2:2, DRM-шифрование (`#EXT-X-KEY`, `#EXT-X-MAP`), MPEG-DASH (`.mpd`) и медленные потоки с высокой задержкой.
- **Умный детектор заглушек и `TokenCircuitBreaker`:**
  - Анализирует движение между кадрами через `ffmpeg` — мгновенно удаляет чёрные экраны, стоп-кадры и статичные заглушки (*«Subscription expired»*, *«Неверный ключ — OTTCLUB»*, *AntiFriz* и т.д.).
  - Автоматически блокирует протухшие токены/серверы на лету и вычищает их из резервного пула `reserve_pool.json`.
- **Региональный и языковой отбор (Самара, UTC+4):**
  - Остаются федеральные каналы (`+0`/МСК), самарский пояс (`+1`) и каналы Самарской области (*Губерния, Самара-ГИС, СКАТ, Тольятти 24, Лада-Медиа*).
  - Отсеиваются дальние часовые пояса (`+2..+12`), чужие региональные каналы РФ, веб-камеры, VOD-фильмы и нерусскоязычные каналы (проверка по названию, группам и языку аудиодорожки в `ffprobe`).
- **Умная сортировка и ИИ-категоризация (Google Gemini):**
  - Категории выстроены по важности: `Федеральные → Самара → Кино и сериалы → Спорт → Новости → Познавательные → Развлекательные → Детские → 4K / UHD → Кинозалы → Музыка → ... → Другие русские → 18+` (раздел `18+` строго изолирован в самом конце).
  - Внутри каждой категории первыми всегда идут **каналы с архивом** и **флагманские каналы** по рейтингу важности и качеству (`4K → FHD → HD → SD`).
- **Нормализация EPG:** автоматическая очистка битых провайдерских `tvg-id` и приведение `tvg-name` к чистому русскому названию для точного подхвата телепрограммы с `epg.one`.
- **Резервный пул и самолечение:** для каждого канала хранится до 6 проверенных запасных зеркал в `reserve_pool.json` — при падении потока скрипт сначала подменяет его живым зеркалом, и только если замен нет, удаляет канал.

## 🕒 Расписание автоматизации (Самара, UTC+4)

Все задачи запускаются строго вне вечерних часов просмотра ТВ:

| Воркфлоу | Площадка | Будни (Пн–Пт) | Выходные (Сб–Вс) | Задача |
|---|---|---|---|---|
| **Cloud Mega-Discovery** | ☁️ Облако США | `10:17`, `14:17` | `03:53` | Поиск по 14 источникам + Telegram Telethon + Gemini ИИ-категории |
| **Daily Mega-Discovery & Expansion** | 🖥 Домашний ПК | `10:37`, `14:37` | `04:13` | Локальный сборщик + 100% глубокий TV-аудит (`ffprobe`/`ffmpeg`) + сборка `tv_all_ottplay.m3u` |
| **Auto-Heal & Update** | 🖥 Домашний ПК | `09:17`, `11:17`, `13:17`, `15:17` | `04:43`, `05:43` | Быстрая проверка живости и мгновенная замена упавших зеркал из резерва |

&lt;details&gt;
&lt;summary&gt;&lt;b&gt;📂 Структура репозитория&lt;/b&gt;&lt;/summary&gt;

| Файл / папка | Описание |
|---|---|
| `tv_all_ottplay.m3u` | Итоговый объединённый плейлист для телевизора (архив → live) |
| `tv_archive_ottplay.m3u` | Проверенные каналы с архивом (catchup) |
| `tv_live_only_ottplay.m3u` | Проверенные каналы прямого эфира |
| `expand_and_reserve.py` | Главный движок: TV-аудит, фильтры, резервный пул, умная сортировка и Gemini |
| `mega_discovery.py` | Поисковик плейлистов по 14 площадкам (GitHub, GitLab, Gists, Serper, Wayback и др.) |
| `home_super_collector.py` | Сборщик Telegram Telethon (read-only автопоиск + `.m3u`/`.zip`) + DDG/Bing + Playwright |
| `categories.json` | Правила распределения каналов по категориям (дополняются через Gemini) |
| `reserve_pool.json` | База проверенных запасных зеркал для мгновенного самолечения |
| `links.txt` / `tg_channels.txt` | Базы веб-источников и Telegram-каналов с автоочисткой мёртвых ссылок |
| `.github/workflows/` | 3 автоматических воркфлоу (`cloud_discovery.yml`, `discover_and_expand.yml`, `update_playlist.yml`) |

&lt;/details&gt;
