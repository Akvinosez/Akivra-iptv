#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ai_maintainer.py — Безопасный ИИ-разработчик (Google Gemini) для репозитория Akivra-IPTV.

Принципы безопасности:
  1. Никогда не пишет напрямую в main — работает только через отдельную ветку и Pull Request.
  2. Правит только белый список файлов (никогда не трогает .github/workflows/ и секреты).
  3. Использует точечные search/replace патчи (не перезаписывает файлы целиком).
  4. Перед созданием PR обязательно прогоняет py_compile / JSON-валидацию; при любой ошибке откатывает изменения.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path

LLM_API_KEY = os.environ.get("LLM_API_KEY", "").strip()
LLM_BASE_URL = os.environ.get(
    "LLM_BASE_URL",
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
).strip()
LLM_MODEL = os.environ.get("LLM_MODEL", "gemini-3.5-flash-lite").strip()

GH_TOKEN = (os.environ.get("GH_PAT") or os.environ.get("GITHUB_TOKEN") or "").strip()
GH_REPO = os.environ.get("GITHUB_REPOSITORY", "Akvinosez/Akivra-iptv").strip()
TG_BOT_TOKEN = os.environ.get("TG_BOT_TOKEN", "").strip()
TG_CHAT_ID = os.environ.get("TG_CHAT_ID", "").strip()

ALLOWED_FILES = {
    "expand_and_reserve.py",
    "mega_discovery.py",
    "home_super_collector.py",
    "categories.json",
    "tg_channels.txt",
    "README.md",
}


def tg_notify(html_text: str) -> None:
    if not (TG_BOT_TOKEN and TG_CHAT_ID):
        return
    try:
        req = urllib.request.Request(
            f"https://api.telegram.org/bot{TG_BOT_TOKEN}/sendMessage",
            data=json.dumps(
                {
                    "chat_id": TG_CHAT_ID,
                    "text": html_text[:4000],
                    "parse_mode": "HTML",
                    "disable_web_page_preview": True,
                }
            ).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        urllib.request.urlopen(req, timeout=15).read()
    except Exception as e:
        print(f"[TG] не удалось отправить уведомление: {e}")


def gh_api(path: str, method: str = "GET", body: dict | None = None) -> tuple[int, dict | str]:
    url = f"https://api.github.com/repos/{GH_REPO}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "Akivra-AI-Maintainer/1.0",
    }
    if GH_TOKEN:
        headers["Authorization"] = f"Bearer {GH_TOKEN}"
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            raw = r.read().decode("utf-8", errors="ignore")
            try:
                return r.status, json.loads(raw)
            except Exception:
                return r.status, raw
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="ignore")
        return e.code, raw


def call_gemini_json(system_prompt: str, user_prompt: str) -> dict | None:
    if not LLM_API_KEY:
        print("[AI] Нет LLM_API_KEY")
        return None
    payload = json.dumps(
        {
            "model": LLM_MODEL,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.15,
            "max_tokens": 4096,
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
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            body = json.loads(r.read().decode("utf-8", errors="ignore"))
        content = (body.get("choices", [{}])[0].get("message", {}).get("content") or "").strip()
        if content.startswith("```"):
            content = re.sub(r"^```(?:json)?\s*", "", content)
            content = re.sub(r"\s*```$", "", content)
        s, e = content.find("{"), content.rfind("}")
        if s != -1 and e != -1 and e > s:
            content = content[s : e + 1]
        return json.loads(content)
    except Exception as exc:
        print(f"[AI] Ошибка запроса к Gemini: {exc}")
        return None


def collect_repo_context(task: str) -> str:
    """Собирает компактный контекст репозитория и недавних прогонов Actions."""
    parts: list[str] = []

    # Последние прогоны Actions
    st, runs = gh_api("/actions/runs?per_page=6")
    if st == 200 and isinstance(runs, dict):
        run_lines = [
            f"- {r.get('name')}: status={r.get('status')} conclusion={r.get('conclusion')} ({r.get('created_at')})"
            for r in (runs.get("workflow_runs") or [])[:6]
        ]
        parts.append("ПОСЛЕДНИЕ ПРОГОНЫ ACTIONS:\n" + "\n".join(run_lines))

    # Выбираем самые релевантные файлы под задачу (чтобы не перегружать контекст)
    tl = task.lower()
    target_files: list[str] = []
    if any(k in tl for k in ("категор", "categor", "сортир")):
        target_files += ["categories.json", "expand_and_reserve.py"]
    if any(k in tl for k in ("телеграм", "telegram", "telethon", "tg_channels", "канал")):
        target_files += ["home_super_collector.py", "tg_channels.txt"]
    if any(k in tl for k in ("поиск", "источник", "discovery", "github", "serper")):
        target_files += ["mega_discovery.py"]
    if any(k in tl for k in ("readme", "профил", "описан")):
        target_files += ["README.md"]
    if not target_files:
        target_files = ["categories.json", "home_super_collector.py", "mega_discovery.py"]

    # Уникальный список разрешённых файлов
    seen: set[str] = set()
    for fn in target_files:
        if fn in seen or fn not in ALLOWED_FILES:
            continue
        seen.add(fn)
        p = Path(fn)
        if not p.exists():
            continue
        txt = p.read_text(encoding="utf-8", errors="ignore")
        # Для очень больших файлов даём первые 12000 и последние 6000 символов
        if len(txt) > 20000:
            snippet = txt[:12000] + "\n\n... [СЕРЕДИНА ПРОПУЩЕНА] ...\n\n" + txt[-6000:]
        else:
            snippet = txt
        parts.append(f"=== FILE: {fn} ===\n{snippet}")

    return "\n\n".join(parts)


def verify_modified_files(modified: list[str]) -> tuple[bool, str]:
    for fn in modified:
        p = Path(fn)
        if fn.endswith(".py"):
            r = subprocess.run([sys.executable, "-m", "py_compile", fn], capture_output=True, text=True)
            if r.returncode != 0:
                return False, f"Ошибка синтаксиса в {fn}: {(r.stderr or r.stdout)[:300]}"
        elif fn.endswith(".json"):
            try:
                json.loads(p.read_text(encoding="utf-8"))
            except Exception as e:
                return False, f"Невалидный JSON в {fn}: {e}"
    return True, "OK"


def main() -> None:
    parser = argparse.ArgumentParser(description="AI Maintainer for Akivra-IPTV (PR-only)")
    parser.add_argument("--task", type=str, default="", help="Задача на улучшение репозитория")
    args = parser.parse_args()

    task = (args.task or "").strip()
    if not task:
        task = (
            "Проведи плановый аудит репозитория: проверь categories.json, tg_channels.txt и скрипты сбора. "
            "Если есть конкретное, безопасное и полезное улучшение (например, почистить шум, улучшить фильтр "
            "или ключевые слова категорий) — предложи небольшой аккуратный патч. Если всё и так отлично — "
            "верни пустой список edits."
        )

    print(f"[AI-Maintainer] Задача: {task}")
    context = collect_repo_context(task)

    system_prompt = (
        "Ты опытный Python-разработчик проекта Akivra-IPTV (Samsung Tizen / OTT-Play FOSS, Самара UTC+4).\n"
        "Твоя задача — предложить ТОЧЕЧНЫЕ, безопасные правки кода или конфигов в формате строгого JSON.\n"
        f"Разрешено менять ТОЛЬКО файлы из списка: {sorted(ALLOWED_FILES)}.\n"
        "НИКОГДА не ломай существующую логику, не удаляй фильтры Самары/языка/18+ и не выдумывай несуществующий код.\n"
        "Поле 'old' в каждом патче должно ДОСЛОВНО и УНИКАЛЬНО встречаться в файле.\n"
        "Формат ответа (строго валидный JSON без markdown):\n"
        "{\n"
        '  "pr_title": "Краткий заголовок PR на русском",\n'
        '  "summary": "Понятное объяснение изменений в 2-4 предложениях",\n'
        '  "edits": [\n'
        '    {"file": "имя_файла", "old": "точный старый фрагмент", "new": "новый фрагмент"}\n'
        "  ]\n"
        "}\n"
        "Если менять нечего или задача невозможна без риска — верни \"edits\": []."
    )

    plan = call_gemini_json(system_prompt, f"ЗАДАЧА:\n{task}\n\nКОНТЕКСТ РЕПОЗИТОРИЯ:\n{context}")
    if not isinstance(plan, dict):
        tg_notify("⚠️ <b>AI-Maintainer:</b> не удалось получить валидный план от Gemini.")
        return

    edits = plan.get("edits") or []
    pr_title = str(plan.get("pr_title") or "AI-улучшение репозитория").strip()[:100]
    summary = str(plan.get("summary") or "Автоматическое улучшение от AI-Maintainer.").strip()

    if not edits:
        print(f"[AI-Maintainer] Изменений не требуется: {summary}")
        tg_notify(f"🤖 <b>AI-Maintainer:</b> изменений не требуется.\n\n{summary}")
        return

    modified: list[str] = []
    for ed in edits:
        if not isinstance(ed, dict):
            continue
        fn = str(ed.get("file") or "").strip()
        old = str(ed.get("old") or "")
        new = str(ed.get("new") or "")
        if fn not in ALLOWED_FILES or not old or old == new:
            continue
        p = Path(fn)
        if not p.exists():
            continue
        content = p.read_text(encoding="utf-8")
        if old not in content:
            print(f"[AI-Maintainer] Фрагмент не найден в {fn}, пропуск")
            continue
        p.write_text(content.replace(old, new, 1), encoding="utf-8")
        if fn not in modified:
            modified.append(fn)

    if not modified:
        print("[AI-Maintainer] Ни один патч не применился.")
        tg_notify(f"⚠️ <b>AI-Maintainer:</b> патчи не совпали с текущим кодом.\nЗадача: {task}")
        return

    ok, vmsg = verify_modified_files(modified)
    if not ok:
        print(f"[AI-Maintainer] Откат! {vmsg}")
        subprocess.run(["git", "checkout", "--", *modified], check=False)
        tg_notify(f"⚠️ <b>AI-Maintainer откатил правки</b> (не прошли проверку):\n<code>{vmsg}</code>")
        return

    # Создаём отдельную ветку и Pull Request (никогда не пушим в main напрямую!)
    now_tag = datetime.now(timezone(timedelta(hours=4))).strftime("%Y%m%d-%H%M")
    branch = f"ai/improve-{now_tag}"
    subprocess.run(["git", "config", "user.name", "akivra-ai-maintainer[bot]"], check=True)
    subprocess.run(["git", "config", "user.email", "github-actions[bot]@users.noreply.github.com"], check=True)
    subprocess.run(["git", "checkout", "-b", branch], check=True)
    subprocess.run(["git", "add", *modified], check=True)
    subprocess.run(["git", "commit", "-m", f"AI: {pr_title}"], check=True)
    subprocess.run(["git", "push", "-u", "origin", branch], check=True)

    pr_body = (
        f"### 🤖 Предложение от AI-Maintainer (Gemini)\n\n"
        f"**Задача:** {task}\n\n"
        f"**Что изменено:**\n{summary}\n\n"
        f"**Затронутые файлы:** {', '.join(f'`{f}`' for f in modified)}\n"
        f"**Автопроверка (`py_compile` / JSON):** ✅ Пройдена\n"
    )
    st, pr_res = gh_api(
        "/pulls",
        method="POST",
        body={
            "title": f"🤖 {pr_title}",
            "head": branch,
            "base": "main",
            "body": pr_body,
        },
    )
    if st in (200, 201) and isinstance(pr_res, dict):
        pr_url = pr_res.get("html_url", "")
        print(f"[AI-Maintainer] Pull Request создан: {pr_url}")
        tg_notify(
            f"🤖 <b>AI-Maintainer открыл новый Pull Request!</b>\n\n"
            f"📌 <b>{pr_title}</b>\n"
            f"📝 {summary}\n"
            f"📂 Файлы: {', '.join(modified)}\n"
            f'🔗 <a href="{pr_url}">Открыть и принять PR на GitHub</a>'
        )
    else:
        print(f"[AI-Maintainer] Ветка {branch} запушена, но PR не создан (HTTP {st}): {pr_res}")
        tg_notify(
            f"🤖 <b>AI-Maintainer</b> подготовил ветку <code>{branch}</code>, но не смог сам открыть PR (HTTP {st}).\n"
            f"Откройте GitHub → Pull requests → Compare & pull request."
        )


if __name__ == "__main__":
    main()