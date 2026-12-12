#!/usr/bin/env python3
"""Unit-тесты пайплайна Akivra Discovery v4.0 MAX (stdlib unittest, без сетевых вызовов)."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import build  # noqa: E402
import canon  # noqa: E402
import collect  # noqa: E402
import extract  # noqa: E402
import normalize  # noqa: E402
import validate  # noqa: E402


class TestDiscoveryV4(unittest.TestCase):
    def test_canon_aliases_and_normalization(self) -> None:
        self.assertEqual(canon.canon_key("Первый канал HD"), "первыйканал")
        self.assertEqual(canon.canon_key("1TV [50fps]"), "первыйканал")
        self.assertEqual(canon.canon_key("Губерния"), "губерниясамара")
        self.assertEqual(canon.canon_key("Телеканал Санкт-Петербург HD"), "санктпетербург")
        self.assertEqual(canon.canon_key("ТНТ Мьюзик"), "тнтmusic")
        self.assertEqual(canon.canon_key("2х2"), "2x2")
        self.assertGreaterEqual(len(canon.CANON_ALIASES), 130)

    def test_public_url_hygiene_blocks_local_and_personal_tokens(self) -> None:
        self.assertTrue(extract.is_public_safe_stream_url("https://cdn.example.org/hls/first/index.m3u8", "public"))
        self.assertFalse(extract.is_public_safe_stream_url("http://127.0.0.1:8080/live.m3u8", "public"))
        self.assertFalse(extract.is_public_safe_stream_url("http://192.168.1.50:8787/stream.ts", "public"))
        self.assertFalse(extract.is_public_safe_stream_url("http://10.0.0.5/live.m3u8", "public"))
        self.assertFalse(extract.is_public_safe_stream_url("https://iptv.example.net/live/alice123/secretpass/4021.m3u8", "public"))
        self.assertFalse(extract.is_public_safe_stream_url("https://iptv.example.net/stream.m3u8?password=abc", "public"))
        self.assertFalse(extract.is_public_safe_stream_url("https://iptv.example.net/stream.m3u8?token=0123456789abcdef0123456789abcdef", "public"))
        # Собственные приватные плейлисты пользователя разрешают токены, но всё равно блокируют loopback
        self.assertTrue(extract.is_public_safe_stream_url("https://my-provider.example.com/live/u/p/1.m3u8?token=0123456789abcdef0123456789abcdef", "private"))
        self.assertFalse(extract.is_public_safe_stream_url("http://127.0.0.1/live.m3u8", "private"))

    def test_extract_preserves_catchup_logo_extgrp_and_vlcopt(self) -> None:
        m3u = (
            "#EXTM3U\n"
            '#EXTINF:-1 tvg-id="pervyj.ru" tvg-logo="https://img.example.org/1.png" catchup="append" catchup-days="5" catchup-source="?utc=${start}",Первый канал HD\n'
            "#EXTGRP:Федеральные\n"
            "#EXTVLCOPT:http-user-agent=SmartTV/1.0\n"
            "#EXTVLCOPT:http-referrer=https://tv.example.org/\n"
            "https://stream.example.org/1tv/index.m3u8\n"
        )
        out: list[dict] = []
        stats = {"filtered_private_or_local": 0}
        extract.parse_playlist(m3u, {"id": "test-src", "trust": 5, "visibility": "public"}, set(), out, stats)
        self.assertEqual(len(out), 1)
        rec = out[0]
        self.assertEqual(rec["group"], "Федеральные")
        self.assertEqual(rec["tvg_logo"], "https://img.example.org/1.png")
        self.assertTrue(rec["has_archive"])
        self.assertEqual(rec["catchup"], "append")
        self.assertEqual(rec["catchup_days"], 5)
        self.assertEqual(rec["catchup_source"], "?utc=${start}")
        self.assertEqual(rec["http_user_agent"], "SmartTV/1.0")
        self.assertEqual(rec["http_referrer"], "https://tv.example.org/")

    def test_validate_media_segment_and_vod_endlist(self) -> None:
        # MPEG-TS пакет с sync byte 0x47 на смещениях 0 и 188
        ts_pkt = (b"\x47" + b"\x11" * 187) * 8
        self.assertTrue(validate.is_valid_media_segment(ts_pkt))
        # fMP4 заголовок
        mp4_seg = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 1500
        self.assertTrue(validate.is_valid_media_segment(mp4_seg))
        # HTML-заглушка 200 OK должна отсекаться
        html_stub = b"<!DOCTYPE html><html><body>Geo blocked</body></html>" * 40
        self.assertFalse(validate.is_valid_media_segment(html_stub))
        # VOD endlist отсекается, живой манифест проходит
        self.assertTrue(validate.is_hls_vod_endlist("#EXTM3U\n#EXT-X-TARGETDURATION:6\nseg1.ts\n#EXT-X-ENDLIST\n"))
        self.assertFalse(validate.is_hls_vod_endlist("#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:120\nseg1.ts\n"))

    def test_prioritize_probe_queue_fills_gaps_and_balances_sources(self) -> None:
        todo = [
            {"canon_key": "new_a", "source": "s1", "visibility": "public"},
            {"canon_key": "new_b", "source": "s1", "visibility": "public"},
            {"canon_key": "new_c", "source": "s2", "visibility": "public"},
            {"canon_key": "first", "source": "s2", "visibility": "public"},
            {"canon_key": "second", "source": "s1", "visibility": "public"},
        ]
        ordered = validate.prioritize_probe_queue(todo, {"first", "second"}, {"first": 0, "second": 4})
        # Tier 0: underserved catalog key "first" comes first
        self.assertEqual(ordered[0]["canon_key"], "first")
        # Tier 1: well-covered catalog key "second" comes second
        self.assertEqual(ordered[1]["canon_key"], "second")
        # Tier 2: round-robin between s1 and s2
        self.assertEqual([x["source"] for x in ordered[2:]], ["s1", "s2", "s1"])

    def test_build_format_extra_m3u_and_collect_requirements(self) -> None:
        m3u = build.format_extra_m3u([{
            "key": "губерниясамара",
            "name": "Губерния Самара",
            "group": "Региональные",
            "tvg_logo": "https://img.example.org/g.png",
            "catchup": "default",
            "catchup_days": 3,
            "url": "https://stream.example.org/guberniya.m3u8",
        }])
        self.assertIn("#EXTM3U", m3u)
        self.assertIn('group-title="Региональные"', m3u)
        self.assertIn('catchup-days="3"', m3u)
        self.assertTrue(collect.matches_requirement("Первый канал", "cyrillic"))
        self.assertFalse(collect.matches_requirement("BBC World News", "cyrillic"))
        self.assertTrue(normalize.is_junk("Тест 240p"))
        self.assertFalse(normalize.is_junk("Первый канал HD"))


if __name__ == "__main__":
    unittest.main()
