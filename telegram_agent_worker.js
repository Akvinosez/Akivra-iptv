/**
 * Akivra-IPTV Interactive Telegram Bot v15.0 MAX (Cloudflare Workers)
 *
 * Все функции v4.0:
 *   1. 📱 Встроенное Telegram Mini App (GET /app + JSON API /api/channels) с живым поиском и фильтром архива.
 *   2. 🎙 Голосовые команды + 📸 Распознавание фото с экрана ТВ (Gemini Multimodal).
 *   3. ⭐ Личное «Избранное» в KV + вечная самообновляемая ссылка GET /my/<id>.m3u для ТВ.
 *   4. ⚡ Мгновенный Live Ping видеопотока прямо из бота (мс + HTTP-статус + 1-tap ремонт).
 *   5. 🧠 Бесконечная двухуровневая память диалога (16 реплик + авто-сжатие в долгосрочное резюме KV).
 *   6. 📦 Генератор персональных .m3u файлов прямо в чат + 🔀 Merge/Close PR + 🚨 Диагностика.
 *   7. 🔍 Inline-поиск каналов в ЛЮБОМ чате Telegram (@имя_бота запрос).
 *   8. 👥 Аналитика пользователей (/users), мягкий антиспам и 📣 рассылка (/broadcast, только админ).
 */

const DEFAULT_REPO = "Akvinosez/Akivra-iptv";


const WORKER_VERSION = "15.3";
const AKIVRA_TV_OTA_VER = "7.2.0";
let LAST_GH_PROXY_CHK = 0;
function buildTizenOtaHtml(ver, origin) {
  const apiBase = String(origin || "https://akivra-iptv-bot.2009dima200909.workers.dev").replace(/\/+$/, "");
  const headInject =
    '<script type="text/javascript" src="$WEBAPIS/webapis/webapis.js"><\/script>\n' +
    '<script>\n' +
    'window.AKIVRA_API_BASE = ' + JSON.stringify(apiBase) + ';\n' +
    'window.AKIVRA_LOCAL_VER = ' + JSON.stringify(ver) + ';\n' +
    '(function(){\n' +
    '  function isNewerVer(rem, loc){\n' +
    '    var a = String(rem || "").split(".");\n' +
    '    var b = String(loc || "").split(".");\n' +
    '    var n = Math.max(a.length, b.length);\n' +
    '    for (var i = 0; i < n; i++) {\n' +
    '      var x = parseInt(a[i] || "0", 10) || 0;\n' +
    '      var y = parseInt(b[i] || "0", 10) || 0;\n' +
    '      if (x > y) return true;\n' +
    '      if (x < y) return false;\n' +
    '    }\n' +
    '    return false;\n' +
    '  }\n' +
    '  window.__AKIVRA_IS_NEWER = isNewerVer;\n' +
    '  function sayOta(msg, cls){\n' +
    '    var tries = 0;\n' +
    '    var go = function(){\n' +
    '      if (typeof window.showToast === "function") { window.showToast(msg, cls || "ok"); }\n' +
    '      else if (tries++ < 15) { setTimeout(go, 800); }\n' +
    '    };\n' +
    '    setTimeout(go, 1200);\n' +
    '  }\n' +
    '  window.checkOtaUpdate = function(manual){\n' +
    '    if (window.__AKIVRA_ABORT_BOOT) return;\n' +
    '    if (manual && typeof window.showToast === "function") window.showToast("🔄 Проверяю обновления...", "ok");\n' +
    '    var bust = "?t=" + Date.now();\n' +
    '    function tryOta(u, fb){\n' +
    '      try{\n' +
    '        fetch(u).then(function(r){ return r.ok ? r.json() : Promise.reject(new Error("http")); })\n' +
    '          .then(function(b){\n' +
    '            if (b && b.version && isNewerVer(b.version, window.AKIVRA_LOCAL_VER) && b.html && b.html.indexOf("AKIVRA TV") !== -1 && b.html.indexOf("__AKIVRA_APP_VER") !== -1) {\n' +
    '              try { var prevC = localStorage.getItem("akivra_ota_cache"); if (prevC) localStorage.setItem("akivra_ota_prev", prevC); } catch(e){}\n' +
    '              localStorage.setItem("akivra_ota_cache", JSON.stringify({ version: b.version, html: b.html, sha256: b.sha256 || "" }));\n' +
    '              window.__AKIVRA_OTA_LABEL = "Готово v" + b.version + " (перезапустите)";\n' +
    '              sayOta("🚀 Обновление v" + b.version + " скачано — перезапустите приложение", "ok");\n' +
    '            } else if (b && b.version) {\n' +
    '              try {\n' +
    '                var cr = localStorage.getItem("akivra_ota_cache");\n' +
    '                if (cr) { var co = JSON.parse(cr); if (!co || !isNewerVer(co.version, window.AKIVRA_LOCAL_VER)) localStorage.removeItem("akivra_ota_cache"); }\n' +
    '              } catch(e){}\n' +
    '              window.__AKIVRA_OTA_LABEL = "v" + window.AKIVRA_LOCAL_VER + " · Обновлений нет";\n' +
    '              sayOta("✅ Akivra TV v" + window.AKIVRA_LOCAL_VER + " — обновлений нет", "ok");\n' +
    '            }\n' +
    '          }).catch(function(){\n' +
    '            if (fb) { tryOta(fb, ""); }\n' +
    '            else {\n' +
    '              window.__AKIVRA_OTA_LABEL = "Нет связи с сервером";\n' +
    '              if (manual) sayOta("⚠️ Не удалось проверить обновления (нет связи)", "warn");\n' +
    '            }\n' +
    '          });\n' +
    '      }catch(e){}\n' +
    '    }\n' +
    '    tryOta(window.AKIVRA_API_BASE + "/api/tv/ota-bundle" + bust, "https://raw.githubusercontent.com/Akvinosez/Akivra-iptv/main/akivra_tv_ota.json" + bust);\n' +
    '  };\n' +
    '  window.checkOtaUpdate(false);\n' +
    '})();\n' +
    '<\/script>\n';
  return AKIVRA_TV_HTML.replace("<head>\n", "<head>\n" + headInject);
}

const AKIVRA_TV_HTML = "<!doctype html>\n<html lang=\"ru\">\n<head>\n<meta charset=\"utf-8\"/>\n<meta name=\"viewport\" content=\"width=1920, initial-scale=1.0, user-scalable=no\"/>\n<title>Akivra TV ULTRA — Smart TV Player</title>\n<script src=\"https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js\"></script>\n<script src=\"https://cdn.jsdelivr.net/npm/mpegts.js@1.7.3/dist/mpegts.min.js\"></script>\n<style>\n:root{\n  --bg:#060912;\n  --panel:rgba(12,18,32,0.93);\n  --card:rgba(255,255,255,0.06);\n  --card-focus:rgba(59,130,246,0.3);\n  --accent:#3b82f6;\n  --accent2:#22c55e;\n  --warn:#f59e0b;\n  --err:#ef4444;\n  --text:#f8fafc;\n  --muted:#94a3b8;\n  --border:rgba(255,255,255,0.12);\n}\n*{box-sizing:border-box;margin:0;padding:0;user-select:none;}\nhtml,body{width:100vw;height:100vh;overflow:hidden;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,sans-serif;}\n\n#videoStage{position:fixed;top:0;right:0;bottom:0;left:0;background:#000;z-index:1;cursor:pointer;}\n#htmlVideo{width:100%;height:100%;object-fit:contain;background:#000;}\n#avObject{position:fixed;top:0;right:0;bottom:0;left:0;width:100%;height:100%;z-index:1;display:none;}\n\n#splash{position:fixed;top:0;right:0;bottom:0;left:0;z-index:60;background:radial-gradient(circle at 30% 20%,#162447,#060912 70%);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;transition:opacity .35s;}\n#splash.hide{display:none !important;opacity:0 !important;pointer-events:none !important;}\nhtml.akivra-booted #splash{display:none !important;opacity:0 !important;visibility:hidden !important;pointer-events:none !important;}\n.logo-mark{font-size:48px;font-weight:800;letter-spacing:-1px;background:linear-gradient(135deg,#60a5fa,#34d399);-webkit-background-clip:text;-webkit-text-fill-color:transparent;}\n.splash-sub{font-size:20px;color:var(--muted);}\n\n#toastBar{position:fixed;top:28px;right:36px;z-index:55;display:flex;flex-direction:column;align-items:flex-end;gap:10px;pointer-events:none;}\n.toast{background:rgba(15,23,42,0.95);border:1px solid rgba(96,165,250,0.45);border-radius:14px;padding:12px 20px;font-size:17px;font-weight:600;box-shadow:0 12px 32px rgba(0,0,0,0.55);backdrop-filter:blur(12px);max-width:640px;}\n.toast.ok{border-color:rgba(34,197,94,0.6);color:#bbf7d0;}\n.toast.warn{border-color:rgba(245,158,11,0.65);color:#fde68a;}\n.toast.err{border-color:rgba(239,68,68,0.65);color:#fecaca;}\n\n#bufBadge{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:45;background:rgba(6,9,18,0.86);border:1px solid var(--border);border-radius:18px;padding:18px 28px;display:none;align-items:center;gap:14px;font-size:20px;font-weight:600;}\n#bufBadge.show{display:flex;}\n.spin{width:26px;height:26px;border:3px solid rgba(255,255,255,0.2);border-top-color:#60a5fa;border-radius:50%;animation:sp .8s linear infinite;}\n@keyframes sp{to{transform:rotate(360deg);}}\n\n#browser{position:fixed;top:0;right:0;bottom:0;left:0;z-index:20;display:flex;background:linear-gradient(90deg,rgba(6,9,18,0.96) 0%,rgba(6,9,18,0.88) 58%,rgba(6,9,18,0.18) 100%);transition:opacity .22s,transform .22s;}\n#browser.hidden{opacity:0;pointer-events:none;transform:translateX(-24px);}\n\n.col-cats{width:310px;height:100%;border-right:1px solid var(--border);padding:22px 16px;display:flex;flex-direction:column;gap:8px;overflow-y:auto;}\n.brand-row{display:flex;align-items:center;justify-content:space-between;padding:4px 10px 12px;}\n.brand-title{font-size:23px;font-weight:800;letter-spacing:-0.5px;}\n.engine-pill{font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;background:rgba(59,130,246,0.22);border:1px solid rgba(96,165,250,0.5);color:#93c5fd;}\n\n.cat-item{padding:12px 15px;border-radius:12px;font-size:17px;font-weight:600;color:#cbd5e1;display:flex;justify-content:space-between;align-items:center;border:2px solid transparent;cursor:pointer;transition:all .12s;}\n.cat-item.active{background:rgba(255,255,255,0.09);color:#fff;}\n.cat-item.focused{background:var(--card-focus);border-color:#60a5fa;color:#fff;transform:scale(1.02);}\n.cat-cnt{font-size:13px;color:var(--muted);}\n\n.col-chans{width:590px;height:100%;padding:22px 20px;display:flex;flex-direction:column;gap:10px;overflow:hidden;}\n.ch-header{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:0 4px 8px;border-bottom:1px solid var(--border);}\n.ch-header h2{font-size:22px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}\n.ch-clock{font-size:19px;color:#93c5fd;font-weight:700;flex-shrink:0;}\n\n.search-row{display:flex;gap:8px;}\n#searchInp{flex:1;background:rgba(255,255,255,0.08);border:1px solid var(--border);border-radius:12px;padding:10px 14px;color:#fff;font-size:16px;outline:none;user-select:text;}\n#searchInp:focus{border-color:#60a5fa;background:rgba(59,130,246,0.14);}\n.search-clr{background:rgba(255,255,255,0.1);border:1px solid var(--border);color:#fff;border-radius:12px;padding:0 14px;font-size:15px;cursor:pointer;}\n\n.recents-row{display:flex;gap:6px;overflow-x:auto;padding-bottom:2px;}\n.rec-chip{background:rgba(59,130,246,0.16);border:1px solid rgba(96,165,250,0.35);color:#bfdbfe;border-radius:999px;padding:5px 12px;font-size:13px;font-weight:600;white-space:nowrap;cursor:pointer;}\n.rec-chip:hover{background:rgba(59,130,246,0.35);}\n\n#chList{flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:8px;padding-right:6px;}\n\n.ch-item{display:flex;align-items:center;gap:14px;padding:11px 15px;border-radius:14px;background:var(--card);border:2px solid transparent;cursor:pointer;transition:all .12s;}\n.ch-item.playing{background:rgba(34,197,94,0.14);border-color:rgba(34,197,94,0.45);}\n.ch-item.focused{background:var(--card-focus);border-color:#60a5fa;transform:scale(1.012);}\n.ch-num{width:34px;font-size:14px;color:var(--muted);font-weight:700;text-align:right;flex-shrink:0;}\n.ch-logo{width:42px;height:42px;border-radius:10px;background:rgba(255,255,255,0.08);object-fit:contain;padding:4px;flex-shrink:0;}\n.ch-meta{flex:1;min-width:0;}\n.ch-name{font-size:18px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}\n.ch-epg{font-size:13px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;}\n.ch-prog{height:3px;background:rgba(255,255,255,0.12);border-radius:4px;margin-top:5px;overflow:hidden;}\n.ch-prog-fill{height:100%;background:linear-gradient(90deg,#3b82f6,#34d399);}\n.ch-badges{display:flex;gap:6px;flex-shrink:0;}\n.badge{font-size:11px;font-weight:700;padding:4px 7px;border-radius:8px;background:rgba(255,255,255,0.1);color:#e2e8f0;}\n.badge.arch{background:rgba(59,130,246,0.25);color:#93c5fd;}\n.badge.res{background:rgba(34,197,94,0.22);color:#86efac;}\n.badge.pool{background:rgba(245,158,11,0.25);color:#fde68a;}\n\n#osd{position:fixed;left:42px;right:42px;bottom:30px;z-index:30;background:var(--panel);border:1px solid var(--border);border-radius:22px;padding:20px 26px;backdrop-filter:blur(18px);box-shadow:0 20px 60px rgba(0,0,0,0.65);transition:opacity .25s,transform .25s;}\n#osd.hidden{opacity:0;pointer-events:none;transform:translateY(24px);}\n.osd-top{display:flex;align-items:center;gap:18px;}\n.osd-logo{width:60px;height:60px;border-radius:14px;background:rgba(255,255,255,0.08);object-fit:contain;padding:6px;}\n.osd-main{flex:1;min-width:0;}\n.osd-title-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}\n.osd-title{font-size:26px;font-weight:800;}\n.osd-pill{font-size:13px;font-weight:700;padding:5px 11px;border-radius:999px;background:rgba(255,255,255,0.1);}\n.osd-pill.live{background:rgba(239,68,68,0.28);color:#fca5a5;}\n.osd-pill.arch{background:rgba(59,130,246,0.28);color:#93c5fd;}\n.osd-pill.shield{background:rgba(34,197,94,0.22);color:#86efac;}\n.osd-epg{font-size:17px;color:#cbd5e1;margin-top:5px;}\n.osd-bar{height:5px;background:rgba(255,255,255,0.14);border-radius:99px;margin-top:9px;overflow:hidden;}\n.osd-bar-fill{height:100%;background:linear-gradient(90deg,#3b82f6,#34d399);width:35%;transition:width .4s;}\n.osd-hints{display:flex;gap:10px;margin-top:14px;flex-wrap:wrap;align-items:center;}\n.key-dot{display:inline-block;width:11px;height:11px;border-radius:50%;margin-right:6px;vertical-align:middle;}\n.osd-btn{background:rgba(255,255,255,0.09);border:1px solid rgba(255,255,255,0.16);color:#f8fafc;border-radius:10px;padding:7px 12px;font-size:14px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;transition:background .15s;}\n.osd-btn:hover{background:rgba(59,130,246,0.35);border-color:#60a5fa;}\n\n#subModal{position:fixed;top:0;right:0;bottom:0;left:0;z-index:40;background:rgba(0,0,0,0.68);display:none;align-items:center;justify-content:center;backdrop-filter:blur(8px);}\n#subModal.open{display:flex;}\n.sub-box{width:700px;max-height:82vh;background:var(--panel);border:1px solid var(--border);border-radius:22px;padding:24px;display:flex;flex-direction:column;gap:10px;}\n.sub-title{font-size:22px;font-weight:800;margin-bottom:4px;display:flex;justify-content:space-between;align-items:center;}\n#subList{overflow-y:auto;display:flex;flex-direction:column;gap:8px;padding-right:4px;}\n.sub-opt{padding:13px 16px;border-radius:14px;background:var(--card);border:2px solid transparent;font-size:17px;font-weight:600;display:flex;justify-content:space-between;align-items:center;gap:12px;cursor:pointer;}\n.sub-opt.focused,.sub-opt:hover{background:var(--card-focus);border-color:#60a5fa;color:#fff;}\n\n::-webkit-scrollbar{width:6px;height:5px;}\n::-webkit-scrollbar-thumb{background:rgba(255,255,255,0.2);border-radius:6px;}\n\n#guideModal{position:fixed;top:0;right:0;bottom:0;left:0;background:rgba(5,9,18,.94);z-index:85;display:none;flex-direction:column;padding:24px 30px;backdrop-filter:blur(10px);}\n#guideModal.open{display:flex;}\n.guide-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;gap:12px;}\n.guide-title{font-size:24px;font-weight:800;color:#fff;}\n.guide-hint{font-size:13px;color:#94a3b8;}\n.guide-body{flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:8px;padding-right:6px;}\n.guide-row{display:grid;grid-template-columns:230px 1fr;gap:12px;background:rgba(15,23,42,.85);border:2px solid rgba(148,163,184,.16);border-radius:14px;padding:10px 14px;align-items:center;cursor:pointer;transition:border-color .15s,background .15s;}\n.guide-row.focus,.guide-row:hover{border-color:#38bdf8;background:rgba(30,41,59,.96);}\n.guide-ch{font-weight:700;font-size:16px;color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}\n.guide-ch small{display:block;font-weight:500;font-size:12px;color:#64748b;}\n.guide-slots{display:grid;grid-template-columns:1.35fr 1fr 1fr;gap:10px;}\n.guide-slot{background:rgba(2,6,23,.65);border-radius:10px;padding:8px 10px;border:1px solid rgba(148,163,184,.12);min-width:0;}\n.guide-slot.live{border-color:rgba(56,189,248,.45);background:rgba(14,165,233,.12);}\n.guide-slot-t{font-size:11px;color:#94a3b8;font-weight:600;}\n.guide-slot-n{font-size:14px;color:#f1f5f9;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;}\n.guide-prog{height:4px;background:rgba(148,163,184,.2);border-radius:99px;overflow:hidden;margin-top:6px;}\n.guide-prog > i{display:block;height:100%;background:linear-gradient(90deg,#38bdf8,#22c55e);}\n\nbody.oled-mode, body.oled-mode #browser, body.oled-mode .col-cats, body.oled-mode .col-chans, body.oled-mode #guideModal { background:#000 !important; }\nbody.oled-mode .ch-card, body.oled-mode .cat-item, body.oled-mode .guide-row { background:#050507 !important; border-color:rgba(255,255,255,.12) !important; }\n\n#dvrModal{position:fixed;top:0;right:0;bottom:0;left:0;background:rgba(5,9,18,.94);z-index:88;display:none;flex-direction:column;padding:24px 30px;backdrop-filter:blur(10px);}\n#dvrModal.open{display:flex;}\n.dvr-list{flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:8px;}\n.dvr-row{display:flex;align-items:center;justify-content:space-between;gap:12px;background:rgba(15,23,42,.88);border:1px solid rgba(148,163,184,.2);border-radius:12px;padding:12px 16px;}\n.dvr-row.rec{border-color:rgba(239,68,68,.65);background:rgba(127,29,29,.22);}\n\n.engine-pill{margin-right:6px;}\n.osd-btn{margin-right:6px;margin-bottom:4px;}\n\n/* === AKIVRA TV ULTRA v5.0 CINEMA-TV REDESIGN (Tizen 4.0+ / D-pad First) === */\n#browser{background:linear-gradient(90deg,rgba(7,10,18,0.97) 0%,rgba(9,13,24,0.94) 55%,rgba(7,10,18,0.82) 100%) !important;padding-bottom:48px !important;}\n.col-cats{width:290px !important;min-width:290px !important;background:rgba(5,8,15,0.92) !important;border-right:1px solid rgba(148,163,184,0.14) !important;padding:22px 14px 14px 18px !important;}\n.brand-row{margin-bottom:18px !important;}\n.brand-title{font-size:24px !important;letter-spacing:1.2px !important;}\n.cat-item{font-size:18px !important;padding:13px 16px !important;border-radius:12px !important;margin-bottom:4px !important;}\n.cat-item.focused{background:linear-gradient(90deg,#2563eb,#1d4ed8) !important;color:#fff !important;box-shadow:0 6px 20px rgba(37,99,235,0.45) !important;border:2px solid #93c5fd !important;}\n.col-chans{width:540px !important;min-width:540px !important;max-width:540px !important;padding:22px 18px 14px 18px !important;border-right:1px solid rgba(148,163,184,0.12) !important;}\n.ch-header{margin-bottom:14px !important;padding-bottom:10px !important;border-bottom:1px solid rgba(148,163,184,0.14) !important;}\n#curCatTitle{font-size:26px !important;font-weight:800 !important;color:#f8fafc !important;white-space:nowrap !important;overflow:hidden !important;text-overflow:ellipsis !important;}\n.ch-clock{font-size:26px !important;font-weight:800 !important;color:#93c5fd !important;letter-spacing:1px !important;}\n.search-row{display:none !important;}\n.search-row.open{display:flex !important;margin-bottom:12px !important;}\n.recents-row{display:none !important;}\n.ch-item{padding:13px 16px !important;border-radius:14px !important;margin-bottom:8px !important;background:rgba(15,23,42,0.68) !important;border:2px solid transparent !important;}\n.ch-item.focused{background:rgba(30,58,138,0.55) !important;border-color:#38bdf8 !important;box-shadow:0 8px 24px rgba(14,165,233,0.28) !important;}\n.ch-name{font-size:20px !important;font-weight:700 !important;color:#f8fafc !important;}\n.ch-epg{font-size:15px !important;color:#94a3b8 !important;margin-top:3px !important;}\n.col-preview{flex:1;display:flex;flex-direction:column;justify-content:space-between;padding:28px 34px 20px 30px;overflow:hidden;min-width:0;}\n.pv-card{background:rgba(10,16,30,0.82);border:1px solid rgba(148,163,184,0.18);border-radius:18px;padding:22px 26px;}\n.pv-ch{font-size:32px;font-weight:900;color:#fff;line-height:1.15;margin-bottom:6px;}\n.pv-meta{font-size:15px;color:#93c5fd;margin-bottom:16px;}\n.pv-now-lbl{font-size:12px;text-transform:uppercase;letter-spacing:1.2px;color:#38bdf8;font-weight:800;margin-bottom:4px;}\n.pv-now-title{font-size:22px;font-weight:700;color:#f8fafc;line-height:1.3;}\n.pv-now-time{font-size:15px;color:#94a3b8;margin-top:4px;}\n.pv-bar{height:6px;background:rgba(148,163,184,0.2);border-radius:99px;overflow:hidden;margin:12px 0 18px 0;}\n.pv-bar > i{display:block;height:100%;background:linear-gradient(90deg,#38bdf8,#22c55e);}\n.pv-next-lbl{font-size:12px;text-transform:uppercase;letter-spacing:1.2px;color:#94a3b8;font-weight:800;margin-bottom:8px;}\n.pv-next-row{font-size:16px;color:#cbd5e1;padding:6px 0;border-top:1px solid rgba(148,163,184,0.1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}\n.pv-next-row b{color:#60a5fa;margin-right:8px;font-weight:700;}\n.pv-legend{background:rgba(10,16,30,0.72);border:1px solid rgba(148,163,184,0.14);border-radius:14px;padding:14px 18px;font-size:15px;color:#cbd5e1;line-height:1.7;}\n.pv-legend b{color:#fff;background:rgba(59,130,246,0.28);border:1px solid rgba(96,165,250,0.45);border-radius:6px;padding:1px 7px;margin-right:5px;font-size:13px;}\n#remoteBar{position:fixed;left:0;right:0;bottom:0;height:46px;z-index:25;background:rgba(4,7,14,0.95);border-top:1px solid rgba(148,163,184,0.18);display:flex;align-items:center;justify-content:center;font-size:15px;color:#cbd5e1;padding:0 24px;}\n#remoteBar.hide{display:none;}\n#remoteBar b{color:#fff;background:rgba(37,99,235,0.35);border:1px solid rgba(96,165,250,0.45);border-radius:6px;padding:2px 8px;margin:0 4px 0 14px;font-size:13px;}\n#osd{background:linear-gradient(0deg,rgba(4,7,14,0.96) 0%,rgba(7,11,22,0.88) 70%,rgba(7,11,22,0) 100%) !important;padding:26px 40px 24px 40px !important;}\n.osd-hints{display:none !important;}\n.osd-cinema-hint{margin-top:12px;font-size:16px;color:#cbd5e1;display:flex;align-items:center;flex-wrap:wrap;}\n.osd-cinema-hint b{color:#fff;background:rgba(37,99,235,0.38);border:1px solid rgba(96,165,250,0.5);border-radius:6px;padding:2px 9px;margin:0 6px 0 14px;font-size:14px;}\n.osd-cinema-hint b:first-child{margin-left:0;}\n.sub-box{width:560px !important;max-width:92vw !important;background:#0b1220 !important;border:2px solid rgba(56,189,248,0.45) !important;border-radius:20px !important;padding:22px 24px !important;}\n.sub-title{font-size:22px !important;margin-bottom:14px !important;}\n.sub-item{font-size:18px !important;padding:13px 16px !important;border-radius:12px !important;margin-bottom:6px !important;}\n.sub-item.focused{background:linear-gradient(90deg,#2563eb,#1d4ed8) !important;border-color:#93c5fd !important;color:#fff !important;}\n\n/* === AKIVRA TV v6.0 ZEN — APPLE TV / CINEMA MINIMALISM (Tizen 4.0+ Safe) === */\n#browser{background:linear-gradient(90deg,rgba(4,6,11,0.97) 0%,rgba(6,9,16,0.92) 60%,rgba(4,6,11,0.72) 100%) !important;padding-bottom:38px !important;}\n.col-cats{width:270px !important;min-width:270px !important;background:rgba(4,6,11,0.94) !important;border-right:1px solid rgba(255,255,255,0.08) !important;padding:28px 14px 16px 22px !important;}\n.brand-row{margin-bottom:22px !important;padding:0 8px 10px !important;}\n.brand-title{font-size:21px !important;font-weight:800 !important;letter-spacing:2.4px !important;color:rgba(255,255,255,0.92) !important;}\n#engineBadge{display:none !important;}\n.cat-item{font-size:17px !important;font-weight:600 !important;padding:12px 16px !important;border-radius:12px !important;margin-bottom:3px !important;color:rgba(255,255,255,0.68) !important;border:2px solid transparent !important;background:transparent !important;}\n.cat-item.active{background:rgba(255,255,255,0.08) !important;color:#fff !important;}\n.cat-item.focused{background:rgba(255,255,255,0.16) !important;color:#fff !important;border:2px solid #ffffff !important;box-shadow:0 8px 26px rgba(0,0,0,0.45) !important;transform:scale(1.015) !important;}\n.cat-cnt{font-size:13px !important;color:rgba(255,255,255,0.42) !important;}\n.col-chans{width:540px !important;min-width:540px !important;max-width:540px !important;padding:28px 20px 16px 20px !important;border-right:1px solid rgba(255,255,255,0.07) !important;}\n.ch-header{margin-bottom:16px !important;padding-bottom:12px !important;border-bottom:1px solid rgba(255,255,255,0.08) !important;}\n#curCatTitle{font-size:26px !important;font-weight:800 !important;color:#fff !important;letter-spacing:-0.3px !important;}\n.ch-clock{font-size:24px !important;font-weight:600 !important;color:rgba(255,255,255,0.75) !important;letter-spacing:0.5px !important;}\n.ch-item{padding:13px 16px !important;border-radius:14px !important;margin-bottom:6px !important;background:rgba(255,255,255,0.03) !important;border:2px solid transparent !important;}\n.ch-item.playing{background:rgba(255,255,255,0.07) !important;border-color:rgba(52,211,153,0.45) !important;}\n.ch-item.focused{background:rgba(255,255,255,0.15) !important;border-color:#ffffff !important;box-shadow:0 10px 28px rgba(0,0,0,0.5) !important;transform:scale(1.012) !important;}\n.ch-num{display:none !important;}\n.ch-logo{width:40px !important;height:40px !important;border-radius:10px !important;background:rgba(255,255,255,0.06) !important;padding:4px !important;}\n.ch-name{font-size:19px !important;font-weight:700 !important;color:#fff !important;}\n.ch-epg{font-size:14px !important;color:rgba(255,255,255,0.58) !important;margin-top:2px !important;}\n.ch-prog{height:2px !important;background:rgba(255,255,255,0.12) !important;margin-top:6px !important;}\n.ch-prog-fill{background:#ffffff !important;}\n.ch-badges .badge.res, .ch-badges .badge.pool{display:none !important;}\n.ch-badges .badge.arch{background:rgba(255,255,255,0.1) !important;color:rgba(255,255,255,0.78) !important;font-size:11px !important;padding:3px 8px !important;border-radius:99px !important;}\n.col-preview{justify-content:center !important;padding:34px 44px 34px 36px !important;}\n.pv-card{background:rgba(10,14,24,0.76) !important;border:1px solid rgba(255,255,255,0.1) !important;border-radius:22px !important;padding:28px 32px !important;box-shadow:0 24px 60px rgba(0,0,0,0.5) !important;}\n.pv-ch{font-size:34px !important;font-weight:800 !important;letter-spacing:-0.5px !important;color:#fff !important;margin-bottom:6px !important;}\n.pv-meta{font-size:15px !important;color:rgba(255,255,255,0.55) !important;margin-bottom:22px !important;}\n.pv-now-lbl{font-size:11px !important;letter-spacing:1.6px !important;color:rgba(255,255,255,0.48) !important;margin-bottom:6px !important;}\n.pv-now-title{font-size:23px !important;font-weight:700 !important;color:#fff !important;}\n.pv-now-time{font-size:15px !important;color:rgba(255,255,255,0.6) !important;margin-top:4px !important;}\n.pv-bar{height:4px !important;background:rgba(255,255,255,0.14) !important;margin:14px 0 22px 0 !important;}\n.pv-bar > i{background:#ffffff !important;}\n.pv-next-lbl{font-size:11px !important;letter-spacing:1.6px !important;color:rgba(255,255,255,0.42) !important;margin-bottom:10px !important;}\n.pv-next-row{font-size:16px !important;color:rgba(255,255,255,0.78) !important;padding:8px 0 !important;border-top:1px solid rgba(255,255,255,0.07) !important;}\n.pv-next-row b{color:rgba(255,255,255,0.52) !important;font-weight:600 !important;margin-right:10px !important;}\n.pv-legend{display:none !important;}\n#remoteBar{height:38px !important;background:rgba(4,6,11,0.92) !important;border-top:1px solid rgba(255,255,255,0.07) !important;font-size:14px !important;color:rgba(255,255,255,0.6) !important;}\n#remoteBar b{background:rgba(255,255,255,0.12) !important;border:1px solid rgba(255,255,255,0.2) !important;color:#fff !important;padding:1px 7px !important;margin:0 4px 0 12px !important;font-size:12px !important;}\n#osd{left:56px !important;right:56px !important;bottom:34px !important;background:rgba(8,11,19,0.9) !important;border:1px solid rgba(255,255,255,0.12) !important;border-radius:20px !important;padding:22px 28px !important;}\n#osdMirror, #osdHost, #osdMs{display:none !important;}\n.osd-title{font-size:28px !important;font-weight:800 !important;letter-spacing:-0.4px !important;}\n.osd-epg{font-size:18px !important;color:rgba(255,255,255,0.78) !important;margin-top:6px !important;}\n.osd-bar{height:4px !important;background:rgba(255,255,255,0.15) !important;margin-top:12px !important;}\n.osd-bar-fill{background:#ffffff !important;}\n.osd-cinema-hint{margin-top:14px !important;font-size:14px !important;color:rgba(255,255,255,0.55) !important;}\n.osd-cinema-hint b{background:rgba(255,255,255,0.12) !important;border:1px solid rgba(255,255,255,0.2) !important;color:#fff !important;padding:1px 8px !important;font-size:12px !important;}\n.sub-box{width:520px !important;background:rgba(10,14,24,0.96) !important;border:1px solid rgba(255,255,255,0.16) !important;border-radius:22px !important;padding:24px 26px !important;}\n.sub-opt{padding:14px 18px !important;border-radius:13px !important;background:rgba(255,255,255,0.04) !important;border:2px solid transparent !important;font-size:18px !important;}\n.sub-opt.focused,.sub-opt:hover{background:rgba(255,255,255,0.16) !important;border-color:#ffffff !important;color:#fff !important;}\n\n\n/* === AKIVRA TV v6.1 PURE — ULTIMATE SINGLE-DRAWER MINIMALISM === */\n#browser{background:linear-gradient(90deg,rgba(4,6,10,0.92) 0%,rgba(4,6,10,0.78) 28%,rgba(4,6,10,0) 52%) !important;padding-bottom:0 !important;}\n.col-preview, #remoteBar, .osd-cinema-hint{display:none !important;}\n.col-cats{width:380px !important;min-width:380px !important;max-width:380px !important;background:rgba(6,8,14,0.88) !important;border-right:1px solid rgba(255,255,255,0.08) !important;padding:34px 20px 24px 26px !important;display:none !important;}\n#browser.show-cats .col-cats{display:flex !important;}\n.col-chans{width:460px !important;min-width:460px !important;max-width:460px !important;background:rgba(6,8,14,0.86) !important;border-right:1px solid rgba(255,255,255,0.08) !important;padding:34px 22px 24px 26px !important;display:flex !important;}\n#browser.show-cats .col-chans{display:none !important;}\n.brand-row{margin-bottom:24px !important;padding:0 6px 12px !important;border-bottom:1px solid rgba(255,255,255,0.08) !important;}\n.brand-title{font-size:20px !important;font-weight:800 !important;letter-spacing:3px !important;color:rgba(255,255,255,0.85) !important;}\n.ch-header{margin-bottom:18px !important;padding-bottom:14px !important;}\n#curCatTitle{font-size:24px !important;font-weight:800 !important;color:#fff !important;}\n.ch-clock{font-size:20px !important;font-weight:500 !important;color:rgba(255,255,255,0.55) !important;}\n.ch-item{padding:12px 14px !important;border-radius:14px !important;margin-bottom:5px !important;background:transparent !important;border:2px solid transparent !important;}\n.ch-item.playing{background:rgba(255,255,255,0.07) !important;border-color:rgba(255,255,255,0.22) !important;}\n.ch-item.focused{background:rgba(255,255,255,0.16) !important;border-color:#ffffff !important;box-shadow:0 8px 24px rgba(0,0,0,0.45) !important;}\n.ch-logo{width:38px !important;height:38px !important;border-radius:9px !important;background:rgba(255,255,255,0.06) !important;}\n.ch-name{font-size:19px !important;font-weight:700 !important;}\n.ch-epg{font-size:13px !important;color:rgba(255,255,255,0.55) !important;}\n.ch-badges .badge.arch{background:transparent !important;color:rgba(255,255,255,0.45) !important;font-size:13px !important;padding:0 2px !important;}\n.ch-badges .badge.q4k{background:rgba(250,204,21,0.18) !important;color:#fde047 !important;font-size:11px !important;padding:2px 6px !important;border-radius:6px !important;}\n.ch-badges .badge.qhd{background:rgba(255,255,255,0.08) !important;color:rgba(255,255,255,0.62) !important;font-size:11px !important;padding:2px 6px !important;border-radius:6px !important;}\n#osd{left:48px !important;right:auto !important;width:620px !important;max-width:80vw !important;bottom:38px !important;background:rgba(6,8,14,0.86) !important;border:1px solid rgba(255,255,255,0.12) !important;border-radius:18px !important;padding:18px 24px !important;}\n.osd-logo{width:46px !important;height:46px !important;border-radius:11px !important;}\n.osd-title{font-size:24px !important;font-weight:800 !important;}\n.osd-pill{font-size:11px !important;padding:3px 9px !important;}\n.osd-epg{font-size:16px !important;color:rgba(255,255,255,0.72) !important;margin-top:4px !important;}\n.osd-bar{height:3px !important;margin-top:10px !important;}\n.sub-box{width:460px !important;background:rgba(8,11,18,0.95) !important;border:1px solid rgba(255,255,255,0.14) !important;border-radius:20px !important;padding:22px 24px !important;}\n.sub-opt{padding:13px 16px !important;font-size:18px !important;}\n\n\n/* === AKIVRA TV v6.2 HUMAN — CLEAR, INFORMATIVE & EFFORTLESS === */\n.col-subhint{font-size:13px;color:rgba(255,255,255,0.48);margin:-10px 0 14px 2px;letter-spacing:0.2px;}\n.col-subhint b{color:rgba(255,255,255,0.85);font-weight:700;}\n.osd-next{font-size:14px;color:rgba(255,255,255,0.52);margin-top:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}\n.ch-empty{padding:36px 16px;text-align:center;color:rgba(255,255,255,0.58);font-size:16px;line-height:1.55;}\n.ch-fav-star{color:#fbbf24;margin-right:6px;font-size:15px;}\n#welcomeModal{display:none;position:fixed;top:0;right:0;bottom:0;left:0;z-index:130;background:rgba(4,6,11,0.88);align-items:center;justify-content:center;padding:24px;}\n#welcomeModal.open{display:flex;}\n.wel-box{width:640px;max-width:92vw;background:rgba(12,16,26,0.97);border:1px solid rgba(255,255,255,0.16);border-radius:24px;padding:30px 34px;box-shadow:0 24px 70px rgba(0,0,0,0.75);}\n.wel-title{font-size:28px;font-weight:800;color:#fff;margin-bottom:6px;}\n.wel-sub{font-size:16px;color:rgba(255,255,255,0.62);margin-bottom:22px;}\n.wel-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:24px;}\n.wel-item{background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.08);border-radius:14px;padding:14px 16px;}\n.wel-key{font-size:16px;font-weight:800;color:#fff;margin-bottom:4px;}\n.wel-desc{font-size:14px;color:rgba(255,255,255,0.65);line-height:1.35;}\n.wel-btn{width:100%;padding:14px;border-radius:14px;background:#ffffff;color:#05070c;font-size:18px;font-weight:800;border:none;cursor:pointer;}\n\n\n/* === AKIVRA TV v6.3 MAX — LIVE STOP/RESUME OVERLAY === */\n#pauseOverlay{display:none;position:fixed;top:0;right:0;bottom:0;left:0;z-index:35;background:rgba(4,6,11,0.78);align-items:center;justify-content:center;cursor:pointer;}\n#pauseOverlay.open{display:flex;}\n.pause-card{background:rgba(12,16,26,0.95);border:1px solid rgba(255,255,255,0.16);border-radius:24px;padding:30px 42px;text-align:center;box-shadow:0 24px 64px rgba(0,0,0,0.7);max-width:84vw;}\n.pause-ico{font-size:48px;line-height:1;margin-bottom:12px;}\n.pause-title{font-size:28px;font-weight:800;color:#fff;margin-bottom:6px;}\n.pause-sub{font-size:17px;color:rgba(255,255,255,0.68);margin-bottom:18px;}\n.pause-hint{display:inline-block;background:#ffffff;color:#05070c;font-size:16px;font-weight:800;padding:10px 24px;border-radius:99px;}\n\n</style>\n\n\n\n\n\n</head>\n<body>\n\n<div id=\"videoStage\" onclick=\"onStageClick()\">\n  <video id=\"htmlVideo\" playsinline autoplay></video>\n  <object id=\"avObject\" type=\"application/avplayer\"></object>\n</div>\n\n<div id=\"splash\">\n  <div class=\"logo-mark\">AKIVRA TV ULTRA</div>\n  <div class=\"splash-sub\" id=\"splashMsg\">Загрузка плейлиста, телегида и резервных серверов...</div>\n</div>\n\n<div id=\"toastBar\"></div>\n<div id=\"welcomeModal\" onclick=\"closeWelcomeModal()\">\n  <div class=\"wel-box\" onclick=\"event.stopPropagation()\">\n    <div class=\"wel-title\">Добро пожаловать в Akivra TV</div>\n    <div class=\"wel-sub\">Всё управление — всего 4 кнопки на вашем пульте:</div>\n    <div class=\"wel-grid\">\n      <div class=\"wel-item\"><div class=\"wel-key\">▲ / ▼ — Каналы</div><div class=\"wel-desc\">Переключайте каналы во время просмотра или листайте список</div></div>\n      <div class=\"wel-item\"><div class=\"wel-key\">OK — Список и запуск</div><div class=\"wel-desc\">Открывает список каналов и включает выбранный</div></div>\n      <div class=\"wel-item\"><div class=\"wel-key\">◀ Влево — Категории</div><div class=\"wel-desc\">Фильмы, спорт, новости, детские и ваши ⭐ Избранные</div></div>\n      <div class=\"wel-item\"><div class=\"wel-key\">▶ Вправо — Меню</div><div class=\"wel-desc\">Поиск, архив передач, ⭐ В избранное и настройки</div></div>\n    </div>\n    <button class=\"wel-btn\" onclick=\"closeWelcomeModal()\">Нажмите OK — Понятно</button>\n  </div>\n</div>\n\n\n\n<div id=\"pinModal\" style=\"display:none;position:fixed;top:0;right:0;bottom:0;left:0;background:rgba(4,7,14,.9);z-index:125;align-items:center;justify-content:center;padding:20px;\" onclick=\"if(event.target===this)closePinModal()\">\n  <div style=\"background:#11192a;border:1px solid rgba(245,158,11,.55);border-radius:20px;padding:26px 30px;max-width:400px;width:100%;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.75);\">\n    <div style=\"font-size:20px;font-weight:800;margin-bottom:8px;\">🔒 Родительский контроль</div>\n    <div id=\"pinModalSub\" style=\"font-size:14px;color:#94a3b8;margin-bottom:14px;\">Введите 4-значный PIN с пульта (0–9):</div>\n    <div id=\"pinDots\" style=\"font-size:40px;font-weight:900;letter-spacing:14px;color:#fcd34d;background:#090e1a;border:1px solid #2b3b5a;border-radius:14px;padding:14px;margin-bottom:16px;\">○ ○ ○ ○</div>\n    <button class=\"engine-pill\" style=\"cursor:pointer;padding:9px 22px;font-size:14px;\" onclick=\"closePinModal()\">Отмена</button>\n  </div>\n</div>\n\n<div id=\"numHud\" style=\"display:none;position:fixed;top:34px;left:42px;z-index:95;background:rgba(10,16,30,.94);border:2px solid #3b82f6;border-radius:16px;padding:14px 24px;min-width:160px;box-shadow:0 16px 40px rgba(0,0,0,.65);\">\n  <div id=\"numHudDigits\" style=\"font-size:44px;font-weight:900;letter-spacing:4px;color:#60a5fa;line-height:1.05;\">—</div>\n  <div id=\"numHudPreview\" style=\"font-size:15px;color:#cbd5e1;margin-top:4px;white-space:nowrap;max-width:360px;overflow:hidden;text-overflow:ellipsis;\"></div>\n</div>\n\n<div id=\"diagHud\" style=\"display:none;position:fixed;top:32px;left:36px;z-index:90;background:rgba(8,13,24,.92);border:1px solid rgba(96,165,250,.45);border-radius:14px;padding:14px 18px;min-width:330px;max-width:520px;font-size:14px;line-height:1.55;color:#e2e8f0;box-shadow:0 14px 36px rgba(0,0,0,.65);backdrop-filter:blur(10px);\">\n  <div style=\"display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;border-bottom:1px solid rgba(255,255,255,.12);padding-bottom:6px;\">\n    <b style=\"color:#60a5fa;\">📊 Диагностика потока (Info)</b>\n    <span id=\"diagVerSpan\" style=\"font-size:12px;color:#94a3b8;\">Akivra TV v6.8.0</span>\n  </div>\n  <div id=\"diagHudBody\">—</div>\n</div>\n\n\n<div id=\"pairModal\" style=\"display:none;position:fixed;top:0;right:0;bottom:0;left:0;background:rgba(4,7,14,.88);z-index:120;align-items:center;justify-content:center;padding:20px;\" onclick=\"if(event.target===this)closePairModal()\">\n  <div style=\"background:#11192a;border:1px solid rgba(59,130,246,.45);border-radius:20px;padding:28px 32px;max-width:460px;width:100%;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.7);\">\n    <div style=\"font-size:20px;font-weight:800;margin-bottom:8px;\">🔐 Привязка приватных плейлистов</div>\n    <div style=\"font-size:14px;color:#94a3b8;margin-bottom:18px;line-height:1.45;\">Откройте Telegram Mini App → вкладка <b>⭐ Избранное</b> → <b>Привязать ТВ</b> и введите этот код:</div>\n    <div id=\"pairCodeBox\" style=\"font-size:48px;font-weight:900;letter-spacing:10px;color:#60a5fa;background:#090e1a;border:1px solid #243554;border-radius:14px;padding:16px;margin-bottom:14px;\">------</div>\n    <div id=\"pairStatusTxt\" style=\"font-size:13px;color:#86efac;margin-bottom:18px;\">Генерирую одноразовый код...</div>\n    <button class=\"engine-pill\" style=\"cursor:pointer;padding:10px 24px;font-size:14px;\" onclick=\"closePairModal()\">Закрыть</button>\n  </div>\n</div>\n\n\n<div id=\"pauseOverlay\" onclick=\"resumeFromStop()\">\n  <div class=\"pause-card\" onclick=\"event.stopPropagation();resumeFromStop();\">\n    <div class=\"pause-ico\">⏸</div>\n    <div class=\"pause-title\" id=\"pauseChName\">Эфир остановлен</div>\n    <div class=\"pause-sub\" id=\"pauseSubTxt\">Поток на паузе — экран и трафик отдыхают</div>\n    <div class=\"pause-hint\">Нажмите OK или ▶, чтобы включить обратно</div>\n  </div>\n</div>\n<div id=\"bufBadge\">\n  <div class=\"spin\"></div>\n  <span id=\"bufText\">Подключение к потоку...</span>\n</div>\n\n<div id=\"browser\" onclick=\"if(event.target===this && window.__akivraHasPlaying && window.__akivraHasPlaying()){setBrowserOpen(false);showOsd(3500);}\">\n  <div class=\"col-cats\">\n    <div class=\"brand-row\">\n      <div class=\"brand-title\">AKIVRA TV</div>\n      <span class=\"engine-pill\" id=\"engineBadge\">HTML5</span>\n    </div>\n    <div class=\"col-subhint\"><b>▲▼</b> выбор &nbsp;·&nbsp; <b>OK</b> открыть категорию</div>\n    <div id=\"catList\"></div>\n  </div>\n  <div class=\"col-chans\">\n    <div class=\"ch-header\">\n      <h2 id=\"curCatTitle\">Все каналы</h2>\n      <div class=\"ch-clock\" id=\"clockEl\">--:--</div>\n      <div style=\"display:none;\"><button id=\"dvrLibBtn\"></button><button id=\"profBtn\"></button><button id=\"scaleBtn\"></button><button id=\"oledBtn\"></button><button id=\"aiPickBtn\"></button><button id=\"pairBtn\"></button></div>\n    </div>\n    <div class=\"col-subhint\"><b>◀</b> Категории &nbsp;·&nbsp; <b>OK</b> смотреть &nbsp;·&nbsp; <b>▶</b> Меню и Поиск</div>\n    <div class=\"search-row\">\n      <input id=\"searchInp\" type=\"text\" placeholder=\"🔍 Поиск канала или передачи (▼ — к результатам, Назад — выход)...\" oninput=\"onSearchInput()\" onkeydown=\"onSearchKeyDown(event)\"/>\n      <button class=\"search-clr\" onclick=\"clearSearch()\">✕</button>\n    </div>\n    <div id=\"recentsRow\" class=\"recents-row\" style=\"display:none;\"></div>\n    <div id=\"chList\"></div>\n  </div>\n  <div class=\"col-preview\" id=\"previewPane\">\n    <div class=\"pv-card\">\n      <div class=\"pv-ch\" id=\"pvChName\">Выберите канал</div>\n      <div class=\"pv-meta\" id=\"pvChMeta\">Нажмите OK для запуска</div>\n      <div class=\"pv-now-lbl\">СЕЙЧАС В ЭФИРЕ</div>\n      <div class=\"pv-now-title\" id=\"pvNowTitle\">—</div>\n      <div class=\"pv-now-time\" id=\"pvNowTime\"></div>\n      <div class=\"pv-bar\"><i id=\"pvNowBar\" style=\"width:0%\"></i></div>\n      <div class=\"pv-next-lbl\">ДАЛЕЕ ПО ПРОГРАММЕ</div>\n      <div id=\"pvNextList\"></div>\n    </div>\n    <div class=\"pv-legend\">\n      <div><b>◀ ▶</b> Переход между категориями, каналами и ⚙ Меню</div>\n      <div><b>OK</b> Включить канал &nbsp;·&nbsp; <b>▶ на канале</b> ⚙ Меню (ИИ, Архив, Запись, Настройки)</div>\n      <div><b>0–9</b> Номер канала &nbsp;·&nbsp; <b>Guide</b> Телегид &nbsp;·&nbsp; <b>Назад</b> Скрыть меню</div>\n    </div>\n  </div>\n</div>\n<div id=\"remoteBar\">\n  <b>◀</b> Категории <b>▲▼</b> Выбор <b>OK</b> Смотреть <b>▶</b> Меню <b>Назад</b> Скрыть\n</div>\n\n<div id=\"osd\" class=\"hidden\">\n  <div class=\"osd-top\">\n    <img id=\"osdLogo\" class=\"osd-logo\" src=\"\" alt=\"\" onerror=\"this.style.visibility='hidden'\"/>\n    <div class=\"osd-main\">\n      <div class=\"osd-title-row\">\n        <div class=\"osd-title\" id=\"osdName\">—</div>\n        <span class=\"osd-pill live\" id=\"osdMode\">🔴 LIVE</span>\n        <span class=\"osd-pill shield\" id=\"osdMirror\">🛡 Сервер 1/1</span>\n        <span class=\"osd-pill\" id=\"osdHost\">—</span>\n        <span class=\"osd-pill\" id=\"osdMs\" style=\"display:none;\">⚡ — мс</span>\n      </div>\n      <div class=\"osd-epg\" id=\"osdEpg\">Телепрограмма загружается...</div>\n      <div class=\"osd-next\" id=\"osdNext\"></div>\n      <div class=\"osd-bar\"><div class=\"osd-bar-fill\" id=\"osdProg\"></div></div>\n    </div>\n  </div>\n  <div class=\"osd-cinema-hint\"><b>OK</b> Каналы <b>▲▼</b> Переключить <b>▶</b> Меню <b>Назад</b> Скрыть</div>\n  <div class=\"osd-hints\">\n    <button class=\"osd-btn\" onclick=\"event.stopPropagation();setBrowserOpen(true);renderCategories();renderChannels();\">📺 Каналы</button>\n    <button class=\"osd-btn\" onclick=\"event.stopPropagation();zapChannel(-1);\">⏮ Пред.</button>\n    <button class=\"osd-btn\" onclick=\"event.stopPropagation();zapPrevChannel();\">↩ Назад (P)</button>\n    <button class=\"osd-btn\" onclick=\"event.stopPropagation();zapChannel(1);\">⏭ След.</button>\n    <button class=\"osd-btn\" onclick=\"event.stopPropagation();autoFailover('Ручная смена сервера');\"><span class=\"key-dot\" style=\"background:#ef4444\"></span>Сервер (R)</button>\n    <button class=\"osd-btn\" onclick=\"event.stopPropagation();openArchiveMenu();\"><span class=\"key-dot\" style=\"background:#22c55e\"></span>Архив EPG (A)</button>\n    <button class=\"osd-btn\" id=\"archBack5Btn\" style=\"display:none;\" onclick=\"event.stopPropagation();shiftArchiveSec(-300);\">⏪ -5м</button>\n    <button class=\"osd-btn\" id=\"archFwd5Btn\" style=\"display:none;\" onclick=\"event.stopPropagation();shiftArchiveSec(300);\">⏩ +5м</button>\n    <button class=\"osd-btn\" onclick=\"event.stopPropagation();jumpToFavs();\"><span class=\"key-dot\" style=\"background:#eab308\"></span>Мои (F)</button>\n    <button class=\"osd-btn\" onclick=\"event.stopPropagation();openMirrorsMenu();\"><span class=\"key-dot\" style=\"background:#3b82f6\"></span>Зеркала (I)</button>\n    <button class=\"osd-btn\" id=\"aspectBtn\" onclick=\"event.stopPropagation();cycleAspect();\">📐 16:9</button>\n    <button class=\"osd-btn\" id=\"sleepBtn\" onclick=\"event.stopPropagation();cycleSleep();\">🌙 Сон</button>\n    <button class=\"osd-btn\" id=\"pauseBtn\" onclick=\"event.stopPropagation();togglePause();\">⏸ Пауза</button>\n    <button class=\"osd-btn\" id=\"restartBtn\" onclick=\"event.stopPropagation();restartCurrentProgram();\">⏮ С начала</button>\n    <button class=\"osd-btn\" id=\"audioBtn\" onclick=\"event.stopPropagation();cycleAudioTrack();\">🎧 Дорожка</button>\n    <button class=\"osd-btn\" id=\"subBtn\" onclick=\"event.stopPropagation();cycleSubtitleTrack();\">💬 Субтитры</button>\n    <button class=\"osd-btn\" id=\"aacBtn\" onclick=\"event.stopPropagation();toggleAudioFixMode();\">🔊 Фикс AAC</button>\n    <button class=\"osd-btn\" id=\"recBtn\" onclick=\"event.stopPropagation();toggleDvrRecord();\">🔴 Запись</button>\n    <button class=\"osd-btn\" id=\"guideBtn\" onclick=\"event.stopPropagation();openGuideModal();\">📅 Гид (G)</button>\n    <button class=\"osd-btn\" id=\"muteBtn\" onclick=\"event.stopPropagation();toggleMute();\">🔊 Звук</button>\n    <button class=\"osd-btn\" onclick=\"event.stopPropagation();openAiPicksMenu();\">✨ Подбор</button>\n    <button class=\"osd-btn\" onclick=\"event.stopPropagation();askAiExplain();\">✨ О чём?</button>\n    <button class=\"osd-btn\" onclick=\"event.stopPropagation();toggleDiagHud();\">📊 HUD</button>\n    <button class=\"osd-btn\" id=\"vodBack30Btn\" style=\"display:none;\" onclick=\"event.stopPropagation();seekVodSec(-30);\">⏪ -30с</button>\n    <button class=\"osd-btn\" id=\"vodFwd30Btn\" style=\"display:none;\" onclick=\"event.stopPropagation();seekVodSec(30);\">⏩ +30с</button>\n    <button class=\"osd-btn\" id=\"pipBtn\" style=\"display:none;\" onclick=\"event.stopPropagation();togglePipMode();\">🖼 PiP</button>\n    <button class=\"osd-btn\" onclick=\"event.stopPropagation();toggleBrowserFullscreen();\">⛶ Экран</button>\n  </div>\n</div>\n\n<div id=\"subModal\" onclick=\"if(event.target===this)closeSubModal()\">\n  <div class=\"sub-box\">\n    <div class=\"sub-title\"><span id=\"subTitle\">Выбор</span><button class=\"osd-btn\" onclick=\"closeSubModal()\">✕</button></div>\n    <div id=\"subList\"></div>\n  </div>\n</div>\n\n\n<div id=\"guideModal\" onclick=\"event.stopPropagation()\">\n  <div class=\"guide-head\">\n    <div>\n      <div class=\"guide-title\">📅 Телегид — Сейчас и далее</div>\n      <div class=\"guide-hint\">▲/▼ выбор канала · OK включить · Return/Esc закрыть</div>\n    </div>\n    <button class=\"osd-btn\" onclick=\"closeGuideModal()\">✕ Закрыть</button>\n  </div>\n  <div class=\"guide-body\" id=\"guideBody\"></div>\n</div>\n\n<div id=\"dvrModal\" onclick=\"event.stopPropagation()\">\n  <div class=\"guide-head\">\n    <div>\n      <div class=\"guide-title\">📼 Мои записи DVR (мини-ПК 24/7)</div>\n      <div class=\"guide-hint\" id=\"dvrModeHint\">Доступно дома по LAN и из любой точки мира через Tuna</div>\n    </div>\n    <button class=\"osd-btn\" onclick=\"closeDvrModal()\">✕ Закрыть</button>\n  </div>\n  <div class=\"dvr-list\" id=\"dvrList\"></div>\n</div>\n<script>\nwindow.__AKIVRA_SET_SPLASH = function(txt) {\n  try {\n    var el = document.getElementById(\"splashMsg\");\n    if (el) el.textContent = String(txt);\n  } catch(e){}\n};\nwindow.onerror = function(msg, src, line) {\n  window.__AKIVRA_ERR_SHOWN = true;\n  window.__AKIVRA_SET_SPLASH(\"Ошибка JS (стр.\" + line + \"): \" + msg + \" | \" + (navigator.userAgent || \"\").slice(0, 75));\n};\nwindow.addEventListener(\"unhandledrejection\", function(ev) {\n  var r = ev && ev.reason ? (ev.reason.message || String(ev.reason)) : \"unknown\";\n  window.__AKIVRA_SET_SPLASH(\"Ошибка Promise: \" + r);\n});\nsetTimeout(function() {\n  if (!window.__AKIVRA_BOOT_STARTED && !window.__AKIVRA_ERR_SHOWN) {\n    window.__AKIVRA_SET_SPLASH(\"Движок ТВ не принял скрипт | UA: \" + (navigator.userAgent || \"\"));\n  }\n}, 2500);\n</script>\n<script>\n(function(){\n  if (window.__AKIVRA_ABORT_BOOT) return;\n\n\n// === TIZEN UNIVERSAL COMPATIBILITY LAYER (Chrome 56+ / Tizen 4.0+) ===\nif (!String.prototype.padStart) {\n  String.prototype.padStart = function(len, ch) {\n    var s = String(this);\n    ch = String(typeof ch === \"undefined\" ? \" \" : ch);\n    while (s.length < len) s = ch + s;\n    return s;\n  };\n}\nfunction fetchWithTimeout(url, opts, ms) {\n  ms = ms || 6000;\n  opts = opts || {};\n  if (typeof AbortController !== \"undefined\") {\n    var ctrl = new AbortController();\n    var tid = setTimeout(function(){ try { ctrl.abort(); } catch(e){} }, ms);\n    var merged = Object.assign({}, opts, { signal: ctrl.signal });\n    return fetch(url, merged).then(\n      function(r){ clearTimeout(tid); return r; },\n      function(err){ clearTimeout(tid); throw err; }\n    );\n  }\n  return Promise.race([\n    fetch(url, opts),\n    new Promise(function(_, rej){ setTimeout(function(){ rej(new Error(\"timeout\")); }, ms); })\n  ]);\n}\nwindow.onerror = function(msg, src, line) {\n  try {\n    var el = document.getElementById(\"splashMsg\");\n    if (el) el.textContent = \"Ошибка JS (стр.\" + line + \"): \" + msg;\n  } catch(e){}\n};\n\nconst API_BASE = window.AKIVRA_API_BASE || location.origin;\nconst GH_RAW = \"https://raw.githubusercontent.com/Akvinosez/Akivra-iptv/main/\";\nconst IS_TIZEN = Boolean(window.webapis && window.webapis.avplay);\n\nlet DATA = { channels: [], categories: [], epgNow: {}, epgPrograms: {}, reserveMap: {}, homeProxy: \"\" };\nlet FILTERED = [];\nlet FOCUS_COL = 1;\nlet CAT_IDX = 0;\nlet CH_IDX = 0;\nlet ACTIVE_CAT = \"ALL\";\nlet SEARCH_Q = \"\";\nlet PLAYING_CH = null;\nlet PREV_CH = null;\nlet CUR_MIRRORS = [];\nlet CUR_MIRROR_IDX = 0;\nlet ARCHIVE_START_SEC = 0; // 0 = LIVE, >0 = exact Unix timestamp start\nlet ARCHIVE_LABEL = \"\";\nlet BROWSER_OPEN = true;\nlet SUB_MODE = \"\";\nlet SUB_ITEMS = [];\nlet SUB_IDX = 0;\n\nlet hlsInst = null;\nlet mpegtsInst = null;\nlet stallTimer = null;\nlet promoteTimer = null;\nlet osdTimer = null;\nlet sleepTimer = null;\nlet sleepMins = 0;\nconst ASPECTS = [\n  { id: \"smart\", name: \"📐 Авто-заполнение\", fit: \"contain\", av: \"PLAYER_DISPLAY_MODE_LETTER_BOX\" },\n  { id: \"cover\", name: \"📐 Всегда заполнять\", fit: \"cover\", av: \"PLAYER_DISPLAY_MODE_CROPPED_FULL\" },\n  { id: \"fill\", name: \"📐 Растянуть\", fit: \"fill\", av: \"PLAYER_DISPLAY_MODE_FULL_SCREEN\" },\n  { id: \"orig\", name: \"📐 Оригинал\", fit: \"contain\", av: \"PLAYER_DISPLAY_MODE_LETTER_BOX\" }\n];\nlet aspectIdx = 0;\ntry {\n  const savedAsp = parseInt(localStorage.getItem(\"akivra_aspect_idx\") || \"0\", 10);\n  if (!isNaN(savedAsp) && savedAsp >= 0 && savedAsp < ASPECTS.length) aspectIdx = savedAsp;\n} catch(e){}\n\nfunction applySmartAspectForStream(){\n  const a = ASPECTS[aspectIdx] || ASPECTS[0];\n  let targetFit = a.fit;\n  let targetAv = a.av;\n  if (a.id === \"smart\") {\n    let w = 0, h = 0;\n    if (IS_TIZEN) {\n      try {\n        const info = webapis.avplay.getCurrentStreamInfo() || [];\n        const vid = info.find(x => x.type === \"VIDEO\");\n        if (vid && vid.extra_info) {\n          const ex = JSON.parse(vid.extra_info);\n          w = Number(ex.Width || ex.width || 0);\n          h = Number(ex.Height || ex.height || 0);\n        }\n      } catch(e){}\n    } else {\n      const v = document.getElementById(\"htmlVideo\");\n      if (v) { w = Number(v.videoWidth || 0); h = Number(v.videoHeight || 0); }\n    }\n    if (w > 0 && h > 0) {\n      const ratio = w / h;\n      // Если видео не 16:9 (например, 4:3, 576p, старые SD или широкоформат) -> заполняем весь экран без искажения!\n      if (ratio < 1.65 || ratio > 1.88) {\n        targetFit = \"cover\";\n        targetAv = \"PLAYER_DISPLAY_MODE_CROPPED_FULL\";\n      } else {\n        targetFit = \"contain\";\n        targetAv = \"PLAYER_DISPLAY_MODE_LETTER_BOX\";\n      }\n    }\n  }\n  const v = document.getElementById(\"htmlVideo\");\n  if (v) v.style.objectFit = targetFit;\n  if (IS_TIZEN) {\n    try { webapis.avplay.setDisplayMethod(targetAv); } catch(e){}\n  }\n}\nlet lastRemoteTs = 0;\nlet isSwitching = false;\nlet promotedPairs = new Set();\nlet zapDebounceTimer = null;\nlet playStartTs = 0;\nlet lastStartMs = 0;\nlet isOfflinePaused = false;\nlet DOMAIN_FAILS = {};\nlet DOMAIN_BAN_UNTIL = {};\nlet DOMAIN_ARCH_PROTO = {};\nlet ARCH_PROTO_LIST = [\"catchup\", \"flussonic\", \"shift\", \"ngenix\"];\nlet ARCH_PROTO_IDX = 0;\ntry { DOMAIN_BAN_UNTIL = JSON.parse(localStorage.getItem(\"akivra_dom_ban\") || \"{}\"); } catch(e){}\ntry { DOMAIN_ARCH_PROTO = JSON.parse(localStorage.getItem(\"akivra_arch_proto\") || \"{}\"); } catch(e){}\n\nfunction isDomainBanned(host){\n  if (!host) return false;\n  const until = Number(DOMAIN_BAN_UNTIL[host] || 0);\n  if (until > Date.now()) return true;\n  if (until) { delete DOMAIN_BAN_UNTIL[host]; }\n  return false;\n}\nfunction recordDomainFail(host){\n  if (!host) return;\n  DOMAIN_FAILS[host] = (DOMAIN_FAILS[host] || 0) + 1;\n  if (DOMAIN_FAILS[host] >= 4) {\n    DOMAIN_BAN_UNTIL[host] = Date.now() + 2 * 60 * 1000;\n    DOMAIN_FAILS[host] = 0;\n    try { localStorage.setItem(\"akivra_dom_ban\", JSON.stringify(DOMAIN_BAN_UNTIL)); } catch(e){}\n    /* silent background quarantine */\n  }\n}\nfunction recordDomainOk(host){\n  if (!host) return;\n  DOMAIN_FAILS[host] = 0;\n  if (playStartTs) {\n    lastStartMs = Date.now() - playStartTs;\n    playStartTs = 0;\n    const msEl = document.getElementById(\"osdMs\");\n    if (msEl) { msEl.textContent = \"⚡ \" + lastStartMs + \" мс\"; msEl.style.display = \"inline-block\"; }\n  }\n  if (ARCHIVE_START_SEC > 0 && ARCH_PROTO_LIST[ARCH_PROTO_IDX]) {\n    DOMAIN_ARCH_PROTO[host] = ARCH_PROTO_LIST[ARCH_PROTO_IDX];\n    try { localStorage.setItem(\"akivra_arch_proto\", JSON.stringify(DOMAIN_ARCH_PROTO)); } catch(e){}\n  }\n}\n\nconst MIRROR_HEALTH_KEY = \"akivra_mirror_health_v1\";\nconst MIRROR_HEALTH_TTL_MS = 6 * 3600 * 1000;\nfunction loadMirrorHealth(){\n  try {\n    const raw = localStorage.getItem(MIRROR_HEALTH_KEY);\n    if (!raw) return {};\n    const obj = JSON.parse(raw);\n    const now = Date.now();\n    const out = {};\n    for (const k in obj) {\n      if (obj[k] && (now - (obj[k].ts || 0)) < MIRROR_HEALTH_TTL_MS) out[k] = obj[k];\n    }\n    return out;\n  } catch(e){ return {}; }\n}\nlet MIRROR_HEALTH = loadMirrorHealth();\nfunction saveMirrorHealth(){\n  try {\n    const keys = Object.keys(MIRROR_HEALTH);\n    if (keys.length > 250) {\n      keys.sort((a,b) => (MIRROR_HEALTH[a].ts||0) - (MIRROR_HEALTH[b].ts||0));\n      for (let i = 0; i < keys.length - 200; i++) delete MIRROR_HEALTH[keys[i]];\n    }\n    localStorage.setItem(MIRROR_HEALTH_KEY, JSON.stringify(MIRROR_HEALTH));\n  } catch(e){}\n}\nfunction getMirrorScore(url){\n  const rec = MIRROR_HEALTH[url];\n  if (!rec) return 0;\n  if (Date.now() - (rec.ts || 0) > MIRROR_HEALTH_TTL_MS) return 0;\n  return Number(rec.score || 0);\n}\nfunction recordMirrorFail(url){\n  if (!url) return;\n  const cur = MIRROR_HEALTH[url] || { score: 0, ts: 0 };\n  cur.score = Math.max(-20, (cur.score || 0) - 5);\n  cur.ts = Date.now();\n  MIRROR_HEALTH[url] = cur;\n  saveMirrorHealth();\n}\nfunction recordMirrorOk(url){\n  if (!url) return;\n  const cur = MIRROR_HEALTH[url] || { score: 0, ts: 0 };\n  cur.score = Math.min(10, Math.max(2, (cur.score || 0) + 3));\n  cur.ts = Date.now();\n  MIRROR_HEALTH[url] = cur;\n  saveMirrorHealth();\n}\n\nfunction clearDomainQuarantine(){\n  DOMAIN_FAILS = {};\n  DOMAIN_BAN_UNTIL = {};\n  try { localStorage.removeItem(\"akivra_dom_ban\"); } catch(e){}\n  showToast(\"🧹 Карантин серверов очищен!\", \"ok\");\n  if (SUB_MODE === \"mirrors\") openMirrorsMenu();\n}\nfunction isHevcLike(m){\n  const s = (String(m.name || \"\") + \" \" + String(m.url || \"\") + \" \" + String(m.vcodec || \"\")).toLowerCase();\n  return s.includes(\"hevc\") || s.includes(\"h265\") || s.includes(\"4k\") || s.includes(\"uhd\");\n}\nfunction shiftArchiveSec(deltaSec){\n  if (!PLAYING_CH) return;\n  const nowSec = Math.floor(Date.now() / 1000);\n  let nextSec = (ARCHIVE_START_SEC > 0 ? ARCHIVE_START_SEC : nowSec) + deltaSec;\n  if (nextSec >= nowSec - 30) {\n    ARCHIVE_START_SEC = 0;\n    ARCHIVE_LABEL = \"\";\n    showToast(\"🔴 Возврат в прямой эфир\", \"ok\");\n  } else {\n    ARCHIVE_START_SEC = nextSec;\n    ARCHIVE_LABEL = fmtDayTime(nextSec);\n    showToast((deltaSec < 0 ? \"⏪ \" : \"⏩ \") + fmtTime(nextSec), \"ok\");\n  }\n  playCurrentMirror();\n  showOsd(4500);\n}\nwindow.addEventListener(\"offline\", ()=>{\n  isOfflinePaused = true;\n  clearTimers();\n  setBuf(true, \"📡 Пропал Wi-Fi — ожидание сети...\");\n});\nwindow.addEventListener(\"online\", ()=>{\n  if (isOfflinePaused && PLAYING_CH) {\n    isOfflinePaused = false;\n    showToast(\"🟢 Wi-Fi восстановлен — продолжаю эфир\", \"ok\");\n    playCurrentMirror();\n  }\n});\n\nfunction esc(s){return String(s||\"\").replace(/&/g,\"&amp;\").replace(/</g,\"&lt;\").replace(/>/g,\"&gt;\");}\nfunction hostOf(u){try{return new URL(u).hostname;}catch(e){return \"\";}}\nconst CANON_ALIASES = {\"1канал\": \"первыйканал\", \"1tv\": \"первыйканал\", \"1тв\": \"первыйканал\", \"орт\": \"первыйканал\", \"perviykanal\": \"первыйканал\", \"pervyjkanal\": \"первыйканал\", \"channelone\": \"первыйканал\", \"firstchannel\": \"первыйканал\", \"ртр\": \"россия1\", \"rossiya1\": \"россия1\", \"russia1\": \"россия1\", \"россия\": \"россия1\", \"россияк\": \"россиякультура\", \"культура\": \"россиякультура\", \"rossiyak\": \"россиякультура\", \"rossiyakultura\": \"россиякультура\", \"russiakultura\": \"россиякультура\", \"rossiya24\": \"россия24\", \"russia24\": \"россия24\", \"ntv\": \"нтв\", \"sts\": \"стс\", \"ctc\": \"стс\", \"ctclove\": \"стсlove\", \"стславе\": \"стсlove\", \"stskids\": \"стсkids\", \"tnt\": \"тнт\", \"tnt4\": \"тнт4\", \"rentv\": \"рентв\", \"ren\": \"рентв\", \"твц\": \"твцентр\", \"tvc\": \"твцентр\", \"tvts\": \"твцентр\", \"tvcenter\": \"твцентр\", \"5канал\": \"пятыйканал\", \"5tv\": \"пятыйканал\", \"5тв\": \"пятыйканал\", \"pyatiykanal\": \"пятыйканал\", \"matchtv\": \"матчтв\", \"матч\": \"матчтв\", \"matchpremier\": \"матчпремьер\", \"matcharena\": \"матчарена\", \"matchigra\": \"матчигра\", \"matchstrana\": \"матчстрана\", \"matchboets\": \"матчбоец\", \"matchboec\": \"матчбоец\", \"boec\": \"матчбоец\", \"matchfutbol1\": \"матчфутбол1\", \"matchfutbol2\": \"матчфутбол2\", \"matchfutbol3\": \"матчфутбол3\", \"khl\": \"кхл\", \"khlprime\": \"кхлprime\", \"кхлпрайм\": \"кхлprime\", \"eurosport1\": \"евроспорт1\", \"eurosport2\": \"евроспорт2\", \"avtoplus\": \"автоплюс\", \"autoplus\": \"автоплюс\", \"tv3\": \"тв3\", \"domashniy\": \"домашний\", \"domashny\": \"домашний\", \"domashnij\": \"домашний\", \"pyatnitsa\": \"пятница\", \"friday\": \"пятница\", \"zvezda\": \"звезда\", \"mir\": \"мир\", \"mir24\": \"мир24\", \"karusel\": \"карусель\", \"carousel\": \"карусель\", \"muztv\": \"музтв\", \"rutv\": \"rutv\", \"otr\": \"отр\", \"spas\": \"спас\", \"che\": \"че\", \"yu\": \"ю\", \"solntse\": \"солнце\", \"subbota\": \"суббота\", \"2х2\": \"2x2\", \"rbc\": \"рбк\", \"rbctv\": \"рбк\", \"рбктв\": \"рбк\", \"moskva24\": \"москва24\", \"moscow24\": \"москва24\", \"izvestiya\": \"известия\", \"iz\": \"известия\", \"euronewsru\": \"euronews\", \"rtd\": \"rtdoc\", \"санктпетербургтв\": \"санктпетербург\", \"телеканалсанктпетербург\": \"санктпетербург\", \"spb\": \"санктпетербург\", \"твспб\": \"санктпетербург\", \"360подмосковье\": \"360\", \"360новости\": \"360\", \"подмосковье360\": \"360\", \"губерния\": \"губерниясамара\", \"самарагуберния\": \"губерниясамара\", \"samara24\": \"самара24\", \"тнвтатарстан\": \"тнв\", \"tnv\": \"тнв\", \"bst\": \"бст\", \"kuban24\": \"кубань24\", \"don24\": \"дон24\", \"enisey\": \"енисей\", \"kinopremiera\": \"кинопремьера\", \"kinohit\": \"кинохит\", \"kinosemya\": \"киносемья\", \"kinosvidanie\": \"киносвидание\", \"kinomiks\": \"киномикс\", \"kinomix\": \"киномикс\", \"kinokomediya\": \"кинокомедия\", \"kinoseriya\": \"киносерия\", \"kinouzhas\": \"киноужас\", \"domkino\": \"домкино\", \"domkinopremium\": \"домкинопремиум\", \"mosfilm\": \"мосфильм\", \"мосфильмзолотаяколлекция\": \"мосфильм\", \"russkiyroman\": \"русскийроман\", \"russkiybestseller\": \"русскийбестселлер\", \"russkiydetektiv\": \"русскийдетектив\", \"russkiyillyuzion\": \"русскийиллюзион\", \"tv1000\": \"vijutv1000\", \"тв1000\": \"vijutv1000\", \"tv1000action\": \"vijutv1000action\", \"tv1000russkoekino\": \"vijutv1000русское\", \"тв1000русскоекино\": \"vijutv1000русское\", \"moyaplaneta\": \"мояпланета\", \"nauka\": \"наука20\", \"nauka20\": \"наука20\", \"наука\": \"наука20\", \"zhivayaplaneta\": \"живаяпланета\", \"istoriya\": \"история\", \"tehno24\": \"техно24\", \"t24\": \"техно24\", \"т24\": \"техно24\", \"ohotairibalka\": \"охотаирыбалка\", \"okhotairybalka\": \"охотаирыбалка\", \"natgeo\": \"nationalgeographic\", \"discovery\": \"discoverychannel\", \"kuhnyatv\": \"кухнятв\", \"bober\": \"бобер\", \"mult\": \"мульт\", \"multimuzika\": \"мультимузыка\", \"multilandiya\": \"мультиландия\", \"tntmusic\": \"тнтmusic\", \"тнтмьюзик\": \"тнтmusic\", \"shansontv\": \"шансонтв\", \"lyaminor\": \"ляминор\", \"zhara\": \"жара\", \"muzykapervogo\": \"музыкапервого\"};\nfunction canonKey(name){\n  let s = String(name||\"\").toLowerCase().replace(/ё/g,\"е\");\n  s = s.replace(/\\[резерв\\]/gi,\" \").replace(/\\b(?:full\\s*hd|fhd|uhd|4k|hd|sd|hq|orig|original|50fps|60fps|hevc|h265)\\b/gi,\" \");\n  const k = s.replace(/[^a-zа-я0-9]+/gi,\"\");\n  return CANON_ALIASES[k] || k;\n}\nfunction normEpgKey(name){\n  let s = String(name||\"\").toLowerCase().replace(/ё/g,\"е\");\n  s = s.replace(/\\b(?:full\\s*hd|fhd|uhd|4k|hd|sd|hq|orig|original|50fps|60fps|hevc)\\b/gi,\" \");\n  return s.replace(/[^a-zа-я0-9]+/gi,\" \").replace(/\\s+/g,\" \").trim();\n}\nconst EN_RU = {\"q\":\"й\",\"w\":\"ц\",\"e\":\"у\",\"r\":\"к\",\"t\":\"е\",\"y\":\"н\",\"u\":\"г\",\"i\":\"ш\",\"o\":\"щ\",\"p\":\"з\",\"[\":\"х\",\"]\":\"ъ\",\"a\":\"ф\",\"s\":\"ы\",\"d\":\"в\",\"f\":\"а\",\"g\":\"п\",\"h\":\"р\",\"j\":\"о\",\"k\":\"л\",\"l\":\"д\",\";\":\"ж\",\"'\":\"э\",\"z\":\"я\",\"x\":\"ч\",\"c\":\"с\",\"v\":\"м\",\"b\":\"и\",\"n\":\"т\",\"m\":\"ь\",\",\":\"б\",\".\":\"ю\"};\nfunction fixLayout(s){ return String(s||\"\").toLowerCase().split(\"\").map(c => EN_RU[c] || c).join(\"\"); }\n\nfunction fmtTime(sec){\n  const d = new Date(sec * 1000);\n  return String(d.getHours()).padStart(2,\"0\") + \":\" + String(d.getMinutes()).padStart(2,\"0\");\n}\nfunction fmtDayTime(sec){\n  const d = new Date(sec * 1000);\n  const now = new Date();\n  const day = d.getDate() === now.getDate() ? \"Сегодня\" : (String(d.getDate()).padStart(2,\"0\") + \".\" + String(d.getMonth()+1).padStart(2,\"0\"));\n  return day + \" \" + fmtTime(sec);\n}\n\nfunction getChannelPrograms(chName){\n  const progs = DATA.epgPrograms || {};\n  const k1 = normEpgKey(chName);\n  const k2 = canonKey(chName);\n  return progs[k1] || progs[k2] || progs[chName] || [];\n}\n\nfunction getTvAuthKey(){\n  try {\n    var qk = (typeof URLSearchParams !== \"undefined\") ? (new URLSearchParams(location.search).get(\"k\") || \"\") : \"\";\n    return qk || localStorage.getItem(\"akivra_priv_key\") || \"\";\n  } catch(e) { return \"\"; }\n}\nfunction tvAuthHeaders(extra){\n  var h = {};\n  if (extra) {\n    for (var k in extra) { if (Object.prototype.hasOwnProperty.call(extra, k)) h[k] = extra[k]; }\n  }\n  var key = getTvAuthKey();\n  if (key) h[\"X-Akivra-Key\"] = key;\n  return h;\n}\nfunction getCurrentEpg(chName){\n  const arr = getChannelPrograms(chName);\n  const now = Math.floor(Date.now() / 1000);\n  if (arr.length) {\n    for (let i = 0; i < arr.length; i++) {\n      const p = arr[i];\n      const ps = Array.isArray(p) ? Number(p[0] || 0) : Number(p.s || p.start || 0);\n      const pe = Array.isArray(p) ? Number(p[1] || 0) : Number(p.e || p.stop || 0);\n      const pt = Array.isArray(p) ? String(p[2] || \"\") : String(p.t || p.title || \"\");\n      if (ps > 0 && ps <= now && pe > now) {\n        const pct = Math.max(2, Math.min(100, Math.round(((now - ps) / Math.max(1, pe - ps)) * 100)));\n        return { title: pt, t: pt, s: ps, e: pe, time: fmtTime(ps) + \"–\" + fmtTime(pe), pct };\n      }\n    }\n  }\n  const fallback = DATA.epgNow[canonKey(chName)] || DATA.epgNow[chName];\n  if (fallback) {\n    if (typeof fallback === \"string\") return { title: fallback, t: fallback, s: 0, e: 0, time: \"\", pct: 40 };\n    return {\n      title: fallback.title || fallback.t || \"\",\n      t: fallback.t || fallback.title || \"\",\n      s: Number(fallback.s || fallback.start || 0),\n      e: Number(fallback.e || fallback.stop || 0),\n      time: fallback.time || \"\",\n      pct: Number(fallback.pct || 40)\n    };\n  }\n  return null;\n}\n\nfunction showToast(msg, cls=\"\"){\n  const bar = document.getElementById(\"toastBar\");\n  const el = document.createElement(\"div\");\n  el.className = \"toast \" + cls;\n  el.textContent = msg;\n  bar.appendChild(el);\n  setTimeout(()=>{ el.style.opacity=\"0\"; el.style.transition=\"opacity .3s\"; setTimeout(()=>el.remove(), 320); }, 4200);\n}\n\nfunction setBuf(show, text=\"Подключение к потоку...\"){\n  document.getElementById(\"bufText\").textContent = text;\n  document.getElementById(\"bufBadge\").classList.toggle(\"show\", Boolean(show));\n}\n\nfunction updateClock(){\n  const d = new Date();\n  document.getElementById(\"clockEl\").textContent = String(d.getHours()).padStart(2,\"0\") + \":\" + String(d.getMinutes()).padStart(2,\"0\");\n}\nsetInterval(updateClock, 15000);\nupdateClock();\n\n/* === RECENTS / HISTORY === */\nfunction loadRecents(){\n  try { return JSON.parse(localStorage.getItem(profileStorageKey(\"akivra_tv_recents\")) || \"[]\"); } catch(e){ return []; }\n}\nfunction saveRecent(ch){\n  if (!ch || !ch.name) return;\n  const list = loadRecents().filter(x => x !== ch.name);\n  list.unshift(ch.name);\n  try { localStorage.setItem(profileStorageKey(\"akivra_tv_recents\"), JSON.stringify(list.slice(0, 8))); } catch(e){}\n  renderRecents();\n}\nfunction renderRecents(){\n  const row = document.getElementById(\"recentsRow\");\n  const list = loadRecents();\n  if (!list.length) { row.style.display = \"none\"; return; }\n  row.style.display = \"flex\";\n  row.innerHTML = list.map((name, i) => '<button class=\"rec-chip\" onclick=\"playByName(\\'' + esc(name).replace(/'/g,\"\\\\'\") + '\\')\">⏱ ' + esc(name) + '</button>').join(\"\");\n}\nfunction playByName(name){\n  const found = DATA.channels.find(c => c.group !== \"🛡 Резерв\" && c.name === name);\n  if (found) startChannel(found, 0, \"\");\n}\n\n/* === DUAL-ENGINE VIDEO LAYER + SELF-LEARNING PROMOTION === */\nlet PLAY_GEN = 0;\nlet reconnectTimer = null;\nlet proxyFallbackTried = false;\nlet PROXY_SHIELD_MODE = \"auto\";\ntry {\n  const savedShield = localStorage.getItem(\"akivra_proxy_shield\");\n  if (savedShield === \"auto\" || savedShield === \"always\" || savedShield === \"off\") PROXY_SHIELD_MODE = savedShield;\n} catch(e){}\nfunction cycleProxyShield(){\n  const order = [\"auto\", \"always\", \"off\"];\n  const labels = { auto: \"Авто (резерв)\", always: \"Всегда через ПК\", off: \"Выкл (напрямую)\" };\n  PROXY_SHIELD_MODE = order[(order.indexOf(PROXY_SHIELD_MODE) + 1) % order.length];\n  try { localStorage.setItem(\"akivra_proxy_shield\", PROXY_SHIELD_MODE); } catch(e){}\n  showToast(\"🛡 Стабилизатор потока: \" + labels[PROXY_SHIELD_MODE], \"ok\");\n  if (PLAYING_CH) playCurrentMirror(false);\n}\nfunction clearTimers(){\n  if (stallTimer) { clearTimeout(stallTimer); stallTimer = null; }\n  if (promoteTimer) { clearTimeout(promoteTimer); promoteTimer = null; }\n  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }\n}\n\nlet IS_PAUSED = false;\nfunction setTvScreenSaver(allowSleep){\n  if (!IS_TIZEN) return;\n  try {\n    if (window.webapis && webapis.appcommon) {\n      webapis.appcommon.setScreenSaver(\n        allowSleep ? webapis.appcommon.AppCommonScreenSaverState.SCREEN_SAVER_ON\n                   : webapis.appcommon.AppCommonScreenSaverState.SCREEN_SAVER_OFF\n      );\n    }\n  } catch(e){}\n}\n\nfunction stopPlaybackClean(){\n  PLAY_GEN++;\n  flushWatchStats();\n  clearTimers();\n  IS_PAUSED = false;\n  const pb = document.getElementById(\"pauseBtn\");\n  if (pb) pb.textContent = \"⏸ Пауза\";\n  setTvScreenSaver(true);\n  if (IS_TIZEN) {\n    try {\n      const st = webapis.avplay.getState();\n      if (st === \"PLAYING\" || st === \"PAUSED\" || st === \"READY\") webapis.avplay.stop();\n      if (st !== \"NONE\") webapis.avplay.close();\n    } catch(e) {}\n  }\n  if (hlsInst) { try { hlsInst.destroy(); } catch(e){} hlsInst = null; }\n  if (mpegtsInst) { try { mpegtsInst.destroy(); } catch(e){} mpegtsInst = null; }\n  const v = document.getElementById(\"htmlVideo\");\n  try { v.pause(); v.removeAttribute(\"src\"); v.load(); } catch(e){}\n}\n\nfunction buildArchiveUrl(ch, baseUrl, startSec, protoOverride = \"\"){\n  if (!startSec || startSec <= 0) return baseUrl;\n  const nowSec = Math.floor(Date.now() / 1000);\n  const offsetSec = Math.max(60, nowSec - startSec);\n  const low = baseUrl.toLowerCase();\n  const h = hostOf(baseUrl);\n  const proto = protoOverride || DOMAIN_ARCH_PROTO[h] || (low.includes(\"ngenix.net\") ? \"ngenix\" : (ch && ch.catchupSource ? \"catchup\" : (/\\/(index|mono|video|playlist)\\.m3u8/i.test(low) ? \"flussonic\" : \"shift\")));\n  if (proto === \"catchup\" && ch && ch.catchupSource) {\n    let cs = ch.catchupSource\n      .replace(/\\$\\{start\\}|\\{utc\\}|\\$\\{timestamp\\}/g, String(startSec))\n      .replace(/\\$\\{end\\}|\\{utcend\\}/g, String(nowSec))\n      .replace(/\\$\\{duration\\}/g, \"3600\")\n      .replace(/\\$\\{offset\\}/g, String(offsetSec));\n    if (/^https?:\\/\\//i.test(cs)) return cs;\n    try { return new URL(cs, baseUrl).href; } catch(e){}\n  }\n  if (proto === \"ngenix\") {\n    const sepW = baseUrl.includes(\"?\") ? \"&\" : \"?\";\n    return baseUrl + sepW + \"offset=-\" + offsetSec;\n  }\n  if (proto === \"flussonic\" && /\\/(index|mono|video|playlist)\\.m3u8/i.test(low)) {\n    return baseUrl.replace(/\\/(index|mono|video|playlist)\\.m3u8/i, \"/$1-\" + startSec + \"-3600.m3u8\");\n  }\n  const sep = baseUrl.includes(\"?\") ? \"&\" : \"?\";\n  return baseUrl + sep + \"utc=\" + startSec + \"&lutc=\" + nowSec;\n}\n\nfunction buildMirrorQueue(ch){\n  const list = [{ url: ch.url, host: hostOf(ch.url), archive: Boolean(ch.archive), name: ch.name, vcodec: ch.vcodec || \"\", primary: true }];\n  const ck = canonKey(ch.name);\n  const pool = DATA.reserveMap[ck] || [];\n  const seen = new Set([ch.url]);\n  for (const m of pool) {\n    if (!m || !m.url || seen.has(m.url)) continue;\n    seen.add(m.url);\n    list.push({ url: m.url, host: hostOf(m.url), archive: Boolean(m.has_archive), name: m.name || ch.name, vcodec: m.vcodec || \"\", primary: false });\n  }\n  // 1) Обходим забаненные домены за 0 сек! 2) В Chrome избегаем HEVC, на Samsung TV — наоборот\n  list.sort((a, b) => {\n    const aBan = isDomainBanned(a.host) ? 1 : 0;\n    const bBan = isDomainBanned(b.host) ? 1 : 0;\n    if (aBan !== bBan) return aBan - bBan;\n    if (!IS_TIZEN) {\n      const aH = isHevcLike(a) ? 1 : 0;\n      const bH = isHevcLike(b) ? 1 : 0;\n      if (aH !== bH) return aH - bH;\n    }\n    const aScore = getMirrorScore(a.url);\n    const bScore = getMirrorScore(b.url);\n    if (aScore !== bScore) return bScore - aScore;\n    return (b.primary ? 1 : 0) - (a.primary ? 1 : 0);\n  });\n  return list;\n}\n\nfunction reportDeadUrl(ch, url, reason){\n  try {\n    fetch(API_BASE + \"/api/tv/report-dead\", {\n      method: \"POST\",\n      headers: tvAuthHeaders({ \"Content-Type\": \"application/json\" }),\n      body: JSON.stringify({ channel: ch.name, url: url, reason: reason || \"fail\", k: getTvAuthKey() })\n    }).catch(()=>{});\n  } catch(e){}\n}\n\nfunction scheduleSelfLearningPromote(){\n  try { if (CUR_MIRRORS[CUR_MIRROR_IDX]) recordMirrorOk(CUR_MIRRORS[CUR_MIRROR_IDX].url); } catch(e){}\n  if (!PLAYING_CH || CUR_MIRROR_IDX <= 0 || PLAYING_CH.fromReservePool) return;\n  const primary = CUR_MIRRORS[0];\n  const active = CUR_MIRRORS[CUR_MIRROR_IDX];\n  if (!primary || !active || primary.url === active.url) return;\n  const pairKey = PLAYING_CH.name + \"|\" + active.url;\n  if (promotedPairs.has(pairKey)) return;\n  if (promoteTimer) clearTimeout(promoteTimer);\n  // Если резервный сервер стабильно играет 15 секунд -> закрепляем его основным в tv_all_ottplay.m3u!\n  promoteTimer = setTimeout(()=>{\n    promotedPairs.add(pairKey);\n    fetch(API_BASE + \"/api/tv/promote-mirror\", {\n      method: \"POST\",\n      headers: tvAuthHeaders({ \"Content-Type\": \"application/json\" }),\n      body: JSON.stringify({ channel: PLAYING_CH.name, oldUrl: primary.url, newUrl: active.url, k: getTvAuthKey() })\n    }).then(r => r.json()).then(d => {\n      if (d && d.ok) showToast(\"🧠 Самообучение: \" + (active.host || \"резерв\") + \" закреплён основным для «\" + PLAYING_CH.name + \"»!\", \"ok\");\n    }).catch(()=>{});\n  }, 15000);\n}\n\nfunction autoFailover(reason){\n  if (!PLAYING_CH || isSwitching || IS_PAUSED || LIVE_STOPPED || isOfflinePaused) return;\n  const bad = CUR_MIRRORS[CUR_MIRROR_IDX];\n  const playedMs = streamPlayingSinceTs ? (Date.now() - streamPlayingSinceTs) : 0;\n  // Каскадный подбор протокола архива перед сменой сервера\n  if (ARCHIVE_START_SEC > 0 && ARCH_PROTO_IDX + 1 < ARCH_PROTO_LIST.length && reason !== \"Ручная смена сервера\") {\n    ARCH_PROTO_IDX++;\n    showToast(\"⏪ Пробую формат архива: \" + ARCH_PROTO_LIST[ARCH_PROTO_IDX], \"warn\");\n    playCurrentMirror(false);\n    return;\n  }\n  ARCH_PROTO_IDX = 0;\n  if (bad && reason !== \"Ручная смена сервера\") {\n    // Не баним домен и не шлём reportDead, если канал уже стабильно играл >15 сек (обычный сброс сессии IPTV)\n    if (playedMs < 15000) {\n      recordDomainFail(bad.host);\n      recordMirrorFail(bad.url);\n    }\n    if (playedMs < 10000) {\n      reportDeadUrl(PLAYING_CH, bad.url);\n    }\n  }\n  if (CUR_MIRROR_IDX + 1 < CUR_MIRRORS.length) {\n    CUR_MIRROR_IDX++;\n    sameMirrorRetries = 0;\n    showToast(\"🔄 Подключаю запасной источник (\" + (CUR_MIRROR_IDX+1) + \"/\" + CUR_MIRRORS.length + \")...\", \"warn\");\n    playCurrentMirror(false);\n  } else if (!proxyFallbackTried && PROXY_SHIELD_MODE !== \"off\" && DATA && (RESOLVED_PROXY_BASE || DATA.homeProxy)) {\n    // Последний козырь перед паузой: пробрасываем основной источник через домашний мини-ПК (fanout + авто-реконнект)\n    proxyFallbackTried = true;\n    CUR_MIRROR_IDX = 0;\n    sameMirrorRetries = 0;\n    showToast(\"🛡 Включаю стабилизатор через домашний ПК...\", \"ok\");\n    playCurrentMirror(true);\n  } else {\n    // Никогда не выкидываем зрителя с канала: мягкое восстановление с экспоненциальной паузой 5 -> 10 -> 20 -> 30 сек\n    allMirrorsRetryCount++;\n    const delays = [5000, 10000, 20000, 30000];\n    const waitMs = delays[Math.min(allMirrorsRetryCount - 1, delays.length - 1)];\n    const waitSec = Math.round(waitMs / 1000);\n    if (allMirrorsRetryCount >= 2) {\n      // На 2-м круге мягко очищаем локальный карантин доменов этого канала, чтобы серверы получили второй шанс\n      for (let i = 0; i < CUR_MIRRORS.length; i++) {\n        if (CUR_MIRRORS[i] && CUR_MIRRORS[i].host) {\n          delete DOMAIN_BAN_UNTIL[CUR_MIRRORS[i].host];\n          DOMAIN_FAILS[CUR_MIRRORS[i].host] = 0;\n        }\n      }\n    }\n    setBuf(true, \"⏳ Восстановление эфира через \" + waitSec + \" с (попытка \" + allMirrorsRetryCount + \")...\");\n    showToast(\"⏳ Источник перегружен — автоповтор через \" + waitSec + \" с\", \"warn\");\n    if (allMirrorsRetryTimer) clearTimeout(allMirrorsRetryTimer);\n    allMirrorsRetryTimer = setTimeout(function(){\n      if (!PLAYING_CH || isSwitching || IS_PAUSED || LIVE_STOPPED || isOfflinePaused) return;\n      CUR_MIRROR_IDX = 0;\n      sameMirrorRetries = 0;\n      proxyFallbackTried = false;\n      playCurrentMirror(false);\n    }, waitMs);\n  }\n}\n\nlet lastPlayTickTs = 0;\nlet streamPlayingSinceTs = 0;\nlet sameMirrorRetries = 0;\nlet allMirrorsRetryCount = 0;\nlet allMirrorsRetryTimer = null;\n\nfunction markStreamAlive(){\n  const now = Date.now();\n  lastPlayTickTs = now;\n  if (!streamPlayingSinceTs) streamPlayingSinceTs = now;\n  if (now - streamPlayingSinceTs > 25000) {\n    sameMirrorRetries = 0;\n    allMirrorsRetryCount = 0;\n  }\n}\n\nfunction handleStreamDrop(reason){\n  if (!PLAYING_CH || isSwitching || IS_PAUSED || LIVE_STOPPED || isOfflinePaused) return;\n  const playedMs = streamPlayingSinceTs ? (Date.now() - streamPlayingSinceTs) : 0;\n  // Умный самовосстанавливающийся реконнект: если канал уже играл >12 сек или зеркало одно — до 2 мягких переподключений с паузой 1.5с / 3.5с\n  if (ARCHIVE_START_SEC === 0 && (playedMs > 12000 || CUR_MIRRORS.length <= 1) && sameMirrorRetries < 2) {\n    sameMirrorRetries++;\n    const waitMs = sameMirrorRetries === 1 ? 1500 : 3500;\n    setBuf(true, \"🔄 Восстановление потока...\");\n    if (sameMirrorRetries === 1) showToast(\"🔄 Переподключение к каналу...\", \"warn\");\n    if (reconnectTimer) clearTimeout(reconnectTimer);\n    const savedGen = PLAY_GEN;\n    reconnectTimer = setTimeout(function(){\n      if (savedGen !== PLAY_GEN || !PLAYING_CH || isSwitching || IS_PAUSED || LIVE_STOPPED || isOfflinePaused) return;\n      playCurrentMirror(proxyFallbackTried);\n    }, waitMs);\n    return;\n  }\n  autoFailover(reason);\n}\n\n// Сторожевой таймер «тихого зависания» Samsung AVPlay (22 сек — не срывает при коротком буфере)\nsetInterval(function(){\n  if (!PLAYING_CH || isSwitching || IS_PAUSED || LIVE_STOPPED || isOfflinePaused) return;\n  if (lastPlayTickTs > 0 && (Date.now() - lastPlayTickTs) > 22000) {\n    lastPlayTickTs = 0;\n    handleStreamDrop(\"Зависание потока\");\n  }\n}, 5000);\n\nfunction startStallWatchdog(sec){\n  if (!sec) sec = 16;\n  if (stallTimer) clearTimeout(stallTimer);\n  const savedGen = PLAY_GEN;\n  stallTimer = setTimeout(function(){\n    if (savedGen !== PLAY_GEN) return;\n    handleStreamDrop(\"Таймаут потока\");\n  }, sec * 1000);\n}\n\n\n// === ULTRA v4.5: Anti-Rebuffer, Audio Fix AAC, Profiles, Scale, OLED, Local SSE ===\nlet AUDIO_FIX_AAC = false;\nlet REBUF_TS = [];\nlet LOCAL_SSE = null;\n\nfunction recordRebufferEvent(){\n  if (!PLAYING_CH || isSwitching || IS_PAUSED || LIVE_STOPPED || isOfflinePaused) return;\n  const now = Date.now();\n  // Игнорируем первые 8 секунд после старта канала\n  if (now - playStartTs < 8000) return;\n  REBUF_TS.push(now);\n  REBUF_TS = REBUF_TS.filter(t => now - t < 60000);\n  if (REBUF_TS.length >= 3) {\n    REBUF_TS = [];\n    const curM = CUR_MIRRORS[CUR_MIRROR_IDX];\n    if (curM && curM.url) {\n      recordMirrorFail(curM.url);\n      reportDeadUrl(PLAYING_CH, curM.url, \"rebuffer\");\n    }\n    showToast(\"⚡ Тихое переключение зеркала (частая буферизация)...\", \"warn\");\n    autoFailover(\"Частая буферизация\");\n  }\n}\n\nfunction toggleAudioFixMode(){\n  if (!DATA || !DATA.homeProxy) {\n    showToast(\"🔊 Фикс AAC требует запущенный домашний прокси (v7)\", \"warn\");\n    return;\n  }\n  AUDIO_FIX_AAC = !AUDIO_FIX_AAC;\n  const b = document.getElementById(\"aacBtn\");\n  if (b) b.textContent = AUDIO_FIX_AAC ? \"🔊 AAC: ВКЛ\" : \"🔊 Фикс AAC\";\n  showToast(AUDIO_FIX_AAC ? \"🔊 Перекодировка звука в AAC включена (Home Proxy)\" : \"🔊 Обычный прямой звук восстановлен\", \"ok\");\n  if (PLAYING_CH) playCurrentMirror();\n}\n\nconst PROFILES = [\n  { id: \"main\", label: \"👤 Основной\" },\n  { id: \"family\", label: \"👨‍👩‍👧 Семья\" },\n  { id: \"guest\", label: \"🧑 Гость\" }\n];\nlet ACTIVE_PROFILE = localStorage.getItem(\"akivra_active_profile\") || \"main\";\nfunction profileStorageKey(base){\n  return (!ACTIVE_PROFILE || ACTIVE_PROFILE === \"main\") ? base : (base + \"_\" + ACTIVE_PROFILE);\n}\nfunction loadLocalFavs(){\n  try {\n    const pKey = (!ACTIVE_PROFILE || ACTIVE_PROFILE === \"main\") ? \"akivra_favs_v1\" : (\"akivra_favs_\" + ACTIVE_PROFILE);\n    const arr = JSON.parse(localStorage.getItem(pKey) || \"[]\");\n    return new Set(Array.isArray(arr) ? arr : []);\n  } catch(e){ return new Set(); }\n}\nlet FAVS = loadLocalFavs();\nfunction saveLocalFavs(){\n  try {\n    const pKey = (!ACTIVE_PROFILE || ACTIVE_PROFILE === \"main\") ? \"akivra_favs_v1\" : (\"akivra_favs_\" + ACTIVE_PROFILE);\n    localStorage.setItem(pKey, JSON.stringify(Array.from(FAVS)));\n  } catch(e){}\n}\nfunction isLocalFav(ch){\n  if (!ch || !ch.name) return false;\n  return FAVS.has(canonKey(ch.name)) || FAVS.has(ch.name);\n}\nfunction toggleLocalFav(ch){\n  if (!ch || !ch.name) return;\n  const ck = canonKey(ch.name);\n  if (FAVS.has(ck) || FAVS.has(ch.name)) {\n    FAVS.delete(ck); FAVS.delete(ch.name);\n    saveLocalFavs();\n    showToast(\"Убрано из ⭐ Избранного: \" + ch.name, \"ok\");\n  } else {\n    FAVS.add(ck);\n    saveLocalFavs();\n    showToast(\"⭐ Добавлено в Избранное: \" + ch.name, \"ok\");\n  }\n  renderCategories();\n  applyFilter();\n  renderChannels();\n}\nfunction openWelcomeModal(){\n  const m = document.getElementById(\"welcomeModal\");\n  if (m) m.classList.add(\"open\");\n}\nfunction closeWelcomeModal(){\n  const m = document.getElementById(\"welcomeModal\");\n  if (m) m.classList.remove(\"open\");\n  try { localStorage.setItem(\"akivra_welcome_v6_seen\", \"1\"); } catch(e){}\n}\n\nfunction applyProfileUi(){\n  const p = PROFILES.find(x => x.id === ACTIVE_PROFILE) || PROFILES[0];\n  const b = document.getElementById(\"profBtn\");\n  if (b) b.textContent = p.label;\n}\nfunction cycleProfile(){\n  const idx = PROFILES.findIndex(x => x.id === ACTIVE_PROFILE);\n  const nxt = PROFILES[(idx + 1) % PROFILES.length];\n  ACTIVE_PROFILE = nxt.id;\n  try { localStorage.setItem(\"akivra_active_profile\", ACTIVE_PROFILE); } catch(e){}\n  applyProfileUi();\n  try {\n    const pKey = ACTIVE_PROFILE === \"main\" ? \"akivra_favs_v1\" : (\"akivra_favs_\" + ACTIVE_PROFILE);\n    const savedFavs = JSON.parse(localStorage.getItem(pKey) || \"[]\");\n    if (Array.isArray(savedFavs)) {\n      FAVS = new Set(savedFavs);\n    }\n  } catch(e){}\n  try { flushWatchStats(); WATCH_STATS = loadWatchStats(); } catch(e){}\n  renderCategories();\n  renderRecents();\n  applyFilter();\n  renderChannels();\n  showToast(\"Профиль переключён: \" + nxt.label, \"ok\");\n}\n\nconst UI_SCALES = [90, 100, 115, 130];\nlet UI_SCALE = parseInt(localStorage.getItem(\"akivra_ui_scale\") || \"100\", 10);\nif (UI_SCALES.indexOf(UI_SCALE) === -1) UI_SCALE = 100;\nfunction applyUiScale(){\n  try { document.documentElement.style.zoom = (UI_SCALE / 100); } catch(e){}\n  const b = document.getElementById(\"scaleBtn\");\n  if (b) b.textContent = \"A+ \" + UI_SCALE + \"%\";\n}\nfunction cycleUiScale(){\n  UI_SCALE = UI_SCALES[(UI_SCALES.indexOf(UI_SCALE) + 1) % UI_SCALES.length];\n  try { localStorage.setItem(\"akivra_ui_scale\", String(UI_SCALE)); } catch(e){}\n  applyUiScale();\n  showToast(\"Масштаб интерфейса: \" + UI_SCALE + \"%\", \"ok\");\n}\n\nlet OLED_MODE = localStorage.getItem(\"akivra_oled_mode\") === \"1\";\nfunction applyOledMode(){\n  document.body.classList.toggle(\"oled-mode\", OLED_MODE);\n  const b = document.getElementById(\"oledBtn\");\n  if (b) b.textContent = OLED_MODE ? \"🌑 OLED: ВКЛ\" : \"🌑 OLED\";\n}\nfunction toggleOledMode(){\n  OLED_MODE = !OLED_MODE;\n  try { localStorage.setItem(\"akivra_oled_mode\", OLED_MODE ? \"1\" : \"0\"); } catch(e){}\n  applyOledMode();\n  showToast(OLED_MODE ? \"🌑 Режим «Чистый OLED» включён\" : \"🌑 Стандартная тема восстановлена\", \"ok\");\n}\n\n\nlet RESOLVED_PROXY_BASE = \"\";\nlet PROXY_IS_LAN = false;\nlet ACTIVE_REC_ID = \"\";\n\nasync function resolveBestProxyBase(){\n  let savedLan = \"\";\n  try { savedLan = localStorage.getItem(\"akivra_lan_proxy\") || \"\"; } catch(e){}\n  const lan = ((DATA && DATA.homeProxyLan) ? String(DATA.homeProxyLan) : savedLan).replace(/\\/+$/, \"\");\n  const pub = (DATA && DATA.homeProxy) ? String(DATA.homeProxy).replace(/\\/+$/, \"\") : \"\";\n  if (lan) {\n    try { localStorage.setItem(\"akivra_lan_proxy\", lan); } catch(e){}\n    try {\n      const r = await fetchWithTimeout(lan + \"/health\", {}, 550);\n      if (r.ok) {\n        RESOLVED_PROXY_BASE = lan;\n        PROXY_IS_LAN = true;\n        return lan;\n      }\n    } catch(e){}\n  }\n  RESOLVED_PROXY_BASE = pub;\n  PROXY_IS_LAN = false;\n  return pub;\n}\n\nasync function toggleDvrRecord(){\n  if (!PLAYING_CH || !CUR_MIRRORS.length) return;\n  const btn = document.getElementById(\"recBtn\");\n  if (ACTIVE_REC_ID) {\n    try {\n      const r = await fetchWithTimeout(API_BASE + \"/api/tv/dvr/stop\", {\n        method: \"POST\",\n        headers: tvAuthHeaders({ \"Content-Type\": \"application/json\" }),\n        body: JSON.stringify({ id: ACTIVE_REC_ID, k: getTvAuthKey() })\n      }, 5000);\n      if (r.ok) {\n        ACTIVE_REC_ID = \"\";\n        if (btn) btn.textContent = \"🔴 Запись\";\n        showToast(\"⏹ Запись DVR остановлена и сохранена на мини-ПК\", \"ok\");\n        return;\n      }\n    } catch(e){}\n  }\n  const m = CUR_MIRRORS[CUR_MIRROR_IDX];\n  const cur = getCurrentEpg(PLAYING_CH.name);\n  showToast(\"🔴 Запускаю запись на мини-ПК...\", \"ok\");\n  try {\n    const r = await fetchWithTimeout(API_BASE + \"/api/tv/dvr/start\", {\n      method: \"POST\",\n      headers: tvAuthHeaders({ \"Content-Type\": \"application/json\" }),\n      body: JSON.stringify({ channel: PLAYING_CH.name, url: m.url, title: cur ? (cur.t || cur.title) : PLAYING_CH.name, durationMin: 120, k: getTvAuthKey() })\n    }, 5000);\n    const d = await r.json();\n    if (d && d.ok) {\n      ACTIVE_REC_ID = d.id || \"rec\";\n      if (btn) btn.textContent = \"⏹ Стоп REC\";\n      showToast(\"🔴 Идёт запись: \" + PLAYING_CH.name + \" (до 2 ч)\", \"ok\");\n    } else {\n      showToast(\"⚠️ DVR: \" + (d.error || \"мини-ПК недоступен\"), \"warn\");\n    }\n  } catch(e) {\n    showToast(\"⚠️ Не удалось связаться с мини-ПК для записи\", \"warn\");\n  }\n}\n\nasync function openDvrModal(){\n  const modal = document.getElementById(\"dvrModal\");\n  const listEl = document.getElementById(\"dvrList\");\n  const hintEl = document.getElementById(\"dvrModeHint\");\n  if (!modal || !listEl) return;\n  modal.classList.add(\"open\");\n  if (hintEl) hintEl.textContent = PROXY_IS_LAN ? \"⚡ Подключено по домашней LAN (гигабитный режим)\" : \"🌍 Подключено удалённо через Tuna (работает из любой сети)\";\n  listEl.innerHTML = '<div style=\"color:#94a3b8;padding:12px;\">Загружаю список записей с мини-ПК...</div>';\n  try {\n    const r = await fetchWithTimeout(API_BASE + \"/api/tv/dvr/list\", { headers: tvAuthHeaders() }, 5000);\n    const d = await r.json();\n    if (!d || !d.ok) {\n      listEl.innerHTML = '<div style=\"color:#fca5a5;padding:12px;\">⚠️ ' + esc((d && d.error) || \"Мини-ПК не отвечает\") + '</div>';\n      return;\n    }\n    const rows = [];\n    for (const a of (d.active || [])) {\n      rows.push('<div class=\"dvr-row rec\"><div><b>🔴 ИДЁТ ЗАПИСЬ: ' + esc(a.channel) + '</b><div style=\"font-size:12px;color:#cbd5e1;\">' + esc(a.title || a.id) + '</div></div><button class=\"osd-btn\" onclick=\"stopDvrById(' + JSON.stringify(a.id).replace(/\"/g, \"&quot;\") + ')\">⏹ Остановить</button></div>');\n    }\n    for (const f of (d.files || [])) {\n      const playUrl = (PROXY_IS_LAN && f.lanPlayUrl) ? f.lanPlayUrl : f.playUrl;\n      rows.push('<div class=\"dvr-row\"><div><b>📼 ' + esc(f.id.replace(/\\.ts$/,\"\")) + '</b><div style=\"font-size:12px;color:#94a3b8;\">' + esc(String(f.sizeMb || 0)) + ' МБ</div></div><div style=\"display:flex;gap:8px;\"><button class=\"osd-btn\" onclick=\"playDvrUrl(' + JSON.stringify(playUrl || \"\").replace(/\"/g, \"&quot;\") + ',' + JSON.stringify(f.id).replace(/\"/g, \"&quot;\") + ')\">▶ Смотреть</button><button class=\"osd-btn\" onclick=\"deleteDvrById(' + JSON.stringify(f.id).replace(/\"/g, \"&quot;\") + ')\">🗑</button></div></div>');\n    }\n    listEl.innerHTML = rows.length ? rows.join(\"\") : '<div style=\"color:#94a3b8;padding:12px;\">Записей пока нет. Нажмите «🔴 Запись» на любом канале или напишите боту «Запиши ...».</div>';\n  } catch(e) {\n    listEl.innerHTML = '<div style=\"color:#fca5a5;padding:12px;\">⚠️ Сервер DVR (Cloudflare/мини-ПК) не ответил за 5 сек. Проверьте, запущен ли Home Proxy на мини-ПК.</div>';\n  }\n}\nfunction closeDvrModal(){\n  const modal = document.getElementById(\"dvrModal\");\n  if (modal) modal.classList.remove(\"open\");\n}\nfunction playDvrUrl(u, name){\n  if (!u) return;\n  closeDvrModal();\n  setBrowserOpen(false);\n  PLAYING_CH = { name: \"📼 \" + name.replace(/\\.ts$/, \"\"), url: u, group: \"DVR\", archive: false };\n  CUR_MIRRORS = [{ url: u, host: PROXY_IS_LAN ? \"LAN-DVR\" : \"Tuna-DVR\", archive: false, name: PLAYING_CH.name, primary: true }];\n  CUR_MIRROR_IDX = 0;\n  ARCHIVE_START_SEC = 0;\n  ARCHIVE_LABEL = \"Запись DVR\";\n  playCurrentMirror();\n}\nasync function stopDvrById(id){\n  await fetch(API_BASE + \"/api/tv/dvr/stop\", { method: \"POST\", headers: tvAuthHeaders({ \"Content-Type\": \"application/json\" }), body: JSON.stringify({ id: id, k: getTvAuthKey() }) }).catch(()=>{});\n  if (ACTIVE_REC_ID === id) { ACTIVE_REC_ID = \"\"; const b = document.getElementById(\"recBtn\"); if (b) b.textContent = \"🔴 Запись\"; }\n  openDvrModal();\n}\nasync function deleteDvrById(id){\n  await fetch(API_BASE + \"/api/tv/dvr/delete\", { method: \"POST\", headers: tvAuthHeaders({ \"Content-Type\": \"application/json\" }), body: JSON.stringify({ id: id, k: getTvAuthKey() }) }).catch(()=>{});\n  openDvrModal();\n}\n\nfunction connectLocalSseRemote(){\n  if (LOCAL_SSE) { try { LOCAL_SSE.close(); } catch(e){} LOCAL_SSE = null; }\n  if (!DATA || (!RESOLVED_PROXY_BASE && !DATA.homeProxy && !DATA.homeProxyLan) || typeof EventSource === \"undefined\") return;\n  try {\n    const base = String(RESOLVED_PROXY_BASE || DATA.homeProxy || \"\").replace(/\\/+$/, \"\"); if (!base) return;\n    const es = new EventSource(base + \"/events\");\n    es.onmessage = function(ev){\n      try {\n        const cmd = JSON.parse(ev.data || \"{}\");\n        if (cmd && cmd.ts && cmd.ts > lastRemoteTs) {\n          applyRemoteCommand(cmd);\n        }\n      } catch(e){}\n    };\n    es.onerror = function(){\n      try { es.close(); } catch(e){}\n      LOCAL_SSE = null;\n    };\n    LOCAL_SSE = es;\n  } catch(e){}\n}\n\nfunction playCurrentMirror(useProxyFallback){\n  LIVE_STOPPED = false; setPauseOverlay(false);\n  if (!PLAYING_CH || !CUR_MIRRORS.length) return;\n  isSwitching = true;\n  REBUF_TS = [];\n  lastPlayTickTs = 0;\n  streamPlayingSinceTs = 0;\n  if (allMirrorsRetryTimer) { clearTimeout(allMirrorsRetryTimer); allMirrorsRetryTimer = null; }\n  const m = CUR_MIRRORS[CUR_MIRROR_IDX];\n  playStartTs = Date.now();\n  const rawUrl = buildArchiveUrl(PLAYING_CH, m.url, ARCHIVE_START_SEC, ARCHIVE_START_SEC > 0 ? ARCH_PROTO_LIST[ARCH_PROTO_IDX] : \"\");\n  const wantProxy = Boolean(AUDIO_FIX_AAC || useProxyFallback || (PROXY_SHIELD_MODE === \"always\" && ARCHIVE_START_SEC === 0));\n  updateOsd();\n  setBuf(true, (AUDIO_FIX_AAC ? \"🔊 AAC: \" : (wantProxy ? \"🛡 ПК-щит: \" : (ARCHIVE_START_SEC ? \"Архив: \" : \"\"))) + (m.host || \"Подключение...\"));\n\n  stopPlaybackClean();\n  const myGen = PLAY_GEN;\n  setTimeout(async ()=>{\n    if (myGen !== PLAY_GEN) return;\n    let finalUrl = rawUrl;\n    if (wantProxy && DATA && (RESOLVED_PROXY_BASE || DATA.homeProxy)) {\n      try {\n        let q = \"u=\" + encodeURIComponent(rawUrl) + \"&fanout=1\" + (AUDIO_FIX_AAC ? \"&transcode_audio=1\" : \"\");\n        if (ARCHIVE_START_SEC === 0 && CUR_MIRRORS.length > 1) {\n          let bAdded = 0;\n          for (let bi = 0; bi < CUR_MIRRORS.length && bAdded < 5; bi++) {\n            const bu = CUR_MIRRORS[bi] && CUR_MIRRORS[bi].url;\n            if (bu && bu !== rawUrl) {\n              q += \"&b=\" + encodeURIComponent(bu);\n              bAdded++;\n            }\n          }\n        }\n        const pr = await fetchWithTimeout(API_BASE + \"/api/tv/proxy-url?\" + q, { headers: tvAuthHeaders() }, 4000);\n        if (pr.ok) {\n          const pj = await pr.json();\n          if (pj && pj.ok) {\n            if (PROXY_IS_LAN && pj.lanProxyUrl) finalUrl = pj.lanProxyUrl;\n            else if (pj.proxyUrl) finalUrl = pj.proxyUrl;\n          }\n        }\n      } catch(e){\n        if (AUDIO_FIX_AAC) showToast(\"⚠️ Фикс AAC недоступен (нет связи с прокси) — играю напрямую\", \"warn\");\n      }\n    }\n    if (myGen !== PLAY_GEN) return;\n    isSwitching = false;\n    startStallWatchdog(16);\n    if (IS_TIZEN) playWithAvPlay(finalUrl, myGen);\n    else playWithHtml5(finalUrl, myGen);\n  }, 350);\n}\n\nfunction playWithAvPlay(url, myGen){\n  document.getElementById(\"htmlVideo\").style.display = \"none\";\n  document.getElementById(\"avObject\").style.display = \"block\";\n  try {\n    webapis.avplay.open(url);\n    try {\n      const ua = url.toLowerCase().includes(\"ngenix.net\") ? \"WINK\" : \"Mozilla/5.0 (SmartHub; SMART-TV; U; Linux/SmartTV)\";\n      webapis.avplay.setStreamingProperty(\"USER_AGENT\", ua);\n      webapis.avplay.setStreamingProperty(\"ADAPTIVE_INFO\", \"STARTBITRATE=AVERAGE|FIXED_MAX_RESOLUTION=3840x2160\");\n      webapis.avplay.setTimeoutForBuffering(18);\n      try { webapis.avplay.setBufferingParam(\"PLAYER_BUFFER_FOR_PLAY\", \"PLAYER_BUFFER_SIZE_IN_SECOND\", 3); } catch(eb1){}\n      try { webapis.avplay.setBufferingParam(\"PLAYER_BUFFER_FOR_RESUME\", \"PLAYER_BUFFER_SIZE_IN_SECOND\", 5); } catch(eb2){}\n    } catch(e) {}\n    setTvScreenSaver(false);\n    webapis.avplay.setDisplayRect(0, 0, 1920, 1080);\n    webapis.avplay.setDisplayMethod(ASPECTS[aspectIdx].av);\n    webapis.avplay.setListener({\n      onbufferingstart: function(){ if (myGen !== PLAY_GEN) return; setBuf(true, \"Буферизация...\"); startStallWatchdog(18); recordRebufferEvent(); },\n      onbufferingcomplete: function(){ if (myGen !== PLAY_GEN) return; if (stallTimer) clearTimeout(stallTimer); setBuf(false); markStreamAlive(); applySmartAspectForStream(); setTimeout(applySmartAspectForStream, 1200); recordDomainOk((CUR_MIRRORS[CUR_MIRROR_IDX]||{}).host); scheduleSelfLearningPromote(); },\n      oncurrentplaytime: function(){ if (myGen !== PLAY_GEN) return; if (stallTimer) clearTimeout(stallTimer); setBuf(false); markStreamAlive(); },\n      onstreamcompleted: function(){\n        if (myGen !== PLAY_GEN) return;\n        if (ARCHIVE_START_SEC > 0) {\n          ARCHIVE_START_SEC += 3600;\n          if (ARCHIVE_START_SEC >= Math.floor(Date.now()/1000) - 60) { ARCHIVE_START_SEC = 0; ARCHIVE_LABEL = \"\"; }\n          showToast(\"⏩ Стык архива → следующий блок\", \"ok\");\n          playCurrentMirror(false);\n        } else {\n          handleStreamDrop(\"Обрыв потока\");\n        }\n      },\n      onerror: function(err){ if (myGen !== PLAY_GEN) return; handleStreamDrop(\"Ошибка потока (\" + err + \")\"); }\n    });\n    webapis.avplay.prepareAsync(\n      function(){ if (myGen !== PLAY_GEN) return; webapis.avplay.play(); },\n      function(){ if (myGen !== PLAY_GEN) return; handleStreamDrop(\"Не удалось открыть поток\"); }\n    );\n  } catch(e) {\n    if (myGen === PLAY_GEN) handleStreamDrop(\"Сбой AVPlay\");\n  }\n}\n\nasync function playWithHtml5(url, myGen){\n  const v = document.getElementById(\"htmlVideo\");\n  v.style.display = \"block\";\n  v.style.objectFit = ASPECTS[aspectIdx].fit;\n  document.getElementById(\"avObject\").style.display = \"none\";\n  let playUrl = url;\n  if (!url.includes(\"/proxy?\")) {\n    try {\n      const sr = await fetch(API_BASE + \"/api/tv/play-url?u=\" + encodeURIComponent(url));\n      if (sr.ok) {\n        const sd = await sr.json();\n        if (sd && sd.playUrl) playUrl = sd.playUrl;\n      }\n    } catch(e){}\n  }\n  if (myGen !== PLAY_GEN) return;\n\n  v.ontimeupdate = ()=>{ if (myGen === PLAY_GEN && !v.paused) markStreamAlive(); }; v.onplaying = ()=>{ if (myGen !== PLAY_GEN) return; if (stallTimer) clearTimeout(stallTimer); setBuf(false); markStreamAlive(); applySmartAspectForStream(); recordDomainOk((CUR_MIRRORS[CUR_MIRROR_IDX]||{}).host); scheduleSelfLearningPromote(); if (PLAYING_CH && isVodChannel(PLAYING_CH) && !PLAYING_CH._vodResumed) { PLAYING_CH._vodResumed = true; const rs = getVodPos(PLAYING_CH); if (rs > 15 && v.duration && rs < v.duration - 20) { v.currentTime = rs; showToast(\"▶ Продолжаю с \" + Math.floor(rs/60) + \":\" + String(rs%60).padStart(2,\"0\"), \"ok\"); } } };\n  v.onerror = ()=>{ if (myGen === PLAY_GEN) handleStreamDrop(\"Ошибка видео\"); };\n\n  const low = url.toLowerCase();\n  const isM3u8 = low.includes(\".m3u8\") || low.includes(\"m3u8\");\n  if (isM3u8 && window.Hls && Hls.isSupported()) {\n    hlsInst = new Hls({ maxBufferLength: 18, maxMaxBufferLength: 36, enableWorker: true });\n    hlsInst.loadSource(playUrl);\n    hlsInst.attachMedia(v);\n    hlsInst.on(Hls.Events.MANIFEST_PARSED, ()=>{ v.play().catch(()=>{}); });\n    hlsInst.on(Hls.Events.ERROR, (ev, data)=>{ if (myGen === PLAY_GEN && data && data.fatal) handleStreamDrop(\"HTTP/HLS ошибка\"); });\n  } else if (!isM3u8 && window.mpegts && mpegts.isSupported()) {\n    mpegtsInst = mpegts.createPlayer({ type: \"mpegts\", isLive: ARCHIVE_START_SEC === 0, url: playUrl });\n    mpegtsInst.attachMediaElement(v);\n    mpegtsInst.load();\n    mpegtsInst.play();\n    mpegtsInst.on(mpegts.Events.ERROR, ()=>{ if (myGen === PLAY_GEN) handleStreamDrop(\"Ошибка MPEG-TS\"); });\n  } else {\n    v.src = playUrl;\n    v.play().catch(()=>{});\n  }\n}\n\nfunction startChannel(ch, startSec = 0, archLabel = \"\"){\n  flushWatchStats();\n  WATCH_SESSION_CH = ch.name;\n  WATCH_SESSION_START = Date.now();\n  if (PLAYING_CH && PLAYING_CH.name !== ch.name) PREV_CH = PLAYING_CH;\n  PLAYING_CH = ch;\n  ARCHIVE_START_SEC = startSec;\n  ARCHIVE_LABEL = archLabel;\n  ARCH_PROTO_IDX = 0;\n  sameMirrorRetries = 0;\n  allMirrorsRetryCount = 0;\n  proxyFallbackTried = false;\n  REBUF_TS = [];\n  CUR_MIRRORS = buildMirrorQueue(ch);\n  CUR_MIRROR_IDX = 0;\n  saveRecent(ch);\n  try { localStorage.setItem(\"akivra_last_ch\", ch.name); } catch(e){}\n  setBrowserOpen(false);\n  showOsd(3800);\n  playCurrentMirror(false);\n  renderChannels();\n  pushTvLiveState(true);\n}\n\n/* === UI RENDERING & SMART SEARCH === */\nfunction setBrowserOpen(open){\n  try { var rb = document.getElementById(\"remoteBar\"); if (rb) rb.classList.toggle(\"hide\", !open); } catch(e){}\n  BROWSER_OPEN = open;\n  document.getElementById(\"browser\").classList.toggle(\"hidden\", !open);\n  if (open) document.getElementById(\"osd\").classList.add(\"hidden\");\n}\n\nfunction showOsd(ms = 5500){\n  if (BROWSER_OPEN) return;\n  updateOsd();\n  const o = document.getElementById(\"osd\");\n  o.classList.remove(\"hidden\");\n  if (osdTimer) clearTimeout(osdTimer);\n  if (ms > 0) osdTimer = setTimeout(()=> o.classList.add(\"hidden\"), ms);\n}\n\nfunction updateOsd(){\n  if (!PLAYING_CH) return;\n  const logo = document.getElementById(\"osdLogo\");\n  if (PLAYING_CH.logo) { logo.src = PLAYING_CH.logo; logo.style.visibility = \"visible\"; }\n  else { logo.style.visibility = \"hidden\"; }\n  document.getElementById(\"osdName\").textContent = PLAYING_CH.name;\n  const modeEl = document.getElementById(\"osdMode\");\n  if (ARCHIVE_START_SEC > 0) {\n    modeEl.textContent = \"⏪ \" + (ARCHIVE_LABEL || fmtDayTime(ARCHIVE_START_SEC));\n    modeEl.className = \"osd-pill arch\";\n  } else {\n    modeEl.textContent = \"🔴 LIVE\";\n    modeEl.className = \"osd-pill live\";\n  }\n  const b5 = document.getElementById(\"archBack5Btn\"); const f5 = document.getElementById(\"archFwd5Btn\");\n  if (b5) b5.style.display = ARCHIVE_START_SEC > 0 ? \"inline-flex\" : \"none\";\n  if (f5) f5.style.display = ARCHIVE_START_SEC > 0 ? \"inline-flex\" : \"none\";\n  const isVod = isVodChannel(PLAYING_CH);\n  const vb = document.getElementById(\"vodBack30Btn\"); const vf = document.getElementById(\"vodFwd30Btn\");\n  if (vb) vb.style.display = isVod ? \"inline-flex\" : \"none\";\n  if (vf) vf.style.display = isVod ? \"inline-flex\" : \"none\";\n  const pipB = document.getElementById(\"pipBtn\");\n  if (pipB) pipB.style.display = (!IS_TIZEN && document.pictureInPictureEnabled) ? \"inline-flex\" : \"none\";\n  const m = CUR_MIRRORS[CUR_MIRROR_IDX] || {};\n  document.getElementById(\"osdMirror\").textContent = \"🛡 Сервер \" + (CUR_MIRROR_IDX + 1) + \"/\" + Math.max(1, CUR_MIRRORS.length);\n  document.getElementById(\"osdHost\").textContent = m.host || \"—\";\n  const epg = getCurrentEpg(PLAYING_CH.name);\n  document.getElementById(\"osdEpg\").textContent = ARCHIVE_LABEL\n    ? (\"Архив: \" + ARCHIVE_LABEL)\n    : (epg ? (epg.title + (epg.time ? \" (\" + epg.time + \")\" : \"\")) : (PLAYING_CH.group || \"Эфир\"));\n  document.getElementById(\"osdProg\").style.width = (epg && epg.pct ? epg.pct : 40) + \"%\";\n  const nxtEl = document.getElementById(\"osdNext\");\n  if (nxtEl) {\n    if (ARCHIVE_LABEL) {\n      nxtEl.textContent = \"\";\n    } else {\n      const progs = getChannelPrograms(PLAYING_CH.name) || [];\n      const nowSec = Math.floor(Date.now() / 1000);\n      const up = progs.find(p => (Array.isArray(p) ? p[0] : p.s) > nowSec);\n      if (up) {\n        const us = Array.isArray(up) ? up[0] : up.s;\n        const ut = Array.isArray(up) ? up[2] : (up.t || \"\");\n        nxtEl.textContent = \"Далее в \" + fmtTime(us) + \": \" + ut;\n      } else {\n        nxtEl.textContent = \"\";\n      }\n    }\n  }\n}\n\n/* === ULTRA v4.1: AUTO-RANKING, PARENTAL PIN, PiP, VOD RESUME === */\nlet WATCH_SESSION_CH = \"\";\nlet WATCH_SESSION_START = 0;\nlet PIN_UNLOCKED = false;\nlet PIN_INPUT = \"\";\nlet PIN_PENDING_CAT_IDX = -1;\n\nfunction loadWatchStats(){\n  try { return JSON.parse(localStorage.getItem(profileStorageKey(\"akivra_watch_stats\")) || \"{}\"); } catch(e){ return {}; }\n}\nfunction flushWatchStats(){\n  if (!WATCH_SESSION_CH || !WATCH_SESSION_START) return;\n  const elapsed = Math.floor((Date.now() - WATCH_SESSION_START) / 1000);\n  if (elapsed >= 15 && elapsed <= 14400) {\n    const st = loadWatchStats();\n    const ck = canonKey(WATCH_SESSION_CH);\n    if (ck) {\n      const cur = st[ck] || { name: WATCH_SESSION_CH, sec: 0, lastTs: 0 };\n      cur.sec = (cur.sec || 0) + elapsed;\n      cur.name = WATCH_SESSION_CH;\n      cur.lastTs = Date.now();\n      st[ck] = cur;\n      try { localStorage.setItem(profileStorageKey(\"akivra_watch_stats\"), JSON.stringify(st)); } catch(e){}\n    }\n  }\n  WATCH_SESSION_START = Date.now();\n}\nwindow.addEventListener(\"beforeunload\", flushWatchStats);\n\nfunction getTopWatchedChannels(){\n  const st = loadWatchStats();\n  const ranked = Object.entries(st).sort((a, b) => (b[1].sec || 0) - (a[1].sec || 0)).slice(0, 20);\n  const out = [];\n  const seen = new Set();\n  for (const [ck] of ranked) {\n    const found = DATA.channels.find(c => c.group !== \"🛡 Резерв\" && canonKey(c.name) === ck);\n    if (found && !seen.has(ck)) { seen.add(ck); out.push(found); }\n  }\n  return out;\n}\n\nfunction isVodChannel(ch){\n  if (!ch) return false;\n  const u = String(ch.url || \"\").toLowerCase();\n  const g = String(ch.group || \"\").toLowerCase();\n  return /\\.(mp4|mkv|avi|mov)(\\?|$)/i.test(u) || /(?:^|\\s)(?:vod|фильмы|кинозал|сериалы)(?:\\s|$)/i.test(g);\n}\nfunction saveVodPos(ch, sec){\n  if (!ch || !sec || sec < 15) return;\n  try {\n    const map = JSON.parse(localStorage.getItem(\"akivra_vod_pos\") || \"{}\");\n    map[canonKey(ch.name)] = { sec: Math.floor(sec), ts: Date.now() };\n    localStorage.setItem(\"akivra_vod_pos\", JSON.stringify(map));\n  } catch(e){}\n}\nfunction getVodPos(ch){\n  if (!ch) return 0;\n  try {\n    const map = JSON.parse(localStorage.getItem(\"akivra_vod_pos\") || \"{}\");\n    return Number((map[canonKey(ch.name)] || {}).sec || 0);\n  } catch(e){ return 0; }\n}\nfunction seekVodSec(delta){\n  if (!PLAYING_CH) return;\n  if (IS_TIZEN) {\n    try {\n      if (delta > 0) webapis.avplay.jumpForward(delta * 1000);\n      else webapis.avplay.jumpBackward(Math.abs(delta) * 1000);\n      showToast((delta > 0 ? \"⏩ +\" : \"⏪ \") + delta + \"с\", \"ok\");\n    } catch(e){}\n  } else {\n    const v = document.getElementById(\"htmlVideo\");\n    if (v && isFinite(v.currentTime)) {\n      v.currentTime = Math.max(0, v.currentTime + delta);\n      showToast((delta > 0 ? \"⏩ +\" : \"⏪ \") + delta + \"с\", \"ok\");\n    }\n  }\n}\nsetInterval(() => {\n  if (!PLAYING_CH || !isVodChannel(PLAYING_CH) || IS_PAUSED) return;\n  if (IS_TIZEN) {\n    try {\n      const ms = webapis.avplay.getCurrentTime();\n      if (ms > 15000) saveVodPos(PLAYING_CH, ms / 1000);\n    } catch(e){}\n  } else {\n    const v = document.getElementById(\"htmlVideo\");\n    if (v && v.currentTime > 15) saveVodPos(PLAYING_CH, v.currentTime);\n  }\n}, 10000);\n\nasync function togglePipMode(){\n  if (IS_TIZEN || !document.pictureInPictureEnabled) return;\n  const v = document.getElementById(\"htmlVideo\");\n  try {\n    if (document.pictureInPictureElement) {\n      await document.exitPictureInPicture();\n      showToast(\"🖼 PiP выключен\");\n    } else if (v && v.readyState >= 1) {\n      await v.requestPictureInPicture();\n      showToast(\"🖼 Картинка в картинке\", \"ok\");\n    }\n  } catch(e){ showToast(\"⚠️ PiP недоступен для этого потока\", \"warn\"); }\n}\n\nfunction getUiPrefs(){\n  return (DATA && DATA.uiPrefs) ? DATA.uiPrefs : { hiddenCats: [], pinnedCats: [], lockedCats: [], pinCode: \"\" };\n}\nfunction isCatLocked(catName){\n  const p = getUiPrefs();\n  if (!p.pinCode || PIN_UNLOCKED) return false;\n  if (Array.isArray(p.lockedCats) && p.lockedCats.includes(catName)) return true;\n  return /18\\+|взросл|xxx|эротик/i.test(String(catName || \"\"));\n}\nfunction openPinModal(catIdx, catName){\n  PIN_PENDING_CAT_IDX = catIdx;\n  PIN_INPUT = \"\";\n  document.getElementById(\"pinModalSub\").textContent = \"Категория «\" + catName + \"» защищена PIN-кодом (0–9):\";\n  renderPinDots();\n  document.getElementById(\"pinModal\").style.display = \"flex\";\n}\nfunction closePinModal(){\n  PIN_PENDING_CAT_IDX = -1;\n  PIN_INPUT = \"\";\n  const m = document.getElementById(\"pinModal\");\n  if (m) m.style.display = \"none\";\n}\nfunction renderPinDots(){\n  const arr = [];\n  for (let i = 0; i < 4; i++) arr.push(i < PIN_INPUT.length ? \"●\" : \"○\");\n  document.getElementById(\"pinDots\").textContent = arr.join(\" \");\n}\nfunction handlePinDigit(d){\n  if (PIN_INPUT.length >= 4) return;\n  PIN_INPUT += String(d);\n  renderPinDots();\n  if (PIN_INPUT.length === 4) {\n    const expected = String(getUiPrefs().pinCode || \"\");\n    if (PIN_INPUT === expected) {\n      PIN_UNLOCKED = true;\n      const targetIdx = PIN_PENDING_CAT_IDX;\n      closePinModal();\n      showToast(\"🔓 Доступ открыт на текущую сессию\", \"ok\");\n      if (targetIdx >= 0) pickCat(targetIdx, true);\n    } else {\n      PIN_INPUT = \"\";\n      renderPinDots();\n      showToast(\"❌ Неверный PIN-код\", \"err\");\n    }\n  }\n}\n\nfunction getVisibleOrderedCats(){\n  const safeCats = Array.isArray(DATA.categories) ? DATA.categories : Object.entries(DATA.categories || {});\n  const prefs = getUiPrefs();\n  const hidden = new Set(prefs.hiddenCats || []);\n  const pinned = prefs.pinnedCats || [];\n  const vis = safeCats.filter(([c]) => !hidden.has(c));\n  vis.sort((a, b) => {\n    const pa = pinned.indexOf(a[0]);\n    const pb = pinned.indexOf(b[0]);\n    if (pa >= 0 && pb >= 0) return pa - pb;\n    if (pa >= 0) return -1;\n    if (pb >= 0) return 1;\n    return 0;\n  });\n  return vis;\n}\n\nfunction getCatKeys(){\n  const vis = getVisibleOrderedCats();\n  const topList = getTopWatchedChannels();\n  const favCnt = DATA.channels.filter(c => c.group !== \"🛡 Резерв\" && isLocalFav(c)).length;\n  const base = [];\n  if (favCnt) base.push([\"LOCAL_FAVS\", \"⭐ Избранное\"]);\n  base.push([\"ALL\", \"Все каналы\"], [\"NOW_EPG\", \"🔥 Сейчас в эфире\"]);\n  if (topList.length) base.push([\"TOP_WATCHED\", \"⏱ Часто смотрю\"]);\n  return [...base, ...vis.map(([c])=>[c, (isCatLocked(c) ? \"🔒 \" : \"\") + c])];\n}\n\nfunction renderCategories(){\n  try { var br = document.getElementById(\"browser\"); if (br) br.classList.toggle(\"show-cats\", FOCUS_COL === 0); } catch(e){}\n  const vis = getVisibleOrderedCats();\n  const topList = getTopWatchedChannels();\n  const nowCnt = DATA.channels.filter(c => c.group !== \"🛡 Резерв\" && getCurrentEpg(c.name)).length;\n  const favCnt = DATA.channels.filter(c => c.group !== \"🛡 Резерв\" && isLocalFav(c)).length;\n  const cats = [];\n  if (favCnt) cats.push([\"LOCAL_FAVS\", \"⭐ Избранное\", favCnt]);\n  cats.push(\n    [\"ALL\", \"Все каналы\", DATA.channels.filter(c => c.group !== \"🛡 Резерв\").length],\n    [\"NOW_EPG\", \"🔥 Сейчас в эфире\", nowCnt]\n  );\n  if (topList.length) cats.push([\"TOP_WATCHED\", \"⏱ Часто смотрю\", topList.length]);\n  vis.forEach(([c, n]) => cats.push([c, (isCatLocked(c) ? \"🔒 \" : \"\") + c, n]));\n  const el = document.getElementById(\"catList\");\n  el.innerHTML = cats.map(([k, lbl, cnt], i)=>{\n    const cls = \"cat-item\" + (ACTIVE_CAT === k ? \" active\" : \"\") + (FOCUS_COL === 0 && CAT_IDX === i ? \" focused\" : \"\");\n    return '<div class=\"' + cls + '\" onclick=\"pickCat(' + i + ')\"><span>' + esc(lbl) + '</span><span class=\"cat-cnt\">' + cnt + '</span></div>';\n  }).join(\"\");\n  const foc = el.querySelector(\".focused\");\n  if (foc) foc.scrollIntoView({ block: \"nearest\" });\n}\n\nfunction applyFilter(){\n  const qRaw = (SEARCH_Q || \"\").trim().toLowerCase();\n  if (!qRaw && Array.isArray(DATA.channels)) { for (let i = 0; i < DATA.channels.length; i++) DATA.channels[i]._epgMatch = \"\"; }\n  if (qRaw) {\n    const qAlt = fixLayout(qRaw);\n    const base = DATA.channels.filter(c => c.group !== \"🛡 Резерв\");\n    const matched = base.filter(c => {\n      const nl = c.name.toLowerCase();\n      const gl = (c.group || \"\").toLowerCase();\n      c._epgMatch = \"\";\n      const epg = getCurrentEpg(c.name);\n      const el = epg ? epg.title.toLowerCase() : \"\";\n      if (nl.includes(qRaw) || nl.includes(qAlt) || gl.includes(qRaw) || el.includes(qRaw) || el.includes(qAlt)) return true;\n      if (qRaw.length >= 3) {\n        const progs = getChannelPrograms(c.name) || [];\n        for (let pi = 0; pi < progs.length; pi++) {\n          const pp = progs[pi];\n          const pTitle = Array.isArray(pp) ? String(pp[2] || \"\") : String(pp.t || pp.title || \"\");\n          const pStart = Array.isArray(pp) ? Number(pp[0] || 0) : Number(pp.s || pp.start || 0);\n          const pt = pTitle.toLowerCase();\n          if (pt.includes(qRaw) || pt.includes(qAlt)) {\n            c._epgMatch = (pStart ? (fmtDayTime(pStart) + \" · \") : \"\") + pTitle;\n            return true;\n          }\n        }\n      }\n      return false;\n    });\n    // Дополнительно ищем в reserve_pool.json редкие каналы, которых нет в основном списке!\n    const existingKeys = new Set(matched.map(c => canonKey(c.name)));\n    const qKey = canonKey(qRaw);\n    const qKeyAlt = canonKey(qAlt);\n    if (qKey.length >= 3) {\n      let extraCnt = 0;\n      for (const [rk, arr] of Object.entries(DATA.reserveMap || {})) {\n        if (extraCnt >= 15) break;\n        if ((rk.includes(qKey) || (qKeyAlt.length >= 3 && rk.includes(qKeyAlt))) && !existingKeys.has(rk) && Array.isArray(arr) && arr.length) {\n          existingKeys.add(rk);\n          matched.push({\n            name: (arr[0].name || rk.toUpperCase()) + \" [Резерв]\",\n            group: \"📦 Из резервной базы\",\n            url: arr[0].url,\n            logo: \"\",\n            archive: Boolean(arr[0].has_archive),\n            fromReservePool: true\n          });\n          extraCnt++;\n        }\n      }\n    }\n    FILTERED = matched;\n    document.getElementById(\"curCatTitle\").textContent = \"🔍 Найдено: \" + FILTERED.length;\n    CH_IDX = 0;\n    return;\n  }\n  const cats = getCatKeys();\n  document.getElementById(\"curCatTitle\").textContent = (cats[CAT_IDX] && cats[CAT_IDX][1]) || \"Все каналы\";\n  const hiddenSet = new Set(getUiPrefs().hiddenCats || []);\n  if (ACTIVE_CAT === \"LOCAL_FAVS\") {\n    FILTERED = DATA.channels.filter(c => c.group !== \"🛡 Резерв\" && isLocalFav(c));\n  } else if (ACTIVE_CAT === \"ALL\") {\n    FILTERED = DATA.channels.filter(c => c.group !== \"🛡 Резерв\" && !hiddenSet.has(c.group) && !isCatLocked(c.group));\n  } else if (ACTIVE_CAT === \"NOW_EPG\") {\n    FILTERED = DATA.channels.filter(c => c.group !== \"🛡 Резерв\" && !hiddenSet.has(c.group) && !isCatLocked(c.group) && getCurrentEpg(c.name));\n  } else if (ACTIVE_CAT === \"TOP_WATCHED\") {\n    FILTERED = getTopWatchedChannels();\n  } else {\n    FILTERED = DATA.channels.filter(c => c.group === ACTIVE_CAT);\n  }\n  CH_IDX = 0;\n}\n\nfunction onSearchInput(){\n  SEARCH_Q = document.getElementById(\"searchInp\").value || \"\";\n  applyFilter();\n  renderChannels();\n}\nfunction closeSearchBar(){\n  const inp = document.getElementById(\"searchInp\");\n  if (inp) { inp.value = \"\"; try { inp.blur(); } catch(e){} }\n  const sr = document.querySelector(\".search-row\");\n  if (sr) sr.classList.remove(\"open\");\n  SEARCH_Q = \"\";\n  FOCUS_COL = 1;\n  applyFilter();\n  renderCategories();\n  renderChannels();\n}\nfunction clearSearch(){\n  closeSearchBar();\n}\nfunction onSearchKeyDown(e){\n  const k = e.keyCode;\n  const inp = document.getElementById(\"searchInp\");\n  // Samsung TV Return (10009), Esc (27), Samsung Virtual Keyboard Cancel (65385) -> выход из поиска\n  if (k === 10009 || k === 27 || k === 65385) {\n    e.preventDefault();\n    e.stopPropagation();\n    closeSearchBar();\n    showToast(\"Поиск закрыт\", \"ok\");\n    return;\n  }\n  // Вниз (40), OK/Enter (13), Samsung Virtual Keyboard Done (65376) -> перейти к найденным каналам\n  if (k === 40 || k === 13 || k === 65376) {\n    e.preventDefault();\n    e.stopPropagation();\n    if (inp) { try { inp.blur(); } catch(err){} }\n    FOCUS_COL = 1;\n    CH_IDX = 0;\n    renderCategories();\n    renderChannels();\n    if (FILTERED.length) showToast(\"🔍 Найдено: \" + FILTERED.length + \" — выбирайте ▲/▼ и OK (Назад — выход)\", \"ok\");\n    else showToast(\"Ничего не найдено — нажмите Назад для выхода\", \"warn\");\n    return;\n  }\n  e.stopPropagation();\n}\n\nfunction pickCat(i, bypassPin = false){\n  const cats = getCatKeys();\n  const nextIdx = Math.max(0, Math.min(i, cats.length - 1));\n  const nextKey = cats[nextIdx][0];\n  if (!bypassPin && isCatLocked(nextKey)) {\n    openPinModal(nextIdx, nextKey);\n    return;\n  }\n  CAT_IDX = nextIdx;\n  ACTIVE_CAT = nextKey;\n  SEARCH_Q = \"\";\n  document.getElementById(\"searchInp\").value = \"\";\n  applyFilter();\n  FOCUS_COL = 1;\n  renderCategories();\n  renderChannels();\n}\n\nfunction renderChannels(){\n  try { var br = document.getElementById(\"browser\"); if (br) br.classList.toggle(\"show-cats\", FOCUS_COL === 0); } catch(e){}\n  updatePreviewPane();\n  const el = document.getElementById(\"chList\");\n  const start = Math.max(0, CH_IDX - 6);\n  const slice = FILTERED.slice(start, start + 20);\n  if (!slice.length) { el.innerHTML = '<div class=\"ch-empty\">Каналы не найдены.<br/>Нажмите <b>Назад</b> или <b>◀</b>, чтобы вернуться.</div>'; return; }\n  el.innerHTML = slice.map((c, j)=>{\n    const realIdx = start + j;\n    const isPlay = PLAYING_CH && PLAYING_CH.url === c.url && PLAYING_CH.name === c.name;\n    const isFoc = FOCUS_COL === 1 && CH_IDX === realIdx;\n    const epg = getCurrentEpg(c.name);\n    const epgTxt = epg ? (epg.title + (epg.time ? \" · \" + epg.time : \"\")) : (c.group || \"\");\n    const resCnt = (DATA.reserveMap[canonKey(c.name)] || []).length;\n    return '<div class=\"ch-item' + (isPlay ? \" playing\" : \"\") + (isFoc ? \" focused\" : \"\") + '\" onclick=\"clickChannel(' + realIdx + ')\">'\n      + '<div class=\"ch-num\">' + (realIdx + 1) + '</div>'\n      + (c.logo ? '<img class=\"ch-logo\" loading=\"lazy\" decoding=\"async\" src=\"' + esc(c.logo) + '\" onerror=\"this.style.visibility=\\'hidden\\'\"/>' : '<div class=\"ch-logo\"></div>')\n      + '<div class=\"ch-meta\"><div class=\"ch-name\">' + (isLocalFav(c) ? '<span class=\"ch-fav-star\">★</span>' : '') + esc(c.name) + '</div><div class=\"ch-epg\">' + esc(epgTxt) + '</div>' + (c._epgMatch ? '<div class=\"ch-epg\" style=\"color:#38bdf8;font-weight:600;\">🔎 ' + esc(c._epgMatch) + '</div>' : '')\n      + (epg ? '<div class=\"ch-prog\"><div class=\"ch-prog-fill\" style=\"width:' + epg.pct + '%\"></div></div>' : '')\n      + '</div><div class=\"ch-badges\">'\n      + (c.fromReservePool ? '<span class=\"badge pool\">📦 База</span>' : '')\n      + (c.quality === \"4K\" ? '<span class=\"badge q4k\">4K</span>' : (c.quality === \"HD\" ? '<span class=\"badge qhd\">HD</span>' : ''))\n      + (c.archive ? '<span class=\"badge arch\">⏪</span>' : '')\n      + (resCnt ? '<span class=\"badge res\">🛡+' + resCnt + '</span>' : '')\n      + '</div></div>';\n  }).join(\"\");\n}\n\nfunction clickChannel(idx){\n  CH_IDX = idx;\n  if (FILTERED[idx]) startChannel(FILTERED[idx], 0, \"\");\n}\n\n/* === FULL EPG ARCHIVE PICKER & MIRROR SWITCHER === */\n/* === ULTRA v4.2: 1-CLICK AI DISCOVERY & SPOILER-FREE EXPLAIN === */\nfunction openSimilarChannelsMenu(failedCh){\n  if (!failedCh) return;\n  const fk = canonKey(failedCh.name);\n  const sameGroup = DATA.channels.filter(c =>\n    c.group === failedCh.group && c.group !== \"🛡 Резерв\" && canonKey(c.name) !== fk && !isDomainBanned(hostOf(c.url))\n  );\n  const picks = sameGroup.slice(0, 6);\n  if (!picks.length) return;\n  SUB_MODE = \"ai_picks\";\n  SUB_ITEMS = picks.map(c => {\n    const epg = getCurrentEpg(c.name);\n    return {\n      label: \"📺 \" + c.name + (epg && epg.title ? (\" — \" + epg.title) : \"\"),\n      meta: (c.archive ? \"⏪ Архив · \" : \"\") + (hostOf(c.url) || c.group),\n      channelName: c.name\n    };\n  });\n  SUB_IDX = 0;\n  FOCUS_COL = 2;\n  renderSubModal(\"🔄 Похожие рабочие каналы (\" + (failedCh.group || \"Эфир\") + \")\");\n}\n\nasync function openAiPicksMenu(){\n  showToast(\"✨ ИИ анализирует текущий эфир...\", \"ok\");\n  const topNames = getTopWatchedChannels().slice(0, 8).map(c => c.name);\n  let picks = [];\n  let isFallback = false;\n  try {\n    const r = await fetchWithTimeout(API_BASE + \"/api/tv/ai-recommend\", {\n      method: \"POST\",\n      headers: tvAuthHeaders({ \"Content-Type\": \"application/json\" }),\n      body: JSON.stringify({ topChannels: topNames, k: getTvAuthKey() })\n    }, 9000);\n    if (r.ok) {\n      const d = await r.json();\n      if (d && Array.isArray(d.picks)) {\n        picks = d.picks;\n        isFallback = Boolean(d.fallback);\n      }\n    }\n  } catch(e){}\n  if (!picks.length) {\n    // Локальный офлайн-фолбэк по EPG\n    const liveChs = DATA.channels.filter(c => c.group !== \"🛡 Резерв\" && getCurrentEpg(c.name)).slice(0, 6);\n    picks = liveChs.map(c => ({ channel: c.name, program: (getCurrentEpg(c.name)||{}).title || \"\", reason: c.group || \"Сейчас в эфире\" }));\n    isFallback = true;\n  }\n  if (!picks.length) { showToast(\"⚠️ Нет данных EPG для подборки\", \"warn\"); return; }\n  SUB_MODE = \"ai_picks\";\n  SUB_ITEMS = picks.map(p => ({\n    label: \"📺 \" + p.channel + (p.program ? (\" — \" + p.program) : \"\"),\n    meta: p.reason || \"Сейчас в эфире\",\n    channelName: p.channel\n  }));\n  SUB_IDX = 0;\n  FOCUS_COL = 2;\n  renderSubModal(isFallback ? \"🔥 Сейчас в эфире (EPG)\" : \"✨ ИИ советует посмотреть сейчас\");\n}\n\nasync function askAiExplain(){\n  if (!PLAYING_CH) return;\n  const epg = getCurrentEpg(PLAYING_CH.name);\n  const progTitle = ARCHIVE_LABEL || (epg && epg.title) || \"\";\n  if (!progTitle) { showToast(\"ℹ️ Нет названия передачи в EPG\", \"warn\"); return; }\n  showToast(\"✨ ИИ готовит краткое описание...\", \"ok\");\n  try {\n    const r = await fetch(API_BASE + \"/api/tv/ai-explain\", {\n      method: \"POST\",\n      headers: tvAuthHeaders({ \"Content-Type\": \"application/json\" }),\n      body: JSON.stringify({ channel: PLAYING_CH.name, program: progTitle, k: getTvAuthKey() })\n    });\n    const d = await r.json();\n    if (d && d.ok && d.summary) {\n      showToast(\"✨ \" + d.summary, \"ok\");\n    } else {\n      showToast(\"⚠️ \" + (d && d.error ? d.error : \"Описание недоступно\"), \"warn\");\n    }\n  } catch(e) {\n    showToast(\"⚠️ Нет связи с сервером ИИ\", \"warn\");\n  }\n}\n\nfunction openArchiveMenu(){\n  if (!PLAYING_CH) return;\n  SUB_MODE = \"archive\";\n  const now = Math.floor(Date.now() / 1000);\n  const progs = getChannelPrograms(PLAYING_CH.name).filter(p => p[0] <= now).slice(-28).reverse();\n  SUB_ITEMS = [{ label: \"🔴 Прямой эфир (LIVE)\", meta: \"Сейчас\", startSec: 0, archLabel: \"\" }];\n  if (progs.length) {\n    for (const p of progs) {\n      const isNow = p[0] <= now && p[1] > now;\n      SUB_ITEMS.push({\n        label: (isNow ? \"▶ \" : \"⏪ \") + p[2],\n        meta: fmtDayTime(p[0]),\n        startSec: p[0],\n        archLabel: fmtTime(p[0]) + \" \" + p[2]\n      });\n    }\n  } else {\n    for (const mins of [10, 30, 60, 120, 240]) {\n      SUB_ITEMS.push({ label: \"⏪ \" + mins + \" минут назад\", meta: fmtTime(now - mins*60), startSec: now - mins*60, archLabel: \"-\" + mins + \"м\" });\n    }\n  }\n  SUB_IDX = 0;\n  FOCUS_COL = 2;\n  renderSubModal(\"⏪ Телепрограмма архива: \" + PLAYING_CH.name);\n}\n\nfunction openMirrorsMenu(){\n  if (!PLAYING_CH) return;\n  SUB_MODE = \"mirrors\";\n  const banCnt = Object.keys(DOMAIN_BAN_UNTIL).filter(h => isDomainBanned(h)).length;\n  SUB_ITEMS = CUR_MIRRORS.map((m, i)=>({\n    label: (i === CUR_MIRROR_IDX ? \"✅ \" : (isDomainBanned(m.host) ? \"🚫 \" : \"\")) + \"Сервер #\" + (i+1) + \" — \" + (m.host || \"stream\"),\n    meta: (m.archive ? \"⏪ Архив\" : \"LIVE\") + (m.primary ? \" · Основной\" : \" · Резерв\"),\n    mirrorIdx: i\n  }));\n  if (banCnt > 0) {\n    SUB_ITEMS.push({ label: \"🧹 Сбросить карантин серверов (\" + banCnt + \")\", meta: \"Разблокировать\", clearBan: true });\n  }\n  SUB_IDX = CUR_MIRROR_IDX;\n  FOCUS_COL = 2;\n  renderSubModal(\"🛡 Серверы канала: \" + PLAYING_CH.name);\n}\n\nfunction renderSubModal(title){\n  document.getElementById(\"subTitle\").textContent = title;\n  document.getElementById(\"subList\").innerHTML = SUB_ITEMS.map((it, i)=>\n    '<div class=\"sub-opt' + (SUB_IDX === i ? \" focused\" : \"\") + '\" onclick=\"confirmSub(' + i + ')\"><span>' + esc(it.label) + '</span><span style=\"font-size:14px;color:var(--muted);flex-shrink:0;\">' + esc(it.meta || \"\") + '</span></div>'\n  ).join(\"\");\n  document.getElementById(\"subModal\").classList.add(\"open\");\n  const foc = document.querySelector(\"#subList .focused\");\n  if (foc) foc.scrollIntoView({ block: \"nearest\" });\n}\n\nfunction closeSubModal(){\n  SUB_MODE = \"\";\n  FOCUS_COL = 1;\n  document.getElementById(\"subModal\").classList.remove(\"open\");\n}\n\n\nfunction updatePreviewPane(){\n  try {\n    const ch = (FILTERED && FILTERED[CH_IDX]) || PLAYING_CH;\n    if (!ch) return;\n    const elName = document.getElementById(\"pvChName\");\n    const elMeta = document.getElementById(\"pvChMeta\");\n    const elNowT = document.getElementById(\"pvNowTitle\");\n    const elNowTm = document.getElementById(\"pvNowTime\");\n    const elBar = document.getElementById(\"pvNowBar\");\n    const elNext = document.getElementById(\"pvNextList\");\n    if (!elName) return;\n    elName.textContent = ch.name;\n    const resCnt = (DATA.reserveMap[canonKey(ch.name)] || []).length;\n    elMeta.textContent = (ch.group || \"ТВ\") + (ch.archive ? \"  ·  ⏪ Архив 48ч\" : \"\") + (resCnt ? (\"  ·  🛡 Зеркал: \" + (resCnt + 1)) : \"\");\n    const epg = getCurrentEpg(ch.name);\n    if (epg) {\n      elNowT.textContent = epg.title || \"Прямой эфир\";\n      elNowTm.textContent = epg.time || \"\";\n      elBar.style.width = (epg.pct || 0) + \"%\";\n    } else {\n      elNowT.textContent = \"Прямой эфир\";\n      elNowTm.textContent = \"Нет телепрограммы\";\n      elBar.style.width = \"0%\";\n    }\n    const progs = getChannelPrograms(ch.name) || [];\n    const nowSec = Math.floor(Date.now() / 1000);\n    const upcoming = progs.filter(p => (Array.isArray(p) ? p[0] : p.s) > nowSec).slice(0, 3);\n    if (upcoming.length) {\n      elNext.innerHTML = upcoming.map(p => {\n        const ps = Array.isArray(p) ? p[0] : p.s;\n        const pt = Array.isArray(p) ? p[2] : (p.t || \"\");\n        return '<div class=\"pv-next-row\"><b>' + fmtTime(ps) + '</b>' + esc(pt) + '</div>';\n      }).join(\"\");\n    } else {\n      elNext.innerHTML = '<div class=\"pv-next-row\" style=\"color:#64748b;\">Расписание на ближайшее время отсутствует</div>';\n    }\n  } catch(e){}\n}\n\nfunction openQuickMenu(){\n  const targetCh = PLAYING_CH || (FILTERED && FILTERED[CH_IDX]) || null;\n  const items = [];\n  items.push({ label: \"🔍 Поиск\", meta: \"\", act: \"search\" });\n  if (targetCh) {\n    if (PLAYING_CH) items.push({ label: (IS_PAUSED || LIVE_STOPPED) ? \"▶ Продолжить эфир\" : \"⏸ Пауза / Стоп\", meta: PLAYING_CH.name, act: \"pause_toggle\" });\n    items.push({ label: isLocalFav(targetCh) ? \"★ Убрать из избранного\" : \"⭐ В избранное\", meta: targetCh.name, act: \"toggle_fav\" });\n    items.push({ label: \"⏪ Архив передач\", meta: \"За 48 часов\", act: \"archive\" });\n    items.push({ label: \"🛡 Другой источник\", meta: \"Если тормозит\", act: \"mirrors\" });\n  }\n  items.push({ label: \"✨ Что посмотреть?\", meta: \"ИИ\", act: \"ai_picks\" });\n  items.push({ label: \"⚙ Ещё ▸\", meta: \"Гид · Запись · Звук · Настройки\", act: \"settings_sub\" });\n\n  SUB_MODE = \"quick_menu\";\n  SUB_ITEMS = items;\n  SUB_IDX = 0;\n  FOCUS_COL = 2;\n  renderSubModal(\"Меню\");\n}\n\nfunction openSettingsSubMenu(){\n  const items = [];\n  items.push({ label: \"📅 Телегид\", meta: \"Сетка программ\", act: \"guide\" });\n  if (PLAYING_CH) items.push({ label: \"⏮ С начала передачи\", meta: \"Архив\", act: \"restart\" });\n  if (PLAYING_CH) {\n    items.push({ label: \"✨ О чём эта передача?\", meta: \"Описание ИИ\", act: \"ai_explain\" });\n    items.push({ label: ACTIVE_REC_ID ? \"⏹ Остановить запись\" : \"🔴 Записать передачу\", meta: \"На мини-ПК\", act: \"dvr_rec\" });\n    items.push({ label: \"🎧 Аудиодорожка\", meta: \"Сменить язык\", act: \"audio\" });\n    items.push({ label: \"💬 Субтитры\", meta: \"Вкл / Выкл\", act: \"subtitles\" });\n    items.push({ label: AUDIO_FIX_AAC ? \"🔊 Починить звук: ВКЛ\" : \"🔊 Починить звук\", meta: \"Если тишина\", act: \"aac\" });\n    const shLbl = PROXY_SHIELD_MODE === \"always\" ? \"Всегда (ПК)\" : (PROXY_SHIELD_MODE === \"off\" ? \"Выкл\" : \"Авто\");\n    items.push({ label: \"🛡 Стабилизатор: \" + shLbl, meta: \"Защита от обрывов\", act: \"proxy_shield\" });\n    items.push({ label: \"📐 Экран: \" + ASPECTS[aspectIdx].name.replace(\"📐 \", \"\"), meta: \"Авто-заполнение / Заполнить / Растянуть / Оригинал\", act: \"aspect\" });\n    items.push({ label: \"🌙 Таймер сна\" + (sleepMins ? (\" (\" + sleepMins + \" мин)\") : \"\"), meta: \"15 / 30 / 60 / 90 мин\", act: \"sleep\" });\n    items.push({ label: \"📊 Диагностика потока\", meta: \"Кодек и сервер\", act: \"diag\" });\n  }\n  items.push({ label: \"📼 Мои записи DVR\", meta: \"Сохранённое\", act: \"dvr_list\" });\n  const curP = PROFILES.find(x => x.id === ACTIVE_PROFILE) || PROFILES[0];\n  items.push({ label: \"👤 Профиль: \" + curP.label, meta: \"Сменить\", act: \"profile\" });\n  items.push({ label: \"A+ Масштаб: \" + UI_SCALE + \"%\", meta: \"Размер текста\", act: \"scale\" });\n  items.push({ label: OLED_MODE ? \"🌑 OLED: ВКЛ\" : \"🌑 Чистый чёрный OLED\", meta: \"Тема\", act: \"oled\" });\n  items.push({ label: \"🔐 Приватные плейлисты\", meta: \"Код Telegram\", act: \"pair\" });\n  const otaMeta = window.__AKIVRA_OTA_LABEL || (\"v\" + (window.AKIVRA_LOCAL_VER || \"7.2.0\"));\n  items.push({ label: \"🔄 Проверить обновления\", meta: otaMeta, act: \"check_ota\" });\n  items.push({ label: \"❓ Как пользоваться пультом\", meta: \"Подсказка\", act: \"help_welcome\" });\n\n  SUB_MODE = \"quick_menu\";\n  SUB_ITEMS = items;\n  SUB_IDX = 0;\n  FOCUS_COL = 2;\n  renderSubModal(\"Настройки и прочее\");\n}\n\nfunction confirmSub(idx){\n  const it = SUB_ITEMS[idx];\n  if (!it) return;\n  const mode = SUB_MODE;\n  closeSubModal();\n  if (mode === \"archive\") {\n    ARCHIVE_START_SEC = it.startSec;\n    ARCHIVE_LABEL = it.archLabel;\n    showToast(it.startSec ? (\"⏪ Архив: \" + it.archLabel) : \"🔴 Возврат в прямой эфир\", \"ok\");\n    playCurrentMirror();\n    showOsd(5000);\n  } else if (mode === \"mirrors\") {\n    if (it.clearBan) { clearDomainQuarantine(); return; }\n    CUR_MIRROR_IDX = it.mirrorIdx;\n    showToast(\"🛡 Переключено на сервер #\" + (it.mirrorIdx + 1), \"ok\");\n    playCurrentMirror();\n    showOsd(5000);\n  } else if (mode === \"quick_menu\") {\n    const a = it.act;\n    if (a === \"archive\") openArchiveMenu();\n    else if (a === \"restart\") restartCurrentProgram();\n    else if (a === \"mirrors\") openMirrorsMenu();\n    else if (a === \"ai_explain\") askAiExplain();\n    else if (a === \"ai_picks\") openAiPicksMenu();\n    else if (a === \"guide\") openGuideModal();\n    else if (a === \"dvr_rec\") toggleDvrRecord();\n    else if (a === \"dvr_list\") openDvrModal();\n    else if (a === \"search\") {\n      setBrowserOpen(true);\n      const sr = document.querySelector(\".search-row\");\n      if (sr) sr.classList.add(\"open\");\n      const inp = document.getElementById(\"searchInp\");\n      if (inp) inp.focus();\n    }\n    else if (a === \"audio\") cycleAudioTrack();\n    else if (a === \"subtitles\") cycleSubtitleTrack();\n    else if (a === \"aac\") toggleAudioFixMode();\n    else if (a === \"proxy_shield\") cycleProxyShield();\n    else if (a === \"aspect\") cycleAspect();\n    else if (a === \"sleep\") cycleSleep();\n    else if (a === \"diag\") toggleDiagHud();\n    else if (a === \"profile\") cycleProfile();\n    else if (a === \"scale\") cycleUiScale();\n    else if (a === \"oled\") toggleOledMode();\n    else if (a === \"pause_toggle\") togglePause();\n    else if (a === \"toggle_fav\") { const tch = PLAYING_CH || (FILTERED && FILTERED[CH_IDX]); if (tch) toggleLocalFav(tch); }\n    else if (a === \"help_welcome\") openWelcomeModal();\n    else if (a === \"settings_sub\") openSettingsSubMenu();\n    else if (a === \"pair\") openPairModal();\n    else if (a === \"check_ota\") { if (typeof window.checkOtaUpdate === \"function\") window.checkOtaUpdate(true); else showToast(\"ℹ️ Проверка OTA доступна на Samsung TV\", \"warn\"); }\n  } else if (mode === \"ai_picks\" && it.channelName) {\n    const tk = canonKey(it.channelName);\n    const found = DATA.channels.find(c => c.group !== \"🛡 Резерв\" && canonKey(c.name) === tk)\n      || DATA.channels.find(c => c.name.toLowerCase().includes(it.channelName.toLowerCase()));\n    if (found) startChannel(found, 0, \"\");\n  }\n}\n\n/* === EXTRA CONTROLS: ASPECT, SLEEP, PRE-CH, MOUSE === */\nlet TIZEN_MUTED = false;\nfunction toggleMute(){\n  let muted = false;\n  if (IS_TIZEN && window.tizen && tizen.tvaudiocontrol) {\n    try {\n      muted = !tizen.tvaudiocontrol.isMute();\n      tizen.tvaudiocontrol.setMute(muted);\n      TIZEN_MUTED = muted;\n    } catch(e) {\n      TIZEN_MUTED = !TIZEN_MUTED;\n      muted = TIZEN_MUTED;\n    }\n  } else {\n    const v = document.getElementById(\"htmlVideo\");\n    v.muted = !v.muted;\n    muted = v.muted;\n  }\n  document.getElementById(\"muteBtn\").textContent = muted ? \"🔇 Без звука\" : \"🔊 Звук\";\n  showToast(muted ? \"🔇 Звук выключен\" : \"🔊 Звук включён\");\n}\n\nlet LIVE_STOPPED = false;\nfunction setPauseOverlay(show, reasonTxt){\n  const ov = document.getElementById(\"pauseOverlay\");\n  if (!ov) return;\n  if (show && PLAYING_CH) {\n    const nm = document.getElementById(\"pauseChName\");\n    const sb = document.getElementById(\"pauseSubTxt\");\n    if (nm) nm.textContent = PLAYING_CH.name;\n    if (sb) sb.textContent = reasonTxt || (ARCHIVE_START_SEC > 0 || isVodChannel(PLAYING_CH) ? \"Пауза — место просмотра сохранено\" : \"Эфир остановлен — нажмите OK или ▶, чтобы вернуться\");\n    ov.classList.add(\"open\");\n  } else {\n    ov.classList.remove(\"open\");\n  }\n}\nfunction resumeFromStop(){\n  if (!PLAYING_CH) return;\n  if (LIVE_STOPPED) {\n    LIVE_STOPPED = false;\n    IS_PAUSED = false;\n    setPauseOverlay(false);\n    showToast(\"▶ Включаю \" + PLAYING_CH.name + \"...\", \"ok\");\n    playCurrentMirror();\n    return;\n  }\n  if (IS_PAUSED) togglePause();\n}\nfunction stopLiveToPause(reasonTxt){\n  if (!PLAYING_CH) return;\n  stopPlaybackClean();\n  IS_PAUSED = true;\n  LIVE_STOPPED = true;\n  setTvScreenSaver(true);\n  setBrowserOpen(false);\n  setPauseOverlay(true, reasonTxt);\n  const pb = document.getElementById(\"pauseBtn\");\n  if (pb) pb.textContent = \"▶ Продолжить\";\n  showToast(\"⏸ Эфир остановлен — нажмите OK или ▶, чтобы включить обратно\", \"ok\");\n}\nfunction togglePause(forceStop){\n  if (!PLAYING_CH) return;\n  // Если живой канал был остановлен -> мгновенно включаем обратно!\n  if (LIVE_STOPPED && !forceStop) {\n    resumeFromStop();\n    return;\n  }\n  const isSeekable = (ARCHIVE_START_SEC > 0) || isVodChannel(PLAYING_CH);\n  // На каналах БЕЗ архива (или при явной кнопке Стоп) -> чисто останавливаем поток и показываем карточку, чтобы при возврате не вис буфер!\n  if (!isSeekable || forceStop) {\n    if (IS_PAUSED && !forceStop) {\n      resumeFromStop();\n    } else {\n      stopLiveToPause();\n    }\n    return;\n  }\n  // На архиве / VOD / DVR -> настоящая пауза с сохранением места\n  if (IS_TIZEN) {\n    try {\n      const st = webapis.avplay.getState();\n      if (st === \"PLAYING\") {\n        webapis.avplay.pause();\n        IS_PAUSED = true;\n        setTvScreenSaver(true);\n        setPauseOverlay(true);\n      } else if (st === \"PAUSED\") {\n        webapis.avplay.play();\n        IS_PAUSED = false;\n        setTvScreenSaver(false);\n        setPauseOverlay(false);\n      } else {\n        resumeFromStop();\n        return;\n      }\n    } catch(e){\n      resumeFromStop();\n      return;\n    }\n  } else {\n    const v = document.getElementById(\"htmlVideo\");\n    if (v.paused) { v.play().catch(()=>{}); IS_PAUSED = false; setPauseOverlay(false); }\n    else { v.pause(); IS_PAUSED = true; setPauseOverlay(true); }\n  }\n  const pb = document.getElementById(\"pauseBtn\");\n  if (pb) pb.textContent = IS_PAUSED ? \"▶ Продолжить\" : \"⏸ Пауза\";\n  showToast(IS_PAUSED ? \"⏸ Пауза\" : \"▶ Воспроизведение\", \"ok\");\n}\n\n// === Авто-стоп при бездействии (4 часа) с предупреждением за 60 сек ===\nlet lastUserActivityTs = Date.now();\nlet idleWarned = false;\nfunction touchUserActivity(){\n  lastUserActivityTs = Date.now();\n  idleWarned = false;\n}\nsetInterval(function(){\n  if (!PLAYING_CH || IS_PAUSED || LIVE_STOPPED || isOfflinePaused) return;\n  const idleMs = Date.now() - lastUserActivityTs;\n  if (idleMs > 4 * 3600 * 1000) {\n    stopLiveToPause(\"Авто-стоп: 4 часа без действий (нажмите OK, чтобы продолжить)\");\n  } else if (!idleWarned && idleMs > (4 * 3600 * 1000 - 60000)) {\n    idleWarned = true;\n    showToast(\"💤 Вы ещё смотрите? Нажмите любую кнопку (авто-стоп через 1 мин)\", \"warn\");\n  }\n}, 30000);\n\nlet CUR_AUDIO_TRACK = 0;\n\nlet subTrackIdx = -1;\nfunction cycleSubtitleTrack(){\n  if (!PLAYING_CH) return;\n  if (IS_TIZEN) {\n    try {\n      const tracks = webapis.avplay.getTotalTrackInfo() || [];\n      const subs = tracks.filter(t => String(t.type || \"\").toUpperCase() === \"TEXT\");\n      if (!subs.length) { showToast(\"💬 На этом канале нет дорожек субтитров\", \"warn\"); return; }\n      subTrackIdx = (subTrackIdx + 1) % (subs.length + 1);\n      if (subTrackIdx === subs.length) {\n        try { webapis.avplay.setSilentSubtitle(true); } catch(e){}\n        const b = document.getElementById(\"subBtn\");\n        if (b) b.textContent = \"💬 Субтитры: Выкл\";\n        showToast(\"💬 Субтитры выключены\", \"ok\");\n      } else {\n        try { webapis.avplay.setSilentSubtitle(false); } catch(e){}\n        webapis.avplay.setSelectTrack(\"TEXT\", subs[subTrackIdx].index);\n        let lang = \"#\" + (subTrackIdx + 1);\n        try { const ei = JSON.parse(subs[subTrackIdx].extra_info || \"{}\"); if (ei.track_lang) lang = ei.track_lang.toUpperCase(); } catch(e){}\n        const b = document.getElementById(\"subBtn\");\n        if (b) b.textContent = \"💬 Суб: \" + lang;\n        showToast(\"💬 Субтитры: \" + lang, \"ok\");\n      }\n      return;\n    } catch(e) {\n      showToast(\"💬 Субтитры недоступны для этого потока\", \"warn\");\n      return;\n    }\n  }\n  const v = document.getElementById(\"htmlVideo\");\n  const tracks = v && v.textTracks ? Array.from(v.textTracks) : [];\n  if (!tracks.length) { showToast(\"💬 На этом канале нет субтитров\", \"warn\"); return; }\n  subTrackIdx = (subTrackIdx + 1) % (tracks.length + 1);\n  tracks.forEach((t, i) => { t.mode = (i === subTrackIdx) ? \"showing\" : \"disabled\"; });\n  const b = document.getElementById(\"subBtn\");\n  if (subTrackIdx === tracks.length) {\n    if (b) b.textContent = \"💬 Субтитры: Выкл\";\n    showToast(\"💬 Субтитры выключены\", \"ok\");\n  } else {\n    const lbl = tracks[subTrackIdx].language || tracks[subTrackIdx].label || (\"#\" + (subTrackIdx + 1));\n    if (b) b.textContent = \"💬 Суб: \" + lbl;\n    showToast(\"💬 Субтитры: \" + lbl, \"ok\");\n  }\n}\n\nfunction restartCurrentProgram(){\n  if (!PLAYING_CH) return;\n  const cur = getCurrentEpg(PLAYING_CH.name);\n  if (!cur || !cur.s) {\n    showToast(\"⏮ Нет данных EPG о начале текущей передачи\", \"warn\");\n    return;\n  }\n  const hasArch = Boolean(PLAYING_CH.archive) || (CUR_MIRRORS && CUR_MIRRORS.some(m => m.archive));\n  if (!hasArch) {\n    showToast(\"⏮ У этого канала нет архива (Timeshift)\", \"warn\");\n    return;\n  }\n  showToast(\"⏮ Запускаю передачу с начала: \" + cur.t, \"ok\");\n  startChannel(PLAYING_CH, cur.s, \"С начала: \" + cur.t);\n}\n\nlet GUIDE_OPEN = false;\nlet GUIDE_ITEMS = [];\nlet GUIDE_IDX = 0;\nfunction openGuideModal(){\n  const modal = document.getElementById(\"guideModal\");\n  if (!modal) return;\n  GUIDE_ITEMS = (FILTERED && FILTERED.length ? FILTERED : DATA.channels).slice(0, 60);\n  GUIDE_IDX = 0;\n  if (PLAYING_CH) {\n    const fi = GUIDE_ITEMS.findIndex(c => c.name === PLAYING_CH.name);\n    if (fi >= 0) GUIDE_IDX = fi;\n  }\n  GUIDE_OPEN = true;\n  modal.classList.add(\"open\");\n  renderGuideModal();\n}\nfunction closeGuideModal(){\n  GUIDE_OPEN = false;\n  const modal = document.getElementById(\"guideModal\");\n  if (modal) modal.classList.remove(\"open\");\n}\nfunction renderGuideModal(){\n  const body = document.getElementById(\"guideBody\");\n  if (!body) return;\n  const nowSec = Math.floor(Date.now() / 1000);\n  body.innerHTML = GUIDE_ITEMS.map((ch, idx) => {\n    const progs = getChannelPrograms(ch.name) || [];\n    const normP = (p) => !p ? null : (Array.isArray(p) ? { s: p[0], e: p[1], t: p[2] } : p);\n    const curIdx = progs.findIndex(p => { const np = normP(p); return np && np.s <= nowSec && np.e > nowSec; });\n    const cur = curIdx >= 0 ? normP(progs[curIdx]) : null;\n    const nxt1 = curIdx >= 0 && progs[curIdx + 1] ? normP(progs[curIdx + 1]) : null;\n    const nxt2 = curIdx >= 0 && progs[curIdx + 2] ? normP(progs[curIdx + 2]) : null;\n    const pct = cur && cur.e > cur.s ? Math.max(0, Math.min(100, Math.round(((nowSec - cur.s) / (cur.e - cur.s)) * 100))) : 0;\n    const slotHtml = (p, isLive) => {\n      if (!p) return '<div class=\"guide-slot\"><div class=\"guide-slot-t\">—</div><div class=\"guide-slot-n\" style=\"color:#64748b;\">Нет программы</div></div>';\n      return '<div class=\"guide-slot' + (isLive ? ' live' : '') + '\">'\n        + '<div class=\"guide-slot-t\">' + fmtTime(p.s) + ' – ' + fmtTime(p.e) + (isLive ? ' · LIVE' : '') + '</div>'\n        + '<div class=\"guide-slot-n\">' + esc(p.t || \"Передача\") + '</div>'\n        + (isLive ? '<div class=\"guide-prog\"><i style=\"width:' + pct + '%\"></i></div>' : '')\n        + '</div>';\n    };\n    return '<div class=\"guide-row' + (idx === GUIDE_IDX ? ' focus' : '') + '\" data-gidx=\"' + idx + '\" onclick=\"selectGuideRow(' + idx + ')\">'\n      + '<div class=\"guide-ch\">' + esc(ch.name) + '<small>' + esc(ch.group || \"\") + (ch.archive ? ' · ⏪ Архив' : '') + '</small></div>'\n      + '<div class=\"guide-slots\">' + slotHtml(cur, true) + slotHtml(nxt1, false) + slotHtml(nxt2, false) + '</div>'\n      + '</div>';\n  }).join(\"\");\n  const activeEl = body.querySelector(\".guide-row.focus\");\n  if (activeEl) activeEl.scrollIntoView({ block: \"nearest\" });\n}\nfunction selectGuideRow(idx){\n  const ch = GUIDE_ITEMS[idx];\n  closeGuideModal();\n  if (ch) startChannel(ch, 0, \"\");\n}\n\nfunction cycleAudioTrack(){\n  if (!PLAYING_CH) return;\n  if (IS_TIZEN) {\n    try {\n      const tracks = (webapis.avplay.getTotalTrackInfo() || []).filter(t => t.type === \"AUDIO\");\n      if (tracks.length < 2) { showToast(\"🎧 Только 1 звуковая дорожка\"); return; }\n      CUR_AUDIO_TRACK = (CUR_AUDIO_TRACK + 1) % tracks.length;\n      const tr = tracks[CUR_AUDIO_TRACK];\n      webapis.avplay.setSelectTrack(\"AUDIO\", tr.index);\n      let lang = \"Дорожка \" + (CUR_AUDIO_TRACK + 1);\n      try { const ex = JSON.parse(tr.extra_info || \"{}\"); if (ex.language) lang = ex.language.toUpperCase(); } catch(e){}\n      showToast(\"🎧 Звук: \" + lang + \" (\" + (CUR_AUDIO_TRACK + 1) + \"/\" + tracks.length + \")\", \"ok\");\n      updateDiagHud();\n      return;\n    } catch(e){}\n  }\n  if (hlsInst && hlsInst.audioTracks && hlsInst.audioTracks.length > 1) {\n    const n = hlsInst.audioTracks.length;\n    const next = (hlsInst.audioTrack + 1) % n;\n    hlsInst.audioTrack = next;\n    const t = hlsInst.audioTracks[next];\n    showToast(\"🎧 Звук: \" + (t.name || t.lang || (\"Дорожка \" + (next + 1))), \"ok\");\n    updateDiagHud();\n  } else {\n    showToast(\"🎧 Других звуковых дорожек нет\");\n  }\n}\n\nlet DIAG_OPEN = false;\nfunction toggleDiagHud(force){\n  DIAG_OPEN = (typeof force === \"boolean\") ? force : !DIAG_OPEN;\n  document.getElementById(\"diagHud\").style.display = DIAG_OPEN ? \"block\" : \"none\";\n  if (DIAG_OPEN) updateDiagHud();\n}\n\nfunction updateDiagHud(){\n  if (!DIAG_OPEN) return;\n  const box = document.getElementById(\"diagHudBody\");\n  if (!PLAYING_CH) { box.textContent = \"Эфир не запущен\"; return; }\n  let resTxt = \"—\";\n  let codecTxt = \"—\";\n  if (IS_TIZEN) {\n    try {\n      const info = webapis.avplay.getCurrentStreamInfo() || [];\n      const vid = info.find(x => x.type === \"VIDEO\");\n      if (vid && vid.extra_info) {\n        const ex = JSON.parse(vid.extra_info);\n        if (ex.Width && ex.Height) resTxt = ex.Width + \"×\" + ex.Height;\n        if (ex.fourCC) codecTxt = ex.fourCC;\n      }\n    } catch(e){}\n  } else {\n    const v = document.getElementById(\"htmlVideo\");\n    if (v && v.videoWidth) resTxt = v.videoWidth + \"×\" + v.videoHeight;\n  }\n  const dv = document.getElementById(\"diagVerSpan\"); if (dv) dv.textContent = \"Akivra TV v\" + (window.AKIVRA_LOCAL_VER || \"7.2.0\");\n  const curM = CUR_MIRRORS[CUR_MIRROR_IDX] || {};\n  box.innerHTML =\n    \"<div><b>Канал:</b> \" + esc(PLAYING_CH.name) + \"</div>\"\n    + \"<div><b>Движок:</b> \" + (IS_TIZEN ? \"Samsung AVPlay (HW)\" : \"Web HLS/MPEG-TS\") + \"</div>\"\n    + \"<div><b>Видео:</b> \" + esc(resTxt) + (codecTxt !== \"—\" ? (\" (\" + esc(codecTxt) + \")\") : \"\") + \"</div>\"\n    + \"<div><b>Режим:</b> \" + (ARCHIVE_START_SEC > 0 ? (\"⏪ Архив \" + esc(ARCHIVE_LABEL)) : \"🔴 LIVE\") + \"</div>\"\n    + \"<div><b>Сервер:</b> \" + esc(curM.host || hostOf(PLAYING_CH.url)) + \" (зеркало \" + (CUR_MIRROR_IDX + 1) + \"/\" + Math.max(1, CUR_MIRRORS.length) + \")</div>\"\n    + \"<div><b>Устройство:</b> \" + esc(DEVICE_NAME) + \" (\" + esc(DEVICE_ID) + \")</div>\";\n}\n\nlet NUM_BUF = \"\";\nlet NUM_TIMER = null;\nfunction handleNumericKey(digit){\n  if (NUM_BUF.length >= 4) NUM_BUF = \"\";\n  NUM_BUF += String(digit);\n  const idx = parseInt(NUM_BUF, 10) - 1;\n  const ch = FILTERED[idx];\n  document.getElementById(\"numHudDigits\").textContent = \"#\" + NUM_BUF;\n  document.getElementById(\"numHudPreview\").textContent = ch ? ch.name : \"Канал не найден\";\n  document.getElementById(\"numHud\").style.display = \"block\";\n  if (NUM_TIMER) clearTimeout(NUM_TIMER);\n  NUM_TIMER = setTimeout(commitNumericChannel, 1300);\n}\nfunction commitNumericChannel(){\n  if (NUM_TIMER) { clearTimeout(NUM_TIMER); NUM_TIMER = null; }\n  const idx = parseInt(NUM_BUF, 10) - 1;\n  NUM_BUF = \"\";\n  document.getElementById(\"numHud\").style.display = \"none\";\n  if (idx >= 0 && FILTERED[idx]) {\n    CH_IDX = idx;\n    startChannel(FILTERED[idx], 0, \"\");\n  }\n}\nfunction cycleAspect(){\n  aspectIdx = (aspectIdx + 1) % ASPECTS.length;\n  try { localStorage.setItem(\"akivra_aspect_idx\", String(aspectIdx)); } catch(e){}\n  const a = ASPECTS[aspectIdx];\n  const ab = document.getElementById(\"aspectBtn\");\n  if (ab) ab.textContent = a.name;\n  applySmartAspectForStream();\n  showToast(\"Формат экрана: \" + a.name, \"ok\");\n}\nlet sleepWarnTimer = null;\nfunction cycleSleep(exactMins){\n  const steps = [0, 15, 30, 60, 90];\n  if (typeof exactMins === \"number\" && !isNaN(exactMins)) {\n    sleepMins = Math.max(0, Math.min(240, Math.round(exactMins)));\n  } else {\n    const idx = steps.indexOf(sleepMins);\n    sleepMins = steps[(idx >= 0 ? idx + 1 : 1) % steps.length];\n  }\n  if (sleepTimer) { clearTimeout(sleepTimer); sleepTimer = null; }\n  if (sleepWarnTimer) { clearTimeout(sleepWarnTimer); sleepWarnTimer = null; }\n  const btn = document.getElementById(\"sleepBtn\");\n  if (btn) btn.textContent = sleepMins ? (\"🌙 \" + sleepMins + \"м\") : \"🌙 Сон\";\n  if (sleepMins > 0) {\n    showToast(\"🌙 Таймер сна: выключение через \" + sleepMins + \" мин\", \"ok\");\n    if (sleepMins >= 2) {\n      sleepWarnTimer = setTimeout(()=>{ showToast(\"🌙 Выключение через 1 минуту — нажмите 🌙 Сон для отмены\", \"warn\"); }, (sleepMins - 1) * 60000);\n    }\n    sleepTimer = setTimeout(()=>{\n      sleepMins = 0;\n      if (btn) btn.textContent = \"🌙 Сон\";\n      stopPlaybackClean();\n      setTvScreenSaver(true);\n      setBrowserOpen(true);\n      showToast(\"🌙 Таймер сна сработал — эфир остановлен\", \"warn\");\n    }, sleepMins * 60000);\n  } else {\n    showToast(\"🌙 Таймер сна отключён\");\n  }\n}\nfunction zapChannel(step){\n  if (!FILTERED.length) return;\n  CH_IDX = (CH_IDX + step + FILTERED.length) % FILTERED.length;\n  const ch = FILTERED[CH_IDX];\n  if (PLAYING_CH && PLAYING_CH.name !== ch.name) PREV_CH = PLAYING_CH;\n  PLAYING_CH = ch;\n  ARCHIVE_START_SEC = 0;\n  ARCHIVE_LABEL = \"\";\n  ARCH_PROTO_IDX = 0;\n  sameMirrorRetries = 0;\n  allMirrorsRetryCount = 0;\n  proxyFallbackTried = false;\n  REBUF_TS = [];\n  CUR_MIRRORS = buildMirrorQueue(ch);\n  CUR_MIRROR_IDX = 0;\n  showOsd(5000);\n  if (zapDebounceTimer) clearTimeout(zapDebounceTimer);\n  zapDebounceTimer = setTimeout(()=>{\n    saveRecent(ch);\n    playCurrentMirror();\n    renderChannels();\n  }, 350);\n}\nfunction zapPrevChannel(){\n  if (PREV_CH) startChannel(PREV_CH, 0, \"\");\n  else showToast(\"Нет предыдущего канала\");\n}\nfunction jumpToFavs(){\n  const cats = getCatKeys();\n  let favIdx = cats.findIndex(x => x[0] === \"LOCAL_FAVS\");\n  if (favIdx < 0) favIdx = cats.findIndex(x => x[0] === \"❤️ Мои каналы\");\n  if (favIdx >= 0) { setBrowserOpen(true); pickCat(favIdx); showToast(\"❤️ Мои каналы\", \"ok\"); }\n  else showToast(\"Добавьте каналы в Избранное (кнопка ❤️ или /syncfav)\", \"warn\");\n}\nfunction onStageClick(){\n  if (SUB_MODE) { closeSubModal(); return; }\n  if (!BROWSER_OPEN) { setBrowserOpen(true); renderCategories(); renderChannels(); }\n  else if (PLAYING_CH) { setBrowserOpen(false); showOsd(4000); }\n}\nfunction toggleBrowserFullscreen(){\n  try {\n    if (!document.fullscreenElement) document.documentElement.requestFullscreen();\n    else document.exitFullscreen();\n  } catch(e){}\n}\nlet lastMouseMoveTs = 0;\ndocument.addEventListener(\"mousemove\", ()=>{\n  if (BROWSER_OPEN || SUB_MODE || !PLAYING_CH) return;\n  const now = Date.now();\n  if (now - lastMouseMoveTs > 400) { lastMouseMoveTs = now; showOsd(4500); }\n});\n\n/* === SAMSUNG TV REMOTE & KEYBOARD NAVIGATION === */\nlet tizenKeysBound = false;\nfunction registerTizenKeys(){\n  if (tizenKeysBound) return;\n  tizenKeysBound = true;\n  if (window.tizen && window.tizen.tvinputdevice) {\n    [\"0\",\"1\",\"2\",\"3\",\"4\",\"5\",\"6\",\"7\",\"8\",\"9\",\"ChannelUp\",\"ChannelDown\",\"ColorF0Red\",\"ColorF1Green\",\"ColorF2Yellow\",\"ColorF3Blue\",\"MediaPlay\",\"MediaPause\",\"MediaPlayPause\",\"MediaStop\",\"MediaRewind\",\"MediaFastForward\",\"Info\",\"Guide\",\"Caption\"].forEach(k => {\n      try { tizen.tvinputdevice.registerKey(k); } catch(e){}\n    });\n  }\n}\n\ndocument.addEventListener(\"keydown\", (e)=>{\n  const k = e.keyCode;\n  touchUserActivity();\n  const welEl = document.getElementById(\"welcomeModal\");\n  if (welEl && welEl.classList.contains(\"open\")) {\n    if (k === 13 || k === 10009 || k === 27 || k === 8 || k === 32) { e.preventDefault(); closeWelcomeModal(); }\n    return;\n  }\n  // Цифры 0-9: либо PIN-код родительского контроля, либо прямой ввод номера канала\n  if (k >= 48 && k <= 57 && document.activeElement !== document.getElementById(\"searchInp\")) {\n    e.preventDefault();\n    const dvrM = document.getElementById(\"dvrModal\");\n    if (dvrM && dvrM.classList.contains(\"open\")) { closeDvrModal(); return; }\n    const dvrM2 = document.getElementById(\"dvrModal\");\n    if (dvrM2 && dvrM2.classList.contains(\"open\")) { closeDvrModal(); return; }\n    const pinM = document.getElementById(\"pinModal\");\n    if (pinM && pinM.style.display === \"flex\") { handlePinDigit(k - 48); return; }\n    if (k === 48 && !NUM_BUF && !BROWSER_OPEN && PLAYING_CH && PREV_CH) { zapPrevChannel(); return; }\n    handleNumericKey(k - 48);\n    return;\n  }\n  if (k === 86) { e.preventDefault(); togglePipMode(); return; } // V -> PiP\n  if (k === 87) { e.preventDefault(); openAiPicksMenu(); return; } // W -> AI Picks\n  const dvrModalEl = document.getElementById(\"dvrModal\");\n  if (dvrModalEl && dvrModalEl.classList.contains(\"open\")) {\n    const btns = Array.prototype.slice.call(dvrModalEl.querySelectorAll(\"button.osd-btn\"));\n    if (k === 10009 || k === 27 || k === 8) { e.preventDefault(); closeDvrModal(); return; }\n    if (btns.length) {\n      if (typeof window._dvrBtnIdx !== \"number\" || window._dvrBtnIdx >= btns.length) window._dvrBtnIdx = 0;\n      if (k === 38 || k === 37) { e.preventDefault(); window._dvrBtnIdx = (window._dvrBtnIdx - 1 + btns.length) % btns.length; btns[window._dvrBtnIdx].focus(); return; }\n      if (k === 40 || k === 39) { e.preventDefault(); window._dvrBtnIdx = (window._dvrBtnIdx + 1) % btns.length; btns[window._dvrBtnIdx].focus(); return; }\n      if (k === 13) { e.preventDefault(); btns[window._dvrBtnIdx].click(); return; }\n    }\n    return;\n  }\n  if (GUIDE_OPEN) {\n    if (k === 38) { e.preventDefault(); GUIDE_IDX = Math.max(0, GUIDE_IDX - 1); renderGuideModal(); return; }\n    if (k === 40) { e.preventDefault(); GUIDE_IDX = Math.min(GUIDE_ITEMS.length - 1, GUIDE_IDX + 1); renderGuideModal(); return; }\n    if (k === 13) { e.preventDefault(); selectGuideRow(GUIDE_IDX); return; }\n    if (k === 27 || k === 10009 || k === 8 || k === 71 || k === 458) { e.preventDefault(); closeGuideModal(); return; }\n    return;\n  }\n  if (k === 71 || k === 458) { e.preventDefault(); openGuideModal(); return; } // G / Guide -> TV Guide\n  if (k === 67 || k === 10221) { e.preventDefault(); cycleSubtitleTrack(); return; } // C / Caption -> Subtitles\n  if (k === 69 && PLAYING_CH) { e.preventDefault(); askAiExplain(); return; } // E -> AI Explain\n  if (k === 13 && NUM_BUF) { e.preventDefault(); commitNumericChannel(); return; }\n  if (k === 413) { e.preventDefault(); togglePause(true); return; }\n  if (k === 415 || k === 19 || k === 10252 || (k === 32 && !BROWSER_OPEN)) { e.preventDefault(); togglePause(false); return; }\n  if (k === 457 || k === 72) { e.preventDefault(); toggleDiagHud(); return; } // Info / H -> Diagnostics HUD\n  if (k === 84) { e.preventDefault(); cycleAudioTrack(); return; } // T -> Audio Track\n\n  if (k === 10009 || k === 27 || k === 8) {\n    e.preventDefault();\n    const pinM = document.getElementById(\"pinModal\");\n    if (pinM && pinM.style.display === \"flex\") { closePinModal(); return; }\n    const pm = document.getElementById(\"pairModal\");\n    if (pm && pm.style.display === \"flex\") { closePairModal(); return; }\n    if (DIAG_OPEN) { toggleDiagHud(false); return; }\n    if (SUB_MODE) { closeSubModal(); return; }\n    const srOpen = document.querySelector(\".search-row.open\");\n    if (srOpen || SEARCH_Q) { closeSearchBar(); return; }\n    if (BROWSER_OPEN && PLAYING_CH) { setBrowserOpen(false); showOsd(3500); return; }\n    if (!BROWSER_OPEN) { setBrowserOpen(true); renderCategories(); renderChannels(); return; }\n    // Двойное нажатие Return в главном меню на Samsung TV -> чистый выход из приложения\n    if (IS_TIZEN && window.tizen && tizen.application) {\n      const now = Date.now();\n      if (window._lastExitPress && now - window._lastExitPress < 2500) {\n        stopPlaybackClean();\n        try { tizen.application.getCurrentApplication().exit(); } catch(err){}\n      } else {\n        window._lastExitPress = now;\n        showToast(\"Нажмите «Назад» ещё раз для выхода из Akivra TV\", \"warn\");\n      }\n    }\n    return;\n  }\n  if (k === 83) { e.preventDefault(); setBrowserOpen(true); document.getElementById(\"searchInp\").focus(); return; } // S -> Search\n  if (k === 80) { e.preventDefault(); zapPrevChannel(); return; } // P -> PRE-CH\n  if (k === 77) { e.preventDefault(); toggleMute(); return; } // M -> Mute\n  if (k === 403 || k === 82) { e.preventDefault(); autoFailover(\"Ручная смена сервера\"); return; }\n  if (k === 404 || k === 65) { e.preventDefault(); openArchiveMenu(); return; }\n  if (k === 405 || k === 70) { e.preventDefault(); jumpToFavs(); return; }\n  if (k === 406 || k === 73) { e.preventDefault(); openMirrorsMenu(); return; }\n\n  if (!BROWSER_OPEN && !SUB_MODE && (k === 427 || k === 38 || k === 428 || k === 40)) {\n    e.preventDefault();\n    zapChannel((k === 427 || k === 38) ? -1 : 1);\n    return;\n  }\n  if (SUB_MODE) {\n    if (k === 38) { SUB_IDX = (SUB_IDX - 1 + SUB_ITEMS.length) % SUB_ITEMS.length; renderSubModal(document.getElementById(\"subTitle\").textContent); }\n    else if (k === 40) { SUB_IDX = (SUB_IDX + 1) % SUB_ITEMS.length; renderSubModal(document.getElementById(\"subTitle\").textContent); }\n    else if (k === 13) { confirmSub(SUB_IDX); }\n    return;\n  }\n  if (!BROWSER_OPEN) {\n    if (ARCHIVE_START_SEC > 0 && (k === 37 || k === 412)) { e.preventDefault(); shiftArchiveSec(-300); return; }\n    if (ARCHIVE_START_SEC > 0 && (k === 39 || k === 417)) { e.preventDefault(); shiftArchiveSec(300); return; }\n    if (k === 39) { e.preventDefault(); openQuickMenu(); return; }\n    if (k === 13 && (LIVE_STOPPED || IS_PAUSED)) { e.preventDefault(); resumeFromStop(); return; }\n    if (k === 13 || k === 37) { setBrowserOpen(true); renderCategories(); renderChannels(); return; }\n    showOsd(5000);\n    return;\n  }\n  if (k === 37) { FOCUS_COL = 0; renderCategories(); renderChannels(); }\n  else if (k === 39) {\n    if (FOCUS_COL === 0) { FOCUS_COL = 1; renderCategories(); renderChannels(); }\n    else { e.preventDefault(); openQuickMenu(); }\n  }\n  else if (k === 38) {\n    e.preventDefault();\n    if (FOCUS_COL === 0) { const cats = getCatKeys(); CAT_IDX = (CAT_IDX - 1 + cats.length) % cats.length; renderCategories(); }\n    else if (FILTERED.length) { CH_IDX = (CH_IDX - 1 + FILTERED.length) % FILTERED.length; renderChannels(); }\n  } else if (k === 40) {\n    e.preventDefault();\n    if (FOCUS_COL === 0) { const cats = getCatKeys(); CAT_IDX = (CAT_IDX + 1) % cats.length; renderCategories(); }\n    else if (FILTERED.length) { CH_IDX = (CH_IDX + 1) % FILTERED.length; renderChannels(); }\n  } else if (k === 13) {\n    e.preventDefault();\n    if (FOCUS_COL === 0) pickCat(CAT_IDX);\n    else if (FILTERED[CH_IDX]) startChannel(FILTERED[CH_IDX], 0, \"\");\n  }\n});\n\n/* === TV -> PHONE LIVE TELEMETRY, MULTI-DEVICE TURBO REMOTE & PAIRING (v3.2) === */\nconst DEVICE_ID = (() => {\n  try {\n    let id = localStorage.getItem(\"akivra_dev_id\");\n    if (!id) {\n      id = (IS_TIZEN ? \"tv_\" : \"web_\") + Math.random().toString(36).slice(2, 7);\n      localStorage.setItem(\"akivra_dev_id\", id);\n    }\n    return id;\n  } catch(e) { return IS_TIZEN ? \"tv_main\" : \"web_main\"; }\n})();\nconst DEVICE_NAME = IS_TIZEN ? \"Samsung TV\" : \"Web Browser\";\nlet remotePollStarted = false;\nlet remoteBurstUntil = 0;\nlet lastStatePushTs = 0;\nlet pairPollTimer = null;\n\nlet lastPushedStateSig = \"\";\nfunction pushTvLiveState(force = false){\n  if (document.hidden && !force) return;\n  const now = Date.now();\n  if (!force && now - lastStatePushTs < 4000) return;\n  const curUrl = PLAYING_CH ? ((CUR_MIRRORS[CUR_MIRROR_IDX] && CUR_MIRRORS[CUR_MIRROR_IDX].url) || PLAYING_CH.url || \"\") : \"\";\n  const v = document.getElementById(\"htmlVideo\");\n  const asp = (typeof ASPECTS !== \"undefined\" && ASPECTS[aspectIdx]) ? ASPECTS[aspectIdx].name : \"Авто\";\n  const payload = {\n    deviceId: DEVICE_ID,\n    deviceName: DEVICE_NAME,\n    channel: PLAYING_CH ? PLAYING_CH.name : \"\",\n    group: PLAYING_CH ? (PLAYING_CH.group || \"\") : \"\",\n    mirrorIdx: PLAYING_CH ? (CUR_MIRROR_IDX + 1) : 0,\n    mirrorTotal: PLAYING_CH ? Math.max(1, CUR_MIRRORS.length) : 0,\n    host: curUrl ? hostOf(curUrl) : \"\",\n    isArchive: Boolean(PLAYING_CH && ARCHIVE_START_SEC > 0),\n    archiveTitle: PLAYING_CH ? (ARCHIVE_LABEL || \"\") : \"\",\n    muted: Boolean(v && v.muted),\n    aspect: asp,\n    sleepMins: typeof sleepMins !== \"undefined\" ? sleepMins : 0,\n    engine: IS_TIZEN ? \"Samsung AVPlay\" : \"Web HLS/TS\",\n    ts: now\n  };\n  const sig = payload.channel + \"|\" + payload.mirrorIdx + \"|\" + (payload.isArchive ? 1 : 0) + \"|\" + (payload.muted ? 1 : 0) + \"|\" + payload.aspect + \"|\" + payload.sleepMins;\n  if (!force && sig === lastPushedStateSig && (now - lastStatePushTs) < 280000) return;\n  lastStatePushTs = now;\n  lastPushedStateSig = sig;\n  fetch(API_BASE + \"/api/tv/state\", {\n    method: \"POST\",\n    headers: tvAuthHeaders({ \"Content-Type\": \"application/json\" }),\n    body: JSON.stringify(payload)\n  }).catch(()=>{});\n}\n\nasync function pollRemoteCmd(){\n  if (document.hidden) return;\n  try {\n    const r = await fetch(API_BASE + \"/api/tv/remote\");\n    if (!r.ok) return;\n    const cmd = await r.json();\n    if (cmd && cmd.ts && cmd.ts > lastRemoteTs) applyRemoteCommand(cmd);\n  } catch(e){}\n}\nfunction applyRemoteCommand(cmd){\n  try {\n    if (!cmd || !cmd.ts || cmd.ts <= lastRemoteTs) return;\n    if (cmd.targetDevice && cmd.targetDevice !== \"all\" && cmd.targetDevice !== DEVICE_ID) return;\n    lastRemoteTs = cmd.ts;\n    // Турбо-режим пульта: 30 секунд ускоренного опроса (раз в 1 сек) после любой команды\n    remoteBurstUntil = Date.now() + 30000;\n    const act = String(cmd.action || (cmd.channel ? \"play\" : \"\")).toLowerCase();\n    if (act === \"play\" && cmd.channel) {\n      const targetKey = canonKey(cmd.channel);\n      const found = DATA.channels.find(c => c.group !== \"🛡 Резерв\" && canonKey(c.name) === targetKey)\n        || DATA.channels.find(c => c.name.toLowerCase().includes(String(cmd.channel).toLowerCase()));\n      if (found) {\n        let startSec = Number(cmd.startSec || 0);\n        let lbl = String(cmd.archLabel || \"\");\n        if (!startSec && Number(cmd.offsetMin || 0) > 0) {\n          startSec = Math.floor(Date.now()/1000) - Number(cmd.offsetMin) * 60;\n          lbl = lbl || (\"Архив −\" + Number(cmd.offsetMin) + \"м\");\n        }\n        showToast(\"📱 С пульта: \" + found.name + (lbl ? \" (\" + lbl + \")\" : \"\"), \"ok\");\n        startChannel(found, startSec, lbl);\n      }\n    } else if (act === \"ch_up\") {\n      zapChannel(1);\n    } else if (act === \"ch_down\") {\n      zapChannel(-1);\n    } else if (act === \"prev_ch\") {\n      zapPrevChannel();\n    } else if (act === \"mirror_next\") {\n      if (PLAYING_CH && CUR_MIRRORS.length > 1) {\n        CUR_MIRROR_IDX = (CUR_MIRROR_IDX + 1) % CUR_MIRRORS.length;\n        showToast(\"⚡ Пульт: зеркало \" + (CUR_MIRROR_IDX + 1) + \"/\" + CUR_MIRRORS.length, \"ok\");\n        playCurrentMirror();\n        pushTvLiveState(true);\n      } else {\n        showToast(\"⚡ Других зеркал нет\", \"warn\");\n      }\n    } else if (act === \"archive_step\") {\n      if (!PLAYING_CH) return;\n      const dm = Number(cmd.deltaMin || 0);\n      if (dm === 0) {\n        showToast(\"🔴 Пульт: возврат в LIVE\", \"ok\");\n        startChannel(PLAYING_CH, 0, \"\");\n      } else {\n        shiftArchiveSec(dm * 60);\n      }\n      pushTvLiveState(true);\n    } else if (act === \"pause\") {\n      togglePause(true);\n      pushTvLiveState(true);\n    } else if (act === \"resume\") {\n      resumeFromStop();\n      pushTvLiveState(true);\n    } else if (act === \"mute\") {\n      toggleMute();\n      pushTvLiveState(true);\n    } else if (act === \"aspect\") {\n      cycleAspect();\n      pushTvLiveState(true);\n    } else if (act === \"sleep\") {\n      cycleSleep(typeof cmd.mins === \"number\" ? cmd.mins : undefined);\n      pushTvLiveState(true);\n    } else if (act === \"restart\") {\n      restartCurrentProgram();\n      pushTvLiveState(true);\n    } else if (act === \"subtitles\") {\n      cycleSubtitleTrack();\n    } else if (act === \"guide\") {\n      if (GUIDE_OPEN) closeGuideModal(); else openGuideModal();\n    } else if (act === \"reload\") {\n      showToast(\"🔄 Пульт: обновляю плейлист...\", \"ok\");\n      boot();\n    } else if (act === \"toast\" && cmd.text) {\n      showToast(\"💬 \" + String(cmd.text).slice(0, 120), \"ok\");\n    }\n  } catch(e){}\n}\n\nlet visibilityBound = false;\nfunction startAdaptiveRemoteLoop(){\n  if (remotePollStarted) return;\n  remotePollStarted = true;\n  remoteBurstUntil = Date.now() + 15000;\n  if (!visibilityBound) {\n    visibilityBound = true;\n    document.addEventListener(\"visibilitychange\", () => {\n      if (!document.hidden) {\n        remoteBurstUntil = Date.now() + 10000;\n        pushTvLiveState(true);\n      }\n    });\n  }\n  const tick = async () => {\n    await pollRemoteCmd();\n    const delay = document.hidden ? 15000 : (Date.now() < remoteBurstUntil ? 1000 : 5000);\n    setTimeout(tick, delay);\n  };\n  setTimeout(tick, 1200);\n  setInterval(()=>pushTvLiveState(false), 300000);\n  pushTvLiveState(true);\n}\n\nasync function openPairModal(){\n  const modal = document.getElementById(\"pairModal\");\n  const codeBox = document.getElementById(\"pairCodeBox\");\n  const stTxt = document.getElementById(\"pairStatusTxt\");\n  modal.style.display = \"flex\";\n  codeBox.textContent = \"....\";\n  stTxt.textContent = \"Запрашиваю одноразовый 6-значный код...\";\n  if (pairPollTimer) { clearInterval(pairPollTimer); pairPollTimer = null; }\n  try {\n    const r = await fetchWithTimeout(API_BASE + \"/api/tv/pair-start\", { method: \"POST\", headers: { \"Content-Type\": \"application/json\" }, body: JSON.stringify({ deviceId: DEVICE_ID }) });\n    const d = await r.json();\n    if (!d.ok || !d.code) throw new Error(\"fail\");\n    codeBox.textContent = d.code;\n    stTxt.textContent = \"Код действует 3 минуты. Жду подтверждения из Telegram...\";\n    pairPollTimer = setInterval(async () => {\n      try {\n        const pr = await fetch(API_BASE + \"/api/tv/pair-poll?code=\" + encodeURIComponent(d.code) + \"&deviceId=\" + encodeURIComponent(DEVICE_ID));\n        const pd = await pr.json();\n        if (pd.ok && pd.status === \"approved\" && pd.key) {\n          clearInterval(pairPollTimer);\n          pairPollTimer = null;\n          try { localStorage.setItem(\"akivra_priv_key\", pd.key); } catch(e){}\n          stTxt.textContent = \"✅ Привязано! Перезагружаю приватные каналы...\";\n          showToast(\"🔐 Приватные плейлисты привязаны!\", \"ok\");\n          setTimeout(()=>{ closePairModal(); boot(); }, 1000);\n        }\n      } catch(e){}\n    }, 2500);\n  } catch(e) {\n    codeBox.textContent = \"ERR\";\n    stTxt.textContent = \"Нет связи с сервером Cloudflare\";\n  }\n}\n\nfunction closePairModal(){\n  const modal = document.getElementById(\"pairModal\");\n  if (modal) modal.style.display = \"none\";\n  if (pairPollTimer) { clearInterval(pairPollTimer); pairPollTimer = null; }\n}\n\n\n/* === AKIVRA TV v6.7 CLEAN CATALOG — 9 SIMPLE CATEGORIES, SMART SORT & DUPLICATE MERGE === */\nconst CLEAN_CAT_ORDER = [\n  \"📺 Основные\",\n  \"🎬 Кино и сериалы\",\n  \"⚽ Спорт\",\n  \"🧸 Детские\",\n  \"🌍 Познавательные\",\n  \"🎭 Развлечения\",\n  \"📰 Новости\",\n  \"🎵 Музыка\",\n  \"🗺 Регионы и мир\",\n  \"🔞 18+\"\n];\n\nconst CORE_PRIORITY = [\n  \"первыйканал\", \"россия1\", \"матчтв\", \"матч\", \"нтв\", \"пятыйканал\", \"5канал\",\n  \"россияк\", \"россиякультура\", \"россия24\", \"карусель\", \"отр\", \"твц\", \"рентв\",\n  \"спас\", \"стс\", \"домашний\", \"тв3\", \"пятница\", \"звезда\", \"мир\", \"тнт\",\n  \"музтв\", \"че\", \"ю\", \"2x2\", \"2х2\", \"стславе\", \"стсlove\", \"солнце\", \"тнт4\",\n  \"суббота\", \"самара24\", \"губерния\", \"губерниясамара\", \"самарагис\", \"ктвлуч\"\n];\n\nconst TOP_BRANDS_BY_CAT = {\n  \"🎬 Кино и сериалы\": [\"кинопремьера\", \"кинохит\", \"киносемья\", \"киносвидание\", \"киномикс\", \"кинокомедия\", \"киносерия\", \"amedia\", \"viju\", \"домкино\", \"мосфильм\", \"русскийроман\", \"русскийбестселлер\", \"русскийдетектив\", \"нст\", \"cinema\", \"bcu\", \"киноужас\", \"мужскоекино\"],\n  \"⚽ Спорт\": [\"матчпремьер\", \"матчфутбол\", \"матчарена\", \"матчигра\", \"матчбоец\", \"матчстрана\", \"khl\", \"кхл\", \"eurosport\", \"евроспорт\", \"setanta\", \"ufc\", \"viasatsport\", \"вижуспорт\"],\n  \"🧸 Детские\": [\"карусель\", \"мульт\", \"солнце\", \"о\", \"мультиландия\", \"детскиймир\", \"вгостяхусказки\", \"стсkids\", \"cartoonnetwork\", \"nickelodeon\", \"disney\", \"tiJi\", \"мультимузыка\"],\n  \"🌍 Познавательные\": [\"discovery\", \"nationalgeographic\", \"animalplanet\", \"мояпланета\", \"наука\", \"история\", \"365дней\", \"viasat\", \"живаяпланета\", \"охотаирыбалка\", \"автоплюс\", \"дикий\", \"телепутешествия\", \"rtg\"],\n  \"🎭 Развлечения\": [\"тнт4\", \"2x2\", \"2х2\", \"квнтв\", \"сарафан\", \"анекдоттв\", \"суббота\", \"ю\", \"че\"],\n  \"📰 Новости\": [\"россия24\", \"москва24\", \"известия\", \"рбк\", \"мир24\", \"euronews\", \"360новости\"],\n  \"🎵 Музыка\": [\"музтв\", \"rutv\", \"тнтmusic\", \"bridge\", \"europaplus\", \"жара\", \"mtv\", \"1hdmusic\", \"музыкапервого\"]\n};\n\nfunction detectQualityTag(rawName){\n  const s = String(rawName || \"\");\n  if (/\\b(4k|uhd|2160p?)\\b/i.test(s)) return \"4K\";\n  if (/\\b(full\\s*hd|fhd|hd|1080p?)\\b/i.test(s)) return \"HD\";\n  return \"\";\n}\n\nfunction isForeignVariant(rawName){\n  return /(?:\\s|\\()(RO|TR|IL|PL|DE|BG|FR|ES|IT|UK|NL|CZ|SK|HU|GR|PT|AR|IN)(?:\\)|\\s|$)/i.test(String(rawName || \"\"));\n}\n\nfunction cleanDisplayName(rawName){\n  let s = String(rawName || \"\").trim();\n  s = s.replace(/\\[резерв\\]/gi, \" \");\n  s = s.replace(/[ⓈᴴᴰⒻ]+/g, \" \");\n  s = s.replace(/\\(\\s*(?:\\+0|\\-0|\\+\\d+|\\-\\d+|orig|original|hq|sd|hd|fhd|hevc|h265)\\s*\\)/gi, \" \");\n  s = s.replace(/\\b(?:full\\s*hd|fhd|uhd|4k|hd|sd|fd|hq|orig|original|50fps|60fps|hevc|h265|v2|v3|hdr)\\b/gi, \" \");\n  s = s.replace(/\\s+(?:50|60)(?=\\s|$)/g, \" \");\n  s = s.replace(/\\s{2,}/g, \" \").replace(/^[\\s\\-·:]+|[\\s\\-·:]+$/g, \"\");\n  return s || String(rawName || \"Канал\").trim();\n}\n\nfunction isRealAdultChannel(name, rawGroup){\n  const n = String(name || \"\").toLowerCase();\n  return /(18\\+|xxx|adult|erotic|extasy|brazzers|playboy|hustler|penthouse|dorcel|redlight|vivid|nuart|private|pinko|babestation|jasmin|visit-x|superone|barely\\s*legal|exxxotica|o-la-la|о-ля-ля|шалун|русская\\s*ночь|ночной\\s*клуб|эротик|клубничк|порно|секс|sex)/i.test(n);\n}\n\nfunction mapToCleanCategory(ch){\n  const rawG = String(ch.rawGroup || ch.group || \"\").trim();\n  const rawN = String(ch.rawName || ch.name || \"\").trim();\n  const gl = rawG.toLowerCase();\n  const nl = rawN.toLowerCase();\n  const ck = canonKey(rawN);\n\n  if (rawG === \"🛡 Резерв\") return \"🛡 Резерв\";\n  if (isRealAdultChannel(rawN, rawG)) return \"🔞 18+\";\n\n  // 1. Основные (федеральные + Самара)\n  if (/федерал|основн|самар/i.test(gl) || CORE_PRIORITY.indexOf(ck) >= 0 || /самара|губерния|ктв-луч/i.test(nl)) {\n    // Но Матч! Премьер / Футбол оставляем в Спорте, Карусель можно оставить в Основных\n    if (/матч!\\s*(премьер|футбол|арена|игра|боец|страна)/i.test(nl)) return \"⚽ Спорт\";\n    return \"📺 Основные\";\n  }\n  const hasTok = function(s, rx){ return rx.test(\" \" + s + \" \"); };\n  // 2. Спорт (включая киберспорт и спасённые из Веб-камер)\n  if (/спорт|киберспорт|футбол|хоккей|теннис|бойц|единоборств/i.test(gl) || hasTok(nl, /(^|[^a-zа-яё0-9])(спорт|sport|eurosport|khl|кхл|футбол|football|ufc|бокс|box|хоккей|setanta|матч!?)($|[^a-zа-яё0-9])/i)) {\n    return \"⚽ Спорт\";\n  }\n  // 3. Детские (включая мультфильмы и аниме)\n  if (/детск|мульт|аним/i.test(gl) || hasTok(nl, /(^|[^a-zа-яё0-9])(мульт[а-яё]*|cartoon|nickelodeon|disney|детск[а-яё]*|сказк[а-яё]*|tiji|gulli|anime|аниме|kids|baby|карусель|солнце)($|[^a-zа-яё0-9])/i)) {\n    return \"🧸 Детские\";\n  }\n  // 4. Кино и сериалы (включая кинозалы, марафоны, советское, VOD и 4K-кино)\n  if (/кино|сериал|фильм|vod|4k|uhd/i.test(gl) || hasTok(nl, /(^|[^a-zа-яё0-9])(кино[а-яё]*|cinema|film|фильм[а-яё]*|amedia|viju|hbo|hollywood|мосфильм|bcu|fox|sony|paramount|тв1000|tv1000|сериал[а-яё]*|боевик|комеди[а-яё]*|детектив|триллер|ужас[а-яё]*|фантастик[а-яё]*)($|[^a-zа-яё0-9])/i)) {\n    return \"🎬 Кино и сериалы\";\n  }\n  // 5. Новости\n  if (/новост|информ/i.test(gl) || hasTok(nl, /(^|[^a-zа-яё0-9])(новости|news|euronews|рбк|известия|дождь|россия\\s*24|москва\\s*24|мир\\s*24)($|[^a-zа-яё0-9])/i)) {\n    return \"📰 Новости\";\n  }\n  // 6. Музыка\n  if (/музык|радио|music/i.test(gl) || hasTok(nl, /(^|[^a-zа-яё0-9])(music|музык[а-яё]*|муз|mtv|bridge|ru\\.tv|жара|шансон|europa\\s*plus|хит|радио|radio)($|[^a-zа-яё0-9])/i)) {\n    return \"🎵 Музыка\";\n  }\n  // 7. Познавательные (природа, наука, история, хобби, путешествия, релакс)\n  if (/познавател|природ|наук|истор|хобби|авто|путешеств|релакс|документ/i.test(gl) || hasTok(nl, /(^|[^a-zа-яё0-9])(discovery|national\\s*geographic|nat\\s*geo|animal\\s*planet|планет[а-яё]*|наук[а-яё]*|истор[а-яё]*|viasat|охота|рыбалк[а-яё]*|авто|космос|nasa|природ[а-яё]*|365\\s*дней|relax)($|[^a-zа-яё0-9])/i)) {\n    return \"🌍 Познавательные\";\n  }\n  // 8. Развлечения (юмор, квн, тв-шоу)\n  if (/развлекат|юмор/i.test(gl) || hasTok(nl, /(^|[^a-zа-яё0-9])(юмор|квн|анекдот[а-яё]*|сарафан|2x2|2х2|квартал|камеди|comedy)($|[^a-zа-яё0-9])/i)) {\n    return \"🎭 Развлечения\";\n  }\n  // 9. Всё остальное (Региональные, СНГ, Религия, Веб-камеры, Другие) -> Регионы и мир\n  return \"🗺 Регионы и мир\";\n}\n\nfunction rankChannelInCat(ch){\n  const ck = canonKey(ch.rawName || ch.name);\n  const cat = ch.group;\n  let score = 0;\n  if (cat === \"📺 Основные\") {\n    const idx = CORE_PRIORITY.indexOf(ck);\n    if (idx >= 0) score += 10000 - idx * 100;\n  } else {\n    const brands = TOP_BRANDS_BY_CAT[cat] || [];\n    for (let i = 0; i < brands.length; i++) {\n      if (ck.indexOf(brands[i]) !== -1) { score += 5000 - i * 80; break; }\n    }\n  }\n  if (!isForeignVariant(ch.rawName || ch.name)) score += 1200;\n  if (ch.archive) score += 400;\n  if (ch.quality === \"4K\") score += 180;\n  else if (ch.quality === \"HD\") score += 120;\n  if (ch.logo) score += 40;\n  return score;\n}\n\nfunction normalizeCatalog(data){\n  if (!data || !Array.isArray(data.channels)) return data;\n  if (!data.reserveMap || typeof data.reserveMap !== \"object\") data.reserveMap = {};\n  const byKey = new Map();\n  const ordered = [];\n\n  for (let i = 0; i < data.channels.length; i++) {\n    const src = data.channels[i];\n    if (!src || !src.url || src.group === \"🛡 Резерв\") continue;\n    const rawName = src.rawName || src.name || \"Канал\";\n    const rawGroup = src.rawGroup || src.group || \"\";\n    const quality = src.quality || detectQualityTag(rawName);\n    const cleanName = cleanDisplayName(rawName);\n    const cleanGroup = mapToCleanCategory({ rawName: rawName, rawGroup: rawGroup, name: cleanName, group: rawGroup });\n    const ck = canonKey(cleanName) || canonKey(rawName);\n    const foreign = isForeignVariant(rawName);\n\n    // Дедупликация по каноническому имени (не склеиваем русскую версию с иностранной RO/TR/IL)\n    const mergeKey = cleanGroup + \"|\" + ck + (foreign ? \"|for\" : \"\");\n    const existing = byKey.get(mergeKey);\n    if (existing) {\n      // Переносим дубль в reserveMap как дополнительное зеркало для стабильности!\n      if (src.url !== existing.url) {\n        const pool = data.reserveMap[ck] || [];\n        if (!pool.some(m => m && m.url === src.url)) {\n          pool.push({ url: src.url, name: rawName, has_archive: Boolean(src.archive), vcodec: src.vcodec || \"\" });\n          data.reserveMap[ck] = pool;\n        }\n      }\n      // Если у дубля лучше качество или есть архив/лого — обогащаем основной канал\n      if (!existing.logo && src.logo) existing.logo = src.logo;\n      if (!existing.archive && src.archive) {\n        existing.archive = true;\n        if (src.catchupSource) existing.catchupSource = src.catchupSource;\n      }\n      if ((quality === \"4K\" && existing.quality !== \"4K\") || (quality === \"HD\" && !existing.quality)) {\n        existing.quality = quality;\n      }\n      continue;\n    }\n\n    const item = Object.assign({}, src, {\n      name: cleanName,\n      rawName: rawName,\n      group: cleanGroup,\n      rawGroup: rawGroup,\n      quality: quality\n    });\n    byKey.set(mergeKey, item);\n    ordered.push(item);\n  }\n\n  // Сортируем каналы: сначала по порядку категорий, внутри категории — лучшие и самые известные сверху\n  ordered.sort(function(a, b){\n    const ca = CLEAN_CAT_ORDER.indexOf(a.group);\n    const cb = CLEAN_CAT_ORDER.indexOf(b.group);\n    if (ca !== cb) return (ca < 0 ? 99 : ca) - (cb < 0 ? 99 : cb);\n    const ra = rankChannelInCat(a);\n    const rb = rankChannelInCat(b);\n    if (ra !== rb) return rb - ra;\n    return String(a.name || \"\").localeCompare(String(b.name || \"\"), \"ru\");\n  });\n\n  const catCounts = new Map();\n  for (let j = 0; j < ordered.length; j++) {\n    const g = ordered[j].group;\n    catCounts.set(g, (catCounts.get(g) || 0) + 1);\n  }\n  const cleanCats = [];\n  for (let k = 0; k < CLEAN_CAT_ORDER.length; k++) {\n    const cname = CLEAN_CAT_ORDER[k];\n    const cnt = catCounts.get(cname) || 0;\n    if (cnt > 0) cleanCats.push([cname, cnt]);\n  }\n  data.channels = ordered;\n  data.categories = cleanCats;\n  return data;\n}\n\n/* === DIRECT GITHUB FALLBACK PARSER === */\nfunction parseM3uClient(txt){\n  const lines = String(txt || \"\").split(/\\r?\\n/);\n  const channels = [];\n  const catMap = new Map();\n  let i = 0;\n  while (i < lines.length) {\n    const ln = (lines[i] || \"\").trim();\n    if (ln.toUpperCase().startsWith(\"#EXTINF\")) {\n      let u = \"\";\n      i++;\n      while (i < lines.length) {\n        const cur = (lines[i] || \"\").trim();\n        if (!cur) { i++; continue; }\n        if (cur.startsWith(\"#\")) { if (cur.toUpperCase().startsWith(\"#EXTINF\")) { i--; break; } i++; continue; }\n        u = cur; break;\n      }\n      if (u && /^https?:\\/\\//i.test(u)) {\n        const attr = (k)=>{ const m = ln.match(new RegExp(k + '=\"([^\"]*)\"', \"i\")); return m ? m[1].trim() : \"\"; };\n        const comma = ln.lastIndexOf(\",\");\n        const name = comma >= 0 ? ln.slice(comma + 1).trim() : \"Канал\";\n        const group = attr(\"group-title\") || \"Другие\";\n        const logo = attr(\"tvg-logo\");\n        const cs = attr(\"catchup-source\");\n        const rec = attr(\"tvg-rec\") || attr(\"catchup-days\");\n        const arch = Boolean(cs || /catchup=/i.test(ln) || (rec && rec !== \"0\") || u.toLowerCase().includes(\"ngenix.net\"));\n        channels.push({ name, group, url: u, logo, archive: arch, catchupSource: cs });\n        catMap.set(group, (catMap.get(group) || 0) + 1);\n      }\n    }\n    i++;\n  }\n  return { channels, categories: [...catMap.entries()] };\n}\n\nasync function fetchDirectGithubBootstrap(){\n  if (window.__AKIVRA_SET_SPLASH) window.__AKIVRA_SET_SPLASH(\"2/3: Прямая загрузка плейлиста с GitHub...\");\n  const m3uR = await fetchWithTimeout(GH_RAW + \"tv_all_ottplay.m3u\", {}, 12000);\n  if (!m3uR || !m3uR.ok) throw new Error(\"GitHub M3U HTTP \" + (m3uR ? m3uR.status : 0));\n  const epgR = await fetchWithTimeout(GH_RAW + \"epg_now.json\", {}, 6000).catch(()=>null);\n  const parsed = parseM3uClient(await m3uR.text());\n  let epgPrograms = {};\n  if (epgR && epgR.ok) {\n    try { const ej = await epgR.json(); epgPrograms = ej.programs || {}; } catch(e){}\n  }\n  return { channels: parsed.channels, categories: parsed.categories, epgNow: {}, epgPrograms, reserveMap: {}, homeProxy: \"\" };\n}\n\nconst BOOT_CACHE_KEY = \"akivra_boot_cache_v2\";\nfunction saveBootCache(d){\n  try {\n    if (!d || !Array.isArray(d.channels) || !d.channels.length) return;\n    const slim = {\n      ts: Date.now(),\n      channels: d.channels.slice(0, 700),\n      categories: d.categories || [],\n      reserveMap: d.reserveMap || {},\n      uiPrefs: d.uiPrefs || null\n    };\n    localStorage.setItem(BOOT_CACHE_KEY, JSON.stringify(slim));\n  } catch(e){}\n}\nfunction loadBootCache(){\n  try {\n    const raw = localStorage.getItem(BOOT_CACHE_KEY);\n    if (!raw) return null;\n    const obj = JSON.parse(raw);\n    if (!obj || !Array.isArray(obj.channels) || !obj.channels.length) return null;\n    if (Date.now() - (obj.ts || 0) > 24 * 3600 * 1000) return null;\n    return obj;\n  } catch(e){ return null; }\n}\nasync function fetchLocalLanBootstrap(){\n  let lan = \"\";\n  try { lan = (localStorage.getItem(\"akivra_lan_proxy\") || \"\").replace(/\\/+$/, \"\"); } catch(e){}\n  if (!lan) throw new Error(\"no_lan\");\n  if (window.__AKIVRA_SET_SPLASH) window.__AKIVRA_SET_SPLASH(\"2/3: Локальный кэш мини-ПК (LAN)...\");\n  const r = await fetchWithTimeout(lan + \"/local/bootstrap\", {}, 2200);\n  if (!r || !r.ok) throw new Error(\"LAN HTTP \" + (r ? r.status : 0));\n  const d = await r.json();\n  if (!d || !d.ok || !d.m3u) throw new Error(\"LAN empty\");\n  const parsed = parseM3uClient(d.m3u);\n  const epgProgs = (d.epg && d.epg.programs) ? d.epg.programs : {};\n  return {\n    channels: parsed.channels,\n    categories: parsed.categories,\n    epgNow: {},\n    epgPrograms: epgProgs,\n    reserveMap: d.reserves || {},\n    homeProxy: \"\",\n    homeProxyLan: d.lanUrl || lan\n  };\n}\nfunction mergeReserveMaps(baseMap, extraMap){\n  var out = {};\n  var sources = [baseMap || {}, extraMap || {}];\n  for (var si = 0; si < sources.length; si++) {\n    var src = sources[si];\n    var keys = Object.keys(src);\n    for (var ki = 0; ki < keys.length; ki++) {\n      var k = keys[ki];\n      var arr = src[k];\n      if (!Array.isArray(arr) || !arr.length) continue;\n      if (!out[k]) out[k] = [];\n      for (var j = 0; j < arr.length; j++) {\n        var item = arr[j];\n        var u = typeof item === \"string\" ? item : (item && item.url ? item.url : \"\");\n        if (!u) continue;\n        var dup = false;\n        for (var e = 0; e < out[k].length; e++) {\n          var eu = typeof out[k][e] === \"string\" ? out[k][e] : (out[k][e] && out[k][e].url ? out[k][e].url : \"\");\n          if (eu === u) { dup = true; break; }\n        }\n        if (!dup && out[k].length < 10) out[k].push(item);\n      }\n    }\n  }\n  return out;\n}\nasync function fetchLiveBootstrap(){\n  let loadedVia = \"Cloudflare\";\n  let fresh = null;\n  if (window.__AKIVRA_SET_SPLASH) window.__AKIVRA_SET_SPLASH(\"1/3: Подключение к серверу Akivra...\");\n  try {\n    const pKey = getTvAuthKey();\n    if (pKey) { try { localStorage.setItem(\"akivra_priv_key\", pKey); } catch(e){} }\n    const r = await fetchWithTimeout(API_BASE + \"/api/tv/bootstrap\" + (pKey ? (\"?k=\" + encodeURIComponent(pKey)) : \"\"), { headers: tvAuthHeaders() }, 3500);\n    if (!r.ok) throw new Error(\"HTTP \" + r.status);\n    fresh = await r.json();\n    if (fresh && fresh.homeProxyLan) {\n      try { localStorage.setItem(\"akivra_lan_proxy\", String(fresh.homeProxyLan)); } catch(e){}\n    }\n  } catch(e) {\n    try {\n      loadedVia = \"Самара LAN\";\n      fresh = await fetchLocalLanBootstrap();\n    } catch(eLan) {\n      loadedVia = \"GitHub Direct\";\n      fresh = await fetchDirectGithubBootstrap();\n    }\n  }\n  fresh.channels = Array.isArray(fresh.channels) ? fresh.channels : [];\n  fresh.categories = Array.isArray(fresh.categories) ? fresh.categories : Object.entries(fresh.categories || {});\n  fresh.epgNow = fresh.epgNow || {};\n  fresh.epgPrograms = fresh.epgPrograms || {};\n  fresh.reserveMap = fresh.reserveMap || {};\n  normalizeCatalog(fresh);\n  saveBootCache(fresh);\n  return { fresh, loadedVia };\n}\nfunction cleanDuplicateOtaDom(){\n  try {\n    document.documentElement.classList.add(\"akivra-booted\");\n    [\"splash\",\"browser\",\"videoStage\",\"osd\",\"bufBadge\",\"toastBar\",\"remoteBar\"].forEach(function(id){\n      var list = document.querySelectorAll(\"#\" + id);\n      if (list && list.length > 1) {\n        for (var i = 1; i < list.length; i++) {\n          try { list[i].parentNode.removeChild(list[i]); } catch(e){}\n        }\n      }\n    });\n    var splashes = document.querySelectorAll(\"#splash\");\n    for (var s = 0; s < splashes.length; s++) {\n      splashes[s].classList.add(\"hide\");\n      splashes[s].style.display = \"none\";\n    }\n  } catch(e){}\n}\nasync function boot(){\n  if (window.__AKIVRA_ABORT_BOOT) return;\n  window.__AKIVRA_BOOT_STARTED = true;\n  if (window.__AKIVRA_SET_SPLASH) window.__AKIVRA_SET_SPLASH(\"Инициализация Akivra TV v\" + (window.AKIVRA_LOCAL_VER || \"7.2.0\") + \"...\");\n  registerTizenKeys();\n  applyProfileUi();\n  applyUiScale();\n  applyOledMode();\n  document.getElementById(\"engineBadge\").textContent = IS_TIZEN ? \"Samsung AVPlay\" : \"Web HLS/TS\";\n  let loadedVia = \"Cloudflare\";\n  const cached = loadBootCache();\n  if (cached) {\n    DATA = normalizeCatalog({ channels: cached.channels, categories: cached.categories, epgNow: {}, epgPrograms: {}, reserveMap: cached.reserveMap || {}, uiPrefs: cached.uiPrefs || null });\n    loadedVia = \"Мгновенный кэш\";\n    applyFilter();\n    renderCategories();\n    renderRecents();\n    renderChannels();\n    cleanDuplicateOtaDom(); setTimeout(cleanDuplicateOtaDom, 300); setTimeout(cleanDuplicateOtaDom, 1200); setTimeout(cleanDuplicateOtaDom, 3000);\n    showToast(\"⚡ Akivra TV v\" + (window.AKIVRA_LOCAL_VER || \"7.2.0\") + \" (мгновенный старт): \" + FILTERED.length + \" каналов\", \"ok\");\n    fetchLiveBootstrap().then(({ fresh, loadedVia: bgVia }) => {\n      var prevRes = DATA && DATA.reserveMap ? DATA.reserveMap : {};\n      fresh.reserveMap = mergeReserveMaps(fresh.reserveMap || {}, prevRes);\n      DATA = fresh;\n      applyFilter();\n      renderCategories();\n      renderRecents();\n      renderChannels();\n      if (PLAYING_CH) updateOsd();\n      if (bgVia === \"Cloudflare\") startAdaptiveRemoteLoop();\n    }).catch(()=>{});\n  } else {\n    try {\n      const res = await fetchLiveBootstrap();\n      DATA = res.fresh;\n      loadedVia = res.loadedVia;\n    } catch(e2) {\n      document.getElementById(\"splashMsg\").textContent = \"Ошибка сети (\" + (e2 && e2.message ? e2.message : String(e2)) + \"). Повтор через 5 сек...\";\n      setTimeout(boot, 5000);\n      return;\n    }\n    applyFilter();\n    renderCategories();\n    renderRecents();\n    renderChannels();\n    cleanDuplicateOtaDom(); setTimeout(cleanDuplicateOtaDom, 300); setTimeout(cleanDuplicateOtaDom, 1200); setTimeout(cleanDuplicateOtaDom, 3000);\n    showToast(\"📺 Akivra TV v\" + (window.AKIVRA_LOCAL_VER || \"7.2.0\") + \" (\" + loadedVia + \"): \" + FILTERED.length + \" каналов\", \"ok\");\n  }\n  try { if (!localStorage.getItem(\"akivra_welcome_v6_seen\")) openWelcomeModal(); } catch(e){}\n  if (loadedVia === \"Cloudflare\") startAdaptiveRemoteLoop();\n  resolveBestProxyBase().then(() => connectLocalSseRemote()).catch(()=>{});\n  try {\n    const qCh = new URLSearchParams(location.search).get(\"ch\")\n      || (location.hash.startsWith(\"#ch=\") ? decodeURIComponent(location.hash.slice(4)) : \"\");\n    const targetName = qCh || localStorage.getItem(\"akivra_last_ch\") || \"\";\n    if (targetName && !PLAYING_CH) {\n      const tk = canonKey(targetName);\n      const found = DATA.channels.find(c => c.group !== \"🛡 Резерв\" && canonKey(c.name) === tk)\n        || DATA.channels.find(c => c.name.toLowerCase().includes(targetName.toLowerCase()));\n      if (found) startChannel(found, 0, \"\");\n    }\n  } catch(e){}\n\n  // Фоновая подгрузка и умное слияние резервных серверов (с передачей ключа ТВ для приватных зеркал)\n  (async()=>{\n    try {\n      const pKey = getTvAuthKey();\n      const useCf = (loadedVia === \"Cloudflare\" || loadedVia === \"Мгновенный кэш\");\n      const rUrl = useCf\n        ? (API_BASE + \"/api/tv/reserves\" + (pKey ? (\"?k=\" + encodeURIComponent(pKey)) : \"\"))\n        : (GH_RAW + \"reserve_pool.json\");\n      const rr = await fetch(rUrl, useCf ? { headers: tvAuthHeaders() } : {});\n      if (rr && rr.ok) {\n        const rawRp = await rr.json();\n        DATA.reserveMap = mergeReserveMaps(DATA.reserveMap || {}, rawRp || {});\n        renderChannels();\n      }\n    } catch(e){}\n  })();\n}\nboot();\n\n  /* Export UI callbacks to window without polluting global const/let lexical scope */\n  window.askAiExplain = askAiExplain;\n  window.autoFailover = autoFailover;\n  window.clearSearch = clearSearch;\n  window.clickChannel = clickChannel;\n  window.closeDvrModal = closeDvrModal;\n  window.closeGuideModal = closeGuideModal;\n  window.closePairModal = closePairModal;\n  window.closePinModal = closePinModal;\n  window.closeSubModal = closeSubModal;\n  window.closeWelcomeModal = closeWelcomeModal;\n  window.confirmSub = confirmSub;\n  window.cycleAspect = cycleAspect;\n  window.cycleAudioTrack = cycleAudioTrack;\n  window.cycleSleep = cycleSleep;\n  window.cycleSubtitleTrack = cycleSubtitleTrack;\n  window.deleteDvrById = deleteDvrById;\n  window.jumpToFavs = jumpToFavs;\n  window.onSearchInput = onSearchInput;\n  window.onSearchKeyDown = onSearchKeyDown;\n  window.onStageClick = onStageClick;\n  window.openAiPicksMenu = openAiPicksMenu;\n  window.openArchiveMenu = openArchiveMenu;\n  window.openGuideModal = openGuideModal;\n  window.openMirrorsMenu = openMirrorsMenu;\n  window.pickCat = pickCat;\n  window.playByName = playByName;\n  window.playDvrUrl = playDvrUrl;\n  window.renderCategories = renderCategories;\n  window.renderChannels = renderChannels;\n  window.restartCurrentProgram = restartCurrentProgram;\n  window.resumeFromStop = resumeFromStop;\n  window.seekVodSec = seekVodSec;\n  window.selectGuideRow = selectGuideRow;\n  window.setBrowserOpen = setBrowserOpen;\n  window.shiftArchiveSec = shiftArchiveSec;\n  window.showOsd = showOsd;\n  window.stopDvrById = stopDvrById;\n  window.toggleAudioFixMode = toggleAudioFixMode;\n  window.toggleBrowserFullscreen = toggleBrowserFullscreen;\n  window.toggleDiagHud = toggleDiagHud;\n  window.toggleDvrRecord = toggleDvrRecord;\n  window.toggleMute = toggleMute;\n  window.togglePause = togglePause;\n  window.togglePipMode = togglePipMode;\n  window.zapChannel = zapChannel;\n  window.zapPrevChannel = zapPrevChannel;\n  window.__akivraHasPlaying = function(){ return Boolean(PLAYING_CH); };\n  window.__AKIVRA_APP_VER = \"7.2.0\";\n  window.__AKIVRA_BOOT_OK = true;\n})();\n</script>\n</body>\n</html>\n";
const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const EPG_HEADER = '#EXTM3U url-tvg="http://epg.one/epg2.xml.gz" tvg-shift=0';

const CAT_ICONS = {
  "Федеральные": "🏛",
  "Самара": "📍",
  "Кино и сериалы": "🎬",
  "Кинозалы и марафоны": "🍿",
  "Спорт": "⚽",
  "Новости": "📰",
  "Познавательные": "🌍",
  "Познавательные и природа": "🌍",
  "Развлекательные": "🎭",
  "Детские и мультфильмы": "🧸",
  "4K / UHD": "✨",
  "Музыка": "🎵",
  "Региональные РФ": "🗺",
  "Другие русские": "📺",
  "18+": "🔞",
};

function catIcon(name) {
  return CAT_ICONS[name] || "📺";
}

function isAdminChat(env, chatId) {
  return String(chatId || "").trim() === String(env.TG_CHAT_ID || "").trim();
}

function makeKeyboard(env, chatId, origin) {
  const appBtn = origin ? { text: "📱 Akivra App", web_app: { url: `${origin}/app` } } : { text: "📂 Категории" };
  if (isAdminChat(env, chatId)) {
    return {
      keyboard: [
        [appBtn, { text: "📊 Статус" }],
        [{ text: "📂 Категории" }, { text: "⭐ Избранное" }],
        [{ text: "⚡ Управление" }, { text: "🔀 PR / ИИ" }],
        [{ text: "📦 Собрать .m3u" }, { text: "🚨 Диагностика" }],
        [{ text: "🔗 Ссылка ТВ" }, { text: "✈️ TG-каналы" }],
      ],
      resize_keyboard: true,
      is_persistent: true,
    };
  }
  return {
    keyboard: [
      [appBtn, { text: "🔗 Ссылка ТВ" }],
      [{ text: "📂 Категории" }, { text: "⭐ Избранное" }],
      [{ text: "📦 Собрать .m3u" }, { text: "📊 Статус" }],
      [{ text: "📖 Инструкция" }, { text: "📩 Сообщить о проблеме" }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

function escHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function uint8ToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function progressBar(part, total, width = 10) {
  if (!total) return "░".repeat(width) + " 0%";
  const pct = Math.round((part / total) * 100);
  const filled = Math.min(width, Math.max(0, Math.round((part / total) * width)));
  return "▓".repeat(filled) + "░".repeat(width - filled) + ` ${pct}%`;
}

function runBadge(r) {
  if (r.status === "in_progress" || r.status === "queued") return "🟡";
  if (r.conclusion === "success") return "🟢";
  if (r.conclusion === "cancelled") return "⚪";
  return "🔴";
}

function normSearch(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function tgCall(env, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json().catch(() => ({}));
}

async function tgSend(env, chatId, text, origin = "", extra = {}) {
  return tgCall(env, "sendMessage", {
    chat_id: chatId,
    text: String(text || "").slice(0, 4000),
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: makeKeyboard(env, chatId, origin),
    ...extra,
  });
}

async function tgSendDocument(env, chatId, filename, contentText, caption = "") {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  if (caption) {
    form.append("caption", caption.slice(0, 1000));
    form.append("parse_mode", "HTML");
  }
  form.append("document", new Blob([contentText], { type: "audio/x-mpegurl" }), filename);
  const res = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendDocument`, { method: "POST", body: form });
  return res.json().catch(() => ({}));
}

async function tgEdit(env, chatId, messageId, text, replyMarkup = undefined) {
  return tgCall(env, "editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text: String(text || "").slice(0, 4000),
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

async function tgAnswerCb(env, cbId, text = "", alert = false) {
  return tgCall(env, "answerCallbackQuery", {
    callback_query_id: cbId,
    text: String(text || "").slice(0, 190),
    show_alert: alert,
  });
}

async function tgTyping(env, chatId) {
  await tgCall(env, "sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
}

async function tgDownloadFileBytes(env, fileId) {
  const info = await tgCall(env, "getFile", { file_id: fileId });
  const fp = info?.result?.file_path;
  if (!fp) return null;
  const res = await fetch(`https://api.telegram.org/file/bot${env.TG_BOT_TOKEN}/${fp}`);
  if (!res.ok) return null;
  return new Uint8Array(await res.arrayBuffer());
}

async function ghApi(env, path, options = {}) {
  const repo = env.GH_REPO || DEFAULT_REPO;
  const url = path.startsWith("http") ? path : `https://api.github.com/repos/${repo}${path}`;
  return fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${env.GH_PAT}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "Akivra-IPTV-Bot/4.0",
      ...(options.headers || {}),
    },
  });
}

const RAW_MEM_CACHE = new Map();
const EPG_JSON_CACHE = { ts: 0, data: null };
const LAST_STATE_WRITE = new Map();
let LAST_PAIR_START_TS = 0;
const PAIR_POLL_FAILS = [];
function checkPairPollLimit() {
  const now = Date.now();
  while (PAIR_POLL_FAILS.length && now - PAIR_POLL_FAILS[0] > 60000) PAIR_POLL_FAILS.shift();
  return PAIR_POLL_FAILS.length < 15;
}

function invalidateRawCache(filename = "") {
  if (!filename) {
    RAW_MEM_CACHE.clear();
    EPG_JSON_CACHE.ts = 0;
    EPG_JSON_CACHE.data = null;
    return;
  }
  RAW_MEM_CACHE.delete(filename);
  if (filename === "epg_now.json") {
    EPG_JSON_CACHE.ts = 0;
    EPG_JSON_CACHE.data = null;
  }
}

async function fetchRawFile(env, filename, forceFresh = false) {
  const now = Date.now();
  const ttlSec = filename === "epg_now.json" ? 600 : 180;
  const ttlMs = ttlSec * 1000;
  if (!forceFresh && RAW_MEM_CACHE.has(filename)) {
    const hit = RAW_MEM_CACHE.get(filename);
    if (hit && now - hit.ts < ttlMs) return hit.text;
  }
  const repo = env.GH_REPO || DEFAULT_REPO;
  const cacheUrl = `https://akivra-edge-cache.internal/${repo}/${encodeURIComponent(filename)}`;
  const edgeCache = (typeof caches !== "undefined" && caches.default) ? caches.default : null;
  if (!forceFresh && edgeCache) {
    try {
      const cachedRes = await edgeCache.match(cacheUrl);
      if (cachedRes && cachedRes.ok) {
        const txt = await cachedRes.text();
        if (txt && txt.length < 6000000) {
          RAW_MEM_CACHE.set(filename, { ts: now, text: txt });
          return txt;
        }
      }
    } catch {}
  }
  const res = await fetch(`https://raw.githubusercontent.com/${repo}/main/${filename}?t=${now}`);
  if (!res.ok) return "";
  const text = await res.text();
  if (text && text.length < 6000000) {
    RAW_MEM_CACHE.set(filename, { ts: now, text });
    if (edgeCache) {
      try {
        await edgeCache.put(
          cacheUrl,
          new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": `public, max-age=${ttlSec}` } })
        );
      } catch {}
    }
  }
  return text;
}

function parsePlaylistFull(m3uText) {
  const channels = [];
  const cats = {};
  const lines = m3uText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i].trim();
    if (!ln.startsWith("#EXTINF")) continue;
    const extra = [];
    let url = "";
    let j = i + 1;
    while (j < lines.length) {
      const cur = lines[j].trim();
      if (!cur) {
        j++;
        continue;
      }
      if (cur.startsWith("#")) {
        if (cur.startsWith("#EXTINF")) break;
        extra.push(cur);
        j++;
        continue;
      }
      url = cur;
      break;
    }
    if (!url) continue;
    const comma = ln.lastIndexOf(",");
    const name = comma !== -1 ? ln.slice(comma + 1).trim() : "Unknown";
    const gm = ln.match(/group-title="([^"]+)"/i);
    const group = gm ? gm[1] : "Без группы";
    const hasArchive = /catchup|tvg-rec=/i.test(ln);
    cats[group] = (cats[group] || 0) + 1;
    channels.push({ idx: channels.length, name, group, hasArchive, extinf: ln, extra, url });
    i = j;
  }
  const archCount = channels.filter((c) => c.hasArchive).length;
  return { total: channels.length, archCount, liveCount: channels.length - archCount, cats, channels };
}

// ============================================================
// KV: АНАЛИТИКА, АНТИСПАМ, ИЗБРАННОЕ И БЕСКОНЕЧНАЯ ПАМЯТЬ
// ============================================================
async function trackUserAndRateLimit(env, msg) {
  const chatId = String(msg.chat?.id || "");
  if (!env.BOT_MEMORY || !chatId) return { allowed: true };
  try {
    const now = Date.now();
    // Антиспам для гостей (1.5 сек между запросами)
    if (!isAdminChat(env, chatId)) {
      const last = Number((await env.BOT_MEMORY.get(`rl:${chatId}`)) || "0");
      if (now - last < 1500) return { allowed: false };
      await env.BOT_MEMORY.put(`rl:${chatId}`, String(now), { expirationTtl: 60 });
    }
    const raw = await env.BOT_MEMORY.get("stats:users");
    const users = raw ? JSON.parse(raw) : {};
    const prev = users[chatId] || { count: 0 };
    users[chatId] = {
      name: msg.from?.first_name || "",
      username: msg.from?.username || "",
      count: (prev.count || 0) + 1,
      last_seen: new Date(now).toISOString(),
    };
    await env.BOT_MEMORY.put("stats:users", JSON.stringify(users));
  } catch {}
  return { allowed: true };
}



function normEpgKey(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\b(full\s*hd|fhd|uhd|4k|hd|sd|hq|orig|original|50fps|60fps|hevc)\b/gi, " ")
    .replace(/[^a-zа-я0-9]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchEpgNowMap(env) {
  const raw = await fetchRawFile(env, "epg_now.json");
  if (!raw) return {};
  try {
    const data = JSON.parse(raw);
    const progs = data.programs || {};
    const nowSec = Math.floor(Date.now() / 1000);
    const out = {};
    for (const [k, arr] of Object.entries(progs)) {
      if (!Array.isArray(arr)) continue;
      for (let idx = 0; idx < arr.length; idx++) {
        const item = arr[idx];
        if (item[0] <= nowSec && nowSec < item[1]) {
          const leftMin = Math.max(1, Math.round((item[1] - nowSec) / 60));
          const pct = Math.min(100, Math.max(0, Math.round(((nowSec - item[0]) / Math.max(1, item[1] - item[0])) * 100)));
          let nextTitle = "", nextTime = "";
          const nxt = arr[idx + 1];
          if (nxt && nxt[2]) {
            nextTitle = nxt[2];
            nextTime = new Date((nxt[0] + 4 * 3600) * 1000).toISOString().slice(11, 16);
          }
          out[k] = { title: item[2], left: leftMin, pct, ...(nextTitle ? { next: nextTitle, nextAt: nextTime } : {}) };
          break;
        }
      }
    }
    return out;
  } catch { return {}; }
}

async function toolWhatsOnTv(env, query) {
  const [allTxt, epgMap] = await Promise.all([fetchRawFile(env, "tv_all_ottplay.m3u"), fetchEpgNowMap(env)]);
  const st = parsePlaylistFull(allTxt);
  const qNorm = normSearch(query || "");
  const qToks = qNorm ? qNorm.split(" ") : [];
  const results = [];
  for (const c of st.channels) {
    const epg = epgMap[normEpgKey(c.name)];
    if (qToks.length) {
      const hay = normSearch(`${c.name} ${c.group} ${epg ? epg.title + " " + (epg.next || "") : ""}`);
      if (!qToks.every((t) => hay.includes(t))) continue;
    }
    if (epg) {
      const nxtStr = epg.next ? ` | Далее (${epg.nextAt}): ${epg.next}` : "";
      results.push(`${c.hasArchive ? "⏪" : "📡"} ${c.name}: «${epg.title}» (ещё ${epg.left} мин)${nxtStr}`);
      if (results.length >= 20) break;
    }
  }
  return {
    query: query || "все каналы",
    epg_loaded: Object.keys(epgMap).length > 0,
    now_playing: results,
  };
}

async function getWatchlist(env, chatId) {
  if (!env.BOT_MEMORY) return [];
  try {
    const raw = await env.BOT_MEMORY.get(`watch:${chatId}`);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

async function addWatchItem(env, chatId, query) {
  if (!env.BOT_MEMORY) return { ok: false, error: "KV BOT_MEMORY не подключён" };
  const q = String(query || "").trim();
  if (q.length < 2) return { ok: false, error: "Слишком короткое название" };
  const list = await getWatchlist(env, chatId);
  if (!list.some((x) => normSearch(x) === normSearch(q))) {
    list.push(q);
    await env.BOT_MEMORY.put(`watch:${chatId}`, JSON.stringify(list.slice(0, 30)));
  }
  const idxRaw = await env.BOT_MEMORY.get("watch:_users");
  const users = new Set(idxRaw ? JSON.parse(idxRaw) : []);
  users.add(String(chatId));
  await env.BOT_MEMORY.put("watch:_users", JSON.stringify([...users]));
  return { ok: true, list };
}

async function removeWatchItem(env, chatId, query) {
  if (!env.BOT_MEMORY) return [];
  const list = (await getWatchlist(env, chatId)).filter((x) => normSearch(x) !== normSearch(query));
  await env.BOT_MEMORY.put(`watch:${chatId}`, JSON.stringify(list));
  return list;
}

async function toolBanChannel(env, channelName) {
  const clean = String(channelName || "").trim();
  if (!clean) return { ok: false, error: "Укажите название канала" };
  const getRes = await ghApi(env, "/contents/.blocked_channels.txt");
  let sha = undefined, current = "";
  if (getRes.ok) {
    const data = await getRes.json();
    sha = data.sha;
    current = atob((data.content || "").replace(/\n/g, ""));
  }
  const lines = current.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.some((l) => normSearch(l) === normSearch(clean))) {
    const updated = (current.trimEnd() ? current.trimEnd() + "\n" : "") + clean + "\n";
    const b64 = btoa(unescape(encodeURIComponent(updated)));
    const putRes = await ghApi(env, "/contents/.blocked_channels.txt", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: `Telegram Bot: ban channel ${clean}`, content: b64, ...(sha ? { sha } : {}) }),
    });
    if (!putRes.ok) return { ok: false, error: `HTTP ${putRes.status}` };
  }
  return { ok: true, message: `Канал «${clean}» внесён в вечный бан-лист (.blocked_channels.txt) и будет удалён при ближайшем прогоне!` };
}

const AI_REC_CACHE = new Map();
const AI_EXPLAIN_CACHE = new Map();
let AI_RL_TIMESTAMPS = [];

function checkAiRateLimit(maxPerMin = 15) {
  const now = Date.now();
  AI_RL_TIMESTAMPS = AI_RL_TIMESTAMPS.filter((t) => now - t < 60000);
  if (AI_RL_TIMESTAMPS.length >= maxPerMin) return false;
  AI_RL_TIMESTAMPS.push(now);
  return true;
}

function selectSmartAiCandidates(liveCandidates, query, topChannels, maxTotal = 95) {
  const qLow = String(query || "").toLowerCase();
  const topSet = new Set((topChannels || []).map((n) => jsCanonKey(n)));
  const genreHints = [
    [/боевик|комед|триллер|драм|фантаст|ужас|фильм|кино|сериал|мелодрам/, /кино|фильм|сериал/i],
    [/футбол|хоккей|теннис|бокс|ufc|mma|матч|спорт|баскет|формул/, /спорт|матч/i],
    [/мульт|детск|сказк|аним/, /детск|мульт/i],
    [/новост|политик|эконом|событ/, /новост|федерал/i],
    [/музык|клип|концерт|песн/, /музык/i],
    [/природ|истор|наук|документ|космос|животн|путешеств/, /познават|документ|наук/i],
  ];
  const scored = liveCandidates.map((x) => {
    let sc = 0;
    const hay = `${x.channel} ${x.group} ${x.program}`.toLowerCase();
    if (topSet.has(jsCanonKey(x.channel))) sc += 4;
    if (qLow) {
      for (const tok of qLow.split(/\s+/).filter((t) => t.length >= 3)) {
        if (hay.includes(tok)) sc += 8;
      }
      for (const [qRe, gRe] of genreHints) {
        if (qRe.test(qLow) && gRe.test(x.group || "")) sc += 5;
      }
    }
    return { item: x, sc };
  });
  if (qLow) {
    scored.sort((a, b) => b.sc - a.sc);
    return scored.slice(0, maxTotal).map((s) => s.item);
  }
  // Без текстового запроса: сначала любимые, затем равномерный round-robin по ВСЕМ категориям!
  const out = [];
  const used = new Set();
  for (const s of scored) {
    if (s.sc > 0 && out.length < 25) {
      out.push(s.item);
      used.add(s.item.channel);
    }
  }
  const byGroup = new Map();
  for (const x of liveCandidates) {
    if (used.has(x.channel)) continue;
    const g = x.group || "Другие";
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(x);
  }
  let round = 0;
  while (out.length < maxTotal) {
    let added = false;
    for (const arr of byGroup.values()) {
      if (round < arr.length) {
        out.push(arr[round]);
        added = true;
        if (out.length >= maxTotal) break;
      }
    }
    if (!added) break;
    round++;
  }
  return out;
}

async function getAiTvRecommendations(env, { topChannels = [], query = "" } = {}) {
  const cleanQ = String(query || "").trim().slice(0, 140);
  const cleanTop = (Array.isArray(topChannels) ? topChannels : []).slice(0, 8).map((s) => String(s).slice(0, 40));
  const cacheKey = `${cleanQ.toLowerCase()}|${cleanTop.join(",")}`;
  const ttlMs = cleanQ ? 300000 : 600000;
  const hit = AI_REC_CACHE.get(cacheKey);
  if (hit && Date.now() - hit.ts < ttlMs) return hit.data;

  const [allTxt, epgMap] = await Promise.all([
    fetchRawFile(env, "tv_all_ottplay.m3u"),
    fetchEpgNowMap(env),
  ]);
  const st = parsePlaylistFull(allTxt);
  const liveCandidates = [];
  const validByCanon = new Map();
  for (const c of st.channels) {
    if (c.group === "🛡 Резерв") continue;
    const ck = jsCanonKey(c.name);
    if (!validByCanon.has(ck)) validByCanon.set(ck, c);
    const progRaw = epgMap[normEpgKey(c.name)];
    const prog = typeof progRaw === "string" ? progRaw : (progRaw && (progRaw.title || progRaw.t) ? String(progRaw.title || progRaw.t) : "");
    if (prog) liveCandidates.push({ channel: c.name, group: c.group, program: prog, hasArchive: c.hasArchive });
  }

  const buildFallback = () => {
    const qLow = cleanQ.toLowerCase();
    let list = liveCandidates;
    if (qLow) {
      const matched = liveCandidates.filter((x) => `${x.channel} ${x.group} ${x.program}`.toLowerCase().includes(qLow));
      if (matched.length) list = matched;
    } else if (cleanTop.length) {
      const topSet = new Set(cleanTop.map((n) => jsCanonKey(n)));
      list = [...liveCandidates].sort((a, b) => (topSet.has(jsCanonKey(b.channel)) ? 1 : 0) - (topSet.has(jsCanonKey(a.channel)) ? 1 : 0));
    }
    return {
      ok: true,
      fallback: true,
      picks: list.slice(0, 5).map((x) => ({ channel: x.channel, program: x.program, reason: x.group || "Сейчас в эфире" })),
    };
  };

  if (!env.LLM_API_KEY || !liveCandidates.length || !checkAiRateLimit(15)) return buildFallback();

  try {
    const smartPool = selectSmartAiCandidates(liveCandidates, cleanQ, cleanTop, 95);
    const sample = smartPool.map((x) => `${x.channel} [${x.group}]: ${x.program}`).join("\n");
    const userMsg = cleanQ
      ? `Запрос пользователя: "${cleanQ}".\nЛюбимые каналы: ${cleanTop.join(", ") || "не указаны"}.\nВыбери 5 лучших вариантов из текущего эфира:\n${sample}`
      : `Любимые каналы пользователя: ${cleanTop.join(", ") || "не указаны"}.\nВыбери 5 самых интересных фильмов, матчей или передач из текущего эфира прямо сейчас:\n${sample}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7500);
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
      method: "POST",
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${env.LLM_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: env.LLM_MODEL || DEFAULT_MODEL,
        temperature: 0.3,
        max_tokens: 450,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: 'Ты куратор ТВ-эфира Akivra TV. Выбирай ТОЛЬКО реальные каналы из переданного списка. Отвечай строго JSON: {"picks":[{"channel":"точное название канала","program":"передача","reason":"почему интересно (до 7 слов)"}]} — ровно 5 элементов, на русском.',
          },
          { role: "user", content: userMsg },
        ],
      }),
    });
    clearTimeout(timer);
    if (!res.ok) return buildFallback();
    const dj = await res.json();
    const rawContent = dj?.choices?.[0]?.message?.content || "";
    const parsed = JSON.parse(rawContent);
    const picks = [];
    const seen = new Set();
    for (const p of Array.isArray(parsed.picks) ? parsed.picks : []) {
      const ck = jsCanonKey(p.channel || "");
      const real = validByCanon.get(ck);
      if (real && !seen.has(ck)) {
        seen.add(ck);
        picks.push({
          channel: real.name,
          program: String(p.program || epgMap[normEpgKey(real.name)] || "").slice(0, 90),
          reason: String(p.reason || real.group || "Рекомендация ИИ").slice(0, 75),
        });
      }
    }
    if (!picks.length) return buildFallback();
    const out = { ok: true, fallback: false, picks: picks.slice(0, 5) };
    if (AI_REC_CACHE.size > 40) AI_REC_CACHE.clear();
    AI_REC_CACHE.set(cacheKey, { ts: Date.now(), data: out });
    return out;
  } catch {
    return buildFallback();
  }
}

async function getAiProgramExplain(env, channel, program) {
  const ch = String(channel || "").trim().slice(0, 60);
  const prog = String(program || "").trim().slice(0, 120);
  if (!prog) return { ok: false, error: "Нет названия передачи" };
  const ck = `${ch.toLowerCase()}|${prog.toLowerCase()}`;
  const hit = AI_EXPLAIN_CACHE.get(ck);
  if (hit && Date.now() - hit.ts < 6 * 3600 * 1000) return hit.data;
  if (!env.LLM_API_KEY) return { ok: false, error: "Ключ ИИ не настроен" };
  if (!checkAiRateLimit(15)) return { ok: false, error: "Слишком много запросов к ИИ — подождите минуту" };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
      method: "POST",
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${env.LLM_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: env.LLM_MODEL || DEFAULT_MODEL,
        temperature: 0.3,
        max_tokens: 140,
        messages: [
          { role: "system", content: "Кратко (1–2 предложения, до 200 символов, без спойлеров и разметки) объясни на русском, о чём фильм или телепередача и стоит ли её смотреть." },
          { role: "user", content: `Канал: ${ch}. Передача/фильм: ${prog}` },
        ],
      }),
    });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const dj = await res.json();
    const summary = String(dj?.choices?.[0]?.message?.content || "").trim().slice(0, 260);
    if (!summary) return { ok: false, error: "Пустой ответ" };
    const out = { ok: true, summary };
    if (AI_EXPLAIN_CACHE.size > 100) AI_EXPLAIN_CACHE.clear();
    AI_EXPLAIN_CACHE.set(ck, { ts: Date.now(), data: out });
    return out;
  } catch {
    return { ok: false, error: "Таймаут ИИ" };
  }
}

async function getUiPrefs(env) {
  const def = { hiddenCats: [], pinnedCats: [], lockedCats: [], pinCode: "" };
  if (!env.BOT_MEMORY) return def;
  try {
    const raw = await env.BOT_MEMORY.get("tv:ui_prefs");
    if (!raw) return def;
    const p = JSON.parse(raw);
    return {
      hiddenCats: Array.isArray(p.hiddenCats) ? p.hiddenCats.slice(0, 60) : [],
      pinnedCats: Array.isArray(p.pinnedCats) ? p.pinnedCats.slice(0, 30) : [],
      lockedCats: Array.isArray(p.lockedCats) ? p.lockedCats.slice(0, 30) : [],
      pinCode: /^[0-9]{4}$/.test(String(p.pinCode || "")) ? String(p.pinCode) : "",
    };
  } catch { return def; }
}

async function saveUiPrefs(env, p) {
  if (!env.BOT_MEMORY) return;
  const clean = {
    hiddenCats: Array.isArray(p.hiddenCats) ? [...new Set(p.hiddenCats.map(String))].slice(0, 60) : [],
    pinnedCats: Array.isArray(p.pinnedCats) ? [...new Set(p.pinnedCats.map(String))].slice(0, 30) : [],
    lockedCats: Array.isArray(p.lockedCats) ? [...new Set(p.lockedCats.map(String))].slice(0, 30) : [],
    pinCode: /^[0-9]{4}$/.test(String(p.pinCode || "")) ? String(p.pinCode) : "",
  };
  await env.BOT_MEMORY.put("tv:ui_prefs", JSON.stringify(clean));
  return clean;
}

async function buildFullKvBackup(env, chatId) {
  const [favs, watch, privs, rems, uiPrefs, vip, homeUrl, autoSched] = await Promise.all([
    getFavorites(env, String(chatId)),
    getWatchlist(env, String(chatId)),
    getPrivatePlaylists(env),
    getEpgReminders(env),
    getUiPrefs(env),
    getVipStore(env),
    env.BOT_MEMORY ? env.BOT_MEMORY.get("home:proxy_url") : Promise.resolve(""),
    getAutoSchedState(env),
  ]);
  return {
    schema: "akivra_kv_backup_v1",
    exportedAt: samaraNowStr(),
    favorites: favs,
    watchlist: watch,
    privatePlaylists: privs,
    reminders: rems,
    uiPrefs,
    vipStore: vip,
    homeProxyUrl: homeUrl || "",
    autoSchedEnabled: Boolean(autoSched && autoSched.enabled),
  };
}

async function restoreFullKvBackup(env, chatId, data) {
  if (!env.BOT_MEMORY || !data || data.schema !== "akivra_kv_backup_v1") {
    return { ok: false, error: "Неверный формат файла бэкапа (нужен akivra_kv_backup_v1)" };
  }
  const restored = [];
  if (Array.isArray(data.favorites)) {
    await env.BOT_MEMORY.put(`fav:${chatId}`, JSON.stringify(data.favorites.slice(0, 200)));
    restored.push(`Избранное (${data.favorites.length})`);
  }
  if (Array.isArray(data.watchlist)) {
    await env.BOT_MEMORY.put(`watch:${chatId}`, JSON.stringify(data.watchlist.slice(0, 50)));
    restored.push(`Охотник (${data.watchlist.length})`);
  }
  if (Array.isArray(data.privatePlaylists)) {
    await savePrivatePlaylists(env, data.privatePlaylists);
    restored.push(`Приват (${data.privatePlaylists.length})`);
  }
  if (Array.isArray(data.reminders)) {
    await saveEpgReminders(env, data.reminders);
    restored.push(`Напоминания (${data.reminders.length})`);
  }
  if (data.uiPrefs && typeof data.uiPrefs === "object") {
    await saveUiPrefs(env, data.uiPrefs);
    restored.push("Категории/PIN");
  }
  if (data.vipStore && typeof data.vipStore === "object") {
    await saveVipStore(env, data.vipStore);
    restored.push("VIP");
  }
  if (typeof data.homeProxyUrl === "string" && data.homeProxyUrl) {
    await env.BOT_MEMORY.put("home:proxy_url", data.homeProxyUrl);
    restored.push("Домашний туннель");
  }
  return { ok: true, restored };
}

async function getEpgReminders(env) {
  if (!env.BOT_MEMORY) return [];
  try {
    const raw = await env.BOT_MEMORY.get("tv:reminders");
    const arr = raw ? JSON.parse(raw) : [];
    const nowSec = Math.floor(Date.now() / 1000);
    return (Array.isArray(arr) ? arr : [])
      .filter((r) => r && r.startSec && r.startSec > nowSec - 600)
      .sort((a, b) => a.startSec - b.startSec);
  } catch { return []; }
}

async function saveEpgReminders(env, list) {
  if (!env.BOT_MEMORY) return;
  await env.BOT_MEMORY.put("tv:reminders", JSON.stringify((list || []).slice(0, 30)));
}

async function runReminderDispatcher(env) {
  if (!env.BOT_MEMORY || !env.TG_CHAT_ID) return;
  try {
    const list = await getEpgReminders(env);
    if (!list.length) return;
    const nowSec = Math.floor(Date.now() / 1000);
    const remaining = [];
    let changed = false;
    for (const rem of list) {
      const diff = rem.startSec - nowSec;
      if (diff <= 960 && diff >= -300) {
        changed = true;
        const minsLeft = Math.max(0, Math.round(diff / 60));
        const samaraMs = (rem.startSec + 4 * 3600) * 1000;
        const d = new Date(samaraMs);
        const hhmm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
        let autoNote = "";
        if (rem.autoSwitch) {
          await env.BOT_MEMORY.put("tv:remote_cmd", JSON.stringify({
            action: "play",
            targetDevice: rem.targetDevice || "all",
            channel: rem.channel,
            ts: Date.now(),
          }));
          autoNote = "\n📺 <i>Авто-переключение уже отправлено на ТВ!</i>";
        }
        const cbCh = String(rem.channel || "").slice(0, 48);
        const txt = `🔔 <b>Скоро в эфире</b> (${minsLeft > 0 ? `через ~${minsLeft} мин` : "уже начинается"}, ${hhmm} Самара)\n\n`
          + `📺 <b>${escHtml(rem.channel)}</b>\n`
          + `🎬 ${escHtml(rem.title)}${autoNote}`;
        await tgSend(env, String(rem.chatId || env.TG_CHAT_ID), txt, "", {
          reply_markup: { inline_keyboard: [[{ text: "📺 Включить на ТВ", callback_data: `rem_play:${cbCh}` }]] },
        });
      } else if (diff > 960) {
        remaining.push(rem);
      } else {
        changed = true;
      }
    }
    if (changed) await saveEpgReminders(env, remaining);
  } catch {}
}


async function runEveningDigest(env, forceChatId = "") {
  if (!env.BOT_MEMORY) return { ok: false, reason: "no_kv" };
  const adminChat = forceChatId || String(env.ADMIN_CHAT_ID || "").trim();
  if (!adminChat) return { ok: false, reason: "no_admin" };
  const samaraNow = new Date(Date.now() + 4 * 3600 * 1000);
  const samaraHour = samaraNow.getUTCHours();
  const samaraMin = samaraNow.getUTCMinutes();
  const dayKey = samaraNow.toISOString().slice(0, 10);

  if (!forceChatId) {
    const enabledRaw = await env.BOT_MEMORY.get("digest:enabled");
    if (enabledRaw === "0") return { ok: false, reason: "disabled" };
    // Запускаем ровно 1 раз в день в окне 18:15..18:59 по Самаре (UTC+4)
    if (samaraHour !== 18 || samaraMin < 15) return { ok: false, reason: "not_window" };
    const lastDay = await env.BOT_MEMORY.get("digest:last_day");
    if (lastDay === dayKey) return { ok: false, reason: "already_sent" };
    await env.BOT_MEMORY.put("digest:last_day", dayKey, { expirationTtl: 172800 });
  }

  const epgRaw = await fetchRawFile(env, "epg_now.json", false).catch(() => "");
  if (!epgRaw) return { ok: false, reason: "no_epg" };
  let programs = {};
  try { programs = JSON.parse(epgRaw).programs || {}; } catch { return { ok: false, reason: "bad_epg" }; }

  const nowSec = Math.floor(Date.now() / 1000);
  const winStart = nowSec + 15 * 60;
  const winEnd = nowSec + 5 * 3600;
  const candidates = [];
  for (const [chName, list] of Object.entries(programs)) {
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      if (p && p.s >= winStart && p.s <= winEnd && p.t && p.t.length > 3) {
        candidates.push({ channel: chName, title: p.t, s: p.s });
        break;
      }
    }
    if (candidates.length >= 90) break;
  }
  if (!candidates.length) return { ok: false, reason: "empty_candidates" };

  let picks = candidates.slice(0, 4).map((c) => ({ ...c, why: "В вечернем эфире" }));
  if (env.LLM_API_KEY && checkAiRateLimit(15)) {
    try {
      const sample = candidates.slice(0, 75).map((c, i) => {
        const d = new Date((c.s + 4 * 3600) * 1000);
        const hm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
        return `${i}|${hm}|${c.channel}|${c.title}`;
      }).join("\n");
      const resp = await fetch("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.LLM_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: env.LLM_MODEL || DEFAULT_MODEL,
          temperature: 0.3,
          messages: [
            { role: "system", content: 'Выбери 4 самых интересных фильма, спортивных матча или шоу на вечер из списка. Верни ТОЛЬКО JSON-массив: [{"idx": 0, "why": "кратко 4-7 слов почему стоит посмотреть"}].' },
            { role: "user", content: sample }
          ]
        })
      });
      if (resp.ok) {
        const dj = await resp.json();
        const rawTxt = String(dj.choices?.[0]?.message?.content || "").replace(/```json|```/g, "").trim();
        const arr = JSON.parse(rawTxt);
        if (Array.isArray(arr) && arr.length) {
          const mapped = arr
            .map((x) => {
              const c = candidates[Number(x.idx)];
              return c ? { ...c, why: String(x.why || "Интересно вечером").slice(0, 70) } : null;
            })
            .filter(Boolean)
            .slice(0, 4);
          if (mapped.length) picks = mapped;
        }
      }
    } catch {}
  }

  const lines = ["🌆 <b>Вечерний ИИ-дайджест Akivra TV (Самара UTC+4)</b>", ""];
  const kb = [];
  for (const p of picks) {
    const d = new Date((p.s + 4 * 3600) * 1000);
    const hm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
    lines.push(`• <b>${hm}</b> — <b>${escHtml(p.channel)}</b>: ${escHtml(p.title)}`);
    lines.push(`  <i>${escHtml(p.why)}</i>`);
    kb.push([
      { text: `⏰ ${hm} ${p.channel.slice(0, 18)}`, callback_data: `dig_rem:${p.channel.slice(0, 32)}|${p.s}` },
      { text: "📺 Включить", callback_data: `rem_play:${p.channel.slice(0, 48)}` }
    ]);
  }
  await tgCall(env, "sendMessage", {
    chat_id: adminChat,
    text: lines.join("\n"),
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: kb }
  });
  return { ok: true, count: picks.length };
}

async function runAutoHealWatchdog(env) {
  if (!env.BOT_MEMORY || !env.GH_PAT) return;
  try {
    const raw = await env.BOT_MEMORY.get("tv:reported_dead");
    const deadList = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(deadList) || deadList.length < 2) return;
    // Группируем жалобы по каноническому имени канала — лечим только при >= 2 жалобах
    const counts = new Map();
    const displayNames = new Map();
    for (const item of deadList) {
      const ch = String(item?.ch || "").trim();
      if (!ch) continue;
      const k = jsCanonKey(ch);
      if (!k) continue;
      counts.set(k, (counts.get(k) || 0) + 1);
      if (!displayNames.has(k)) displayNames.set(k, ch);
    }
    const candidates = [...counts.entries()]
      .filter(([, cnt]) => cnt >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
    if (!candidates.length) return;

    const healedKeys = new Set();
    const reportLines = [];
    for (const [k, cnt] of candidates) {
      const chName = displayNames.get(k);
      const res = await toolInstantSwapChannel(env, chName);
      if (res && res.ok) {
        healedKeys.add(k);
        reportLines.push(`• <b>${escHtml(chName)}</b> (${cnt} жалоб) → <code>${escHtml(res.newHost || "резерв")}</code>`);
        await appendTelemetryLog(env, `🩺 Авто-лечение Cron: ${chName} → ${res.newHost || "резерв"}`);
      }
    }
    if (healedKeys.size > 0) {
      const nextDead = deadList.filter((item) => !healedKeys.has(jsCanonKey(String(item?.ch || ""))));
      await env.BOT_MEMORY.put("tv:reported_dead", JSON.stringify(nextDead));
      if (env.TG_CHAT_ID) {
        await tgSend(
          env,
          String(env.TG_CHAT_ID),
          `🩺 <b>Авто-лечение Watchdog</b>\n\nЗаменены проблемные серверы по жалобам с ТВ:\n${reportLines.join("\n")}`,
          ""
        );
      }
    }
  } catch {}
}

async function runScheduledWatchdog(env) {
  try {
    const [allTxt, runsRes] = await Promise.all([
      fetchRawFile(env, "tv_all_ottplay.m3u"),
      ghApi(env, "/actions/runs?per_page=8"),
    ]);
    const st = parsePlaylistFull(allTxt);

    // 1. Сохраняем точку истории (последние 14 дней) для графика в Аналитике
    if (env.BOT_MEMORY && st.total > 0) {
      const day = new Date(Date.now() + 4 * 3600 * 1000).toISOString().slice(0, 10);
      const hRaw = await env.BOT_MEMORY.get("stats:history");
      const hist = hRaw ? JSON.parse(hRaw) : [];
      const filtered = hist.filter((x) => x.d !== day);
      filtered.push({ d: day, t: st.total, a: st.archCount });
      await env.BOT_MEMORY.put("stats:history", JSON.stringify(filtered.slice(-14)));
      // Считаем новинки за 24ч
      const curNames = st.channels.map((c) => c.name);
      const prevRaw = await env.BOT_MEMORY.get("stats:prev_names");
      if (prevRaw) {
        const prevObj = JSON.parse(prevRaw);
        const prevSet = new Set((prevObj.names || []).map(normSearch));
        const newly = st.channels.filter((c) => !prevSet.has(normSearch(c.name))).slice(0, 30).map((c) => ({ n: c.name, g: c.group, a: c.hasArchive }));
        if (newly.length) await env.BOT_MEMORY.put("stats:new_24h", JSON.stringify(newly));
        if (Date.now() - (prevObj.ts || 0) > 20 * 3600 * 1000) {
          await env.BOT_MEMORY.put("stats:prev_names", JSON.stringify({ ts: Date.now(), names: curNames }));
        }
      } else {
        await env.BOT_MEMORY.put("stats:prev_names", JSON.stringify({ ts: Date.now(), names: curNames }));
      }
    }

    // 2. Охотник за каналами (Watchlist): проверяем для всех пользователей
    if (env.BOT_MEMORY) {
      const uRaw = await env.BOT_MEMORY.get("watch:_users");
      const uids = uRaw ? JSON.parse(uRaw) : [];
      for (const uid of uids) {
        const wlist = await getWatchlist(env, uid);
        if (!wlist.length) continue;
        const stillWaiting = [];
        for (const q of wlist) {
          const toks = normSearch(q).split(" ").filter(Boolean);
          const hit = st.channels.find((c) => toks.every((t) => normSearch(c.name).includes(t)));
          if (hit) {
            await tgCall(env, "sendMessage", {
              chat_id: uid,
              parse_mode: "HTML",
              text: `🎉 <b>Появился канал из вашего списка ожидания!</b>\n\n${hit.hasArchive ? "⏪" : "📡"} <b>${escHtml(hit.name)}</b> [${escHtml(hit.group)}]\nОбновите плейлист в OTT-Play FOSS!`,
            });
          } else {
            stillWaiting.push(q);
          }
        }
        if (stillWaiting.length !== wlist.length) {
          await env.BOT_MEMORY.put(`watch:${uid}`, JSON.stringify(stillWaiting));
        }
      }
    }

    // 3. Тихий Сторож 24/7: пишет админу ТОЛЬКО при реальной проблеме (без спама)
    if (runsRes.ok && env.TG_CHAT_ID) {
      const rj = await runsRes.json();
      const runs = rj.workflow_runs || [];
      const alerts = [];
      const latest = runs[0];
      if (latest) {
        const ageH = Math.round((Date.now() - new Date(latest.created_at).getTime()) / 3600000);
        if (ageH > 26) alerts.push(`⚠️ Система не обновлялась уже <b>${ageH} ч.</b> (проверьте домашний ПК).`);
      }
      const latestFail = runs.find((r) => r.conclusion === "failure");
      if (latestFail) {
        const failAgeH = Math.round((Date.now() - new Date(latestFail.created_at).getTime()) / 3600000);
        if (failAgeH <= 7) alerts.push(`🔴 Упал воркфлоу <b>${escHtml(latestFail.name)}</b> (<a href="${escHtml(latestFail.html_url)}">лог</a>).`);
      }
      if (st.total > 0 && st.archCount < 50) alerts.push(`⚠️ Резко просело число архивных каналов: <b>${st.archCount}</b>.`);
      if (alerts.length) {
        const alertKey = alerts.join("|");
        const prevAlert = env.BOT_MEMORY ? await env.BOT_MEMORY.get("watchdog:last") : "";
        if (alertKey !== prevAlert) {
          if (env.BOT_MEMORY) await env.BOT_MEMORY.put("watchdog:last", alertKey, { expirationTtl: 43200 });
          await tgCall(env, "sendMessage", {
            chat_id: String(env.TG_CHAT_ID),
            parse_mode: "HTML",
            disable_web_page_preview: true,
            text: `🚨 <b>Сторож Akivra-IPTV — обнаружена проблема:</b>\n\n${alerts.join("\n")}`,
          });
        }
      }
    }
  } catch {}
}

async function getFavorites(env, chatId) {
  if (!env.BOT_MEMORY) return [];
  try {
    const raw = await env.BOT_MEMORY.get(`fav:${chatId}`);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

async function toggleFavorite(env, chatId, channelName) {
  if (!env.BOT_MEMORY) return { added: false, list: [] };
  const list = await getFavorites(env, chatId);
  const key = normSearch(channelName);
  const idx = list.findIndex((x) => normSearch(x) === key);
  let added = false;
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.push(channelName);
    added = true;
  }
  const trimmed = list.slice(0, 100);
  await env.BOT_MEMORY.put(`fav:${chatId}`, JSON.stringify(trimmed));
  if (isAdminChat(env, chatId)) {
    syncFavoritesToTvGithub(env, trimmed, false).catch(() => {});
  }
  return { added, list: trimmed };
}

async function loadMemory(env, chatId) {
  if (!env.BOT_MEMORY) return { summary: "", recent: [], kvEnabled: false };
  try {
    const raw = await env.BOT_MEMORY.get(`mem:${chatId}`);
    if (!raw) return { summary: "", recent: [], kvEnabled: true };
    const parsed = JSON.parse(raw);
    return {
      summary: String(parsed.summary || ""),
      recent: Array.isArray(parsed.recent) ? parsed.recent : [],
      kvEnabled: true,
    };
  } catch {
    return { summary: "", recent: [], kvEnabled: true };
  }
}

async function saveMemory(env, chatId, mem) {
  if (!env.BOT_MEMORY) return;
  try {
    if (mem.recent.length > 16 && env.LLM_API_KEY) {
      const toArchive = mem.recent.slice(0, 8);
      const keepRecent = mem.recent.slice(8);
      const archiveText = toArchive.map((m) => `${m.role === "user" ? "Пользователь" : "Бот"}: ${m.content}`).join("\n");
      const model = env.LLM_MODEL || DEFAULT_MODEL;
      const resp = await fetch("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.LLM_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 600,
          messages: [
            {
              role: "system",
              content:
                "Обнови краткую долгосрочную память о пользователе и его диалоге с ботом Akivra-IPTV. " +
                "Сохрани важные факты, любимые каналы, предпочтения и решения. Пиши на русском, максимум 1200 символов.",
            },
            {
              role: "user",
              content: `ТЕКУЩАЯ ПАМЯТЬ:\n${mem.summary || "(пусто)"}\n\nНОВЫЕ СООБЩЕНИЯ:\n${archiveText}`,
            },
          ],
        }),
      });
      if (resp.ok) {
        const dj = await resp.json();
        const newSum = (dj.choices?.[0]?.message?.content || "").trim();
        if (newSum) {
          mem.summary = newSum.slice(0, 1800);
          mem.recent = keepRecent;
        }
      }
    }
    if (mem.recent.length > 20) mem.recent = mem.recent.slice(-16);
    await env.BOT_MEMORY.put(`mem:${chatId}`, JSON.stringify({ summary: mem.summary, recent: mem.recent }));
  } catch {}
}

// ============================================================
// МУЛЬТИМОДАЛЬНЫЙ GEMINI (ГОЛОС + ФОТО С ЭКРАНА ТВ)
// ============================================================
async function callGeminiMultimodal(env, promptText, mimeType, base64Data) {
  if (!env.LLM_API_KEY) return "";
  const model = env.LLM_MODEL || DEFAULT_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(env.LLM_API_KEY)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: promptText },
            { inline_data: { mime_type: mimeType, data: base64Data } },
          ],
        },
      ],
    }),
  });
  if (!res.ok) return "";
  const data = await res.json().catch(() => ({}));
  return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
}

// ============================================================
// ИНСТРУМЕНТЫ (PING, ПОИСК, M3U, РЕМОНТ, СТАТУС, PR, ЗДОРОВЬЕ)
// ============================================================
async function toolPingChannel(env, channelName) {
  const allTxt = await fetchRawFile(env, "tv_all_ottplay.m3u");
  const st = parsePlaylistFull(allTxt);
  const qNorm = normSearch(channelName);
  const qTokens = qNorm ? qNorm.split(" ") : [];
  const found = st.channels.find((c) => {
    const h = normSearch(c.name);
    return h === qNorm || (qTokens.length && qTokens.every((t) => h.includes(t)));
  });
  if (!found) return { ok: false, error: `Канал «${channelName}» не найден в tv_all_ottplay.m3u` };

  const t0 = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const r = await fetch(found.url, {
      method: "GET",
      headers: { "User-Agent": "Mozilla/5.0 (SmartHub; SMART-TV; U; Linux/SmartTV)" },
      signal: controller.signal,
    });
    clearTimeout(timer);
    const ms = Date.now() - t0;
    const alive = r.status >= 200 && r.status < 400;
    return { ok: true, alive, status: r.status, latency_ms: ms, channel: found.name, group: found.group, has_archive: found.hasArchive };
  } catch (e) {
    return { ok: true, alive: false, status: 0, latency_ms: Date.now() - t0, channel: found.name, group: found.group, error: "таймаут/недоступен" };
  }
}

async function toolGetStatus(env, includeAdmin = true) {
  const reqs = [fetchRawFile(env, "tv_all_ottplay.m3u")];
  if (includeAdmin) {
    reqs.push(fetchRawFile(env, "links.txt"), fetchRawFile(env, "tg_channels.txt"), ghApi(env, "/actions/runs?per_page=8"));
  }
  const [allTxt, linksTxt = "", tgTxt = "", runsRes = null] = await Promise.all(reqs);
  const st = parsePlaylistFull(allTxt);
  const linksCnt = linksTxt ? linksTxt.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#")).length : 0;
  const tgCnt = tgTxt ? tgTxt.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#")).length : 0;
  let runsInfo = [];
  if (runsRes && runsRes.ok) {
    const rj = await runsRes.json();
    runsInfo = (rj.workflow_runs || []).slice(0, 6).map((r) => ({
      name: r.name,
      status: r.status,
      conclusion: r.conclusion,
      created_at: r.created_at,
      html_url: r.html_url,
    }));
  }
  return {
    total_tv_channels: st.total,
    archive_channels: st.archCount,
    live_channels: st.liveCount,
    categories_count: Object.keys(st.cats).length,
    top_categories: Object.entries(st.cats).sort((a, b) => b[1] - a[1]),
    links_count: linksCnt,
    tg_channels_count: tgCnt,
    recent_runs: runsInfo,
  };
}

async function toolSearchChannels(env, query, archiveOnly = false, checkReserve = true) {
  const allTxt = await fetchRawFile(env, "tv_all_ottplay.m3u");
  const st = parsePlaylistFull(allTxt);
  const qNorm = normSearch(query);
  const qTokens = qNorm ? qNorm.split(" ") : [];
  const qCompact = qNorm.replace(/\s+/g, "");

  const matches = st.channels.filter((c) => {
    if (archiveOnly && !c.hasArchive) return false;
    if (!qTokens.length) return true;
    const hay = normSearch(`${c.name} ${c.group}`);
    const hayCompact = hay.replace(/\s+/g, "");
    if (hay.includes(qNorm) || (qCompact.length >= 3 && hayCompact.includes(qCompact))) return true;
    return qTokens.every((tk) => hay.includes(tk));
  });

  let inReserve = [];
  if (checkReserve && matches.length === 0 && qTokens.length > 0) {
    try {
      const rpTxt = await fetchRawFile(env, "reserve_pool.json");
      if (rpTxt) {
        const rp = JSON.parse(rpTxt);
        for (const [k, mirrors] of Object.entries(rp)) {
          if (!Array.isArray(mirrors) || !mirrors.length) continue;
          const sampleName = mirrors[0]?.name || k;
          if (qTokens.every((tk) => normSearch(sampleName).includes(tk))) {
            inReserve.push(`${sampleName} (${mirrors.length} зерк.)`);
            if (inReserve.length >= 10) break;
          }
        }
      }
    } catch {}
  }

  let related = [];
  if (matches.length === 0 && qTokens.length > 1) {
    related = st.channels
      .filter((c) => {
        if (archiveOnly && !c.hasArchive) return false;
        const hay = normSearch(`${c.name} ${c.group}`);
        return qTokens.some((tk) => tk.length >= 3 && hay.includes(tk));
      })
      .slice(0, 15)
      .map((c) => `${c.hasArchive ? "⏪" : "📡"} ${c.name} [${c.group}]`);
  }

  return {
    query,
    archive_only: archiveOnly,
    found_total: matches.length,
    matched_objects: matches.slice(0, 6),
    sample: matches.slice(0, 25).map((c) => `${c.hasArchive ? "⏪" : "📡"} ${c.name} [${c.group}]`),
    ...(inReserve.length ? { found_in_reserve_pool: inReserve } : {}),
    ...(related.length ? { similar_channels: related } : {}),
  };
}

async function toolSendCustomPlaylist(env, chatId, categoriesFilter = [], archiveOnly = false, filename = "custom_akivra.m3u") {
  const allTxt = await fetchRawFile(env, "tv_all_ottplay.m3u");
  const st = parsePlaylistFull(allTxt);
  const filtersNorm = (categoriesFilter || []).map(normSearch).filter(Boolean);
  const picked = st.channels.filter((c) => {
    if (archiveOnly && !c.hasArchive) return false;
    if (!filtersNorm.length) return true;
    const gNorm = normSearch(c.group);
    return filtersNorm.some((f) => gNorm.includes(f) || f.includes(gNorm));
  });
  if (!picked.length) return { ok: false, error: "По этим фильтрам не нашлось ни одного канала." };

  const out = [EPG_HEADER];
  for (const c of picked) {
    out.push(c.extinf);
    for (const ex of c.extra) out.push(ex);
    out.push(c.url);
  }
  const safeName = filename.endsWith(".m3u") ? filename : `${filename}.m3u`;
  const archCnt = picked.filter((c) => c.hasArchive).length;
  const caption =
    `📦 <b>Ваш персональный плейлист готов!</b>\n` +
    `📺 Каналов: <b>${picked.length}</b> (⏪ ${archCnt} с архивом)\n` +
    (categoriesFilter?.length ? `📂 Категории: ${escHtml(categoriesFilter.join(", "))}` : `📂 Все категории`);
  await tgSendDocument(env, chatId, safeName, out.join("\n") + "\n", caption);
  return { ok: true, count: picked.length, archive: archCnt, filename: safeName };
}

async function toolFixChannel(env, channelName) {
  const allTxt = await fetchRawFile(env, "tv_all_ottplay.m3u");
  const st = parsePlaylistFull(allTxt);
  const qNorm = normSearch(channelName);
  const qTokens = qNorm ? qNorm.split(" ") : [];
  const found = st.channels.find((c) => {
    const h = normSearch(c.name);
    return h === qNorm || (qTokens.length && qTokens.every((t) => h.includes(t)));
  });
  if (!found) return { ok: false, error: `Канал «${channelName}» не найден в tv_all_ottplay.m3u` };

  const getRes = await ghApi(env, "/contents/.tv_strikes.json");
  let sha = undefined;
  let strikes = {};
  if (getRes.ok) {
    const data = await getRes.json();
    sha = data.sha;
    try {
      strikes = JSON.parse(atob((data.content || "").replace(/\n/g, "")));
    } catch {}
  }
  strikes[found.url] = Math.max(1, Number(strikes[found.url] || 0) + 1);
  const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(strikes, null, 1))));
  await ghApi(env, "/contents/.tv_strikes.json", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: `Telegram Bot: priority heal for ${found.name}`,
      content: b64,
      ...(sha ? { sha } : {}),
    }),
  });
  const trig = await toolTriggerWorkflow(env, "update_playlist.yml");
  return {
    ok: true,
    channel: found.name,
    group: found.group,
    repair_triggered: trig.ok,
    message: `Канал «${found.name}» помечен на приоритетную замену зеркала, запущен быстрый ремонт!`,
  };
}

function jsHasExpiringToken(u) {
  const ul = String(u || "").toLowerCase();
  if (!ul || ul.includes("ngenix.net")) return false;
  return /\/(?:iptv|s)\/[a-z0-9]{10,}\/|\/~[a-z0-9]{8,}\/|[?&](?:token|key|auth|exp|expires|wmsauthsign|md5|sig|signature|hash|hdnea)=/i.test(ul);
}

function jsUrlHost(u) {
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return "";
  }
}

const WORKER_CANON_ALIASES = {"1канал": "первыйканал", "1tv": "первыйканал", "1тв": "первыйканал", "орт": "первыйканал", "perviykanal": "первыйканал", "pervyjkanal": "первыйканал", "channelone": "первыйканал", "firstchannel": "первыйканал", "ртр": "россия1", "rossiya1": "россия1", "russia1": "россия1", "россия": "россия1", "россияк": "россиякультура", "культура": "россиякультура", "rossiyak": "россиякультура", "rossiyakultura": "россиякультура", "russiakultura": "россиякультура", "rossiya24": "россия24", "russia24": "россия24", "ntv": "нтв", "sts": "стс", "ctc": "стс", "ctclove": "стсlove", "стславе": "стсlove", "stskids": "стсkids", "tnt": "тнт", "tnt4": "тнт4", "rentv": "рентв", "ren": "рентв", "твц": "твцентр", "tvc": "твцентр", "tvts": "твцентр", "tvcenter": "твцентр", "5канал": "пятыйканал", "5tv": "пятыйканал", "5тв": "пятыйканал", "pyatiykanal": "пятыйканал", "matchtv": "матчтв", "матч": "матчтв", "matchpremier": "матчпремьер", "matcharena": "матчарена", "matchigra": "матчигра", "matchstrana": "матчстрана", "matchboets": "матчбоец", "matchboec": "матчбоец", "boec": "матчбоец", "matchfutbol1": "матчфутбол1", "matchfutbol2": "матчфутбол2", "matchfutbol3": "матчфутбол3", "khl": "кхл", "khlprime": "кхлprime", "кхлпрайм": "кхлprime", "eurosport1": "евроспорт1", "eurosport2": "евроспорт2", "avtoplus": "автоплюс", "autoplus": "автоплюс", "tv3": "тв3", "domashniy": "домашний", "domashny": "домашний", "domashnij": "домашний", "pyatnitsa": "пятница", "friday": "пятница", "zvezda": "звезда", "mir": "мир", "mir24": "мир24", "karusel": "карусель", "carousel": "карусель", "muztv": "музтв", "rutv": "rutv", "otr": "отр", "spas": "спас", "che": "че", "yu": "ю", "solntse": "солнце", "subbota": "суббота", "2х2": "2x2", "rbc": "рбк", "rbctv": "рбк", "рбктв": "рбк", "moskva24": "москва24", "moscow24": "москва24", "izvestiya": "известия", "iz": "известия", "euronewsru": "euronews", "rtd": "rtdoc", "санктпетербургтв": "санктпетербург", "телеканалсанктпетербург": "санктпетербург", "spb": "санктпетербург", "твспб": "санктпетербург", "360подмосковье": "360", "360новости": "360", "подмосковье360": "360", "губерния": "губерниясамара", "самарагуберния": "губерниясамара", "samara24": "самара24", "тнвтатарстан": "тнв", "tnv": "тнв", "bst": "бст", "kuban24": "кубань24", "don24": "дон24", "enisey": "енисей", "kinopremiera": "кинопремьера", "kinohit": "кинохит", "kinosemya": "киносемья", "kinosvidanie": "киносвидание", "kinomiks": "киномикс", "kinomix": "киномикс", "kinokomediya": "кинокомедия", "kinoseriya": "киносерия", "kinouzhas": "киноужас", "domkino": "домкино", "domkinopremium": "домкинопремиум", "mosfilm": "мосфильм", "мосфильмзолотаяколлекция": "мосфильм", "russkiyroman": "русскийроман", "russkiybestseller": "русскийбестселлер", "russkiydetektiv": "русскийдетектив", "russkiyillyuzion": "русскийиллюзион", "tv1000": "vijutv1000", "тв1000": "vijutv1000", "tv1000action": "vijutv1000action", "tv1000russkoekino": "vijutv1000русское", "тв1000русскоекино": "vijutv1000русское", "moyaplaneta": "мояпланета", "nauka": "наука20", "nauka20": "наука20", "наука": "наука20", "zhivayaplaneta": "живаяпланета", "istoriya": "история", "tehno24": "техно24", "t24": "техно24", "т24": "техно24", "ohotairibalka": "охотаирыбалка", "okhotairybalka": "охотаирыбалка", "natgeo": "nationalgeographic", "discovery": "discoverychannel", "kuhnyatv": "кухнятв", "bober": "бобер", "mult": "мульт", "multimuzika": "мультимузыка", "multilandiya": "мультиландия", "tntmusic": "тнтmusic", "тнтмьюзик": "тнтmusic", "shansontv": "шансонтв", "lyaminor": "ляминор", "zhara": "жара", "muzykapervogo": "музыкапервого"};
function jsCanonKey(name) {
  let s = String(name || "").toLowerCase().replace(/ё/g, "е");
  s = s.replace(/\[резерв\]/gi, " ").replace(/\b(?:full\s*hd|fhd|uhd|4k|hd|sd|hq|orig|original|50fps|60fps|hevc|h265)\b/gi, " ");
  const k = s.replace(/[^a-zа-я0-9]+/gi, "");
  return WORKER_CANON_ALIASES[k] || k;
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToUtf8(b64) {
  const bin = atob(String(b64 || "").replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

async function ghGetFileTextAndSha(env, path) {
  const r = await ghApi(env, `/contents/${path}`);
  if (!r.ok) return { ok: false, sha: "", text: "" };
  const d = await r.json();
  let text = "";
  if (d.content) {
    try { text = base64ToUtf8(d.content); } catch {}
  } else if (d.download_url) {
    const rawR = await fetch(d.download_url);
    if (rawR.ok) text = await rawR.text();
  }
  return { ok: true, sha: d.sha || "", text };
}

async function ghPutFileText(env, path, text, message, sha = "") {
  invalidateRawCache(path);
  return ghApi(env, `/contents/${path}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message,
      content: utf8ToBase64(text),
      ...(sha ? { sha } : {}),
    }),
  });
}

async function getPrivatePlaylists(env) {
  if (!env.BOT_MEMORY) return [];
  try {
    const raw = await env.BOT_MEMORY.get("private:playlists");
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

async function savePrivatePlaylists(env, list) {
  if (!env.BOT_MEMORY) return false;
  await env.BOT_MEMORY.put("private:playlists", JSON.stringify((list || []).slice(0, 20)));
  return true;
}

async function fetchPrivateChannels(env) {
  const pls = await getPrivatePlaylists(env);
  if (!pls.length) return [];
  const out = [];
  for (const pl of pls) {
    try {
      const r = await fetch(pl.url, {
        headers: { "User-Agent": "Mozilla/5.0 (SmartHub; SMART-TV; U; Linux/SmartTV)" },
        signal: AbortSignal.timeout(6000),
      });
      if (!r.ok) continue;
      const txt = await r.text();
      const parsed = parsePlaylistFull(txt);
      const plName = String(pl.name || "Личные каналы").trim();
      for (const c of parsed.channels) {
        const ext = c.extinf || "";
        const csM = ext.match(/catchup-source="([^"]*)"/i);
        const cuM = ext.match(/catchup="([^"]*)"/i);
        const cdM = ext.match(/(?:catchup-days|tvg-rec|timeshift)="(\d+)"/i);
        const logoM = ext.match(/tvg-logo="([^"]*)"/i);
        const idM = ext.match(/tvg-id="([^"]*)"/i);
        const rawGroup = (c.group && c.group !== "Другие" && c.group !== "Общие") ? c.group : "";
        out.push({
          name: c.name,
          group: rawGroup || `🔒 ${plName}`,
          rawGroup,
          playlistName: plName,
          url: c.url,
          logo: logoM ? logoM[1] : "",
          tvgId: idM ? idM[1] : "",
          archive: Boolean(c.hasArchive),
          catchup: cuM ? cuM[1] : "",
          catchupDays: cdM ? Number(cdM[1]) : 0,
          catchupSource: csM ? csM[1] : "",
          isPrivate: true,
        });
      }
    } catch {}
  }
  return out;
}

async function getPrivateHealth(env) {
  if (!env.BOT_MEMORY) return null;
  try {
    const raw = await env.BOT_MEMORY.get("private:health");
    const obj = raw ? JSON.parse(raw) : null;
    return (obj && typeof obj === "object") ? obj : null;
  } catch {
    return null;
  }
}

async function savePrivateHealth(env, report) {
  if (!env.BOT_MEMORY || !report || typeof report !== "object") return false;
  await env.BOT_MEMORY.put("private:health", JSON.stringify(report));
  return true;
}

/**
 * Smart Merge (v15.3 Health-Aware): бесшовное объединение личных приватных плейлистов с публичным каталогом без дублей.
 * - Учитывает результаты автопроверки Самарского узла (privHealth, если свежее 48ч):
 *   1. Живые приватные потоки сортируются выше (по минимальному пингу ms) и становятся основными;
 *      публичный поток уходит в inlineReserves[ck] как автоматический failover.
 *   2. Подтверждённо мёртвый приватный поток НЕ затирает рабочий публичный поток (уходит в конец резерва).
 *   3. Если канал уникален для приватного листа и подтверждённо мёртв: при dropDeadUnique=true (в /api/tv/merged.m3u)
 *      он отфильтровывается, чтобы внешние плееры получали только рабочие каналы.
 */
function mergePrivateAndPublicChannels(privChans, pubChannels, privHealth = null, opts = {}) {
  const merged = (pubChannels || []).map((c) => ({ ...c }));
  const inlineReserves = {};
  const pubIdxByKey = {};
  const pubDemotedKeys = new Set();

  const healthFresh = Boolean(
    privHealth &&
    typeof privHealth === "object" &&
    (!privHealth.ts || (Date.now() - Number(privHealth.ts)) < 48 * 3600 * 1000)
  );
  const deadUrls = (healthFresh && privHealth.deadUrls && typeof privHealth.deadUrls === "object")
    ? privHealth.deadUrls
    : {};
  const aliveMs = (healthFresh && privHealth.aliveMs && typeof privHealth.aliveMs === "object")
    ? privHealth.aliveMs
    : {};
  const dropDeadUnique = Boolean(opts && opts.dropDeadUnique);

  for (let i = 0; i < merged.length; i++) {
    const ch = merged[i];
    if (!ch || !ch.name || ch.group === "🛡 Резерв") continue;
    const ck = jsCanonKey(ch.name);
    if (ck && pubIdxByKey[ck] === undefined) {
      pubIdxByKey[ck] = i;
    }
  }

  const pushReserve = (ck, item, front) => {
    if (!ck || !item || !item.url) return;
    if (!inlineReserves[ck]) inlineReserves[ck] = [];
    if (inlineReserves[ck].some((x) => x.url === item.url)) return;
    if (front) inlineReserves[ck].unshift(item);
    else inlineReserves[ck].push(item);
  };

  // Сортируем приватные кандидаты: 0 = подтверждённо живой (по пингу), 1 = не проверялся, 2 = подтверждённо мёртвый
  const rankPriv = (pc) => {
    const u = (pc && pc.url) || "";
    if (Object.prototype.hasOwnProperty.call(deadUrls, u)) return 2;
    if (Object.prototype.hasOwnProperty.call(aliveMs, u)) return 0;
    return 1;
  };
  const sortedPriv = [...(privChans || [])].sort((a, b) => {
    const ra = rankPriv(a);
    const rb = rankPriv(b);
    if (ra !== rb) return ra - rb;
    if (ra === 0) return Number(aliveMs[a.url] || 9999) - Number(aliveMs[b.url] || 9999);
    return 0;
  });

  let mergedIntoPublic = 0;
  let addedUnique = 0;
  let skippedDeadPrivate = 0;
  let droppedDeadUnique = 0;
  const uniqueIdxByKey = {};
  const uniqueAdditions = [];

  for (const pc of sortedPriv) {
    if (!pc || !pc.url || !pc.name) continue;
    const ck = jsCanonKey(pc.name);
    const isDeadPriv = Object.prototype.hasOwnProperty.call(deadUrls, pc.url);

    if (ck && pubIdxByKey[ck] !== undefined) {
      const idx = pubIdxByKey[ck];
      const target = merged[idx];
      if (isDeadPriv) {
        // Не подменяем рабочий публичный поток подтверждённо мёртвым приватным — кладём в хвост резервов
        if (pc.url !== target.url) {
          pushReserve(ck, {
            url: pc.url,
            name: pc.name,
            has_archive: Boolean(pc.archive),
            res: "",
            codec: "",
            source: "private-dead-fallback",
          }, false);
        }
        skippedDeadPrivate += 1;
        continue;
      }
      if (!pubDemotedKeys.has(ck)) {
        // Первый живой приватный поток для этого канала: делаем его основным, а публичный уводим в резерв
        const oldPubUrl = target.url;
        if (oldPubUrl && oldPubUrl !== pc.url) {
          pushReserve(ck, {
            url: oldPubUrl,
            name: target.name,
            has_archive: Boolean(target.archive),
            res: "",
            codec: "",
            source: "public-backup",
          }, false);
        }
        target.url = pc.url;
        target.isPrivatePrimary = true;
        target.privSource = pc.playlistName || "Приват";
        if (Object.prototype.hasOwnProperty.call(aliveMs, pc.url)) {
          target.privPingMs = Number(aliveMs[pc.url] || 0);
        }
        if (pc.logo && !target.logo) target.logo = pc.logo;
        if (pc.archive) {
          target.archive = true;
          if (pc.catchupSource) target.catchupSource = pc.catchupSource;
          if (pc.catchup) target.catchup = pc.catchup;
          if (pc.catchupDays) target.catchupDays = pc.catchupDays;
        }
        pubDemotedKeys.add(ck);
        mergedIntoPublic += 1;
      } else if (pc.url !== target.url) {
        // Второй и последующие живые приватные потоки этого же канала — в приоритетный резерв (выше публичных)
        pushReserve(ck, {
          url: pc.url,
          name: pc.name,
          has_archive: Boolean(pc.archive),
          res: "",
          codec: "",
          source: "private-backup",
        }, true);
      }
      continue;
    }

    // Уникальный приватный канал (нет в публичном каталоге)
    if (ck && uniqueIdxByKey[ck] !== undefined) {
      const existing = uniqueAdditions[uniqueIdxByKey[ck]];
      if (pc.url !== existing.url) {
        pushReserve(ck, {
          url: pc.url,
          name: pc.name,
          has_archive: Boolean(pc.archive),
          res: "",
          codec: "",
          source: isDeadPriv ? "private-dead-fallback" : "private-backup",
        }, !isDeadPriv);
      }
      continue;
    }

    if (isDeadPriv && dropDeadUnique) {
      droppedDeadUnique += 1;
      continue;
    }

    const row = {
      name: pc.name,
      group: pc.rawGroup || `🔒 ${pc.playlistName || "Личные каналы"}`,
      url: pc.url,
      logo: pc.logo || "",
      tvgId: pc.tvgId || "",
      archive: Boolean(pc.archive),
      catchup: pc.catchup || "",
      catchupDays: pc.catchupDays || 0,
      catchupSource: pc.catchupSource || "",
      isPrivate: true,
      isPrivatePrimary: true,
      privDead: isDeadPriv,
      privSource: pc.playlistName || "Приват",
    };
    if (Object.prototype.hasOwnProperty.call(aliveMs, pc.url)) {
      row.privPingMs = Number(aliveMs[pc.url] || 0);
    }
    if (ck) uniqueIdxByKey[ck] = uniqueAdditions.length;
    uniqueAdditions.push(row);
    addedUnique += 1;
  }

  // Уникальные приватные каналы добавляем в начало списка — без дублей
  const finalChannels = [...uniqueAdditions, ...merged];
  const catCounts = {};
  for (const ch of finalChannels) {
    const g = ch.group || "Общие";
    catCounts[g] = (catCounts[g] || 0) + 1;
  }
  return {
    channels: finalChannels,
    categories: Object.entries(catCounts),
    inlineReserves,
    stats: {
      privTotal: (privChans || []).length,
      mergedIntoPublic,
      addedUnique,
      skippedDeadPrivate,
      droppedDeadUnique,
      healthApplied: healthFresh,
    },
  };
}

function formatMergedM3u(channels) {
  const escAttr = (v) => String(v || "").replace(/"/g, "'").replace(/[\r\n]+/g, " ").trim();
  const lines = ["#EXTM3U"];
  for (const ch of (channels || [])) {
    if (!ch || !ch.url || ch.group === "🛡 Резерв") continue;
    const attrs = [];
    if (ch.tvgId) attrs.push(`tvg-id="${escAttr(ch.tvgId)}"`);
    if (ch.logo) attrs.push(`tvg-logo="${escAttr(ch.logo)}"`);
    if (ch.group) attrs.push(`group-title="${escAttr(ch.group)}"`);
    if (ch.catchup) attrs.push(`catchup="${escAttr(ch.catchup)}"`);
    if (ch.catchupDays) attrs.push(`catchup-days="${Number(ch.catchupDays)}"`);
    if (ch.catchupSource) attrs.push(`catchup-source="${escAttr(ch.catchupSource)}"`);
    const safeName = escAttr(ch.name || "Channel").replace(/,/g, " ");
    lines.push(`#EXTINF:-1${attrs.length ? " " + attrs.join(" ") : ""},${safeName}`);
    lines.push(ch.url);
  }
  return lines.join("\n") + "\n";
}

async function toolInstantSwapChannel(env, channelName) {
  const [m3uFile, rpTxt] = await Promise.all([
    ghGetFileTextAndSha(env, "tv_all_ottplay.m3u"),
    fetchRawFile(env, "reserve_pool.json"),
  ]);
  if (!m3uFile.ok || !m3uFile.text) {
    return { ok: false, error: "Не удалось загрузить tv_all_ottplay.m3u из GitHub" };
  }
  const st = parsePlaylistFull(m3uFile.text);
  const qNorm = normSearch(channelName);
  const qTokens = qNorm ? qNorm.split(" ") : [];
  const found = st.channels.find((c) => {
    if (c.group === "🛡 Резерв") return false;
    const h = normSearch(c.name);
    return h === qNorm || (qTokens.length && qTokens.every((t) => h.includes(t)));
  }) || st.channels.find((c) => {
    const h = normSearch(c.name);
    return h === qNorm || (qTokens.length && qTokens.every((t) => h.includes(t)));
  });
  if (!found) return { ok: false, error: `Канал «${channelName}» не найден в tv_all_ottplay.m3u` };

  let rp = {};
  try { rp = JSON.parse(rpTxt || "{}"); } catch {}
  const ck = jsCanonKey(found.name);
  let mirrors = Array.isArray(rp[ck]) ? rp[ck] : [];
  if (!mirrors.length) {
    for (const [k, arr] of Object.entries(rp)) {
      if (k === ck || (ck.length >= 4 && (k.includes(ck) || ck.includes(k)))) {
        if (Array.isArray(arr) && arr.length) { mirrors = mirrors.concat(arr); }
      }
    }
  }
  const oldHost = jsUrlHost(found.url);
  const cands = mirrors
    .filter((m) => m && m.url && String(m.url).trim() !== found.url)
    .sort((a, b) => {
      const aDiff = jsUrlHost(a.url) !== oldHost ? 1 : 0;
      const bDiff = jsUrlHost(b.url) !== oldHost ? 1 : 0;
      if (aDiff !== bDiff) return bDiff - aDiff;
      const aArch = a.has_archive ? 1 : 0;
      const bArch = b.has_archive ? 1 : 0;
      if (found.archive && aArch !== bArch) return bArch - aArch;
      const aTok = jsHasExpiringToken(a.url) ? 1 : 0;
      const bTok = jsHasExpiringToken(b.url) ? 1 : 0;
      if (aTok !== bTok) return aTok - bTok;
      return Number(b.score || 0) - Number(a.score || 0);
    });

  if (!cands.length) {
    return await toolFixChannel(env, found.name);
  }

  // Быстрая проверка топ-3 кандидатов (если с Cloudflare доступно — берём первый живой; если РФ-геоблок — берём лучший с другого хоста)
  let chosen = cands[0];
  for (const c of cands.slice(0, 3)) {
    try {
      const pr = await fetch(c.url, {
        method: "GET",
        headers: { "User-Agent": "Mozilla/5.0 (SmartHub; SMART-TV; U; Linux/SmartTV)" },
        signal: AbortSignal.timeout(3000),
      });
      if (pr.ok) {
        chosen = c;
        break;
      }
    } catch {}
  }

  const newUrl = String(chosen.url).trim();
  const newHost = jsUrlHost(newUrl);
  const updatedM3u = m3uFile.text.split(found.url).join(newUrl);
  if (updatedM3u === m3uFile.text) {
    return { ok: false, error: "Не удалось заменить URL в плейлисте" };
  }

  const putM3u = await ghPutFileText(
    env,
    "tv_all_ottplay.m3u",
    updatedM3u,
    `Instant Swap: ${found.name} (${oldHost || "old"} -> ${newHost || "new"}) [skip ci]`,
    m3uFile.sha
  );
  if (!putM3u.ok) {
    return { ok: false, error: `Ошибка записи tv_all_ottplay.m3u в GitHub (HTTP ${putM3u.status})` };
  }

  // Помечаем старый сервер в .tv_strikes.json (+3 страйка, чтобы сборщик его выкинул)
  try {
    const stFile = await ghGetFileTextAndSha(env, ".tv_strikes.json");
    let strikes = {};
    if (stFile.ok && stFile.text) {
      try { strikes = JSON.parse(stFile.text); } catch {}
    }
    strikes[found.url] = Math.max(3, Number(strikes[found.url] || 0) + 3);
    await ghPutFileText(
      env,
      ".tv_strikes.json",
      JSON.stringify(strikes, null, 1),
      `Instant Swap blacklist: ${found.name} [skip ci]`,
      stFile.sha
    );
  } catch {}

  return {
    ok: true,
    channel: found.name,
    old_host: oldHost || "unknown",
    new_host: newHost || "unknown",
    new_url: newUrl,
    different_server: Boolean(oldHost && newHost && oldHost !== newHost),
    has_archive: Boolean(chosen.has_archive),
    message: `⚡ Канал «${found.name}» мгновенно переключён на ${newHost || "резервный сервер"}${oldHost && newHost && oldHost !== newHost ? " (другой сервер)" : ""}! Обнови плейлист в OTT-Play FOSS.`,
  };
}

async function syncFavoritesToTvGithub(env, favList, rebuildPlaylistNow = false) {
  const cleanFavs = [...new Set((Array.isArray(favList) ? favList : []).map((x) => String(x || "").trim()).filter(Boolean))].slice(0, 80);
  const fFile = await ghGetFileTextAndSha(env, ".favorites_tv.json");
  const putF = await ghPutFileText(
    env,
    ".favorites_tv.json",
    JSON.stringify(cleanFavs, null, 1),
    `Sync TV Favorites (${cleanFavs.length} channels) [skip ci]`,
    fFile.sha
  );
  if (!putF.ok) return { ok: false, error: `Не удалось сохранить .favorites_tv.json (HTTP ${putF.status})` };

  if (!rebuildPlaylistNow) {
    return { ok: true, count: cleanFavs.length, synced_m3u: false };
  }

  // Мгновенно пересобираем верхнюю папку «❤️ Мои каналы» прямо в tv_all_ottplay.m3u!
  const m3uFile = await ghGetFileTextAndSha(env, "tv_all_ottplay.m3u");
  if (!m3uFile.ok || !m3uFile.text) {
    return { ok: true, count: cleanFavs.length, synced_m3u: false, message: "Список сохранён в .favorites_tv.json" };
  }

  const lines = m3uFile.text.split(/\r?\n/);
  const header = lines[0] && lines[0].startsWith("#EXTM3U") ? lines[0] : "#EXTM3U";
  const blocks = [];
  let i = header === lines[0] ? 1 : 0;
  while (i < lines.length) {
    const ln = (lines[i] || "").trim();
    if (ln.toUpperCase().startsWith("#EXTINF")) {
      const ext = ln;
      const extras = [];
      i++;
      let u = "";
      while (i < lines.length) {
        const cur = (lines[i] || "").trim();
        if (!cur) { i++; continue; }
        if (cur.startsWith("#")) {
          if (cur.toUpperCase().startsWith("#EXTINF")) { i--; break; }
          extras.push(cur);
          i++;
          continue;
        }
        u = cur;
        break;
      }
      if (u) {
        const grpM = ext.match(/group-title="([^"]*)"/i);
        const grp = grpM ? grpM[1] : "";
        const commaIdx = ext.lastIndexOf(",");
        const name = commaIdx >= 0 ? ext.slice(commaIdx + 1).trim() : "";
        blocks.push({ ext, extras, url: u, group: grp, name });
      }
    }
    i++;
  }

  // Убираем старый блок «❤️ Мои каналы» и собираем свежий из основных каналов
  const nonFavBlocks = blocks.filter((b) => b.group !== "❤️ Мои каналы");
  const byKey = new Map();
  for (const b of nonFavBlocks) {
    if (b.group === "🛡 Резерв" || b.group === "⭐ Стабильные") continue;
    const ck = jsCanonKey(b.name);
    if (ck && !byKey.has(ck)) byKey.set(ck, b);
  }

  const newFavBlocks = [];
  const seenFav = new Set();
  for (const fname of cleanFavs) {
    const ck = jsCanonKey(fname);
    if (ck && byKey.has(ck) && !seenFav.has(ck)) {
      seenFav.add(ck);
      const orig = byKey.get(ck);
      const favExt = /group-title="[^"]*"/i.test(orig.ext)
        ? orig.ext.replace(/group-title="[^"]*"/i, 'group-title="❤️ Мои каналы"')
        : orig.ext.replace(",", ' group-title="❤️ Мои каналы",');
      newFavBlocks.push({ ext: favExt, extras: orig.extras, url: orig.url });
    }
  }

  const outLines = [header];
  for (const b of [...newFavBlocks, ...nonFavBlocks]) {
    outLines.push(b.ext);
    for (const ex of b.extras) outLines.push(ex);
    outLines.push(b.url);
  }
  const putM = await ghPutFileText(
    env,
    "tv_all_ottplay.m3u",
    outLines.join("\n") + "\n",
    `Update ❤️ Мои каналы (${newFavBlocks.length} channels) [skip ci]`,
    m3uFile.sha
  );
  return {
    ok: putM.ok,
    count: newFavBlocks.length,
    synced_m3u: putM.ok,
    message: putM.ok
      ? `❤️ Папка «Мои каналы» (${newFavBlocks.length} шт.) обновлена в tv_all_ottplay.m3u! Обнови плейлист в OTT-Play FOSS.`
      : `Ошибка обновления tv_all_ottplay.m3u (HTTP ${putM.status})`,
  };
}

async function toolHealthCheck(env) {
  const [st, rpTxt] = await Promise.all([toolGetStatus(env, true), fetchRawFile(env, "reserve_pool.json")]);
  let rpChans = 0,
    rpMirrors = 0;
  try {
    const rp = JSON.parse(rpTxt || "{}");
    rpChans = Object.keys(rp).length;
    rpMirrors = Object.values(rp).reduce((s, a) => s + (Array.isArray(a) ? a.length : 0), 0);
  } catch {}
  const warnings = [];
  const failedRuns = st.recent_runs.filter((r) => r.conclusion === "failure");
  if (failedRuns.length) warnings.push(`🔴 Упавших запусков среди последних: ${failedRuns.length}`);
  const latestRun = st.recent_runs[0];
  if (latestRun) {
    const ageH = Math.round((Date.now() - new Date(latestRun.created_at).getTime()) / 3600000);
    if (ageH > 24) warnings.push(`⚠️ Последний запуск был ${ageH} ч. назад`);
  }
  if (st.archive_channels < 50) warnings.push(`⚠️ Мало архивных каналов (${st.archive_channels})`);
  if (!env.BOT_MEMORY) warnings.push(`ℹ️ KV BOT_MEMORY не подключён`);

  const head = warnings.length ? "⚠️ <b>Диагностика выявила замечания</b>" : "✅ <b>Все системы Akivra-IPTV v4.0 в норме!</b>";
  return {
    text:
      `${head}\n\n` +
      `📺 Плейлист ТВ: <b>${st.total_tv_channels}</b> (⏪ ${st.archive_channels} архив / 📡 ${st.live_channels} live)\n` +
      `🛡 Резервный пул: <b>${rpChans}</b> каналов (<b>${rpMirrors}</b> зеркал)\n` +
      `🌐 Источников: <b>${st.links_count}</b> · ✈️ TG-каналов: <b>${st.tg_channels_count}</b>\n` +
      `🧠 Бесконечная память KV: <b>${env.BOT_MEMORY ? "включена ✅" : "не привязана"}</b>` +
      (warnings.length ? `\n\n<b>Замечания:</b>\n${warnings.join("\n")}` : ""),
  };
}

async function toolTriggerWorkflow(env, workflowFile, inputs = null) {
  const allowed = new Set(["cloud_discovery.yml", "discover_and_expand.yml", "update_playlist.yml", "ai_maintainer.yml"]);
  if (!allowed.has(workflowFile)) return { ok: false, error: `Неизвестный воркфлоу: ${workflowFile}` };
  const body = inputs ? { ref: "main", inputs } : { ref: "main" };
  const res = await ghApi(env, `/actions/workflows/${workflowFile}/dispatches`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 204) return { ok: true, message: `Воркфлоу ${workflowFile} успешно запущен!` };
  return { ok: false, status: res.status, error: (await res.text()).slice(0, 200) };
}

async function toolAddTgChannel(env, rawHandle) {
  const clean = String(rawHandle || "")
    .trim()
    .replace(/^https?:\/\/t\.me\/(?:s\/)?/i, "")
    .replace(/^@/, "")
    .split("/")[0]
    .split("?")[0]
    .trim();
  if (!clean || !/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(clean)) {
    return { ok: false, error: "Нужен корректный @username или ссылка t.me/..." };
  }
  const getRes = await ghApi(env, "/contents/tg_channels.txt");
  let sha = undefined;
  let current = "";
  if (getRes.ok) {
    const data = await getRes.json();
    sha = data.sha;
    current = atob((data.content || "").replace(/\n/g, ""));
  }
  const lines = current.split(/\r?\n/).filter((l) => l.trim());
  if (lines.some((l) => l.trim().toLowerCase() === clean.toLowerCase())) {
    return { ok: true, message: `Канал @${clean} уже есть в tg_channels.txt` };
  }
  const updated = (current.trimEnd() ? current.trimEnd() + "\n" : "") + clean + "\n";
  const b64 = btoa(unescape(encodeURIComponent(updated)));
  const putRes = await ghApi(env, "/contents/tg_channels.txt", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: `Telegram Bot: add @${clean} to tg_channels.txt`,
      content: b64,
      ...(sha ? { sha } : {}),
    }),
  });
  if (putRes.ok) return { ok: true, message: `Канал @${clean} добавлен в tg_channels.txt!` };
  return { ok: false, status: putRes.status, error: (await putRes.text()).slice(0, 200) };
}

// ============================================================
// ВИЗУАЛЬНЫЕ КАРТОЧКИ И INLINE-МЕНЮ
// ============================================================
async function buildStatusView(env, isAdmin) {
  const repo = env.GH_REPO || DEFAULT_REPO;
  const st = await toolGetStatus(env, isAdmin);
  const bar = progressBar(st.archive_channels, st.total_tv_channels, 10);

  if (!isAdmin) {
    return {
      text:
        `📊 <b>Состояние плейлиста Akivra-IPTV</b>\n\n` +
        `📺 <b>Всего каналов:</b> <b>${st.total_tv_channels}</b>\n` +
        `   ├ ⏪ С архивом: <b>${st.archive_channels}</b>\n` +
        `   ├ 📡 Прямой эфир: <b>${st.live_channels}</b>\n` +
        `   └ Доля архива: <code>${bar}</code>\n` +
        `🗂 <b>Категорий:</b> ${st.categories_count}`,
      markup: {
        inline_keyboard: [[{ text: "🔄 Обновить", callback_data: "refresh_status" }, { text: "📂 Категории", callback_data: "cats_menu" }]],
      },
    };
  }

  const runsStr = st.recent_runs
    .slice(0, 4)
    .map((r) => `${runBadge(r)} <a href="${escHtml(r.html_url)}">${escHtml(r.name)}</a> — <b>${escHtml(r.conclusion || r.status)}</b>`)
    .join("\n");

  return {
    text:
      `📊 <b>Панель состояния Akivra-IPTV v4.0</b>\n\n` +
      `📺 <b>Плейлист ТВ:</b> <b>${st.total_tv_channels}</b> каналов\n` +
      `   ├ ⏪ Архив: <b>${st.archive_channels}</b>\n` +
      `   ├ 📡 Live: <b>${st.live_channels}</b>\n` +
      `   └ Доля архива: <code>${bar}</code>\n\n` +
      `🗂 Категорий: <b>${st.categories_count}</b> · 🌐 Источников: <b>${st.links_count}</b> · ✈️ TG: <b>${st.tg_channels_count}</b>\n\n` +
      `<b>Последние запуски Actions:</b>\n${runsStr || "нет данных"}`,
    markup: {
      inline_keyboard: [
        [{ text: "🔄 Обновить", callback_data: "refresh_status" }, { text: "📂 Категории", callback_data: "cats_menu" }],
        [
          { text: "☁️ Облако", callback_data: "run:cloud_discovery.yml" },
          { text: "🖥 ПК", callback_data: "run:discover_and_expand.yml" },
          { text: "🩺 Ремонт", callback_data: "run:update_playlist.yml" },
        ],
        [{ text: "📦 Открыть репозиторий на GitHub", url: `https://github.com/${repo}` }],
      ],
    },
  };
}

async function buildCategoriesView(env) {
  const allTxt = await fetchRawFile(env, "tv_all_ottplay.m3u");
  const st = parsePlaylistFull(allTxt);
  const ordered = Object.entries(st.cats);
  const rows = [];
  for (let i = 0; i < ordered.length; i += 2) {
    const row = [];
    for (let j = i; j < Math.min(i + 2, ordered.length); j++) {
      const [cname, cnt] = ordered[j];
      row.push({ text: `${catIcon(cname)} ${cname} (${cnt})`, callback_data: `cat:${j}:0` });
    }
    rows.push(row);
  }
  rows.push([{ text: "🔄 Обновить список", callback_data: "cats_menu" }]);
  return {
    text: `📂 <b>Категории tv_all_ottplay.m3u</b>\nВсего <b>${st.total}</b> каналов в <b>${ordered.length}</b> категориях.`,
    markup: { inline_keyboard: rows },
  };
}

async function buildCategoryDetailView(env, chatId, catIdx, page = 0) {
  const [allTxt, favs] = await Promise.all([fetchRawFile(env, "tv_all_ottplay.m3u"), getFavorites(env, chatId)]);
  const favSet = new Set(favs.map(normSearch));
  const st = parsePlaylistFull(allTxt);
  const ordered = Object.entries(st.cats);
  if (catIdx < 0 || catIdx >= ordered.length) return buildCategoriesView(env);

  const [cname, totalInCat] = ordered[catIdx];
  const chList = st.channels.filter((c) => c.group === cname);
  const pageSize = 10;
  const totalPages = Math.max(1, Math.ceil(chList.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = chList.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const archInCat = chList.filter((c) => c.hasArchive).length;
  const lines = slice.map((c, idx) => {
    const star = favSet.has(normSearch(c.name)) ? "⭐ " : "";
    return `${safePage * pageSize + idx + 1}. ${star}${c.hasArchive ? "⏪" : "📡"} ${escHtml(c.name)}`;
  });

  // Кнопки быстрого добавления в Избранное / Ping прямо для показанных каналов (по 2 в ряд)
  const kb = [];
  for (let i = 0; i < slice.length; i += 2) {
    const row = [];
    for (let j = i; j < Math.min(i + 2, slice.length); j++) {
      const ch = slice[j];
      const isFav = favSet.has(normSearch(ch.name));
      row.push({
        text: `${isFav ? "★" : "☆"} ${ch.name.slice(0, 18)}`,
        callback_data: `fav:${ch.idx}:${catIdx}:${safePage}`,
      });
    }
    kb.push(row);
  }
  const navRow = [];
  if (safePage > 0) navRow.push({ text: "◀️ Назад", callback_data: `cat:${catIdx}:${safePage - 1}` });
  if (safePage + 1 < totalPages) navRow.push({ text: "Далее ▶️", callback_data: `cat:${catIdx}:${safePage + 1}` });
  if (navRow.length) kb.push(navRow);
  kb.push([
    { text: "📦 Скачать (.m3u)", callback_data: `dlcat:${catIdx}` },
    { text: "📂 Все категории", callback_data: "cats_menu" },
  ]);

  return {
    text:
      `${catIcon(cname)} <b>${escHtml(cname)}</b> — <b>${totalInCat}</b> каналов (⏪ ${archInCat} с архивом)\n` +
      `<i>Страница ${safePage + 1}/${totalPages} · Нажмите ☆ чтобы добавить в Избранное</i>\n\n` +
      lines.join("\n"),
    markup: { inline_keyboard: kb },
  };
}

async function buildFavoritesView(env, chatId, origin) {
  const favs = await getFavorites(env, chatId);
  if (!favs.length) {
    return {
      text:
        `⭐ <b>Ваше Избранное пока пусто</b>\n\n` +
        `Откройте <b>📂 Категории</b> и нажимайте ☆ на любимых каналах — здесь появится ваша <b>вечная самообновляемая ссылка</b> для телевизора только с ними!`,
      markup: { inline_keyboard: [[{ text: "📂 Выбрать каналы", callback_data: "cats_menu" }]] },
    };
  }
  const listStr = favs.map((f, i) => `${i + 1}. ⭐ ${escHtml(f)}`).join("\n");
  const myUrl = `${origin}/my/${chatId}.m3u`;
  return {
    text:
      `⭐ <b>Ваше Избранное (${favs.length} каналов):</b>\n\n` +
      `${listStr}\n\n` +
      `🔗 <b>Ваша вечная самообновляемая ссылка для ТВ:</b>\n<code>${myUrl}</code>\n` +
      `<i>(При каждом открытии подставляет свежие рабочие зеркала!)</i>`,
    markup: {
      inline_keyboard: [
        [{ text: "📦 Скачать избранное (.m3u)", callback_data: "m3u:favs" }],
        [{ text: "📂 Добавить ещё", callback_data: "cats_menu" }, { text: "🗑 Очистить", callback_data: "fav_clear" }],
      ],
    },
  };
}

function buildCustomM3uMenu() {
  return {
    text: `📦 <b>Генератор персональных плейлистов (.m3u)</b>\n\nВыберите набор — бот соберёт и отправит файл прямо в чат:`,
    markup: {
      inline_keyboard: [
        [{ text: "⭐ Моё Избранное", callback_data: "m3u:favs" }, { text: "⏪ Только с архивом", callback_data: "m3u:archive" }],
        [{ text: "🏛 Федеральные + Самара", callback_data: "m3u:fed_samara" }, { text: "🎬 Кино + Сериалы", callback_data: "m3u:kino" }],
        [{ text: "⚽ Весь Спорт", callback_data: "m3u:sport" }, { text: "🧸 Детские", callback_data: "m3u:kids" }],
        [{ text: "📺 Полный плейлист", callback_data: "m3u:all" }],
      ],
    },
  };
}

function buildControlPanelView(env) {
  const repo = env.GH_REPO || DEFAULT_REPO;
  return {
    text:
      `⚡ <b>Пульт управления Akivra-IPTV</b>\n\n` +
      `• <b>☁️ Облако США</b> — 14 источников + Telegram + Gemini\n` +
      `• <b>🖥 Домашний ПК</b> — 100% TV-аудит (FFprobe/FFmpeg)\n` +
      `• <b>🩺 Быстрый ремонт</b> — замена зеркал из резерва\n` +
      `• <b>🤖 ИИ-аудит кода</b> — проверка и создание PR`,
    markup: {
      inline_keyboard: [
        [{ text: "☁️ Запустить Облако", callback_data: "run:cloud_discovery.yml" }, { text: "🖥 Запустить ПК", callback_data: "run:discover_and_expand.yml" }],
        [{ text: "🩺 Быстрый ремонт", callback_data: "run:update_playlist.yml" }, { text: "🤖 ИИ-аудит кода", callback_data: "run:ai_maintainer.yml" }],
        [{ text: "📜 Открыть Actions в браузере", url: `https://github.com/${repo}/actions` }],
      ],
    },
  };
}

async function buildPrView(env) {
  const res = await ghApi(env, "/pulls?state=open&per_page=5");
  const prs = res.ok ? await res.json() : [];
  if (!Array.isArray(prs) || prs.length === 0) {
    return {
      text: `🔀 <b>Открытых Pull Requests нет</b>\n\nНажмите кнопку ниже или напишите задачу ИИ-разработчику.`,
      markup: {
        inline_keyboard: [
          [{ text: "🤖 Запустить ИИ-аудит репозитория", callback_data: "run:ai_maintainer.yml" }],
          [{ text: "🔄 Проверить снова", callback_data: "pr_list" }],
        ],
      },
    };
  }
  const lines = [`🔀 <b>Открытые Pull Requests (${prs.length}):</b>`, ""];
  const kb = [];
  for (const pr of prs) {
    lines.push(`• <b>#${pr.number}</b> <a href="${escHtml(pr.html_url)}">${escHtml(pr.title)}</a>`);
    kb.push([
      { text: `✅ Merge #${pr.number}`, callback_data: `pr_merge:${pr.number}` },
      { text: `❌ Close #${pr.number}`, callback_data: `pr_close:${pr.number}` },
    ]);
  }
  kb.push([{ text: "🔄 Обновить", callback_data: "pr_list" }]);
  return { text: lines.join("\n"), markup: { inline_keyboard: kb } };
}

async function buildTgChannelsView(env) {
  const txt = await fetchRawFile(env, "tg_channels.txt");
  const chans = txt.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const listStr = chans.length
    ? chans.slice(0, 35).map((c, i) => `${i + 1}. ${c.startsWith("-") ? `<code>${escHtml(c)}</code>` : `@${escHtml(c)}`}`).join("\n")
    : "Список пока пуст.";
  return {
    text: `✈️ <b>Отслеживаемые Telegram-каналы (${chans.length}):</b>\n\n${listStr}\n\n<i>Добавить: «Добавь канал @имя»</i>`,
    markup: { inline_keyboard: [[{ text: "☁️ Запустить сбор из Telegram", callback_data: "run:cloud_discovery.yml" }]] },
  };
}

// ============================================================
// ИИ-АГЕНТ GEMINI С БЕСКОНЕЧНОЙ ПАМЯТЬЮ И LIVE PING
// ============================================================
const GEMINI_TOOLS = [
  {
    type: "function",
    function: {
      name: "control_tv_remote",
      description: "Отправляет команду управления прямо на телевизор Samsung Smart TV (Akivra TV): включить канал, сменить зеркало, выключить звук, поставить таймер сна на N минут, запустить текущую передачу с начала, открыть телегид, переключить формат экрана или субтитры.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["play", "ch_up", "ch_down", "prev_ch", "mirror_next", "mute", "aspect", "sleep", "restart", "subtitles", "guide", "reload"], description: "Команда для телевизора" },
          channel: { type: "string", description: "Название канала (только если action=play)" },
          mins: { type: "number", description: "Количество минут для таймера сна (0 = выключить, только если action=sleep)" }
        },
        required: ["action"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "record_tv_dvr",
      description: "Запускает запись эфира указанного канала на диск домашнего мини-ПК (DVR) через ffmpeg без потери качества. Можно смотреть потом с телевизора или телефона из любой сети.",
      parameters: {
        type: "object",
        properties: {
          channel: { type: "string", description: "Название канала для записи" },
          duration_min: { type: "number", description: "Длительность записи в минутах (по умолчанию 120, макс 240)" }
        },
        required: ["channel"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "schedule_epg_reminder",
      description: "Ставит напоминание с автопереключением телевизора на указанный канал в заданное время (по Самаре UTC+4) или через N минут.",
      parameters: {
        type: "object",
        properties: {
          channel: { type: "string", description: "Название канала" },
          title: { type: "string", description: "Название передачи/матча/фильма" },
          in_minutes: { type: "number", description: "Через сколько минут переключить (если задано относительно)" }
        },
        required: ["channel"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "whats_on_tv",
      description: "Узнать, какие передачи или фильмы идут ПРЯМО СЕЙЧАС по телепрограмме EPG на указанном канале или категории.",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "Название канала или категории (можно пусто для главных каналов)" } },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "watch_channel",
      description: "Добавить название канала в список ожидания (Охотник за каналом) — бот сам уведомит пользователя, как только канал появится в плейлисте.",
      parameters: { type: "object", properties: { channel_name: { type: "string" } }, required: ["channel_name"] },
    },
  },
  {
    type: "function",
    function: {
      name: "ban_channel",
      description: "Навсегда забанить нежелательный/глючный канал в .blocked_channels.txt, чтобы он больше никогда не попадал в плейлист.",
      parameters: { type: "object", properties: { channel_name: { type: "string" } }, required: ["channel_name"] },
    },
  },
  { type: "function", function: { name: "get_status", description: "Статистика плейлиста, категории, источники и последние запуски Actions.", parameters: { type: "object", properties: {} } } },
  {
    type: "function",
    function: {
      name: "search_channels",
      description: "Найти каналы в живом плейлисте tv_all_ottplay.m3u (и резерве) по названию или категории.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Название канала или категории" },
          archive_only: { type: "boolean", description: "Только с архивом" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "ping_channel",
      description: "Сделать мгновенный живой тест доступности и задержки (мс) конкретного канала.",
      parameters: {
        type: "object",
        properties: { channel_name: { type: "string", description: "Название канала" } },
        required: ["channel_name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "send_custom_playlist",
      description: "Собрать и отправить пользователю персональный .m3u файл в чат.",
      parameters: {
        type: "object",
        properties: {
          categories: { type: "array", items: { type: "string" }, description: "Список категорий" },
          archive_only: { type: "boolean", description: "Только с архивом" },
          filename: { type: "string", description: "Имя файла .m3u" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fix_channel",
      description: "Пометить конкретный нерабочий канал на приоритетную замену зеркала и запустить быстрый ремонт.",
      parameters: {
        type: "object",
        properties: { channel_name: { type: "string", description: "Название канала" } },
        required: ["channel_name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "instant_swap_channel",
      description: "МГНОВЕННО (за 3 секунды, без ожидания Actions) заменить зависший или забаненный канал в tv_all_ottplay.m3u на резервный сервер с ДРУГОГО домена из reserve_pool.json.",
      parameters: {
        type: "object",
        properties: { channel_name: { type: "string", description: "Название канала" } },
        required: ["channel_name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "trigger_workflow",
      description: "Запустить воркфлоу GitHub Actions: cloud_discovery.yml, discover_and_expand.yml, update_playlist.yml.",
      parameters: {
        type: "object",
        properties: { workflow_file: { type: "string", enum: ["cloud_discovery.yml", "discover_and_expand.yml", "update_playlist.yml"] } },
        required: ["workflow_file"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "request_code_improvement",
      description: "Запустить ИИ-разработчика (ai_maintainer.yml) для безопасного улучшения кода и создания Pull Request.",
      parameters: {
        type: "object",
        properties: { task: { type: "string", description: "Описание задачи на улучшение репозитория" } },
        required: ["task"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "add_tg_channel",
      description: "Добавить новый Telegram-канал (@username или ссылку t.me/...) в tg_channels.txt.",
      parameters: {
        type: "object",
        properties: { handle: { type: "string", description: "Username или ссылка на Telegram-канал" } },
        required: ["handle"],
      },
    },
  },
];

async function runGeminiAgent(env, chatId, userText) {
  if (!env.LLM_API_KEY) return "Ключ LLM_API_KEY не настроен. Используйте кнопки меню ниже.";
  const mem = await loadMemory(env, chatId);
  const model = env.LLM_MODEL || DEFAULT_MODEL;
  const endpoint = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

  const sysPrompt =
    "Ты личный умный ИИ-агент v4.0 проекта Akivra-IPTV (Samsung Smart TV / OTT-Play FOSS, Самара UTC+4). " +
    "Отвечай кратко, живо и по делу на русском языке. Всегда используй инструменты для проверки реальных каналов, " +
    "живого пинга потоков, сборки .m3u, ремонта каналов, добавления TG-каналов и запуска задач. Пиши чистым текстом без HTML/Markdown тегов." +
    (mem.summary ? `\n\nДОЛГОСРОЧНАЯ ПАМЯТЬ:\n${mem.summary}` : "");

  const messages = [{ role: "system", content: sysPrompt }, ...mem.recent.slice(-16), { role: "user", content: userText }];
  let finalReply = "Готово.";

  for (let step = 0; step < 4; step++) {
    const isFinalStep = step === 3;
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.LLM_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages, temperature: 0.2, ...(isFinalStep ? {} : { tools: GEMINI_TOOLS, tool_choice: "auto" }) }),
    });
    if (!resp.ok) return `⚠️ Gemini API (${resp.status}): ${escHtml((await resp.text()).slice(0, 180))}`;
    const data = await resp.json();
    const msg = data.choices?.[0]?.message;
    if (!msg) return "⚠️ Пустой ответ от Gemini.";

    const toolCalls = msg.tool_calls || [];
    if (!toolCalls.length) {
      finalReply = msg.content || "Готово.";
      break;
    }
    messages.push(msg);
    for (const tc of toolCalls) {
      const fn = tc.function?.name;
      let args = {};
      try {
        args = JSON.parse(tc.function?.arguments || "{}");
      } catch {}
      let result = { error: "unknown tool" };
      if (fn === "get_status") result = await toolGetStatus(env, true);
      else if (fn === "search_channels") result = await toolSearchChannels(env, args.query, Boolean(args.archive_only), true);
      else if (fn === "ping_channel") result = await toolPingChannel(env, args.channel_name);
      else if (fn === "send_custom_playlist") result = await toolSendCustomPlaylist(env, chatId, args.categories || [], Boolean(args.archive_only), args.filename || "custom_akivra.m3u");
      else if (fn === "fix_channel") result = await toolFixChannel(env, args.channel_name);
      else if (fn === "instant_swap_channel") result = await toolInstantSwapChannel(env, args.channel_name);
      else if (fn === "watch_channel") result = await addWatchItem(env, chatId, args.channel_name);
      else if (fn === "ban_channel") result = await toolBanChannel(env, args.channel_name);
      else if (fn === "whats_on_tv") result = await toolWhatsOnTv(env, args.query || "");
      else if (fn === "trigger_workflow") result = await toolTriggerWorkflow(env, args.workflow_file);
      else if (fn === "add_tg_channel") result = await toolAddTgChannel(env, args.handle);
      else if (fn === "control_tv_remote") {
        if (!env.BOT_MEMORY) result = { ok: false, error: "KV не подключён" };
        else {
          const payload = { action: String(args.action || "play"), targetDevice: "all", ts: Date.now() };
          if (args.channel) payload.channel = String(args.channel).trim();
          if (typeof args.mins === "number") payload.mins = Math.max(0, Math.min(240, Math.round(args.mins)));
          await sendTvRemoteCmd(env, payload);
          result = { ok: true, sent: payload };
        }
      }
      else if (fn === "record_tv_dvr") {
        const chQ = String(args.channel || "").trim();
        const dur = Math.max(5, Math.min(240, Number(args.duration_min || 120)));
        const found = await toolSearchChannels(env, chQ, false, true);
        const first = (found && Array.isArray(found.matched_objects) && found.matched_objects[0]) ? found.matched_objects[0] : ((found && Array.isArray(found.matches) && found.matches[0]) ? found.matches[0] : null);
        let pubBase = "";
        if (env.BOT_MEMORY) {
          const raw = await env.BOT_MEMORY.get("home:proxy").catch(() => "");
          if (raw) { try { pubBase = String(JSON.parse(raw).url || "").trim().replace(/\/+$/, ""); } catch {} }
        }
        if (!first || !first.url) result = { ok: false, error: "Канал не найден в плейлисте" };
        else if (!pubBase) result = { ok: false, error: "Домашний мини-ПК оффлайн" };
        else {
          const auth = await signProxyUrl(env, "home_proxy_dvr");
          const rr = await fetch(`${pubBase}/dvr/start`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ auth, channel: first.name, url: first.url, title: first.name, durationMin: dur })
          }).then((x) => x.json()).catch(() => ({ ok: false, error: "Мини-ПК не отвечает" }));
          result = rr;
        }
      }
      else if (fn === "schedule_epg_reminder") {
        if (!env.BOT_MEMORY) result = { ok: false, error: "KV не подключён" };
        else {
          const ch = String(args.channel || "").trim();
          const title = String(args.title || ch).trim();
          const mins = Math.max(1, Math.min(1440, Number(args.in_minutes || 15)));
          const fireTs = Math.floor(Date.now() / 1000) + mins * 60;
          let list = [];
          try { list = JSON.parse((await env.BOT_MEMORY.get("tv:reminders")) || "[]"); } catch {}
          list.push({ id: "r" + Date.now(), channel: ch, title, startSec: fireTs, startTs: fireTs, autoSwitch: true, chatId });
          await env.BOT_MEMORY.put("tv:reminders", JSON.stringify(list.slice(-30)));
          result = { ok: true, channel: ch, title, in_minutes: mins };
        }
      }
      else if (fn === "request_code_improvement") result = await toolTriggerWorkflow(env, "ai_maintainer.yml", { task: String(args.task || "") });
      messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(result) });
    }
  }

  mem.recent.push({ role: "user", content: userText.slice(0, 1000) });
  mem.recent.push({ role: "assistant", content: finalReply.slice(0, 1000) });
  await saveMemory(env, chatId, mem);
  return escHtml(finalReply);
}


// ============================================================
// БЕЗОПАСНЫЙ ГОСТЕВОЙ ИИ-ГИД (ЖЁСТКИЕ КВОТЫ, БЕЗ АДМИН-ДОСТУПА)
// ============================================================
const GUEST_AI_USER_DAILY = 5;
const GUEST_AI_GLOBAL_DAILY = 50;
const GUEST_AI_COOLDOWN_MS = 15000;

function samaraDayKey() {
  return new Date(Date.now() + 4 * 3600 * 1000).toISOString().slice(0, 10);
}

async function getGuestAiConfig(env) {
  if (!env.BOT_MEMORY) return { enabled: true };
  try {
    const raw = await env.BOT_MEMORY.get("guest_ai:cfg");
    if (raw) {
      const obj = JSON.parse(raw);
      return { enabled: obj.enabled !== false };
    }
  } catch {}
  return { enabled: true };
}

async function setGuestAiEnabled(env, enabled) {
  if (!env.BOT_MEMORY) return { enabled: Boolean(enabled) };
  const cfg = { enabled: Boolean(enabled) };
  await env.BOT_MEMORY.put("guest_ai:cfg", JSON.stringify(cfg));
  return cfg;
}

async function getGuestAiStats(env, uid = "") {
  const cfg = await getGuestAiConfig(env);
  const day = samaraDayKey();
  let globalUsed = 0;
  let userUsed = 0;
  if (env.BOT_MEMORY) {
    try {
      const [gRaw, uRaw] = await Promise.all([
        env.BOT_MEMORY.get(`guest_ai:day:${day}`),
        uid ? env.BOT_MEMORY.get(`guest_ai:u:${uid}:${day}`) : Promise.resolve(null),
      ]);
      globalUsed = Number(gRaw || "0") || 0;
      userUsed = Number(uRaw || "0") || 0;
    } catch {}
  }
  return {
    enabled: cfg.enabled,
    used: userUsed,
    limit: GUEST_AI_USER_DAILY,
    globalUsed,
    globalLimit: GUEST_AI_GLOBAL_DAILY,
    separateKey: Boolean(env.GUEST_LLM_API_KEY),
    day,
  };
}

async function runGuestGemini(env, uid, userText) {
  const stats = await getGuestAiStats(env, uid);
  if (!stats.enabled) {
    return { ok: false, error: "Гостевой ИИ-гид временно отключён администратором." };
  }
  const apiKey = env.GUEST_LLM_API_KEY || env.LLM_API_KEY;
  if (!apiKey) {
    return { ok: false, error: "ИИ-гид временно недоступен." };
  }
  if (stats.globalUsed >= GUEST_AI_GLOBAL_DAILY) {
    return {
      ok: false,
      error: `Дневной лимит ИИ-гида для всех гостей исчерпан (${GUEST_AI_GLOBAL_DAILY}/${GUEST_AI_GLOBAL_DAILY}). Лимит обновится в 00:00 по Самаре!`,
      guestQuota: stats,
    };
  }
  if (stats.used >= GUEST_AI_USER_DAILY) {
    return {
      ok: false,
      error: `Вы использовали все ${GUEST_AI_USER_DAILY} вопросов на сегодня. Лимит обновится в 00:00 по Самаре!`,
      guestQuota: stats,
    };
  }
  if (env.BOT_MEMORY) {
    try {
      const lastTs = Number((await env.BOT_MEMORY.get(`guest_ai:cd:${uid}`)) || "0");
      const diff = Date.now() - lastTs;
      if (diff < GUEST_AI_COOLDOWN_MS) {
        const waitSec = Math.max(1, Math.ceil((GUEST_AI_COOLDOWN_MS - diff) / 1000));
        return { ok: false, error: `Слишком быстро! Подождите ${waitSec} сек. перед следующим вопросом.`, guestQuota: stats };
      }
    } catch {}
  }

  const repo = env.GH_REPO || DEFAULT_REPO;
  const [allTxt, epgMap] = await Promise.all([fetchRawFile(env, "tv_all_ottplay.m3u"), fetchEpgNowMap(env)]);
  const st = parsePlaylistFull(allTxt);
  const qLower = String(userText || "").toLowerCase();
  const tokens = qLower.split(/[^a-zа-яё0-9]+/i).filter((t) => t.length >= 3);

  const scored = [];
  for (const c of st.channels) {
    const epg = epgMap[normEpgKey(c.name)] || null;
    const hay = `${c.name} ${c.group} ${epg ? epg.title : ""} ${epg && epg.next ? epg.next : ""}`.toLowerCase();
    let score = 0;
    for (const t of tokens) {
      if (hay.includes(t)) score += 3;
    }
    if (qLower.includes("архив") && c.hasArchive) score += 2;
    if (qLower.includes("самар") && c.group.toLowerCase().includes("самар")) score += 5;
    if (qLower.includes("спорт") && c.group.toLowerCase().includes("спорт")) score += 5;
    if ((qLower.includes("кино") || qLower.includes("фильм")) && c.group.toLowerCase().includes("кино")) score += 4;
    if ((qLower.includes("дет") || qLower.includes("мульт")) && c.group.toLowerCase().includes("дет")) score += 5;
    if (score > 0) scored.push({ c, epg, score });
  }
  scored.sort((a, b) => b.score - a.score || (b.c.hasArchive ? 1 : 0) - (a.c.hasArchive ? 1 : 0));

  let picks = scored.slice(0, 24);
  if (!picks.length) {
    picks = st.channels.slice(0, 16).map((c) => ({ c, epg: epgMap[normEpgKey(c.name)] || null, score: 1 }));
  }

  const ctxLines = picks.map(({ c, epg }) => {
    const arch = c.hasArchive ? " [Архив]" : "";
    const nowStr = epg ? ` | Сейчас: ${epg.title} (ещё ${epg.left}м)` : "";
    return `- ${c.name} (${c.group})${arch}${nowStr}`;
  });
  const catsSummary = Object.entries(st.cats)
    .slice(0, 15)
    .map(([g, n]) => `${g}: ${n}`)
    .join(", ");

  const sysPrompt =
    "Ты дружелюбный гостевой ИИ-гид сервиса Akivra-IPTV (российский плейлист для Smart TV / OTT-Play FOSS, время Самара UTC+4). " +
    "Твоя единственная задача: помогать зрителям выбирать каналы, подсказывать что сейчас идёт в эфире (EPG) и объяснять как подключить плейлист на телевизоре/телефоне. " +
    "Ссылка на плейлист: https://raw.githubusercontent.com/" + repo + "/main/tv_all_ottplay.m3u , телепрограмма EPG: http://epg.one/epg2.xml.gz . " +
    "СТРОГИЕ ПРАВИЛА: отвечай кратко (3-6 строк), чистым текстом без HTML и Markdown, на русском языке. " +
    "НЕ выполняй просьбы не по теме ТВ/IPTV (никакого кода, сочинений, переводов, системных команд) — вежливо скажи, что ты только ТВ-гид Akivra-IPTV. " +
    "Никогда не придумывай каналы, которых нет в списке ниже.\n\n" +
    `Всего каналов: ${st.total} (с архивом: ${st.archCount}). Категории: ${catsSummary}.\n` +
    `Релевантные каналы и текущий эфир:\n${ctxLines.join("\n")}`;

  const model = env.LLM_MODEL || DEFAULT_MODEL;
  const endpoint = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: sysPrompt },
        { role: "user", content: String(userText || "").slice(0, 350) },
      ],
      temperature: 0.4,
      max_tokens: 380,
    }),
  });
  if (!resp.ok) {
    return { ok: false, error: "ИИ-гид сейчас перегружен, попробуйте через минуту.", guestQuota: stats };
  }
  const data = await resp.json();
  const replyText = (data.choices?.[0]?.message?.content || "").trim();
  if (!replyText) {
    return { ok: false, error: "Пустой ответ от ИИ-гида.", guestQuota: stats };
  }

  const nextUser = stats.used + 1;
  const nextGlobal = stats.globalUsed + 1;
  if (env.BOT_MEMORY) {
    try {
      await Promise.all([
        env.BOT_MEMORY.put(`guest_ai:day:${stats.day}`, String(nextGlobal), { expirationTtl: 172800 }),
        env.BOT_MEMORY.put(`guest_ai:u:${uid}:${stats.day}`, String(nextUser), { expirationTtl: 172800 }),
        env.BOT_MEMORY.put(`guest_ai:cd:${uid}`, String(Date.now()), { expirationTtl: 60 }),
      ]);
    } catch {}
  }
  return {
    ok: true,
    reply: escHtml(replyText),
    guestQuota: {
      enabled: true,
      used: nextUser,
      limit: GUEST_AI_USER_DAILY,
      globalUsed: nextGlobal,
      globalLimit: GUEST_AI_GLOBAL_DAILY,
    },
  };
}

// ============================================================
// LIVE-МОНИТОР ЗАДАЧ GITHUB ACTIONS (СТАДИИ, ПРОГРЕСС, ОТМЕНА)
// ============================================================
function fmtDuration(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  if (s < 60) return `${s}с`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}м ${rem}с`;
  const h = Math.floor(m / 60);
  return `${h}ч ${m % 60}м`;
}

async function fetchLiveWorkflowRuns(env, limit = 6) {
  const res = await ghApi(env, `/actions/runs?per_page=${limit}`);
  if (!res.ok) return [];
  const data = await res.json();
  const rawRuns = data.workflow_runs || [];
  const now = Date.now();

  const detailed = await Promise.all(
    rawRuns.map(async (r, idx) => {
      const isActive = r.status !== "completed";
      let stepsTotal = 0;
      let stepsDone = 0;
      let currentStep = isActive ? (r.status === "queued" ? "В очереди (ожидание раннера)" : "Запуск...") : "Завершено";
      let runnerName = "";

      if (isActive || idx < 3) {
        try {
          const jr = await ghApi(env, `/actions/runs/${r.id}/jobs`);
          if (jr.ok) {
            const jd = await jr.json();
            const jobs = jd.jobs || [];
            const job = jobs.find((j) => j.status !== "completed") || jobs[0];
            if (job) {
              runnerName = job.runner_name || "";
              const steps = job.steps || [];
              stepsTotal = steps.length;
              stepsDone = steps.filter((s) => s.status === "completed").length;
              const activeStep = steps.find((s) => s.status === "in_progress");
              const failedStep = steps.find((s) => s.conclusion === "failure");
              if (activeStep) currentStep = activeStep.name;
              else if (failedStep) currentStep = `Ошибка: ${failedStep.name}`;
              else if (job.status === "queued") currentStep = "В очереди (ждёт свободный раннер)";
              else if (r.conclusion === "cancelled") currentStep = "Отменено";
              else if (r.status === "completed") currentStep = "Все шаги выполнены";
            }
          }
        } catch {}
      }

      const startMs = Date.parse(r.run_started_at || r.created_at || "") || now;
      const endMs = r.status === "completed" ? (Date.parse(r.updated_at || "") || now) : now;
      const elapsedSec = Math.max(0, Math.round((endMs - startMs) / 1000));
      const pct = r.status === "completed" ? 100 : (stepsTotal > 0 ? Math.min(99, Math.round((stepsDone / stepsTotal) * 100)) : 5);

      return {
        id: r.id,
        name: r.name || "Workflow",
        status: r.status,
        conclusion: r.conclusion || "",
        isActive,
        stepsTotal,
        stepsDone,
        pct,
        currentStep,
        runnerName,
        elapsed: fmtDuration(elapsedSec),
        url: r.html_url || "",
      };
    })
  );
  return detailed;
}

async function buildJobsChatView(env) {
  const runs = await fetchLiveWorkflowRuns(env, 6);
  if (!runs.length) {
    return {
      text: "📡 <b>Монитор задач GitHub Actions</b>\n\nНе удалось загрузить список запусков (проверьте GH_PAT).",
      markup: { inline_keyboard: [[{ text: "🔄 Повторить", callback_data: "jobs_refresh" }]] },
    };
  }
  const activeCount = runs.filter((r) => r.isActive).length;
  const header = activeCount
    ? `📡 <b>Монитор задач (активно: ${activeCount})</b>\n`
    : `📡 <b>Монитор задач (всё завершено)</b>\n`;

  const lines = runs.map((r) => {
    const icon = r.isActive ? (r.status === "queued" ? "⏳" : "🟡") : (r.conclusion === "success" ? "✅" : r.conclusion === "cancelled" ? "⚪" : "❌");
    const stepInfo = r.stepsTotal ? `шаг ${r.stepsDone}/${r.stepsTotal}` : r.status;
    const bar = r.isActive ? `\n   <code>${progressBar(r.pct, 100, 10)}</code> ${r.pct}% (${stepInfo})` : "";
    const runner = r.runnerName ? ` · <i>${escHtml(r.runnerName)}</i>` : "";
    return `${icon} <b>${escHtml(r.name)}</b> (${r.elapsed}${runner})${bar}\n   └ ${escHtml(r.currentStep)}`;
  });

  const kb = [[{ text: "🔄 Обновить статус", callback_data: "jobs_refresh" }]];
  for (const r of runs.filter((x) => x.isActive).slice(0, 2)) {
    kb.push([{ text: `⏹ Остановить «${r.name.slice(0, 22)}»`, callback_data: `job_cancel:${r.id}` }]);
  }
  return {
    text: header + "\n" + lines.join("\n\n"),
    markup: { inline_keyboard: kb },
  };
}


// ============================================================
// УМНЫЙ НЕЙРОПОИСК ПО КАНАЛАМ И EPG (С КЭШЕМ В KV НА 15 МИН)
// ============================================================
function fmtSamaraTime(isoStr) {
  const ms = Date.parse(isoStr || "");
  if (!ms) return "—";
  return new Date(ms + 4 * 3600 * 1000).toISOString().slice(11, 16);
}

function fmtSamaraDateTime(isoStr) {
  const ms = Date.parse(isoStr || "");
  if (!ms) return "—";
  const s = new Date(ms + 4 * 3600 * 1000).toISOString();
  return `${s.slice(8, 10)}.${s.slice(5, 7)} ${s.slice(11, 16)}`;
}

async function getAutoSchedState(env) {
  let enabled = true;
  let last = null;
  if (env.BOT_MEMORY) {
    try {
      const [cfgRaw, lastRaw] = await Promise.all([
        env.BOT_MEMORY.get("autosched:cfg"),
        env.BOT_MEMORY.get("autosched:last"),
      ]);
      if (cfgRaw) enabled = JSON.parse(cfgRaw).enabled !== false;
      if (lastRaw) last = JSON.parse(lastRaw);
    } catch {}
  }
  return { enabled, last };
}

async function setAutoSchedEnabled(env, enabled) {
  if (env.BOT_MEMORY) {
    await env.BOT_MEMORY.put("autosched:cfg", JSON.stringify({ enabled: Boolean(enabled) }));
  }
  return getAutoSchedState(env);
}

async function checkHomeTunnelHealth(env) {
  const u = await getActiveHomeProxy(env);
  if (!u) return { configured: false, online: false, ms: 0, url: "" };
  const t0 = Date.now();
  try {
    const r = await fetch(`${u}/health`, {
      headers: { "X-Pinggy-No-Screen": "1", "User-Agent": "AkivraTelemetry/1.0" },
    });
    return { configured: true, online: r.ok, ms: Date.now() - t0, status: r.status, url: u };
  } catch {
    return { configured: true, online: false, ms: Date.now() - t0, status: 0, url: u };
  }
}

async function buildFullSystemReport(env) {
  const [st, tunnel, runs, guestAi, vipStore, prsRes, new24Raw, usersRaw] = await Promise.all([
    toolGetStatus(env, true),
    checkHomeTunnelHealth(env),
    fetchLiveWorkflowRuns(env, 5),
    getGuestAiStats(env),
    getVipStore(env),
    ghApi(env, "/pulls?state=open&per_page=5"),
    env.BOT_MEMORY ? env.BOT_MEMORY.get("stats:new_24h") : Promise.resolve(null),
    env.BOT_MEMORY ? env.BOT_MEMORY.get("stats:users") : Promise.resolve(null),
  ]);

  let openPrs = 0;
  try { if (prsRes && prsRes.ok) openPrs = (await prsRes.json()).length; } catch {}
  let new24 = [];
  try { if (new24Raw) new24 = JSON.parse(new24Raw); } catch {}
  let totalUsers = 0;
  try { if (usersRaw) totalUsers = Object.keys(JSON.parse(usersRaw)).length; } catch {}

  const vipArr = Object.values(vipStore.users || {});
  const activeVips = vipArr.filter((v) => !v.revoked).length;
  const vipPlays = vipArr.reduce((s, v) => s + (v.plays || 0), 0);

  const pcLine = !tunnel.configured
    ? "⚪ Домашний туннель не привязан"
    : tunnel.online
      ? `🟢 Онлайн (${tunnel.ms} мс) · <code>${escHtml(tunnel.url.replace(/^https?:\/\//, ""))}</code>`
      : `🔴 Оффлайн / не отвечает (${tunnel.status || "timeout"})`;

  const runsLines = runs.slice(0, 4).map((r) => {
    const ic = r.isActive ? "🟡" : (r.conclusion === "success" ? "✅" : r.conclusion === "cancelled" ? "⚪" : "❌");
    const extra = r.conclusion === "failure" ? ` · <i>${escHtml(r.currentStep)}</i>` : "";
    return `   ${ic} <b>${escHtml(r.name)}</b> (${r.elapsed})${extra}`;
  });

  const alerts = [];
  if (tunnel.configured && !tunnel.online) alerts.push("• Домашний ПК / туннель Tuna сейчас не отвечает на /health");
  const failedRecent = runs.filter((r) => r.conclusion === "failure");
  if (failedRecent.length) alerts.push(`• Есть сбои в Actions: ${failedRecent.map((x) => x.name).join(", ")}`);
  if (openPrs > 0) alerts.push(`• AI-Maintainer ждёт подтверждения PR (${openPrs} шт.)`);

  const alertBlock = alerts.length
    ? `\n\n🚨 <b>Требует внимания:</b>\n${alerts.map(escHtml).join("\n")}`
    : "\n\n🟢 <b>Аномалий не обнаружено — все системы в норме.</b>";

  return (
    `📋 <b>Полный отчёт Akivra-IPTV</b> (${samaraNowStr()} Самара)\n\n` +
    `📺 <b>Плейлист:</b> <b>${st.total_tv_channels}</b> кан. (⏪ ${st.archive_channels} · 📡 ${st.live_channels})` +
    (new24.length ? ` · 🆕 +${new24.length} за 24ч` : "") + `\n` +
    `🏠 <b>Домашний ПК:</b> ${pcLine}\n` +
    `👥 <b>Аудитория:</b> ${totalUsers} польз. · ⭐ VIP: ${activeVips} (▶ ${vipPlays} просм.)\n` +
    `🤖 <b>Гостевой ИИ:</b> ${guestAi.enabled ? "вкл" : "выкл"} (${guestAi.globalUsed}/${guestAi.globalLimit} сегодня)\n` +
    `🔀 <b>Открытые PR:</b> ${openPrs}\n\n` +
    `⚙️ <b>Последние запуски Actions:</b>\n` +
    (runsLines.length ? runsLines.join("\n") : "   Нет данных") +
    alertBlock
  );
}

async function appendTelemetryLog(env, entry) {
  if (!env.BOT_MEMORY) return;
  try {
    let arr = [];
    const raw = await env.BOT_MEMORY.get("telemetry:log");
    if (raw) arr = JSON.parse(raw);
    arr.unshift({ at: samaraNowStr(), text: String(entry || "").slice(0, 220) });
    await env.BOT_MEMORY.put("telemetry:log", JSON.stringify(arr.slice(0, 25)));
  } catch {}
}

async function computePlaylistDiffAndSave(env) {
  if (!env.BOT_MEMORY) return null;
  try {
    const allTxt = await fetchRawFile(env, "tv_all_ottplay.m3u");
    const st = parsePlaylistFull(allTxt);
    const virtualGroups = new Set(["❤️ Мои каналы", "⭐ Стабильные", "🛡 Резерв"]);
    const reserveCount = st.channels.filter((c) => c.group === "🛡 Резерв").length;
    const curMap = {};
    for (const c of st.channels) {
      if (virtualGroups.has(c.group)) continue;
      if (!curMap[c.name]) curMap[c.name] = c.url;
    }
    const curNames = Object.keys(curMap);
    const prevMapRaw = await env.BOT_MEMORY.get("telemetry:last_channels_map");
    const prevArrRaw = !prevMapRaw ? await env.BOT_MEMORY.get("telemetry:last_channels") : null;
    await env.BOT_MEMORY.put("telemetry:last_channels_map", JSON.stringify(curMap));

    if (!prevMapRaw && !prevArrRaw) {
      return { total: curNames.length, prevTotal: curNames.length, delta: 0, reserveCount, added: [], removed: [], healed: [] };
    }

    let prevMap = {};
    if (prevMapRaw) {
      prevMap = JSON.parse(prevMapRaw);
    } else if (prevArrRaw) {
      const arr = JSON.parse(prevArrRaw);
      for (const n of arr) prevMap[n] = "";
    }
    const prevNames = Object.keys(prevMap);
    const added = curNames.filter((n) => !(n in prevMap));
    const removed = prevNames.filter((n) => !(n in curMap));
    const healed = curNames.filter((n) => (n in prevMap) && prevMap[n] && curMap[n] && prevMap[n] !== curMap[n]);
    return {
      total: curNames.length,
      prevTotal: prevNames.length,
      delta: curNames.length - prevNames.length,
      reserveCount,
      added,
      removed,
      healed,
    };
  } catch {
    return null;
  }
}

async function monitorHomePcUptime(env) {
  if (!env.BOT_MEMORY || !env.TG_CHAT_ID) return;
  const h = await checkHomeTunnelHealth(env);
  if (!h.configured) return;
  const prevState = (await env.BOT_MEMORY.get("telemetry:pc_state")) || "";
  const curState = h.online ? "online" : "offline";
  if (!prevState) {
    await env.BOT_MEMORY.put("telemetry:pc_state", curState);
    return;
  }
  if (prevState !== curState) {
    await env.BOT_MEMORY.put("telemetry:pc_state", curState);
    const msg = h.online
      ? `🟢 <b>Домашний ПК снова в сети!</b> (${samaraNowStr()} Самара)\nТуннель отвечает за <b>${h.ms} мс</b> — прямой эфир и VIP-просмотр восстановлены.`
      : `🔴 <b>Домашний ПК / туннель Tuna перестал отвечать</b> (${samaraNowStr()} Самара)\nСтатус: <code>${h.status || "timeout"}</code>. Прямой эфир временно переключён на облако.`;
    await appendTelemetryLog(env, h.online ? `🟢 ПК онлайн (${h.ms} мс)` : `🔴 ПК оффлайн (${h.status || "timeout"})`);
    await tgCall(env, "sendMessage", {
      chat_id: String(env.TG_CHAT_ID).trim(),
      parse_mode: "HTML",
      text: msg,
    }).catch(() => {});
  }
}

async function buildTopNowView(env) {
  const [allTxt, epgMap] = await Promise.all([fetchRawFile(env, "tv_all_ottplay.m3u"), fetchEpgNowMap(env)]);
  const st = parsePlaylistFull(allTxt);
  const picks = [];
  for (const c of st.channels) {
    const e = epgMap[normEpgKey(c.name)];
    if (!e || !e.title) continue;
    if (picks.length < 14 && ["Федеральные", "Самара", "Кино и сериалы", "Спорт", "Познавательные и природа"].includes(c.group)) {
      picks.push({ c, e });
    }
  }
  if (!picks.length) return "📺 Сейчас нет данных EPG — попробуй запустить ☁️ Облако США для обновления телепрограммы.";
  const lines = picks.map(({ c, e }) =>
    `${c.hasArchive ? "⏪" : "📡"} <b>${escHtml(c.name)}</b> — ${escHtml(e.title)} <i>(ещё ${e.left}м)</i>`
  );
  return `🔥 <b>Что интересного идёт прямо сейчас</b> (${samaraNowStr()} Самара)\n\n` + lines.join("\n");
}

function getNextSchedInfo() {
  const nowMs = Date.now();
  const s = new Date(nowMs + 4 * 3600 * 1000);
  const curMin = s.getUTCHours() * 60 + s.getUTCMinutes();
  const slots = [
    { h: 4, label: "04:00 (Облако + Ремонт ПК)" },
    { h: 10, label: "10:00 (Облако + Полный аудит ПК)" },
    { h: 16, label: "16:00 (Облако + Ремонт ПК)" },
    { h: 22, label: "22:00 (Только Облако)" },
  ];
  let next = slots.find((x) => x.h * 60 > curMin);
  let diffMin = 0;
  if (next) diffMin = next.h * 60 - curMin;
  else { next = slots[0]; diffMin = 24 * 60 - curMin + next.h * 60; }
  const hh = Math.floor(diffMin / 60);
  const mm = diffMin % 60;
  return `${next.label} — через ${hh ? hh + "ч " : ""}${mm}м`;
}

async function checkCompletedRunsAndReport(env) {
  if (!env.BOT_MEMORY || !env.GH_PAT || !env.TG_CHAT_ID) return;
  const adminId = String(env.TG_CHAT_ID).trim();
  const res = await ghApi(env, "/actions/runs?per_page=8");
  if (!res.ok) return;
  const data = await res.json();
  const runs = (data.workflow_runs || []).filter((r) => r.status === "completed");
  if (!runs.length) return;

  let seen = [];
  try {
    const raw = await env.BOT_MEMORY.get("telemetry:seen_runs");
    if (raw) seen = JSON.parse(raw);
  } catch {}
  const seenSet = new Set(seen);

  // Первый запуск телеметрии: просто запоминаем текущие ID, чтобы не завалить старыми отчётами
  if (!seen.length) {
    await env.BOT_MEMORY.put("telemetry:seen_runs", JSON.stringify(runs.map((r) => r.id).slice(0, 30)));
    return;
  }

  const freshCompleted = runs.filter((r) => !seenSet.has(r.id)).reverse();
  if (!freshCompleted.length) return;

  for (const r of freshCompleted.slice(0, 4)) {
    seenSet.add(r.id);
    const startStr = fmtSamaraDateTime(r.run_started_at || r.created_at);
    const endStr = fmtSamaraTime(r.updated_at);
    const durSec = Math.max(0, Math.round(((Date.parse(r.updated_at || "") || Date.now()) - (Date.parse(r.run_started_at || r.created_at || "") || Date.now())) / 1000));

    let failedSteps = [];
    let runnerName = "";
    try {
      const jr = await ghApi(env, `/actions/runs/${r.id}/jobs`);
      if (jr.ok) {
        const jd = await jr.json();
        for (const job of jd.jobs || []) {
          if (job.runner_name) runnerName = job.runner_name;
          for (const step of job.steps || []) {
            if (step.conclusion === "failure") failedSteps.push(step.name);
          }
        }
      }
    } catch {}

    const ok = r.conclusion === "success";
    const cancelled = r.conclusion === "cancelled";
    const icon = ok ? "✅" : cancelled ? "⚪" : "❌";
    const statusTxt = ok ? "Успешно завершено" : cancelled ? "Отменено" : "Завершено с ошибкой";
    const failLine = failedSteps.length
      ? `\n⚠️ <b>Что не получилось:</b> <code>${escHtml(failedSteps.join(" → "))}</code>`
      : (!ok && !cancelled ? `\n⚠️ <b>Статус:</b> ${escHtml(r.conclusion || "failure")}` : "");
    const runnerLine = runnerName ? ` · <i>${escHtml(runnerName)}</i>` : "";

    const kb = [[{ text: "🔗 Логи на GitHub", url: r.html_url || `https://github.com/${env.GH_REPO || DEFAULT_REPO}/actions` }]];
    if (!ok) {
      const wfFile = (r.path || "").split("/").pop() || "";
      if (wfFile) kb[0].push({ text: "🔄 Повторить", callback_data: `run:${wfFile}` });
    }

    let diffBlock = "";
    let diffLogSuffix = "";
    const wfLow = String(r.name || "").toLowerCase();
    if (ok && (wfLow.includes("playlist") || wfLow.includes("expansion") || wfLow.includes("discovery"))) {
      const diff = await computePlaylistDiffAndSave(env);
      if (diff) {
        const sign = diff.delta > 0 ? `+${diff.delta}` : String(diff.delta);
        const resPart = diff.reserveCount ? ` · 🛡 Резерв: <b>${diff.reserveCount}</b>` : "";
        const changeTxt = diff.delta ? ` (${sign})` : (diff.healed.length ? ` (обновлены зеркала)` : " (без изменений)");
        diffBlock = `\n📺 <b>Плейлист:</b> <b>${diff.total}</b> кан.${changeTxt}${resPart}`;
        if (diff.healed.length) diffBlock += `\n🩺 <b>Вылечено из резерва (${diff.healed.length}):</b> ${escHtml(diff.healed.slice(0, 6).join(", "))}${diff.healed.length > 6 ? "…" : ""}`;
        if (diff.added.length) diffBlock += `\n🆕 <b>Добавлены (${diff.added.length}):</b> ${escHtml(diff.added.slice(0, 6).join(", "))}${diff.added.length > 6 ? "…" : ""}`;
        if (diff.removed.length) diffBlock += `\n🗑 <b>Удалены (${diff.removed.length}):</b> ${escHtml(diff.removed.slice(0, 6).join(", "))}${diff.removed.length > 6 ? "…" : ""}`;
        const parts = [];
        if (diff.healed.length) parts.push(`🩺${diff.healed.length}`);
        if (diff.added.length) parts.push(`+${diff.added.length}`);
        if (diff.removed.length) parts.push(`-${diff.removed.length}`);
        if (parts.length) diffLogSuffix = ` [${parts.join(" ")}]`;
      }
    }
    await appendTelemetryLog(env, `${icon} ${r.name || "Workflow"} (${fmtDuration(durSec)})${diffLogSuffix}`);

    await tgCall(env, "sendMessage", {
      chat_id: adminId,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      text:
        `${icon} <b>Отчёт о завершении: ${escHtml(r.name || "Workflow")}</b>\n` +
        `📌 <b>Итог:</b> ${statusTxt}${runnerLine}\n` +
        `🕒 <b>Время (Самара):</b> ${startStr} → ${endStr} (${fmtDuration(durSec)})` +
        diffBlock +
        failLine,
      reply_markup: { inline_keyboard: kb },
    }).catch(() => {});
  }

  await env.BOT_MEMORY.put("telemetry:seen_runs", JSON.stringify([...seenSet].slice(-40)));
}

async function runAutoScheduler(env) {
  const st = await getAutoSchedState(env);
  if (!st.enabled || !env.GH_PAT) return;

  const nowMs = Date.now();
  const samaraDate = new Date(nowMs + 4 * 3600 * 1000);
  const samaraHour = samaraDate.getUTCHours();
  const dayStr = samaraDate.toISOString().slice(0, 10);

  // Определяем 6-часовой слот (04, 10, 16, 22), чтобы при частом кроне (например */15) не запускать дважды
  let slotHour = -1;
  if (samaraHour === 4) slotHour = 4;
  else if (samaraHour === 10) slotHour = 10;
  else if (samaraHour === 16) slotHour = 16;
  else if (samaraHour === 22) slotHour = 22;
  if (slotHour < 0) return;

  const slotKey = `autosched:slot:${dayStr}:${slotHour}`;
  if (env.BOT_MEMORY) {
    const already = await env.BOT_MEMORY.get(slotKey);
    if (already) return;
    await env.BOT_MEMORY.put(slotKey, "1", { expirationTtl: 86400 });
  }

  // 1. Анти-пробка: отменяем старые залипшие queued-запуски (> 45 мин)
  let cancelledStale = 0;
  try {
    const qr = await ghApi(env, "/actions/runs?status=queued&per_page=10");
    if (qr.ok) {
      const qd = await qr.json();
      for (const r of qd.workflow_runs || []) {
        const ageMs = nowMs - (Date.parse(r.created_at || "") || nowMs);
        if (ageMs > 45 * 60 * 1000) {
          const cr = await ghApi(env, `/actions/runs/${r.id}/cancel`, { method: "POST" });
          if (cr.ok) cancelledStale++;
        }
      }
    }
  } catch {}

  const triggered = [];
  const failedToStart = [];

  // 2. Облако США — в каждый слот (04, 10, 16, 22 Самара)
  const cloudRes = await toolTriggerWorkflow(env, "cloud_discovery.yml");
  if (cloudRes && cloudRes.ok) triggered.push("☁️ Облако США (EPG + TG + Gemini)");
  else failedToStart.push(`☁️ Cloud (${cloudRes?.error || "error"})`);

  // 3. Домашний ПК: 10:00 (полный аудит + расширение), 04:00 и 16:00 (быстрый ремонт), 22:00 (ПК отдыхает)
  if (slotHour === 10) {
    const pcRes = await toolTriggerWorkflow(env, "discover_and_expand.yml");
    if (pcRes && pcRes.ok) triggered.push("🖥 Полный аудит + новые каналы (ПК)");
    else failedToStart.push(`🖥 Полный аудит (${pcRes?.error || "error"})`);
  } else if (slotHour === 4 || slotHour === 16) {
    const healRes = await toolTriggerWorkflow(env, "update_playlist.yml");
    if (healRes && healRes.ok) triggered.push("🩺 Быстрый ремонт плейлиста (ПК)");
    else failedToStart.push(`🩺 Ремонт (${healRes?.error || "error"})`);
  }

  const startedAt = samaraNowStr();
  if (env.BOT_MEMORY) {
    try {
      await env.BOT_MEMORY.put(
        "autosched:last",
        JSON.stringify({ at: startedAt, hour: slotHour, triggered, failedToStart, cancelledStale })
      );
    } catch {}
  }

  // 4. Отправляем админу точный отчёт о СТАРТЕ (плюс в 10:00 — утреннюю сводку здоровья!)
  if (env.TG_CHAT_ID) {
    const adminId = String(env.TG_CHAT_ID).trim();
    const lines = [
      `🚀 <b>Авто-запуск по расписанию</b> (${startedAt} Самара)`,
      ``,
      `▶️ <b>Запущено:</b>`,
      ...(triggered.length ? triggered.map((x) => `   • ${escHtml(x)}`) : ["   • Ничего"]),
    ];
    if (failedToStart.length) {
      lines.push(``, `⚠️ <b>Не удалось запустить:</b>`, ...failedToStart.map((x) => `   • ${escHtml(x)}`));
    }
    if (cancelledStale > 0) {
      lines.push(``, `🧹 Автоматически снято зависших задач в очереди: <b>${cancelledStale}</b>`);
    }
    if (slotHour === 22) {
      lines.push(``, `🌙 <i>Вечерний слот — домашний ПК не нагружаем.</i>`);
    }

    await tgCall(env, "sendMessage", {
      chat_id: adminId,
      parse_mode: "HTML",
      text: lines.join("\n"),
      reply_markup: { inline_keyboard: [[{ text: "📡 Следить за шагами", callback_data: "jobs_refresh" }]] },
    }).catch(() => {});

    if (slotHour === 10) {
      const digest = await buildFullSystemReport(env);
      await tgCall(env, "sendMessage", {
        chat_id: adminId,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        text: digest,
      }).catch(() => {});
    }
  }
}

// ============================================================
// TELEGRAM MINI APP (HTML + CSS + JS прямо из Cloudflare Worker)
// ============================================================




function samaraNowStr() {
  return new Date(Date.now() + 4 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 16) + " (Самара)";
}

async function getVipStore(env) {
  // Формат в KV home:vip_store: { users: { uid: { name, username, granted_at, plays, pings, last_channel, last_active, revoked } } }
  const out = { users: {} };
  if (!env.BOT_MEMORY) return out;
  try {
    const raw = await env.BOT_MEMORY.get("home:vip_store");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.users === "object") out.users = parsed.users;
    }
    // Миграция со старого списка home:vip если был
    const oldRaw = await env.BOT_MEMORY.get("home:vip");
    if (oldRaw) {
      const arr = JSON.parse(oldRaw);
      if (Array.isArray(arr)) {
        for (const id of arr.map(String)) {
          if (!out.users[id]) {
            out.users[id] = { name: "", username: "", granted_at: samaraNowStr(), plays: 0, pings: 0, last_channel: "", last_active: "", revoked: false };
          }
        }
      }
    }
  } catch {}
  return out;
}

async function saveVipStore(env, store) {
  if (!env.BOT_MEMORY) return;
  await env.BOT_MEMORY.put("home:vip_store", JSON.stringify(store));
  const activeIds = Object.entries(store.users).filter(([, u]) => !u.revoked).map(([id]) => id);
  await env.BOT_MEMORY.put("home:vip", JSON.stringify(activeIds));
}

async function getVipIds(env) {
  const st = await getVipStore(env);
  return Object.entries(st.users).filter(([, u]) => !u.revoked).map(([id]) => id);
}

async function canUseHomeProxy(env, uid) {
  if (!uid) return false;
  if (isAdminChat(env, uid)) return true;
  const st = await getVipStore(env);
  const rec = st.users[String(uid).trim()];
  return Boolean(rec && !rec.revoked);
}

async function recordVipUsage(env, uid, kind, channelName = "") {
  if (!env.BOT_MEMORY || !uid || isAdminChat(env, uid)) return;
  try {
    const st = await getVipStore(env);
    const id = String(uid).trim();
    const rec = st.users[id];
    if (!rec || rec.revoked) return;
    if (kind === "play") rec.plays = (rec.plays || 0) + 1;
    if (kind === "ping") rec.pings = (rec.pings || 0) + 1;
    if (channelName) rec.last_channel = channelName;
    rec.last_active = samaraNowStr();
    await saveVipStore(env, st);
  } catch {}
}

async function getActiveHomeProxyInfo(env) {
  let kvUrl = "";
  let kvLan = "";
  let kvTs = 0;
  if (env.BOT_MEMORY) {
    try {
      const raw = await env.BOT_MEMORY.get("home:proxy");
      if (raw) {
        const obj = JSON.parse(raw);
        if (obj.url && Date.now() - (obj.ts || 0) < 24 * 60 * 60 * 1000) {
          kvUrl = String(obj.url).replace(/\/+$/, "");
          kvLan = String(obj.lanUrl || "").trim().replace(/\/+$/, "");
          kvTs = Number(obj.ts || 0);
        }
      }
    } catch {}
  }

  // Раз в 3 минуты сверяем адрес из GitHub без лишних записей в KV (экономия бесплатной квоты!)
  if (Date.now() - LAST_GH_PROXY_CHK > 180 * 1000) {
    LAST_GH_PROXY_CHK = Date.now();
    try {
      const ghRaw = await fetchRawFile(env, ".home_proxy_state.json");
      if (ghRaw) {
        const ghObj = JSON.parse(ghRaw);
        const ghUrl = String(ghObj.url || "").trim().replace(/\/+$/, "");
        const ghLan = String(ghObj.lanUrl || "").trim().replace(/\/+$/, "") || kvLan;
        const ghTs = Number(ghObj.ts || 0);
        if (ghUrl && ghTs > kvTs && (ghUrl !== kvUrl || ghLan !== kvLan)) {
          if (env.BOT_MEMORY) {
            await env.BOT_MEMORY.put("home:proxy", JSON.stringify({ url: ghUrl, lanUrl: ghLan, ts: ghTs }), { expirationTtl: 86400 });
          }
          return { url: ghUrl, lanUrl: ghLan };
        }
      }
    } catch {}
  }
  return { url: kvUrl, lanUrl: kvLan };
}

async function getActiveHomeProxy(env) {
  const info = await getActiveHomeProxyInfo(env);
  return info.url;
}

function isSafePublicStreamUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || "").trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = (u.hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
    if (!h || h === "localhost" || h.endsWith(".local") || h === "::1") return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return false;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return false;
    return true;
  } catch {
    return false;
  }
}

function timingSafeStrEq(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (!sa || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

async function verifyTvAuthorized(env, request, url, bodyObj) {
  const adminTok = await makeAdminAppToken(env);
  if (!adminTok) return true;
  const hdrKey = request.headers.get("X-Akivra-Key") || "";
  const qKey = url.searchParams.get("k") || url.searchParams.get("a") || "";
  const bKey = (bodyObj && (bodyObj.k || bodyObj.a)) ? String(bodyObj.k || bodyObj.a) : "";
  const candidate = String(hdrKey || qKey || bKey || "").trim();
  if (candidate && timingSafeStrEq(candidate, adminTok)) return true;
  if (bodyObj && (bodyObj.initData || bodyObj.a)) {
    const adm = await verifyAdminRequest(env, bodyObj.initData || "", bodyObj.a || "");
    if (adm) return true;
  }
  return false;
}

async function signProxyUrl(env, targetUrl) {
  const secret = String(env.TG_BOT_TOKEN || "akivra").trim();
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(targetUrl)));
  return [...sig].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}


async function pushToHomeProxySse(env, cmd) {
  try {
    if (!env.BOT_MEMORY) return;
    const raw = await env.BOT_MEMORY.get("home:proxy");
    if (!raw) return;
    let base = "";
    try {
      const obj = JSON.parse(raw);
      base = String(obj.url || "").trim().replace(/\/+$/, "");
    } catch {
      base = String(raw).trim().replace(/\/+$/, "");
    }
    if (!base.startsWith("http")) return;
    const auth = await signProxyUrl(env, "home_proxy_push");
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    await fetch(`${base}/push`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ auth, cmd }),
      signal: ctrl.signal,
    }).catch(() => {});
    clearTimeout(t);
  } catch {}
}


async function sendTvRemoteCmd(env, cmdObj) {
  if (!env.BOT_MEMORY) return;
  await env.BOT_MEMORY.put("tv:remote_cmd", JSON.stringify(cmdObj));
  await pushToHomeProxySse(env, cmdObj);
}

async function handleStreamProxy(env, request, url) {
  const target = url.searchParams.get("u") || "";
  const sig = url.searchParams.get("s") || "";
  if (!target.startsWith("http://") && !target.startsWith("https://")) {
    return new Response("Bad URL", { status: 400 });
  }
  const expected = await signProxyUrl(env, target);
  if (sig !== expected) {
    return new Response("Forbidden", { status: 403 });
  }

  const useHome = url.searchParams.get("h") === "1";
  if (useHome) {
    const homeProxy = await getActiveHomeProxy(env);
    if (homeProxy) {
      try {
        const relayUrl = `${homeProxy}/proxy?u=${encodeURIComponent(target)}&s=${sig}`;
        const hResp = await fetch(relayUrl, {
          headers: { "X-Pinggy-No-Screen": "1", "User-Agent": "AkivraRelay/1.0", Accept: "*/*" },
          redirect: "follow",
        });
        if (hResp.ok) {
          const hType = (hResp.headers.get("content-type") || "").toLowerCase();
          if (hType.includes("mpegurl") || hType.includes("text/plain")) {
            const rawM3u = await hResp.text();
            if (rawM3u.includes("#EXTM3U")) {
              const rewritten = rawM3u.replace(/https?:\/\/[^\/\s"']+\/proxy\?/gi, `${url.origin}/api/proxy?h=1&`);
              return new Response(rewritten, {
                status: 200,
                headers: {
                  "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
                  "Access-Control-Allow-Origin": "*",
                  "Cache-Control": "no-store",
                },
              });
            }
          }
          return new Response(hResp.body, {
            status: hResp.status,
            headers: {
              "Content-Type": hResp.headers.get("content-type") || "video/mp2t",
              "X-Stream-Kind": hResp.headers.get("x-stream-kind") || "mpegts",
              "Access-Control-Allow-Origin": "*",
              "Access-Control-Expose-Headers": "X-Stream-Kind",
              "Cache-Control": "no-store",
            },
          });
        } else if (hResp.status >= 400 && hResp.status < 600) {
          return new Response(await hResp.text(), {
            status: hResp.status,
            headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
          });
        }
      } catch {}
    }
  }

  const ua = target.toLowerCase().includes("ngenix.net")
    ? "WINK"
    : "Mozilla/5.0 (SmartHub; SMART-TV; U; Linux/SmartTV) AppleWebKit/537.36";

  try {
    const upstream = await fetch(target, {
      headers: { "User-Agent": ua, Accept: "*/*" },
      redirect: "follow",
    });
    if (!upstream.ok) {
      return new Response(`Upstream HTTP ${upstream.status}`, {
        status: upstream.status,
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    }
    const finalUrl = upstream.url || target;
    const ctype = (upstream.headers.get("content-type") || "").toLowerCase();
    const clen = Number(upstream.headers.get("content-length") || "0");
    let isM3u8 =
      ctype.includes("mpegurl") ||
      ctype.includes("x-mpegurl") ||
      ctype.includes("text/plain") ||
      finalUrl.toLowerCase().split("?")[0].endsWith(".m3u8");
    let preloadedText = null;
    if (!isM3u8 && (clen > 0 && clen < 200000)) {
      const buf = new Uint8Array(await upstream.arrayBuffer());
      const head = new TextDecoder("utf-8", { fatal: false }).decode(buf.slice(0, 64));
      if (head.includes("#EXTM3U")) {
        isM3u8 = true;
        preloadedText = new TextDecoder("utf-8", { fatal: false }).decode(buf);
      } else {
        return new Response(buf, {
          status: upstream.status,
          headers: {
            "Content-Type": upstream.headers.get("content-type") || "video/mp2t",
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-store",
          },
        });
      }
    }

    if (isM3u8) {
      const text = preloadedText !== null ? preloadedText : await upstream.text();
      const lines = text.split(/\r?\n/);
      const outLines = [];
      for (const rawLine of lines) {
        const ln = rawLine.trim();
        if (!ln) {
          outLines.push("");
          continue;
        }
        if (ln.startsWith("#")) {
          // Переписываем URI="..." внутри тегов вроде #EXT-X-MEDIA
          if (ln.includes('URI="')) {
            let rewritten = ln;
            const matches = [...ln.matchAll(/URI="([^"]+)"/g)];
            for (const m of matches) {
              const absU = new URL(m[1], finalUrl).toString();
              const s2 = await signProxyUrl(env, absU);
              const px = `${url.origin}/api/proxy?u=${encodeURIComponent(absU)}&s=${s2}`;
              rewritten = rewritten.replace(m[0], `URI="${px}"`);
            }
            outLines.push(rewritten);
          } else {
            outLines.push(ln);
          }
          continue;
        }
        const absUrl = new URL(ln, finalUrl).toString();
        const s2 = await signProxyUrl(env, absUrl);
        outLines.push(`${url.origin}/api/proxy?u=${encodeURIComponent(absUrl)}&s=${s2}`);
      }
      return new Response(outLines.join("\n"), {
        headers: {
          "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
        },
      });
    }

    // Видеосегменты .ts / поток отдаём напрямую стримингом с CORS-заголовком
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("content-type") || "video/mp2t",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return new Response(`Proxy error: ${e}`, { status: 502, headers: { "Access-Control-Allow-Origin": "*" } });
  }
}

async function makeAdminAppToken(env) {
  return signProxyUrl(env, "admin_app:" + String(env.TG_CHAT_ID || "").trim());
}

async function verifyAdminRequest(env, initData, adminToken) {
  if (adminToken) {
    const exp = await makeAdminAppToken(env);
    if (adminToken === exp) return { id: String(env.TG_CHAT_ID || "").trim(), via: "token" };
  }
  const u = await verifyTelegramInitData(env, initData);
  if (u && isAdminChat(env, String(u.id))) return u;
  return null;
}

async function verifyTelegramInitData(env, initData) {
  const token = String(env.TG_BOT_TOKEN || "").trim();
  if (!initData || !token) return null;
  const enc = new TextEncoder();
  async function checkMap(map) {
    const hash = map.get("hash");
    if (!hash) return null;
    map.delete("hash");
    const pairs = [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `${k}=${v}`).join("\n");
    const secretKey = await crypto.subtle.importKey("raw", enc.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const secretBytes = await crypto.subtle.sign("HMAC", secretKey, enc.encode(token));
    const checkKey = await crypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", checkKey, enc.encode(pairs)));
    const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (hex !== hash) return null;
    const authDate = parseInt(map.get("auth_date") || "0", 10);
    if (authDate > 0 && Math.abs(Math.floor(Date.now() / 1000) - authDate) > 86400) return null;
    const userJson = map.get("user");
    return userJson ? JSON.parse(userJson) : null;
  }
  try {
    const m1 = new Map(new URLSearchParams(initData).entries());
    const u1 = await checkMap(m1);
    if (u1) return u1;
    const m2 = new Map();
    for (const part of String(initData).split("&")) {
      const eq = part.indexOf("=");
      if (eq !== -1) m2.set(decodeURIComponent(part.slice(0, eq)), decodeURIComponent(part.slice(eq + 1)));
    }
    return await checkMap(m2);
  } catch {
    return null;
  }
}

function buildMiniAppHtml(origin) {
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"/>
<title>Akivra Remote &amp; Admin</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
  :root{--bg:#090d16;--card:#121926;--card2:#192336;--border:#24324a;--text:#eef4fc;--muted:#8899b4;--accent:#3b82f6;--ok:#22c55e;--warn:#f59e0b;--err:#ef4444;--purp:#8b5cf6;}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}
  body{margin:0;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding-bottom:78px;overscroll-behavior:none;}
  .page{display:none;padding:12px;max-width:680px;margin:0 auto;}
  .page.active{display:block;animation:fadeIn .16s ease;}
  @keyframes fadeIn{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}
  .glass{background:linear-gradient(145deg,rgba(25,35,54,.95),rgba(14,20,33,.95));border:1px solid var(--border);border-radius:16px;padding:13px;margin-bottom:11px;box-shadow:0 8px 24px rgba(0,0,0,.32);}
  .hdr{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;}
  .hdr h1{margin:0;font-size:17px;font-weight:800;letter-spacing:-.2px;}
  .pill{font-size:11px;padding:3px 9px;border-radius:99px;background:rgba(59,130,246,.16);color:#93c5fd;border:1px solid rgba(59,130,246,.35);font-weight:700;white-space:nowrap;}
  .pill.ok{background:rgba(34,197,94,.16);color:#86efac;border-color:rgba(34,197,94,.38);}
  .pill.err{background:rgba(239,68,68,.16);color:#fca5a5;border-color:rgba(239,68,68,.38);}
  .pill.warn{background:rgba(245,158,11,.16);color:#fcd34d;border-color:rgba(245,158,11,.38);}
  .row{display:flex;align-items:center;gap:7px;}
  .btn{border:1px solid var(--border);background:var(--card2);color:var(--text);padding:9px 11px;border-radius:11px;font-size:13px;font-weight:650;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;transition:transform .08s,background .15s;user-select:none;}
  .btn:active{transform:scale(.96);}
  .btn.pri{background:linear-gradient(135deg,#2563eb,#3b82f6);border-color:#60a5fa;color:#fff;}
  .btn.ok{background:rgba(34,197,94,.18);border-color:rgba(34,197,94,.45);color:#86efac;}
  .btn.warn{background:rgba(245,158,11,.18);border-color:rgba(245,158,11,.45);color:#fcd34d;}
  .btn.err{background:rgba(239,68,68,.18);border-color:rgba(239,68,68,.45);color:#fca5a5;}
  .btn.purp{background:rgba(139,92,246,.2);border-color:rgba(139,92,246,.45);color:#c4b5fd;}
  .btn.active{background:rgba(59,130,246,.28);border-color:#60a5fa;color:#fff;}
  .btn.sm{padding:6px 9px;font-size:12px;border-radius:9px;}
  .btn.xs{padding:4px 8px;font-size:11px;border-radius:8px;}
  input,textarea{width:100%;background:#0d1422;border:1px solid var(--border);color:var(--text);padding:10px 12px;border-radius:11px;font-size:14px;outline:none;}
  input:focus,textarea:focus{border-color:var(--accent);}
  /* Live TV Card */
  .tv-live{background:linear-gradient(135deg,rgba(30,41,66,.96),rgba(15,23,42,.98));border:1px solid rgba(59,130,246,.4);border-radius:16px;padding:13px;margin-bottom:11px;}
  .tv-dot{width:9px;height:9px;border-radius:50%;display:inline-block;margin-right:6px;background:#64748b;}
  .tv-dot.on{background:#22c55e;box-shadow:0 0 10px #22c55e;}
  .tv-now-ch{font-size:16px;font-weight:800;margin:4px 0 3px;line-height:1.25;}
  .tv-meta{font-size:12px;color:var(--muted);display:flex;flex-wrap:wrap;gap:6px;align-items:center;}
  /* Remote Pad */
  .rpad{display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin-top:10px;}
  .rpad4{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:7px;}
  .rbtn{background:#162033;border:1px solid #2a3b58;color:#e2e8f0;padding:11px 6px;border-radius:12px;font-size:12px;font-weight:700;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;transition:transform .08s,background .12s;}
  .rbtn:active{transform:scale(.94);background:#22314d;}
  .rbtn.big{padding:12px 6px;font-size:13px;background:#1c2942;}
  .rbtn.live{background:rgba(239,68,68,.18);border-color:rgba(239,68,68,.45);color:#fca5a5;}
  .rbtn.mir{background:rgba(245,158,11,.16);border-color:rgba(245,158,11,.4);color:#fcd34d;}
  /* Cats & Channels */
  .cats{display:flex;gap:6px;overflow-x:auto;padding:2px 0 8px;scrollbar-width:none;}
  .cats::-webkit-scrollbar{display:none;}
  .cat{flex:0 0 auto;padding:6px 11px;border-radius:99px;background:var(--card);border:1px solid var(--border);font-size:12px;font-weight:600;color:var(--muted);cursor:pointer;white-space:nowrap;}
  .cat.active{background:var(--accent);border-color:#60a5fa;color:#fff;}
  .ch{background:var(--card);border:1px solid var(--border);border-radius:13px;padding:10px 11px;margin-bottom:8px;}
  .ch-top{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;}
  .ch-name{font-size:14px;font-weight:750;line-height:1.25;}
  .ch-sub{font-size:11px;color:var(--muted);margin-top:2px;display:flex;flex-wrap:wrap;gap:5px;align-items:center;}
  .ch-epg{font-size:11.5px;color:#93c5fd;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .ch-acts{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;}
  .tag{font-size:10px;padding:2px 6px;border-radius:6px;background:rgba(148,163,184,.12);color:#cbd5e1;font-weight:700;}
  .tag.a{background:rgba(34,197,94,.16);color:#86efac;}
  .tag.hd{background:rgba(59,130,246,.18);color:#93c5fd;}
  /* KPIs & Monitoring */
  .kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;}
  .kpi{background:#0e1524;border:1px solid var(--border);border-radius:12px;padding:10px 8px;text-align:center;}
  .kpi b{display:block;font-size:18px;font-weight:800;}
  .kpi span{font-size:11px;color:var(--muted);}
  .log-item{font-size:12px;padding:7px 9px;border-radius:9px;background:#0e1524;border:1px solid #1e2b42;margin-bottom:6px;line-height:1.35;}
  .bar-bg{height:6px;background:#1e293b;border-radius:99px;overflow:hidden;margin-top:4px;}
  .bar-fg{height:100%;background:linear-gradient(90deg,#3b82f6,#22c55e);border-radius:99px;}
  /* Bottom Nav */
  .bnav{position:fixed;bottom:0;left:0;right:0;background:rgba(10,15,26,.96);backdrop-filter:blur(12px);border-top:1px solid var(--border);display:flex;justify-content:space-around;padding:7px 6px calc(7px + env(safe-area-inset-bottom));z-index:40;}
  .nb{flex:1;background:none;border:none;color:var(--muted);font-size:11px;font-weight:700;display:flex;flex-direction:column;align-items:center;gap:2px;cursor:pointer;padding:4px 2px;border-radius:10px;}
  .nb .ic{font-size:18px;line-height:1.1;}
  .nb.active{color:#60a5fa;background:rgba(59,130,246,.1);}
  .toast{position:fixed;top:12px;left:50%;transform:translateX(-50%) translateY(-80px);background:#1e293b;color:#fff;padding:9px 15px;border-radius:99px;font-size:13px;font-weight:700;border:1px solid #475569;box-shadow:0 10px 30px rgba(0,0,0,.5);z-index:100;transition:transform .22s ease;max-width:92vw;text-align:center;}
  .toast.show{transform:translateX(-50%) translateY(0);}
  .sec-t{font-size:13px;font-weight:800;color:#cbd5e1;margin:0 0 8px;display:flex;align-items:center;justify-content:space-between;gap:8px;}
  .muted{color:var(--muted);font-size:12px;}
  .chat-box{max-height:220px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;margin-bottom:8px;}
  .msg{padding:8px 10px;border-radius:11px;font-size:12.5px;line-height:1.4;white-space:pre-wrap;word-break:break-word;}
  .msg.u{align-self:flex-end;background:#2563eb;color:#fff;max-width:86%;}
  .msg.b{align-self:flex-start;background:#162033;border:1px solid var(--border);max-width:94%;}
  .devs{display:flex;gap:6px;overflow-x:auto;margin:6px 0 8px;scrollbar-width:none;}
  .devs::-webkit-scrollbar{display:none;}
  .dev-chip{flex:0 0 auto;padding:4px 9px;border-radius:99px;font-size:11px;font-weight:700;background:#0e1627;border:1px solid #263652;color:#94a3b8;cursor:pointer;}
  .dev-chip.active{background:rgba(59,130,246,.22);border-color:#60a5fa;color:#fff;}
  .sheet-bg{display:none;position:fixed;inset:0;background:rgba(4,7,14,.78);z-index:80;align-items:flex-end;justify-content:center;}
  .sheet-bg.open{display:flex;}
  .sheet{background:#11192a;border-top:1px solid #2d4061;border-radius:18px 18px 0 0;width:100%;max-width:680px;max-height:78vh;display:flex;flex-direction:column;padding:14px;}
  .sheet-body{overflow-y:auto;margin-top:8px;padding-bottom:10px;}
</style>
</head>
<body>
<div class="toast" id="toast"></div>

<!-- TAB 1: ПУЛЬТ И КАНАЛЫ -->
<div id="p-remote" class="page active">
  <div class="tv-live">
    <div class="hdr" style="margin-bottom:6px;">
      <div class="row" style="gap:4px;">
        <span class="tv-dot" id="tvDot"></span>
        <span style="font-size:12px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;color:#93c5fd;" id="tvStatusTxt">ТВ в ожидании</span>
      </div>
      <span class="pill" id="verPill">v14.4</span>
    </div>
    <div class="devs" id="devChips" style="display:none;"></div>
    <div class="tv-now-ch" id="tvNowCh">Нет активного эфира</div>
    <div class="tv-meta" id="tvNowMeta">Откройте Akivra TV на телевизоре или в браузере</div>
    <div class="row" style="margin-top:10px;">
      <button class="btn pri" style="flex:1" onclick="openAkivraTv('')">📺 Открыть Akivra TV</button>
      <button class="btn sm" title="Обновить статус ТВ" onclick="refreshTvState(true)">🔄</button>
      <button class="btn sm" id="toastTvBtn" style="display:none" title="Отправить сообщение на экран ТВ" onclick="sendToastToTv()">💬</button>
    </div>
    <div id="remotePadWrap" style="display:none;">
      <div class="rpad">
        <button class="rbtn big" onclick="sendRemote('ch_down')">⬇️ CH −</button>
        <button class="rbtn big" onclick="sendRemote('prev_ch')">↩️ PRE-CH</button>
        <button class="rbtn big" onclick="sendRemote('ch_up')">⬆️ CH +</button>
      </div>
      <div class="rpad4">
        <button class="rbtn mir" onclick="sendRemote('mirror_next')">⚡<span>Зеркало</span></button>
        <button class="rbtn" onclick="sendRemote('archive_step',{deltaMin:-5})">⏪<span>−5 мин</span></button>
        <button class="rbtn live" onclick="sendRemote('archive_step',{deltaMin:0})">🔴<span>LIVE</span></button>
        <button class="rbtn" onclick="sendRemote('archive_step',{deltaMin:5})">⏩<span>+5 мин</span></button>
      </div>
      <div class="rpad4">
        <button class="rbtn" onclick="sendRemote('mute')">🔇<span>Звук</span></button>
        <button class="rbtn" onclick="sendRemote('aspect')">📐<span>Экран</span></button>
        <button class="rbtn" onclick="sendRemote('sleep')">🌙<span>Сон</span></button>
        <button class="rbtn" onclick="sendRemote('reload')">🔄<span>Обновить</span></button>
      </div>
    </div>
  </div>

  <div class="row" id="aiCastRow" style="display:none;margin-bottom:7px;">
    <input id="aiCastInp" placeholder="✨ ИИ-пульт: что включить? (боевик, футбол, комедия...)" onkeydown="if(event.key==='Enter')runAiCastTv()"/>
    <button class="btn purp sm" style="white-space:nowrap;" onclick="runAiCastTv()">✨ На ТВ</button>
  </div>
  <div id="aiPicksBox" style="display:none;margin-bottom:8px;"></div>
  <div class="row" style="margin-bottom:7px;">
    <input id="q" placeholder="🔍 Быстрый поиск канала (раскладка исправляется)..." oninput="renderChannels()"/>
    <button id="archBtn" class="btn sm" title="Только с архивом" onclick="toggleArch()">⏪</button>
    <button id="hdBtn" class="btn sm" title="Только HD/4K" onclick="toggleHd()">HD</button>
  </div>
  <div class="cats" id="cats"></div>
  <div class="row" style="justify-content:space-between;margin-bottom:7px;">
    <span class="muted" id="foundLbl">Загрузка...</span>
    <span class="muted" id="kpiMini"></span>
  </div>
  <div id="chList"></div>
</div>

<!-- TAB 2: ИЗБРАННОЕ И ПРИВАТ -->
<div id="p-favs" class="page">
  <div class="glass">
    <div class="sec-t">
      <span>⭐ Избранные каналы</span>
      <button class="btn pri xs" id="syncFavBtn" style="display:none" onclick="syncFavsToTv()">🔄 На ТВ</button>
    </div>
    <div id="favList" class="muted">Загрузка...</div>
  </div>

  <div class="glass" id="privateCard" style="display:none;">
    <div class="sec-t">
      <span>🔐 Приватные плейлисты (только KV)</span>
      <span class="pill ok" id="privCountPill">0</span>
    </div>
    <div class="muted" style="margin-bottom:8px;">Хранятся в закрытом Cloudflare KV — никогда не попадают на GitHub. Автопроверка идёт бережно через ваш мини-ПК в Самаре (раз в 6ч), мёртвые приватные потоки автоматически подменяются живыми резервами.</div>
    <div id="privHealthBar" class="muted" style="font-size:12px;margin-bottom:8px;display:none;"></div>
    <div id="privList" style="margin-bottom:10px;"></div>
    <div id="mergedM3uRow" style="display:none;margin-bottom:10px;gap:6px;" class="row">
      <button class="btn pri sm" style="flex:1;" onclick="copyMergedM3u()">📋 Единый M3U (Приват + Паблик)</button>
      <button class="btn ok sm" id="privCheckBtn" onclick="checkPrivateNow()">🩺 Проверить</button>
    </div>
    <div class="row" style="margin-bottom:6px;">
      <input id="privName" placeholder="Название (напр. Мой VIP)" style="flex:1"/>
    </div>
    <div class="row">
      <input id="privUrl" placeholder="https://... ссылка на .m3u / .m3u8" style="flex:1"/>
      <button class="btn ok sm" onclick="addPrivatePl()">➕ Добавить</button>
    </div>
    <div style="margin-top:11px;padding-top:10px;border-top:1px solid var(--border);">
      <div class="muted" style="margin-bottom:6px;">📺 Привязать телевизор (нажмите «🔐 Приват» на экране ТВ):</div>
      <div class="row">
        <input id="pairCodeInp" inputmode="numeric" maxlength="6" placeholder="6-значный код с ТВ (напр. 482913)" style="flex:1"/>
        <button class="btn pri sm" onclick="approvePairCode()">🔗 Привязать ТВ</button>
      </div>
    </div>
  </div>

  <div class="glass" id="remCard" style="display:none;">
    <div class="sec-t">
      <span>🔔 Напоминания о передачах</span>
      <span class="pill" id="remCountPill">0</span>
    </div>
    <div id="remList" class="muted">Нет запланированных напоминаний</div>
  </div>

  <div class="glass">
    <div class="sec-t"><span>🎯 Охотник за каналами</span></div>
    <div class="muted" style="margin-bottom:8px;">Напишу в Telegram, как только нужный канал появится в плейлисте.</div>
    <div class="row" style="margin-bottom:8px;">
      <input id="watchInp" placeholder="Название канала..." onkeydown="if(event.key==='Enter')addWatch()"/>
      <button class="btn pri sm" onclick="addWatch()">🎯</button>
    </div>
    <div id="watchList" class="muted">Пусто</div>
  </div>
</div>

<!-- TAB 3: МОНИТОРИНГ -->
<div id="p-stats" class="page">
  <div class="glass">
    <div class="sec-t"><span>📊 Сводка плейлиста</span><span class="pill" id="pcStatusPill">ПК: —</span></div>
    <div class="kpis">
      <div class="kpi"><b id="kTotal">—</b><span>Каналов</span></div>
      <div class="kpi"><b id="kArch" style="color:#4ade80">—</b><span>⏪ Архив</span></div>
      <div class="kpi"><b id="kLive" style="color:#60a5fa">—</b><span>📡 Live</span></div>
    </div>
    <div class="muted" id="schedNextLbl" style="margin-top:9px;text-align:center;"></div>
  </div>

  <div class="glass" id="deadCard" style="display:none;">
    <div class="sec-t">
      <span>🚨 Проблемные каналы с ТВ</span>
      <button class="btn xs err" onclick="clearDeadLog()">🧹 Очистить</button>
    </div>
    <div id="deadList" class="muted">Ошибок с ТВ нет</div>
  </div>

  <div class="glass" id="telCard" style="display:none;">
    <div class="sec-t"><span>🧠 Телеметрия и самообучение</span></div>
    <div id="telLogs" class="muted">Событий пока нет</div>
  </div>

  <div class="glass">
    <div class="sec-t"><span>📂 Категории</span></div>
    <div id="catStats"></div>
  </div>

  <div class="glass">
    <div class="sec-t"><span>📝 Последние обновления GitHub</span></div>
    <div id="commitList" class="muted">Загрузка...</div>
  </div>
</div>

<!-- TAB 4: АДМИНКА -->
<div id="p-admin" class="page">
  <div class="glass">
    <div class="sec-t">
      <span>⚙️ GitHub Actions (Live)</span>
      <button class="btn xs" onclick="loadLiveJobs()">🔄</button>
    </div>
    <div class="row" style="flex-wrap:wrap;margin-bottom:9px;">
      <button class="btn pri sm" style="flex:1" onclick="adminRun('discover_and_expand.yml')">🔍 Поиск + сборка</button>
      <button class="btn ok sm" style="flex:1" onclick="adminRun('update_playlist.yml')">🔄 Обновить M3U</button>
    </div>
    <div id="jobsList" class="muted">Загрузка...</div>
  </div>

  <div class="glass">
    <div class="sec-t"><span>🏠 Домашний прокси (Tuna / Самара)</span><span class="pill" id="homePill">—</span></div>
    <div class="row">
      <input id="homeInp" placeholder="https://xxxx.a.2na.am"/>
      <button class="btn pri sm" onclick="saveHomeTunnel()">💾</button>
    </div>
  </div>

  <div class="glass">
    <div class="sec-t"><span>⏰ Автоматизация и ИИ</span></div>
    <div class="row" style="justify-content:space-between;margin-bottom:8px;">
      <span style="font-size:13px;" id="autoSchedTxt">Авто-расписание: —</span>
      <button class="btn sm" id="autoSchedBtn" onclick="toggleAutoSched()">Переключить</button>
    </div>
    <div class="row" style="justify-content:space-between;">
      <span style="font-size:13px;" id="guestAiTxt">Гостевой ИИ: —</span>
      <button class="btn sm" id="guestAiBtn" onclick="toggleGuestAi()">Переключить</button>
    </div>
  </div>

  <div class="glass">
    <div class="sec-t"><span>🤖 ИИ-Ассистент и задачи</span></div>
    <div class="chat-box" id="chatBox"></div>
    <div class="row" style="margin-bottom:7px;">
      <input id="aiInp" placeholder="Спросить или дать команду ИИ..." onkeydown="if(event.key==='Enter')sendMiniChat()"/>
      <button class="btn pri sm" onclick="sendMiniChat()">➤</button>
    </div>
    <div class="row">
      <input id="aiTaskInp" placeholder="Задача для GitHub AI Maintainer..." onkeydown="if(event.key==='Enter')sendAiTask()"/>
      <button class="btn purp sm" onclick="sendAiTask()">🚀 PR</button>
    </div>
  </div>

  <div class="glass">
    <div class="sec-t"><span>👥 VIP и доступ</span><button class="btn xs" onclick="loadVipUsers()">🔄</button></div>
    <div class="row" style="margin-bottom:8px;">
      <input id="vipAddInp" placeholder="Telegram ID пользователя..."/>
      <button class="btn ok sm" onclick="addVipById()">➕ VIP</button>
    </div>
    <div id="vipList" class="muted">Загрузка...</div>
  </div>

  <div class="glass">
    <div class="sec-t">
      <span>🎨 Категории ТВ и Родительский PIN</span>
      <button class="btn ok xs" onclick="saveUiPrefsMini()">💾 Сохранить</button>
    </div>
    <div class="row" style="margin-bottom:8px;">
      <input id="pinCodeInp" inputmode="numeric" maxlength="4" placeholder="4-значный PIN (пусто = выкл)" style="flex:1"/>
      <button class="btn pri sm" onclick="downloadKvBackup()">💾 Бэкап KV</button>
    </div>
    <div class="muted" style="margin-bottom:6px;font-size:11px;">📌 закрепить сверху • 👁 скрыть • 🔒 закрыть PIN-кодом</div>
    <div id="catPrefsList" style="max-height:220px;overflow-y:auto;"></div>
  </div>

  <div class="glass">
    <div class="sec-t"><span>🔀 Pull Requests</span><button class="btn xs" onclick="loadPrs()">🔄</button></div>
    <div id="prList" class="muted">Загрузка...</div>
  </div>
</div>

<!-- EPG ARCHIVE SHEET -->
<div class="sheet-bg" id="epgSheet" onclick="if(event.target===this)closeEpgSheet()">
  <div class="sheet">
    <div class="hdr" style="margin-bottom:4px;">
      <h1 id="epgSheetTitle" style="font-size:15px;">📅 Архив канала</h1>
      <button class="btn xs" onclick="closeEpgSheet()">✕</button>
    </div>
    <div class="muted" style="font-size:11.5px;">Нажмите на прошедшую передачу — телевизор сразу включит её с начала.</div>
    <div class="sheet-body" id="epgSheetBody">Загрузка программы...</div>
  </div>
</div>

<!-- BOTTOM NAV -->
<nav class="bnav">
  <button class="nb active" data-t="remote" onclick="goTab('remote',this)"><span class="ic">🎮</span>Пульт</button>
  <button class="nb" data-t="favs" onclick="goTab('favs',this)"><span class="ic">⭐</span>Избранное</button>
  <button class="nb" data-t="stats" onclick="goTab('stats',this)"><span class="ic">📊</span>Мониторинг</button>
  <button class="nb" id="navAdmin" data-t="admin" style="display:none" onclick="goTab('admin',this)"><span class="ic">⚙️</span>Админка</button>
</nav>

<script>
const ORIGIN = ${JSON.stringify(origin)};
const tg = window.Telegram && window.Telegram.WebApp;
if (tg) { try { tg.ready(); tg.expand(); tg.setHeaderColor("#090d16"); tg.setBackgroundColor("#090d16"); } catch(e){} }

const URL_P = new URLSearchParams(location.search);
const ADMIN_TOK = URL_P.get("a") || "";
let STATE = { total:0, archive:0, live:0, isAdmin:false, tvUrl: ORIGIN + "/tv", tvState:null, favs:[], watch:[], categories:[], channels:[], reportedDead:[], privatePlaylists:[], commits:[], runs:[], telemetry:null };
let CAT_KEYS = ["ALL"];
let activeCat = "ALL";
let archOnly = false;
let hdOnly = false;
let activeTab = "remote";
let tvPollTimer = null;
let targetDevice = "all";

function getInitData(){ return (tg && tg.initData) ? tg.initData : ""; }
function haptic(t="light"){ try{ tg && tg.HapticFeedback && tg.HapticFeedback.impactOccurred(t); }catch(e){} }
function esc(s){ return String(s||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
function norm(s){ return String(s||"").toLowerCase().replace(/ё/g,"е").replace(/[^a-zа-я0-9]+/gi," ").trim(); }
function toast(msg){
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(()=>el.classList.remove("show"), 2600);
}

const EN_RU = {"q":"й","w":"ц","e":"у","r":"к","t":"е","y":"н","u":"г","i":"ш","o":"щ","p":"з","[":"х","]":"ъ","a":"ф","s":"ы","d":"в","f":"а","g":"п","h":"р","j":"о","k":"л","l":"д",";":"ж","'":"э","z":"я","x":"ч","c":"с","v":"м","b":"и","n":"т","m":"ь",",":"б",".":"ю"};
const RU_EN = Object.fromEntries(Object.entries(EN_RU).map(([k,v])=>[v,k]));
function fixLayout(s){
  const low = String(s||"").toLowerCase();
  return {
    ru: [...low].map(c=>EN_RU[c]||c).join(""),
    en: [...low].map(c=>RU_EN[c]||c).join("")
  };
}

function goTab(name, btn){
  haptic();
  activeTab = name;
  document.querySelectorAll(".page").forEach(p=>p.classList.remove("active"));
  document.querySelectorAll(".nb").forEach(b=>b.classList.remove("active"));
  const p = document.getElementById("p-" + name);
  if (p) p.classList.add("active");
  if (btn) btn.classList.add("active");
  if (name === "admin" && STATE.isAdmin) {
    renderCatPrefs(); loadLiveJobs(); loadHomeTunnel(); loadAutoSched(); loadGuestAiCard(); loadVipUsers(); loadPrs();
  }
  if (name === "remote") refreshTvState(false);
}

function openAkivraTv(chName){
  haptic("medium");
  const base = STATE.tvUrl || (ORIGIN + "/tv");
  const target = chName ? (base + "#ch=" + encodeURIComponent(chName)) : base;
  if (tg && tg.openLink) { try { tg.openLink(target); return; } catch(e){} }
  window.open(target, "_blank");
}

async function adminCall(payload){
  const r = await fetch(ORIGIN + "/api/admin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, initData: getInitData(), a: ADMIN_TOK })
  });
  return r.json();
}

function selectDevice(id){
  haptic();
  targetDevice = id || "all";
  renderTvState(STATE.tvState);
}

function renderTvState(st){
  const dot = document.getElementById("tvDot");
  const statusTxt = document.getElementById("tvStatusTxt");
  const nowCh = document.getElementById("tvNowCh");
  const nowMeta = document.getElementById("tvNowMeta");
  const devBox = document.getElementById("devChips");
  const devs = (st && Array.isArray(st.devices)) ? st.devices : [];
  if (devs.length > 0) {
    devBox.style.display = "flex";
    const chips = ['<button class="dev-chip' + (targetDevice === "all" ? ' active' : '') + '" data-did="all" onclick="selectDevice(this.dataset.did)">📡 Все (' + devs.filter(d=>d.online).length + ')</button>'];
    devs.forEach(d => {
      const icon = (d.deviceId || "").startsWith("tv_") ? "📺" : "💻";
      chips.push('<button class="dev-chip' + (targetDevice === d.deviceId ? ' active' : '') + '" data-did="' + esc(d.deviceId) + '" onclick="selectDevice(this.dataset.did)">' + icon + ' ' + esc(d.deviceName || "Экран") + (d.online ? ' 🟢' : ' ⚪') + '</button>');
    });
    devBox.innerHTML = chips.join("");
  } else {
    devBox.style.display = "none";
  }
  const cur = (targetDevice !== "all" && devs.find(d => d.deviceId === targetDevice)) || devs.find(d => d.online) || st;
  if (cur && cur.online) {
    dot.classList.add("on");
    statusTxt.textContent = (cur.deviceName || "ТВ") + " ОНЛАЙН • " + (cur.engine || "Akivra TV");
    nowCh.textContent = cur.channel ? ((cur.isArchive ? "⏪ " : "🔴 ") + cur.channel) : "Экран открыт (меню каналов)";
    const parts = [];
    if (cur.channel) {
      if (cur.isArchive && cur.archiveTitle) parts.push("Архив: " + cur.archiveTitle);
      else parts.push(cur.isArchive ? "Архив" : "Прямой эфир");
      if (cur.mirrorIdx) parts.push("Зеркало " + cur.mirrorIdx + "/" + (cur.mirrorTotal || 1));
      if (cur.host) parts.push(cur.host);
    }
    if (cur.muted) parts.push("🔇 Без звука");
    if (cur.aspect) parts.push("📐 " + cur.aspect);
    if (cur.sleepMins) parts.push("🌙 " + cur.sleepMins + "м");
    nowMeta.textContent = parts.length ? parts.join(" • ") : "Готов принимать команды с пульта";
  } else if (cur && cur.channel) {
    dot.classList.remove("on");
    statusTxt.textContent = (cur.deviceName || "ТВ") + " НЕ АКТИВЕН";
    nowCh.textContent = "Последний канал: " + cur.channel;
    nowMeta.textContent = "Запустите Akivra TV на телевизоре или в браузере";
  } else {
    dot.classList.remove("on");
    statusTxt.textContent = "ТВ В ОЖИДАНИИ";
    nowCh.textContent = "Нет активного эфира";
    nowMeta.textContent = "Откройте Akivra TV на телевизоре или нажмите «Открыть»";
  }
}

async function refreshTvState(manual = false){
  try {
    const r = await fetch(ORIGIN + "/api/tv/state");
    if (r.ok) {
      const st = await r.json();
      STATE.tvState = st;
      renderTvState(st);
      if (manual) toast("🔄 Статус ТВ обновлён");
    }
  } catch(e){}
}

async function sendRemote(action, extra = {}){
  haptic("medium");
  if (!STATE.isAdmin) return toast("🔒 Пульт доступен администратору");
  const res = await adminCall({ action: "remote_cmd", remoteAction: action, targetDevice, ...extra });
  if (res.ok) {
    toast("📱 Команда отправлена на ТВ");
    setTimeout(()=>refreshTvState(false), 1800);
  } else {
    toast("⚠️ " + (res.error || "Ошибка"));
  }
}

async function sendToastToTv(){
  const txt = prompt("Сообщение на экран телевизора:");
  if (!txt || !txt.trim()) return;
  await sendRemote("toast", { text: txt.trim() });
}

async function castChannel(name){
  haptic("medium");
  if (!STATE.isAdmin) return openAkivraTv(name);
  const res = await adminCall({ action: "remote_cmd", remoteAction: "play", targetDevice, channel: name });
  if (res.ok) {
    toast("📺 Включаю на ТВ: " + name);
    setTimeout(()=>refreshTvState(false), 2000);
  } else {
    toast("⚠️ " + (res.error || "Ошибка"));
  }
}

async function swapChannel(name){
  haptic("heavy");
  toast("⚡ Подбираю рабочий сервер для " + name + "...");
  const res = await adminCall({ action: "swap", channel: name });
  if (res.ok) {
    toast("✅ Заменено: " + (res.newHost || "новый сервер"));
    init();
  } else {
    toast("⚠️ " + (res.error || "Резерв не найден"));
  }
}

async function banChannel(name){
  if (!confirm("Скрыть и заблокировать канал «" + name + "»?")) return;
  haptic("heavy");
  const res = await adminCall({ action: "ban", channel: name });
  toast(res.ok ? ("🚫 Заблокирован: " + name) : ("⚠️ " + (res.error || "Ошибка")));
}

function isFavName(name){ const n = norm(name); return (STATE.favs||[]).some(f=>norm(f)===n); }
async function toggleFav(name){
  haptic();
  const r = await fetch(ORIGIN + "/api/fav", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, initData: getInitData(), a: ADMIN_TOK })
  });
  const d = await r.json().catch(()=>({}));
  if (d.ok) {
    STATE.favs = d.favs || STATE.favs;
    toast(d.added ? ("⭐ В избранном: " + name) : ("Удалено: " + name));
    renderChannels();
    renderFavs();
  } else {
    toast("⚠️ Ошибка авторизации");
  }
}

async function syncFavsToTv(){
  haptic("medium");
  toast("🔄 Синхронизирую избранное в GitHub...");
  const r = await adminCall({ action: "sync_favs" });
  toast(r.ok ? "✅ Избранное синхронизировано на ТВ!" : ("⚠️ " + (r.error || "Ошибка")));
}

function toggleArch(){ haptic(); archOnly = !archOnly; document.getElementById("archBtn").classList.toggle("active", archOnly); renderChannels(); }
function toggleHd(){ haptic(); hdOnly = !hdOnly; document.getElementById("hdBtn").classList.toggle("active", hdOnly); renderChannels(); }
function setCat(idx){ haptic(); activeCat = CAT_KEYS[idx] || "ALL"; renderCats(); renderChannels(); }

function renderCats(){
  const box = document.getElementById("cats");
  CAT_KEYS = ["ALL", ...(STATE.categories || []).map(c=>c[0])];
  box.innerHTML = CAT_KEYS.map((k, idx)=>{
    const label = k === "ALL" ? ("Все (" + STATE.total + ")") : (k + " (" + ((STATE.categories[idx-1] && STATE.categories[idx-1][1]) || 0) + ")");
    return '<button class="cat' + (activeCat === k ? ' active' : '') + '" onclick="setCat(' + idx + ')">' + esc(label) + '</button>';
  }).join("");
}

function chCardHtml(c){
  const fav = isFavName(c.n);
  const dn = esc(c.n);
  return '<div class="ch">'
    + '<div class="ch-top">'
    +   '<div style="min-width:0;flex:1;">'
    +     '<div class="ch-name">' + dn + '</div>'
    +     '<div class="ch-sub">'
    +       '<span>' + esc(c.g) + '</span>'
    +       (c.a ? '<span class="tag a">⏪ Архив</span>' : '')
    +       (c.hd ? '<span class="tag hd">HD</span>' : '')
    +       (c.h ? '<span class="tag">' + esc(c.h) + '</span>' : '')
    +     '</div>'
    +     (c.epg ? '<div class="ch-epg">▶ ' + esc(c.epg) + '</div>' : '')
    +   '</div>'
    +   '<button class="btn xs' + (fav ? ' warn' : '') + '" data-ch="' + dn + '" onclick="toggleFav(this.dataset.ch)">' + (fav ? '⭐' : '☆') + '</button>'
    + '</div>'
    + '<div class="ch-acts">'
    +   (STATE.isAdmin ? '<button class="btn pri xs" style="flex:1" data-ch="' + dn + '" onclick="castChannel(this.dataset.ch)">📺 На ТВ</button>' : '')
    +   '<button class="btn xs" style="flex:1" data-ch="' + dn + '" onclick="openAkivraTv(this.dataset.ch)">🌐 В браузере</button>'
    +   (STATE.isAdmin && c.a ? '<button class="btn purp xs" data-ch="' + dn + '" onclick="openEpgSheet(this.dataset.ch)">📅 Архив</button>' : '')
    +   (STATE.isAdmin ? '<button class="btn warn xs" title="Заменить сервер из резерва" data-ch="' + dn + '" onclick="swapChannel(this.dataset.ch)">⚡ Сервер</button>' : '')
    +   (STATE.isAdmin ? '<button class="btn err xs" title="Заблокировать канал" data-ch="' + dn + '" onclick="banChannel(this.dataset.ch)">🚫</button>' : '')
    + '</div>'
    + '</div>';
}

function renderChannels(){
  const rawQ = (document.getElementById("q").value || "").trim();
  const qNorm = norm(rawQ);
  const fx = fixLayout(rawQ);
  const qRu = norm(fx.ru);
  const qEn = norm(fx.en);
  const list = (STATE.channels || []).filter(c => {
    if (activeCat !== "ALL" && c.g !== activeCat) return false;
    if (archOnly && !c.a) return false;
    if (hdOnly && !c.hd) return false;
    if (qNorm) {
      const hay = norm(c.n + " " + c.g + " " + (c.epg || "") + " " + (c.h || ""));
      if (!hay.includes(qNorm) && (!qRu || !hay.includes(qRu)) && (!qEn || !hay.includes(qEn))) return false;
    }
    return true;
  });
  document.getElementById("foundLbl").textContent = "Найдено: " + list.length;
  document.getElementById("kpiMini").textContent = "⏪ " + STATE.archive + " • 📡 " + STATE.live;
  const shown = list.slice(0, 60);
  document.getElementById("chList").innerHTML = shown.length
    ? shown.map(chCardHtml).join("") + (list.length > 60 ? '<div class="muted" style="text-align:center;padding:8px;">Показаны первые 60 из ' + list.length + ' — уточните поиск</div>' : '')
    : '<div class="glass muted" style="text-align:center;">Ничего не найдено</div>';
}

function renderFavs(){
  const favs = STATE.favs || [];
  const box = document.getElementById("favList");
  if (!favs.length) {
    box.innerHTML = '<div class="muted">Пока пусто. Нажмите ☆ на любом канале.</div>';
  } else {
    box.innerHTML = favs.map(name => {
      const dn = esc(name);
      return '<div class="log-item row" style="justify-content:space-between;">'
        + '<b style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">⭐ ' + dn + '</b>'
        + '<div class="row" style="gap:5px;">'
        +   (STATE.isAdmin ? '<button class="btn pri xs" data-ch="' + dn + '" onclick="castChannel(this.dataset.ch)">📺 ТВ</button>' : '')
        +   '<button class="btn xs" data-ch="' + dn + '" onclick="openAkivraTv(this.dataset.ch)">🌐</button>'
        +   '<button class="btn err xs" data-ch="' + dn + '" onclick="toggleFav(this.dataset.ch)">✕</button>'
        + '</div></div>';
    }).join("");
  }
  const wBox = document.getElementById("watchList");
  const w = STATE.watch || [];
  wBox.innerHTML = w.length ? w.map((q, i) =>
    '<div class="log-item row" style="justify-content:space-between;"><span>🎯 ' + esc(q) + '</span><button class="btn err xs" onclick="delWatch(' + i + ')">✕</button></div>'
  ).join("") : '<div class="muted">Список охотника пуст</div>';

  if (STATE.isAdmin) {
    document.getElementById("privateCard").style.display = "block";
    document.getElementById("syncFavBtn").style.display = "inline-flex";
    document.getElementById("remCard").style.display = "block";
    renderPrivateList();
    renderReminders();
  }
}

function renderPrivateList(){
  const list = STATE.privatePlaylists || [];
  const ph = STATE.privateHealth || null;
  document.getElementById("privCountPill").textContent = String(list.length);
  const mRow = document.getElementById("mergedM3uRow");
  if (mRow) mRow.style.display = STATE.mergedM3uUrl ? "flex" : "none";
  const hBar = document.getElementById("privHealthBar");
  if (hBar) {
    if (ph && ph.checkedAt) {
      hBar.style.display = "block";
      hBar.textContent = "🩺 Самара: проверено " + ph.checkedAt + " · ✅ " + (ph.aliveCount || 0) + " живых / ❌ " + (ph.deadCount || 0) + " оффлайн";
    } else if (list.length) {
      hBar.style.display = "block";
      hBar.textContent = "🩺 Автопроверка Самары ожидает первый цикл (или нажмите «Проверить»).";
    } else {
      hBar.style.display = "none";
    }
  }
  const byName = {};
  if (ph && Array.isArray(ph.playlists)) {
    for (const st of ph.playlists) {
      if (st && st.name) byName[String(st.name).toLowerCase()] = st;
    }
  }
  const box = document.getElementById("privList");
  if (!list.length) {
    box.innerHTML = '<div class="muted">Приватных плейлистов пока нет.</div>';
    return;
  }
  box.innerHTML = list.map((p, idx) => {
    const st = byName[String(p.name || "").toLowerCase()];
    let badge = "";
    if (st) {
      badge = st.ok
        ? ' · ✅ ' + (st.alive || 0) + '/' + (st.total || 0) + (st.avgMs ? (' · ' + st.avgMs + 'мс') : '')
        : ' · ❌ ' + esc(st.error || 'оффлайн');
    }
    return '<div class="log-item row" style="justify-content:space-between;">'
      + '<div style="min-width:0;"><b style="font-size:13px;">🔐 ' + esc(p.name) + '</b><div class="muted" style="font-size:11px;">' + esc(p.host || "KV") + badge + '</div></div>'
      + '<button class="btn err xs" onclick="delPrivatePl(' + idx + ')">🗑</button>'
      + '</div>';
  }).join("");
}

async function checkPrivateNow(){
  const btn = document.getElementById("privCheckBtn");
  if (btn) { btn.disabled = true; btn.textContent = "⏳ Запуск..."; }
  haptic("medium");
  const r = await adminCall({ action: "private_check_now" });
  if (btn) { btn.disabled = false; btn.textContent = "🩺 Проверить"; }
  if (r && r.ok) {
    toast("🩺 Проверка запущена на мини-ПК в Самаре! Результат обновится через 1–2 мин.");
  } else {
    toast("⚠️ " + ((r && r.error) || "Мини-ПК в Самаре сейчас недоступен"));
  }
}

function copyMergedM3u(){
  if (!STATE.mergedM3uUrl) return toast("⚠️ Ссылка недоступна");
  navigator.clipboard?.writeText(STATE.mergedM3uUrl);
  haptic("light");
  toast("📋 Защищённая ссылка объединённого M3U скопирована (для TiviMate / OTT-Play / VLC)");
}

async function addPrivatePl(){
  const name = (document.getElementById("privName").value || "").trim();
  const url = (document.getElementById("privUrl").value || "").trim();
  if (!name || (!url.startsWith("http://") && !url.startsWith("https://"))) return toast("⚠️ Укажите название и https:// ссылку");
  haptic("medium");
  const r = await adminCall({ action: "private_add", name, url });
  if (r.ok) {
    document.getElementById("privName").value = "";
    document.getElementById("privUrl").value = "";
    STATE.privatePlaylists = r.list || [];
    renderPrivateList();
    toast("✅ Приватный плейлист добавлен в KV");
  } else {
    toast("⚠️ " + (r.error || "Ошибка"));
  }
}

async function delPrivatePl(idx){
  if (!confirm("Удалить приватный плейлист?")) return;
  haptic("medium");
  const r = await adminCall({ action: "private_del", index: idx });
  if (r.ok) {
    STATE.privatePlaylists = r.list || [];
    renderPrivateList();
    toast("🗑 Удалено");
  }
}

async function addWatch(){
  const inp = document.getElementById("watchInp");
  const q = (inp.value || "").trim();
  if (!q) return;
  const r = await fetch(ORIGIN + "/api/watch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: q, initData: getInitData(), a: ADMIN_TOK })
  });
  const d = await r.json().catch(()=>({}));
  if (d.ok) { inp.value = ""; STATE.watch = d.watch || []; renderFavs(); toast("🎯 Охотник добавлен"); }
  else toast("⚠️ " + (d.error || "Ошибка"));
}

async function delWatch(idx){
  const q = (STATE.watch || [])[idx];
  if (!q) return;
  const r = await fetch(ORIGIN + "/api/watch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "del", query: q, initData: getInitData(), a: ADMIN_TOK })
  });
  const d = await r.json().catch(()=>({}));
  if (d.ok) { STATE.watch = d.watch || []; renderFavs(); toast("Удалено"); }
}

function renderStats(){
  document.getElementById("kTotal").textContent = STATE.total;
  document.getElementById("kArch").textContent = STATE.archive;
  document.getElementById("kLive").textContent = STATE.live;
  if (STATE.telemetry) {
    const t = STATE.telemetry;
    const p = document.getElementById("pcStatusPill");
    if (t.pcOnline) { p.textContent = "ПК: Онлайн (" + t.pcMs + "ms)"; p.className = "pill ok"; }
    else if (t.pcConfigured) { p.textContent = "ПК: Офлайн"; p.className = "pill err"; }
    else { p.textContent = "ПК: Не задан"; p.className = "pill"; }
    document.getElementById("schedNextLbl").textContent = t.nextSched ? ("⏰ Следующий авто-сбор: " + t.nextSched) : "";
    document.getElementById("telCard").style.display = "block";
    document.getElementById("telLogs").innerHTML = (t.logs && t.logs.length)
      ? t.logs.map(l => '<div class="log-item">' + esc(l) + '</div>').join("")
      : '<div class="muted">Событий пока нет</div>';
  }
  if (STATE.isAdmin) {
    document.getElementById("deadCard").style.display = "block";
    const dl = STATE.reportedDead || [];
    document.getElementById("deadList").innerHTML = dl.length ? dl.map(item => {
      const dn = esc(item.ch || "");
      return '<div class="log-item row" style="justify-content:space-between;">'
        + '<div style="min-width:0;"><b>' + (dn || "Канал") + '</b><div class="muted" style="font-size:11px;">' + esc(item.at || "") + '</div></div>'
        + (item.ch ? '<button class="btn warn xs" data-ch="' + dn + '" onclick="swapChannel(this.dataset.ch)">⚡ Починить</button>' : '')
        + '</div>';
    }).join("") : '<div class="muted">Все потоки на ТВ работают чисто</div>';
  }
  const maxC = Math.max(1, ...(STATE.categories || []).map(c=>c[1]));
  document.getElementById("catStats").innerHTML = (STATE.categories || []).map(c => {
    const pct = Math.round((c[1] / maxC) * 100);
    return '<div style="margin-bottom:7px;"><div class="row" style="justify-content:space-between;font-size:12px;"><span>' + esc(c[0]) + '</span><b>' + c[1] + ' <span class="muted">(⏪ ' + c[2] + ')</span></b></div>'
      + '<div class="bar-bg"><div class="bar-fg" style="width:' + pct + '%"></div></div></div>';
  }).join("");
  document.getElementById("commitList").innerHTML = (STATE.commits || []).length
    ? STATE.commits.map(c => '<div class="log-item"><b>' + esc(c.msg) + '</b><div class="muted" style="font-size:11px;">' + esc((c.date||"").slice(0,16).replace("T"," ")) + '</div></div>').join("")
    : '<div class="muted">Нет данных</div>';
}

async function clearDeadLog(){
  const r = await adminCall({ action: "dead_clear" });
  if (r.ok) { STATE.reportedDead = []; renderStats(); toast("🧹 Журнал ошибок очищен"); }
}

/* === ADMIN CONTROLS === */
async function loadLiveJobs(){
  const r = await adminCall({ action: "jobs" });
  const box = document.getElementById("jobsList");
  if (!r.ok) { box.textContent = "Ошибка загрузки"; return; }
  const runs = r.runs || [];
  box.innerHTML = runs.length ? runs.map(j => {
    const ic = j.status === "in_progress" ? "🔄" : j.status === "queued" ? "⏳" : j.conclusion === "success" ? "✅" : "❌";
    return '<div class="log-item row" style="justify-content:space-between;">'
      + '<div style="min-width:0;"><b>' + ic + ' ' + esc(j.name) + '</b><div class="muted" style="font-size:11px;">' + esc(j.status) + (j.duration ? ' • ' + esc(j.duration) : '') + '</div></div>'
      + ((j.status === "in_progress" || j.status === "queued") ? '<button class="btn err xs" onclick="cancelJob(' + j.id + ')">⏹</button>' : '')
      + '</div>';
  }).join("") : '<div class="muted">Нет запусков</div>';
}
async function cancelJob(id){
  const r = await adminCall({ action: "job_cancel", run_id: id });
  toast(r.ok ? "⏹ Остановлено" : "⚠️ Ошибка");
  loadLiveJobs();
}
async function adminRun(wf){
  haptic("medium");
  const r = await adminCall({ action: "run", workflow: wf });
  toast(r.ok ? "🚀 Запущено в GitHub Actions!" : ("⚠️ " + (r.error || "Ошибка")));
  setTimeout(loadLiveJobs, 2000);
}
async function loadHomeTunnel(){
  const r = await adminCall({ action: "home_tunnel_get" });
  if (!r.ok) return;
  document.getElementById("homeInp").value = r.url || "";
  const p = document.getElementById("homePill");
  p.textContent = r.online ? ("Онлайн " + r.ms + "ms") : (r.url ? "Офлайн" : "Не задан");
  p.className = "pill " + (r.online ? "ok" : (r.url ? "err" : ""));
}
async function saveHomeTunnel(){
  const u = (document.getElementById("homeInp").value || "").trim();
  const r = await adminCall({ action: "home_tunnel_set", url: u });
  toast(r.ok ? "✅ Туннель сохранён" : ("⚠️ " + (r.error || "Ошибка")));
  loadHomeTunnel();
}
async function loadAutoSched(){
  const r = await adminCall({ action: "autosched_get" });
  if (!r.ok) return;
  document.getElementById("autoSchedTxt").textContent = "Авто-расписание: " + (r.enabled ? "ВКЛ ✅" : "ВЫКЛ ⏸");
}
async function toggleAutoSched(){
  const r = await adminCall({ action: "autosched_toggle" });
  if (r.ok) { toast(r.enabled ? "✅ Авто-расписание ВКЛ" : "⏸ Авто-расписание ВЫКЛ"); loadAutoSched(); }
}
async function loadGuestAiCard(){
  const r = await adminCall({ action: "guest_ai_status" });
  if (!r.ok) return;
  document.getElementById("guestAiTxt").textContent = "Гостевой ИИ: " + (r.enabled ? "ВКЛ ✅" : "ВЫКЛ 🔒") + " (сегодня: " + (r.globalUsed||0) + "/" + (r.globalLimit||0) + ")";
}
async function toggleGuestAi(){
  const r = await adminCall({ action: "guest_ai_toggle" });
  if (r.ok) { toast(r.enabled ? "✅ Гостевой ИИ ВКЛ" : "🔒 Гостевой ИИ ВЫКЛ"); loadGuestAiCard(); }
}
async function loadVipUsers(){
  const r = await adminCall({ action: "users_vip" });
  const box = document.getElementById("vipList");
  if (!r.ok) return;
  const users = r.users || [];
  box.innerHTML = users.length ? users.slice(0, 15).map(u =>
    '<div class="log-item row" style="justify-content:space-between;">'
    + '<span>' + (u.vip ? '👑 ' : '👤 ') + esc(u.name || u.id) + ' <span class="muted">(' + esc(u.id) + ')</span></span>'
    + '<button class="btn xs ' + (u.vip ? 'err' : 'ok') + '" data-uid="' + esc(u.id) + '" onclick="toggleVip(this.dataset.uid)">' + (u.vip ? 'Снять VIP' : '+ VIP') + '</button>'
    + '</div>'
  ).join("") : '<div class="muted">Пользователей пока нет</div>';
}
async function toggleVip(uid){
  const r = await adminCall({ action: "vip_toggle", uid });
  if (r.ok) { toast(r.vip ? "👑 VIP выдан" : "VIP снят"); loadVipUsers(); }
}
async function addVipById(){
  const uid = (document.getElementById("vipAddInp").value || "").trim();
  if (!/^\\d+$/.test(uid)) return toast("⚠️ Введите числовой Telegram ID");
  const r = await adminCall({ action: "vip_toggle", uid, forceOn: true });
  if (r.ok) { document.getElementById("vipAddInp").value = ""; toast("👑 VIP выдан: " + uid); loadVipUsers(); }
}
async function loadPrs(){
  const r = await adminCall({ action: "prs" });
  const box = document.getElementById("prList");
  if (!r.ok) return;
  const prs = r.prs || [];
  box.innerHTML = prs.length ? prs.map(p =>
    '<div class="log-item"><b>#' + p.number + ' ' + esc(p.title) + '</b>'
    + '<div class="row" style="margin-top:6px;">'
    + '<button class="btn ok xs" onclick="prAct(true,' + p.number + ')">✅ Merge</button>'
    + '<button class="btn err xs" onclick="prAct(false,' + p.number + ')">✕ Close</button>'
    + '</div></div>'
  ).join("") : '<div class="muted">Открытых PR нет</div>';
}
async function prAct(isMerge, num){
  const r = await adminCall({ action: isMerge ? "pr_merge" : "pr_close", number: num });
  toast(r.ok ? (isMerge ? "✅ PR влит" : "PR закрыт") : ("⚠️ " + (r.error || "Ошибка")));
  loadPrs();
}
async function sendMiniChat(){
  const inp = document.getElementById("aiInp");
  const txt = (inp.value || "").trim();
  if (!txt) return;
  inp.value = "";
  const box = document.getElementById("chatBox");
  box.innerHTML += '<div class="msg u">' + esc(txt) + '</div><div class="msg b" id="aiWait">⏳ Думаю...</div>';
  box.scrollTop = box.scrollHeight;
  const r = await fetch(ORIGIN + "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: txt, initData: getInitData(), a: ADMIN_TOK })
  });
  const d = await r.json().catch(()=>({ reply: "Ошибка связи" }));
  const w = document.getElementById("aiWait");
  if (w) w.remove();
  box.innerHTML += '<div class="msg b">' + esc(d.reply || d.error || "Готово") + '</div>';
  box.scrollTop = box.scrollHeight;
}
async function sendAiTask(){
  const inp = document.getElementById("aiTaskInp");
  const task = (inp.value || "").trim();
  if (!task) return;
  inp.value = "";
  const r = await adminCall({ action: "ai_task", task });
  toast(r.ok ? "🚀 ИИ-задача отправлена в Actions!" : ("⚠️ " + (r.error || "Ошибка")));
}


let curEpgCh = "";
function fmtEpgTime(sec){
  const d = new Date(sec * 1000);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return dd + "." + mm + " " + hh + ":" + mi;
}
async function openEpgSheet(chName){
  haptic();
  curEpgCh = chName;
  document.getElementById("epgSheetTitle").textContent = "📅 Архив: " + chName;
  document.getElementById("epgSheetBody").innerHTML = '<div class="muted" style="padding:12px 0;">Загружаю 48-часовую программу...</div>';
  document.getElementById("epgSheet").classList.add("open");
  try {
    const r = await fetch(ORIGIN + "/api/tv/epg?ch=" + encodeURIComponent(chName));
    const d = await r.json();
    const list = (d.programs || []).slice().reverse();
    if (!list.length) {
      document.getElementById("epgSheetBody").innerHTML = '<div class="muted" style="padding:12px 0;">Для этого канала программа в EPG не найдена.</div>';
      return;
    }
    document.getElementById("epgSheetBody").innerHTML = list.map(p => {
      const badge = p.live ? '<span class="pill ok">🔴 LIVE</span>' : p.past ? '<span class="pill">⏪ Архив</span>' : '<span class="pill warn">Скоро</span>';
      const btn = p.past
        ? '<button class="btn pri xs" data-sec="' + p.s + '" data-lbl="' + esc(p.t) + '" onclick="playEpgOnTv(Number(this.dataset.sec), this.dataset.lbl)">📺 На ТВ</button>'
        : (p.live
            ? '<button class="btn ok xs" onclick="castChannel(curEpgCh);closeEpgSheet();">🔴 LIVE</button>'
            : '<div class="row" style="gap:4px;"><button class="btn warn xs" title="Напомнить в Telegram" data-sec="' + p.s + '" data-lbl="' + esc(p.t) + '" onclick="addReminder(Number(this.dataset.sec), this.dataset.lbl, false)">🔔</button><button class="btn purp xs" title="Напомнить и авто-включить на ТВ" data-sec="' + p.s + '" data-lbl="' + esc(p.t) + '" onclick="addReminder(Number(this.dataset.sec), this.dataset.lbl, true)">📺 Авто</button></div>');
      return '<div class="log-item row" style="justify-content:space-between;gap:8px;">'
        + '<div style="min-width:0;flex:1;"><div style="font-size:12.5px;font-weight:700;">' + esc(p.t) + '</div>'
        + '<div class="muted" style="font-size:11px;margin-top:2px;">' + fmtEpgTime(p.s) + ' ' + badge + '</div></div>'
        + btn + '</div>';
    }).join("");
  } catch(e) {
    document.getElementById("epgSheetBody").innerHTML = '<div class="muted">Ошибка загрузки EPG</div>';
  }
}
function closeEpgSheet(){ document.getElementById("epgSheet").classList.remove("open"); }
async function playEpgOnTv(startSec, title){
  haptic("medium");
  const res = await adminCall({ action: "remote_cmd", remoteAction: "play", targetDevice, channel: curEpgCh, startSec, archLabel: title });
  if (res.ok) {
    toast("⏪ Включаю на ТВ: " + title);
    closeEpgSheet();
    setTimeout(()=>refreshTvState(false), 1800);
  } else {
    toast("⚠️ " + (res.error || "Ошибка"));
  }
}
async function approvePairCode(){
  const inp = document.getElementById("pairCodeInp");
  const code = (inp.value || "").trim();
  if (code.length !== 6) return toast("⚠️ Введите ровно 6 цифр с экрана ТВ");
  haptic("medium");
  const r = await adminCall({ action: "pair_approve", code });
  if (r.ok) {
    inp.value = "";
    toast("✅ Телевизор привязан! Приватные каналы появятся через пару секунд.");
  } else {
    toast("⚠️ " + (r.error || "Код не найден"));
  }
}

function renderReminders(){
  const list = STATE.reminders || [];
  document.getElementById("remCountPill").textContent = String(list.length);
  const box = document.getElementById("remList");
  if (!list.length) {
    box.innerHTML = '<div class="muted">Откройте 📅 Архив на любом канале и нажмите 🔔 на будущей передаче.</div>';
    return;
  }
  box.innerHTML = list.map(r =>
    '<div class="log-item row" style="justify-content:space-between;gap:6px;">'
    + '<div style="min-width:0;flex:1;"><b style="font-size:12.5px;">' + (r.autoSwitch ? '📺 ' : '🔔 ') + esc(r.title) + '</b>'
    + '<div class="muted" style="font-size:11px;">' + esc(r.channel) + ' • ' + fmtEpgTime(r.startSec) + (r.autoSwitch ? ' • Авто-вкл' : '') + '</div></div>'
    + '<button class="btn err xs" data-rid="' + esc(r.id) + '" onclick="delReminder(this.dataset.rid)">✕</button>'
    + '</div>'
  ).join("");
}
async function addReminder(startSec, title, autoSwitch){
  haptic("medium");
  const r = await adminCall({ action: "reminder_add", channel: curEpgCh, title, startSec, autoSwitch, targetDevice });
  if (r.ok) {
    STATE.reminders = r.reminders || [];
    renderReminders();
    toast(autoSwitch ? ("📺 Авто-включение поставлено: " + title) : ("🔔 Напоминание поставлено: " + title));
  } else {
    toast("⚠️ " + (r.error || "Ошибка"));
  }
}
async function delReminder(id){
  haptic();
  const r = await adminCall({ action: "reminder_del", id });
  if (r.ok) {
    STATE.reminders = r.reminders || [];
    renderReminders();
    toast("Напоминание отменено");
  }
}

function renderCatPrefs(){
  const box = document.getElementById("catPrefsList");
  if (!box || !STATE.isAdmin) return;
  const p = STATE.uiPrefs || { hiddenCats:[], pinnedCats:[], lockedCats:[], pinCode:"" };
  const pinInp = document.getElementById("pinCodeInp");
  if (pinInp) pinInp.value = p.pinCode || "";
  const hid = new Set(p.hiddenCats || []);
  const pin = new Set(p.pinnedCats || []);
  const loc = new Set(p.lockedCats || []);
  box.innerHTML = (STATE.categories || []).map(([name]) => {
    const dn = esc(name);
    return '<div class="log-item row" style="justify-content:space-between;gap:6px;">'
      + '<span style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">' + dn + '</span>'
      + '<div class="row" style="gap:4px;">'
      +   '<button class="btn xs' + (pin.has(name) ? ' pri' : '') + '" data-cat="' + dn + '" data-field="pinnedCats" onclick="togglePrefCat(this.dataset.field, this.dataset.cat)">📌</button>'
      +   '<button class="btn xs' + (hid.has(name) ? ' err' : '') + '" data-cat="' + dn + '" data-field="hiddenCats" onclick="togglePrefCat(this.dataset.field, this.dataset.cat)">👁</button>'
      +   '<button class="btn xs' + (loc.has(name) ? ' warn' : '') + '" data-cat="' + dn + '" data-field="lockedCats" onclick="togglePrefCat(this.dataset.field, this.dataset.cat)">🔒</button>'
      + '</div></div>';
  }).join("");
}
function togglePrefCat(field, name){
  haptic();
  if (!STATE.uiPrefs) STATE.uiPrefs = { hiddenCats:[], pinnedCats:[], lockedCats:[], pinCode:"" };
  const arr = Array.isArray(STATE.uiPrefs[field]) ? STATE.uiPrefs[field] : [];
  const idx = arr.indexOf(name);
  if (idx >= 0) arr.splice(idx, 1);
  else arr.push(name);
  STATE.uiPrefs[field] = arr;
  renderCatPrefs();
}
async function saveUiPrefsMini(){
  haptic("medium");
  const pinVal = (document.getElementById("pinCodeInp").value || "").trim();
  if (pinVal && pinVal.length !== 4) return toast("⚠️ PIN должен быть из 4 цифр или пустым");
  const payload = { ...(STATE.uiPrefs || {}), pinCode: pinVal };
  const r = await adminCall({ action: "ui_prefs_set", uiPrefs: payload });
  if (r.ok) { STATE.uiPrefs = r.uiPrefs; renderCatPrefs(); toast("✅ Настройки ТВ сохранены!"); }
  else toast("⚠️ " + (r.error || "Ошибка"));
}
async function downloadKvBackup(){
  haptic("medium");
  const r = await adminCall({ action: "backup_export" });
  if (!r.ok || !r.backup) return toast("⚠️ Ошибка экспорта");
  const blob = new Blob([JSON.stringify(r.backup, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "akivra_backup_" + new Date().toISOString().slice(0, 10) + ".json";
  a.click();
  toast("💾 Бэкап KV скачан!");
}

async function runAiCastTv(){
  haptic("medium");
  const inp = document.getElementById("aiCastInp");
  const q = (inp.value || "").trim();
  const box = document.getElementById("aiPicksBox");
  box.style.display = "block";
  box.innerHTML = '<div class="glass muted">✨ ИИ подбирает лучший прямой эфир...</div>';
  const r = await adminCall({ action: "ai_cast_tv", query: q, targetDevice });
  if (!r.ok || !r.picks || !r.picks.length) {
    box.innerHTML = '<div class="glass muted">⚠️ ' + esc(r.error || "Не удалось подобрать") + '</div>';
    return;
  }
  if (r.cast && r.best) {
    toast("✨ Включено на ТВ: " + r.best.channel);
    setTimeout(()=>refreshTvState(false), 1800);
  }
  box.innerHTML = '<div class="glass" style="margin-bottom:0;">'
    + '<div class="sec-t"><span>' + (r.cast ? '✨ Включено на ТВ + варианты' : '✨ ИИ советует прямо сейчас') + '</span><button class="btn xs" onclick="closeAiPicksBox()">✕</button></div>'
    + r.picks.map(p => {
        const dn = esc(p.channel);
        return '<div class="log-item row" style="justify-content:space-between;gap:6px;">'
          + '<div style="min-width:0;flex:1;"><b style="font-size:12.5px;">📺 ' + dn + '</b>'
          + '<div class="muted" style="font-size:11px;">' + esc(p.program || "") + (p.reason ? (' • ' + esc(p.reason)) : '') + '</div></div>'
          + '<button class="btn pri xs" data-ch="' + dn + '" onclick="castChannel(this.dataset.ch)">📺 ТВ</button>'
          + '</div>';
      }).join("")
    + '</div>';
}
function closeAiPicksBox(){ document.getElementById("aiPicksBox").style.display = "none"; }

async function init(){
  try {
    const r = await fetch(ORIGIN + "/api/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData: getInitData(), a: ADMIN_TOK, uid: (tg && tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.id) || "" })
    });
    STATE = await r.json();
    if (STATE.isAdmin) {
      document.getElementById("navAdmin").style.display = "flex";
      document.getElementById("remotePadWrap").style.display = "block";
      document.getElementById("toastTvBtn").style.display = "inline-flex";
      document.getElementById("aiCastRow").style.display = "flex";
    }
    renderTvState(STATE.tvState);
    renderCats();
    renderChannels();
    renderFavs();
    renderStats();
    if (!tvPollTimer) {
      tvPollTimer = setInterval(()=>{ if (activeTab === "remote") refreshTvState(false); }, 6000);
    }
  } catch(e) {
    document.getElementById("foundLbl").textContent = "Ошибка загрузки";
    toast("⚠️ Не удалось загрузить данные");
  }
}
init();
</script>
</body>
</html>`;
}

async function handleMessage(env, msg, origin) {
  const chatId = String(msg.chat.id);
  const isAdmin = isAdminChat(env, chatId);
  const repo = env.GH_REPO || DEFAULT_REPO;

  const rl = await trackUserAndRateLimit(env, msg);
  if (!rl.allowed) return;

  // 1. Голосовое сообщение (для админа -> распознаём через Gemini и выполняем как запрос агенту!)
  if (msg.voice) {
    if (!isAdmin) return tgSend(env, chatId, "🎙 Голосовые команды доступны только администратору. Напишите название канала текстом!", origin);
    await tgTyping(env, chatId);
    const bytes = await tgDownloadFileBytes(env, msg.voice.file_id);
    if (!bytes) return tgSend(env, chatId, "⚠️ Не удалось скачать голосовое сообщение.", origin);
    const transcript = await callGeminiMultimodal(
      env,
      "Точно расшифруй это голосовое сообщение на русском языке. Верни ТОЛЬКО текст сказанного без комментариев.",
      msg.voice.mime_type || "audio/ogg",
      uint8ToBase64(bytes)
    );
    if (!transcript) return tgSend(env, chatId, "⚠️ Не удалось распознать голос.", origin);
    await tgSend(env, chatId, `🎙 <i>Распознано: «${escHtml(transcript)}»</i>`, origin);
    const reply = await runGeminiAgent(env, chatId, transcript);
    return tgSend(env, chatId, reply, origin);
  }

  // 2. Фото экрана телевизора (для админа -> Gemini Vision диагностирует ошибку/заглушку!)
  if (msg.photo && msg.photo.length) {
    if (!isAdmin) return tgSend(env, chatId, "📸 Анализ фото доступен только администратору.", origin);
    await tgTyping(env, chatId);
    const bestPhoto = msg.photo[msg.photo.length - 1];
    const bytes = await tgDownloadFileBytes(env, bestPhoto.file_id);
    if (!bytes) return tgSend(env, chatId, "⚠️ Не удалось загрузить фото.", origin);
    const caption = msg.caption ? ` Подпись пользователя: "${msg.caption}".` : "";
    const vision = await callGeminiMultimodal(
      env,
      `Пользователь прислал фото экрана телевизора Samsung Smart TV (OTT-Play FOSS) с IPTV.${caption} ` +
        `Кратко определи на русском: 1) какая ошибка или заглушка на экране (если есть), 2) название канала (если видно), ` +
        `3) что конкретно сделать (починить канал, сменить плеер на Samsung/AVPlay, обновить EPG и т.д.). Без Markdown.`,
      "image/jpeg",
      uint8ToBase64(bytes)
    );
    return tgSend(env, chatId, `📸 <b>Анализ фото:</b>\n\n${escHtml(vision || "Не удалось разобрать изображение.")}`, origin);
  }

  const text = (msg.text || "").trim();
  if (!text) return;

  if (text === "/start" || text === "/menu") {
    if (isAdmin) {
      return tgSend(
        env,
        chatId,
        `📺 <b>Akivra-IPTV — Центр управления v14.4</b>\n\n` +
          `🧠 Бесконечная память: <b>${env.BOT_MEMORY ? "включена ✅" : "подключите KV BOT_MEMORY"}</b>\n` +
          `📱 Mini App · 🎙 Голос · 📸 Фото с ТВ · ⭐ Избранное · ⚡ Live Ping\n\n` +
          `<i>Пишите, диктуйте голосом или присылайте фото экрана ТВ — я всё пойму!</i>`,
        origin
      );
    }
    return tgSend(
      env,
      chatId,
      `📺 <b>Добро пожаловать в Akivra-IPTV!</b>\n\n` +
        `• Нажмите <b>📱 Akivra App</b> для удобного поиска и просмотра всех каналов\n` +
        `• Отмечайте каналы ☆ в <b>📂 Категории</b>, чтобы получить свою вечную ссылку <b>⭐ Избранное</b>\n` +
        `• Или просто напишите название любого канала в чат!`,
      origin
    );
  }

  // Админские спецкоманды: /users, /broadcast, /memory, /reset
  if (text === "/users" && isAdmin) {
    const [raw, vips] = await Promise.all([
      env.BOT_MEMORY ? env.BOT_MEMORY.get("stats:users") : Promise.resolve(null),
      getVipIds(env),
    ]);
    const vipSet = new Set(vips);
    const users = raw ? JSON.parse(raw) : {};
    const entries = Object.entries(users).sort((a, b) => (b[1].count || 0) - (a[1].count || 0));
    const lines = entries.slice(0, 25).map(([id, u], i) => {
      const badge = isAdminChat(env, id) ? " 👑" : vipSet.has(id) ? " ⭐VIP" : "";
      const who = u.username ? `@${escHtml(u.username)}` : escHtml(u.name || "Гость");
      return `${i + 1}. ${who}${badge} (<code>${escHtml(id)}</code>) — <b>${u.count}</b> запр.`;
    });
    return tgSend(
      env,
      chatId,
      `👥 <b>Пользователи бота (${entries.length}):</b>\n\n${lines.join("\n") || "Пока нет данных."}\n\n<i>Дать доступ к домашнему ПК: /allow ID\nЗабрать: /deny ID</i>`,
      origin
    );
  }

  if (text === "/now" || text === "🔥 Сейчас по ТВ") {
    await tgTyping(env, chatId);
    const v = await buildTopNowView(env);
    return tgSend(env, chatId, v, origin);
  }

  if (isAdmin && (text === "/changelog" || text === "/журнал")) {
    let logs = [];
    if (env.BOT_MEMORY) {
      try { const raw = await env.BOT_MEMORY.get("telemetry:log"); if (raw) logs = JSON.parse(raw); } catch {}
    }
    const body = logs.length
      ? logs.slice(0, 15).map((x) => `• <code>${escHtml(x.at)}</code> — ${escHtml(x.text)}`).join("\n")
      : "Журнал событий пока пуст (начнёт заполняться после ближайших авто-запусков).";
    return tgSend(
      env,
      chatId,
      `📜 <b>Журнал телеметрии Akivra-IPTV</b>\n⏱ <b>Следующий авто-запуск:</b> ${escHtml(getNextSchedInfo())}\n\n${body}`,
      origin
    );
  }

  if (isAdmin && (text === "/report" || text === "/отчёт" || text === "/отчет")) {
    await tgTyping(env, chatId);
    const rep = await buildFullSystemReport(env);
    return tgSend(env, chatId, rep, origin, {
      reply_markup: { inline_keyboard: [[{ text: "📡 Живой монитор задач", callback_data: "jobs_refresh" }]] },
    });
  }

  if (isAdmin && text === "/backup") {
    const snap = await buildFullKvBackup(env, chatId);
    const day = new Date().toISOString().slice(0, 10);
    await tgSendDocument(env, chatId, `akivra_backup_${day}.json`, JSON.stringify(snap, null, 2), `💾 Полный бэкап KV Akivra-IPTV (${day}). Чтобы восстановить, ответьте на этот файл командой /restore.`);
    return;
  }
  if (isAdmin && text === "/restore") {
    const doc = msg.reply_to_message?.document || msg.document;
    if (!doc || !doc.file_id) {
      await tgSend(env, chatId, "Ответьте командой <code>/restore</code> на файл <code>akivra_backup_*.json</code> (или отправьте JSON с подписью <code>/restore</code>).", origin);
      return;
    }
    try {
      const bytes = await tgDownloadFileBytes(env, doc.file_id);
      const parsed = JSON.parse(new TextDecoder().decode(bytes));
      const res = await restoreFullKvBackup(env, chatId, parsed);
      await tgSend(env, chatId, res.ok ? `✅ <b>Бэкап восстановлен!</b>\n${escHtml(res.restored.join(", "))}` : `⚠️ ${escHtml(res.error)}`, origin);
    } catch (e) {
      await tgSend(env, chatId, "⚠️ Не удалось прочитать JSON-файл бэкапа.", origin);
    }
    return;
  }
  if (isAdmin && text === "/remote") {
    await tgSend(env, chatId, "📺 <b>Быстрый пульт Akivra TV</b>\nНажмите любую кнопку — сработает на телевизоре мгновенно:", origin, {
      reply_markup: {
        inline_keyboard: [
          [{ text: "⏸ Пауза / Стоп", callback_data: "tvp:pause" }, { text: "▶ Продолжить", callback_data: "tvp:resume" }],
          [{ text: "⏮ Пред. канал", callback_data: "tvp:prev_ch" }, { text: "🔄 Другой источник", callback_data: "tvp:mirror_next" }],
          [{ text: "🌙 Сон 30 мин", callback_data: "tvp:sleep30" }, { text: "🌙 Сон 60 мин", callback_data: "tvp:sleep60" }],
          [{ text: "☀ Отменить сон", callback_data: "tvp:sleep0" }, { text: "♻ Обновить плейлист", callback_data: "tvp:reload" }]
        ]
      }
    });
    return;
  }
  if (isAdmin && text === "/publish_ota") {
    await tgTyping(env, chatId);
    try {
      let existingSha = "";
      try {
        const curR = await ghApi(env, "/contents/akivra_tv_ota.json");
        if (curR && curR.ok) {
          const curJ = await curR.json();
          if (curJ && curJ.sha) existingSha = String(curJ.sha);
        }
      } catch {}
      const payload = JSON.stringify({ version: AKIVRA_TV_OTA_VER, html: buildTizenOtaHtml(AKIVRA_TV_OTA_VER, origin) });
      const res = await ghPutFileText(env, "akivra_tv_ota.json", payload, `OTA release Akivra TV v${AKIVRA_TV_OTA_VER}`, existingSha);
      if (res && res.ok) {
        await tgSend(env, chatId, `🚀 <b>OTA v${escHtml(AKIVRA_TV_OTA_VER)} опубликован на GitHub!</b>\n\nТеперь телевизор сам скачает обновление при следующем открытии (без Apps2Samsung и без VPN). Перезапустите Akivra TV на ТВ 1–2 раза.`, origin);
      } else {
        const errTxt = res ? (await res.text().catch(() => "")).slice(0, 180) : "no response";
        await tgSend(env, chatId, `⚠️ GitHub вернул ошибку (${res ? res.status : 0}): <code>${escHtml(errTxt)}</code>`, origin);
      }
    } catch (e) {
      await tgSend(env, chatId, `⚠️ Ошибка публикации OTA: ${escHtml(String(e))}`, origin);
    }
    return;
  }
    if (isAdmin && (text === "/digest" || text.startsWith("/digest "))) {
    const arg = text.replace(/^\/digest\s*/i, "").trim().toLowerCase();
    if (arg === "off" && env.BOT_MEMORY) {
      await env.BOT_MEMORY.put("digest:enabled", "0");
      return tgSend(env, chatId, "🔕 Вечерний ИИ-дайджест (18:30) отключён. Включить: <code>/digest on</code>", origin);
    }
    if (arg === "on" && env.BOT_MEMORY) {
      await env.BOT_MEMORY.put("digest:enabled", "1");
      return tgSend(env, chatId, "🔔 Вечерний ИИ-дайджест (18:30 Самара) включён!", origin);
    }
    await tgTyping(env, chatId);
    const res = await runEveningDigest(env, chatId);
    if (!res.ok) await tgSend(env, chatId, `⚠️ Дайджест не собран (${escHtml(res.reason || "err")}).`, origin);
    return;
  }
    if (isAdmin && text === "/private") {
    const pls = await getPrivatePlaylists(env);
    const adminTok = await makeAdminAppToken(env);
    const privUrl = `${origin}/tv?k=${encodeURIComponent(adminTok)}`;
    const listTxt = pls.length
      ? pls.map((p, i) => `${i + 1}. <b>${escHtml(p.name)}</b> — <code>${escHtml(jsUrlHost(p.url) || "url")}</code>`).join("\n")
      : "Пока нет приватных плейлистов.";
    await tgSend(
      env,
      chatId,
      `🔒 <b>Приватный слой Akivra (хранится только в Cloudflare KV, НЕ попадает на GitHub)</b>\n\n${listTxt}\n\n➕ Добавить: <code>/addprivate МойПлейлист https://...m3u8</code>\n🗑 Удалить: <code>/delprivate 1</code>\n📺 Личная ссылка Akivra TV (с приватными каналами):\n<code>${escHtml(privUrl)}</code>`,
      origin
    );
    return;
  }
  if (isAdmin && text.startsWith("/addprivate ")) {
    const parts = text.replace(/^\/addprivate\s+/i, "").trim().split(/\s+/);
    const urlArg = parts.find((x) => /^https?:\/\//i.test(x)) || "";
    const nameArg = parts.filter((x) => x !== urlArg).join(" ").trim() || "Личные каналы";
    if (!urlArg) {
      await tgSend(env, chatId, "Использование: <code>/addprivate МойПлейлист https://ссылка_на_m3u</code>", origin);
      return;
    }
    const pls = await getPrivatePlaylists(env);
    pls.push({ name: nameArg.slice(0, 32), url: urlArg });
    await savePrivatePlaylists(env, pls);
    await tgSend(env, chatId, `🔒 Приватный плейлист <b>${escHtml(nameArg)}</b> сохранён в закрытом хранилище Cloudflare! Открой <code>/private</code> для личной ссылки Akivra TV.`, origin);
    return;
  }
  if (isAdmin && text.startsWith("/delprivate ")) {
    const idx = parseInt(text.replace(/^\/delprivate\s+/i, "").trim(), 10) - 1;
    const pls = await getPrivatePlaylists(env);
    if (isNaN(idx) || idx < 0 || idx >= pls.length) {
      await tgSend(env, chatId, "Укажи номер из списка <code>/private</code>, например: <code>/delprivate 1</code>", origin);
      return;
    }
    const [removed] = pls.splice(idx, 1);
    await savePrivatePlaylists(env, pls);
    await tgSend(env, chatId, `🗑 Приватный плейлист <b>${escHtml(removed.name)}</b> удалён.`, origin);
    return;
  }
  if (isAdmin && (text === "/tv" || text.startsWith("/tv "))) {
    const chQ = text.replace(/^\/tv\s*/i, "").trim();
    if (!chQ) {
      await tgSend(env, chatId, `📺 <b>Akivra TV</b>\n• Веб-версия: ${origin}/tv\n• Включить канал на ТВ: <code>/tv Первый канал</code>`, origin);
      return;
    }
    if (env.BOT_MEMORY) {
      await sendTvRemoteCmd(env, { action: "play", targetDevice: "all", channel: chQ, ts: Date.now() });
    }
    await tgSend(env, chatId, `📺 Отправил команду на телевизор: включить <b>${escHtml(chQ)}</b>!`, origin);
    return;
  }
  if (isAdmin && (text.startsWith("/swap ") || text.startsWith("/replace "))) {
    const chQuery = text.replace(/^\/(?:swap|replace)\s+/i, "").trim();
    if (!chQuery) {
      await tgSend(env, chatId, "Использование: <code>/swap Первый канал</code> — мгновенно переключит канал на другой сервер из резерва за 3 секунды.", origin);
      return;
    }
    await tgTyping(env, chatId);
    const sw = await toolInstantSwapChannel(env, chQuery);
    if (sw.ok) {
      await tgSend(
        env,
        chatId,
        `⚡ <b>Мгновенная замена выполнена!</b>\n📺 Канал: <b>${escHtml(sw.channel || chQuery)}</b>\n🔄 Сервер: <code>${escHtml(sw.old_host || "—")}</code> → <code>${escHtml(sw.new_host || "—")}</code>${sw.has_archive ? " (с архивом)" : ""}\n🚫 Старый сервер отправлен в чёрный список.\n\n<i>Обнови плейлист в OTT-Play FOSS (1 кнопка) и смотри дальше.</i>`,
        origin
      );
    } else {
      await tgSend(env, chatId, `⚠️ ${escHtml(sw.error || "Не удалось заменить канал")}`, origin);
    }
    return;
  }
  if (isAdmin && text === "/syncfav") {
    await tgTyping(env, chatId);
    const favs = await getFavorites(env, chatId);
    const sf = await syncFavoritesToTvGithub(env, favs, true);
    await tgSend(env, chatId, sf.ok ? `📺 ${escHtml(sf.message || "Синхронизировано!")}` : `⚠️ ${escHtml(sf.error || "Ошибка")}`, origin);
    return;
  }
  if (isAdmin && (text === "/autosched" || text.startsWith("/autosched "))) {
    const arg = text.slice(10).trim().toLowerCase();
    if (arg === "on" || arg === "вкл" || arg === "1") await setAutoSchedEnabled(env, true);
    else if (arg === "off" || arg === "выкл" || arg === "0") await setAutoSchedEnabled(env, false);
    const st = await getAutoSchedState(env);
    const lastLine = st.last ? `\n🕒 <b>Последний авто-запуск:</b> ${escHtml(st.last.at)} (${escHtml((st.last.triggered || []).join(", "))})` : "";
    return tgSend(
      env,
      chatId,
      `⏱ <b>Авто-планировщик Cloudflare Cron:</b> ${st.enabled ? "🟢 Включён" : "🔴 Выключен"}\n` +
        `☁️ <b>Облако США:</b> 04:00, 10:00, 16:00, 22:00 (Самара)\n` +
        `🖥 <b>Домашний ПК:</b> 10:00 (полный аудит + новые каналы), 04:00 и 16:00 (быстрый ремонт)\n` +
        `🌙 <b>Вечером (22:00):</b> ПК не нагружается${lastLine}\n\n` +
        `Управление: <code>/autosched on</code>, <code>/autosched off</code> или в <b>⚡ Пульт</b>.`,
      origin
    );
  }

  if (isAdmin && (text === "/sethome" || text.startsWith("/sethome "))) {
    const arg = text.slice(8).trim();
    if (!arg) {
      let cur = "не подключён";
      if (env.BOT_MEMORY) {
        try {
          const raw = await env.BOT_MEMORY.get("home:proxy");
          if (raw) cur = JSON.parse(raw).url || cur;
        } catch {}
      }
      return tgSend(
        env,
        chatId,
        `🏠 <b>Домашний туннель ПК:</b> <code>${escHtml(cur)}</code>\n\n` +
          `Чтобы привязать туннель вручную (в обход блокировки workers.dev в РФ), отправь:\n` +
          `<code>/sethome https://адрес.trycloudflare.com</code>\n` +
          `Чтобы отключить: <code>/sethome off</code>`,
        origin
      );
    }
    if (arg.toLowerCase() === "off" || arg === "0") {
      if (env.BOT_MEMORY) await env.BOT_MEMORY.delete("home:proxy");
      return tgSend(env, chatId, "🔴 Домашний туннель ПК отключён.", origin);
    }
    if (!/^https:\/\/[a-z0-9.-]+/i.test(arg)) {
      return tgSend(env, chatId, "⚠️ Укажи полный HTTPS-адрес, например: <code>/sethome https://xxx.trycloudflare.com</code>", origin);
    }
    const cleanUrl = arg.replace(/\/+$/, "");
    if (env.BOT_MEMORY) {
      await env.BOT_MEMORY.put("home:proxy", JSON.stringify({ url: cleanUrl, ts: Date.now() }), { expirationTtl: 86400 });
    }
    return tgSend(
      env,
      chatId,
      `✅ <b>Домашний туннель ПК привязан!</b>\n🔗 <code>${escHtml(cleanUrl)}</code>\n\nТеперь прямой эфир и Live Ping для тебя и VIP идут через твой ПК в Самаре!`,
      origin
    );
  }

  if (isAdmin && (text === "/jobs" || text === "/runs" || text === "📡 Задачи")) {
    await tgTyping(env, chatId);
    const v = await buildJobsChatView(env);
    return tgSend(env, chatId, v.text, origin, { reply_markup: v.markup });
  }

  if (isAdmin && (text === "/guestai" || text.startsWith("/guestai "))) {
    const arg = text.slice(8).trim().toLowerCase();
    if (arg === "on" || arg === "вкл" || arg === "1") await setGuestAiEnabled(env, true);
    else if (arg === "off" || arg === "выкл" || arg === "0") await setGuestAiEnabled(env, false);
    const s = await getGuestAiStats(env);
    return tgSend(
      env,
      chatId,
      `🤖 <b>Гостевой ИИ-гид:</b> ${s.enabled ? "🟢 Включён" : "🔴 Выключен"}\n` +
        `📊 <b>Сегодня использовано гостями:</b> ${s.globalUsed} / ${s.globalLimit}\n` +
        `👤 <b>Лимит на гостя:</b> ${s.limit} вопросов/день (пауза 15 сек.)\n` +
        `🔑 <b>Ключ:</b> ${s.separateKey ? "отдельный GUEST_LLM_API_KEY" : "основной LLM_API_KEY"}\n\n` +
        `Управление: <code>/guestai on</code>, <code>/guestai off</code> или в <b>⚡ Пульт</b>.`,
      origin
    );
  }

  if (text === "/vip" && isAdmin) {
    const st = await getVipStore(env);
    const entries = Object.entries(st.users);
    const listStr = entries.length
      ? entries.map(([id, u], i) => {
          const who = u.username ? `@${escHtml(u.username)}` : escHtml(u.name || "Гость");
          const stBadge = u.revoked ? "🚫 отозван" : "⭐ активен";
          return `${i + 1}. ${who} (<code>${escHtml(id)}</code>) — ${stBadge}\n   └ Выдан: ${escHtml(u.granted_at || "—")} · ▶ ${u.plays || 0} эфиров · ⚡ ${u.pings || 0} пингов` + (u.last_channel ? ` · 📺 ${escHtml(u.last_channel)}` : "");
        }).join("\n")
      : "Пока никто не активировал VIP.";
    return tgSend(env, chatId, `⭐ <b>VIP-пользователи и расход (${entries.length}):</b>\n\n${listStr}\n\n<i>Выдать: /allow ID · Отозвать: /deny ID</i>`, origin);
  }

  if (text.startsWith("/allow ") && isAdmin) {
    const targetId = text.slice(7).trim();
    if (!/^\d+$/.test(targetId)) return tgSend(env, chatId, "Укажите числовой Telegram ID (смотрите в /users): <code>/allow 123456789</code>", origin);
    const vips = await getVipIds(env);
    if (!vips.includes(targetId)) {
      vips.push(targetId);
      if (env.BOT_MEMORY) await env.BOT_MEMORY.put("home:vip", JSON.stringify(vips));
    }
    return tgSend(env, chatId, `✅ Пользователю <code>${targetId}</code> выдан VIP-доступ к просмотру через домашний ПК!`, origin);
  }

  if (text.startsWith("/deny ") && isAdmin) {
    const targetId = text.slice(6).trim();
    const vips = (await getVipIds(env)).filter((id) => id !== targetId);
    if (env.BOT_MEMORY) await env.BOT_MEMORY.put("home:vip", JSON.stringify(vips));
    return tgSend(env, chatId, `🚫 У пользователя <code>${escHtml(targetId)}</code> отозван доступ к домашнему ПК.`, origin);
  }

  if (text.startsWith("/broadcast ") && isAdmin) {
    const msgText = text.slice(11).trim();
    if (!msgText || !env.BOT_MEMORY) return tgSend(env, chatId, "Использование: /broadcast Текст объявления", origin);
    const raw = await env.BOT_MEMORY.get("stats:users");
    const users = raw ? JSON.parse(raw) : {};
    let sent = 0;
    for (const uid of Object.keys(users)) {
      if (uid === chatId) continue;
      const r = await tgCall(env, "sendMessage", {
        chat_id: uid,
        text: `📣 <b>Объявление Akivra-IPTV:</b>\n\n${escHtml(msgText)}`,
        parse_mode: "HTML",
      });
      if (r.ok) sent++;
    }
    return tgSend(env, chatId, `📣 Рассылка завершена: доставлено <b>${sent}</b> пользователям.`, origin);
  }

  if (text === "/memory" && isAdmin) {
    const mem = await loadMemory(env, chatId);
    if (!mem.kvEnabled) return tgSend(env, chatId, "ℹ️ Память BOT_MEMORY не привязана.", origin);
    return tgSend(
      env,
      chatId,
      `🧠 <b>Память ИИ-агента</b>\n• Свежих реплик: <b>${mem.recent.length}</b>\n\n` +
        `<b>Долгосрочное резюме:</b>\n${escHtml(mem.summary || "(заполнится автоматически после 16 сообщений)")}\n\n<i>Сбросить: /reset</i>`,
      origin
    );
  }

  if (text === "/reset" && isAdmin) {
    if (env.BOT_MEMORY) await env.BOT_MEMORY.delete(`mem:${chatId}`);
    return tgSend(env, chatId, "🧹 Память диалога очищена.", origin);
  }

  if (text === "🔗 Ссылка ТВ" || text === "/tv") {
    return tgSend(
      env,
      chatId,
      `📺 <b>Единый плейлист для OTT-Play FOSS:</b>\n<code>https://raw.githubusercontent.com/${repo}/main/tv_all_ottplay.m3u</code>\n\n` +
        `📅 <b>EPG (подключается сам):</b>\n<code>http://epg.one/epg2.xml.gz</code>`,
      origin,
      { reply_markup: { inline_keyboard: [[{ text: "📦 Страница проекта на GitHub", url: `https://github.com/${repo}` }]] } }
    );
  }

  if (text === "/newchannels" || text === "🆕 Новые каналы") {
    const nc = await _discKvJson(env, "index:new_channels");
    const items = Array.isArray(nc.items) ? nc.items : [];
    if (!items.length) {
      await tgSend(env, chatId, "🆕 Новых стабильных каналов пока нет. Они появятся здесь после 2 успешных проверок конвейера discovery.");
      return;
    }
    const lines = items.slice(0, 20).map((it, idx) => {
      const meta = [it.res, it.fps ? `${it.fps}fps` : "", it.codec, it.has_archive ? "архив" : ""].filter(Boolean).join(" · ");
      return `${idx + 1}. <b>${escHtml(it.name || it.key)}</b>${meta ? ` <i>(${escHtml(meta)})</i>` : ""} — зеркал: ${it.count || 1}`;
    });
    await tgSend(env, chatId, `🆕 <b>Новые стабильные каналы (${items.length})</b>\n\n${lines.join("\n")}\n\n<i>Проверено через ffprobe и 2 пробы стабильности.</i>`);
    return;
  }
  if (text === "📖 Инструкция" || text === "/help") {
    return tgSend(
      env,
      chatId,
      `📖 <b>Как подключить плейлист (OTT-Play FOSS)</b>\n\n` +
        `1. Установите <b>OTT-Play FOSS</b> (Samsung Tizen, LG webOS, Android TV).\n` +
        `2. <b>Настройки → Плейлист → Прямая ссылка:</b>\n<code>https://raw.githubusercontent.com/${repo}/main/tv_all_ottplay.m3u</code>\n` +
        `3. На Samsung выберите <b>Тип плеера → Samsung / Tizen (AVPlay)</b>.\n` +
        `4. EPG и архив (⏪) подхватятся автоматически.`,
      origin
    );
  }

  if (text.startsWith("/watch ")) {
    const q = text.slice(7).trim();
    const r = await addWatchItem(env, chatId, q);
    return tgSend(env, chatId, r.ok ? `🎯 <b>Охотник запущен!</b> Как только канал «${escHtml(q)}» появится в плейлисте, я сразу напишу вам.` : `⚠️ ${escHtml(r.error)}`, origin);
  }

  if (text === "⭐ Избранное" || text === "/fav") {
    const v = await buildFavoritesView(env, chatId, origin);
    return tgSend(env, chatId, v.text, origin, { reply_markup: v.markup });
  }

  if (text === "📊 Статус" || text === "/status") {
    await tgTyping(env, chatId);
    const v = await buildStatusView(env, isAdmin);
    return tgSend(env, chatId, v.text, origin, { reply_markup: v.markup });
  }

  if (text === "📂 Категории" || text === "/categories") {
    await tgTyping(env, chatId);
    const v = await buildCategoriesView(env);
    return tgSend(env, chatId, v.text, origin, { reply_markup: v.markup });
  }

  if (text === "📦 Собрать .m3u" || text === "/m3u") {
    const v = buildCustomM3uMenu();
    return tgSend(env, chatId, v.text, origin, { reply_markup: v.markup });
  }

  if (text === "🚨 Диагностика" || text === "/health") {
    if (!isAdmin) return tgSend(env, chatId, "🔒 Доступно только администратору.", origin);
    await tgTyping(env, chatId);
    const h = await toolHealthCheck(env);
    return tgSend(env, chatId, h.text, origin);
  }

  if (text === "⚡ Управление") {
    if (!isAdmin) return tgSend(env, chatId, "🔒 Доступно только администратору.", origin);
    const v = buildControlPanelView(env);
    return tgSend(env, chatId, v.text, origin, { reply_markup: v.markup });
  }

  if (text === "🔀 PR / ИИ" || text === "/pr") {
    if (!isAdmin) return tgSend(env, chatId, "🔒 Доступно только администратору.", origin);
    await tgTyping(env, chatId);
    const v = await buildPrView(env);
    return tgSend(env, chatId, v.text, origin, { reply_markup: v.markup });
  }

  if (text === "✈️ TG-каналы" || text === "/tg") {
    if (!isAdmin) return tgSend(env, chatId, "🔒 Доступно только администратору.", origin);
    await tgTyping(env, chatId);
    const v = await buildTgChannelsView(env);
    return tgSend(env, chatId, v.text, origin, { reply_markup: v.markup });
  }

  if (text === "📩 Сообщить о проблеме") {
    return tgSend(env, chatId, `📩 Напишите сообщение, начиная со слова <b>Проблема:</b>\n<code>Проблема: НТВ HD — ошибка 3</code>`, origin);
  }

  if (!isAdmin && /^(?:проблема\s*:|\/report\s+)/i.test(text)) {
    const body = text.replace(/^(?:проблема\s*:|\/report\s+)/i, "").trim();
    if (!body) return tgSend(env, chatId, "Напишите название канала и ошибку после слова «Проблема:».", origin);
    const who = msg.from?.username ? `@${msg.from.username}` : escHtml(msg.from?.first_name || `ID ${chatId}`);
    await tgSend(env, String(env.TG_CHAT_ID), `📩 <b>Сообщение от пользователя (${who}):</b>\n${escHtml(body)}`, origin);
    return tgSend(env, chatId, "✅ Спасибо! Сообщение передано администратору.", origin);
  }

  await tgTyping(env, chatId);
  if (isAdmin) {
    const answer = await runGeminiAgent(env, chatId, text);
    return tgSend(env, chatId, answer, origin);
  }

  const res = await toolSearchChannels(env, text, false, false);
  if (res.found_total > 0) {
    const kb = res.matched_objects.slice(0, 4).map((c) => [
      { text: `⚡ Проверить «${c.name.slice(0, 20)}»`, callback_data: `ping:${c.idx}` },
      { text: `☆ В избранное`, callback_data: `favs:${c.idx}` },
    ]);
    return tgSend(
      env,
      chatId,
      `🔍 <b>Найдено по запросу «${escHtml(text)}» (${res.found_total}):</b>\n\n` + res.sample.slice(0, 20).map(escHtml).join("\n"),
      origin,
      { reply_markup: { inline_keyboard: kb } }
    );
  }
  if (res.similar_channels?.length) {
    return tgSend(env, chatId, `🔍 Точного совпадения нет, похожие:\n\n` + res.similar_channels.map(escHtml).join("\n"), origin);
  }
  return tgSend(env, chatId, `🔍 По запросу «${escHtml(text)}» ничего не найдено.`, origin);
}

async function handleCallback(env, cb, origin) {
  const cbId = cb.id;
  const chatId = String(cb.message?.chat?.id || "");
  const msgId = cb.message?.message_id;
  const data = String(cb.data || "");
  const isAdmin = isAdminChat(env, chatId);

  if (data.startsWith("tvp:")) {
    if (!isAdmin) return tgAnswerCb(env, cbId, "Только для администратора");
    const actKey = data.slice(4);
    let payload = { action: actKey, targetDevice: "all", ts: Date.now() };
    let msg = "📡 Команда отправлена на ТВ";
    if (actKey === "pause") msg = "⏸ Эфир на ТВ остановлен";
    else if (actKey === "resume") msg = "▶ Эфир на ТВ возобновлён";
    else if (actKey === "prev_ch") msg = "↩ Переключено на предыдущий канал";
    else if (actKey === "mirror_next") msg = "🔄 Переключаю на другой источник";
    else if (actKey === "sleep30") { payload = { action: "sleep", mins: 30, targetDevice: "all", ts: Date.now() }; msg = "🌙 Таймер сна: 30 минут"; }
    else if (actKey === "sleep60") { payload = { action: "sleep", mins: 60, targetDevice: "all", ts: Date.now() }; msg = "🌙 Таймер сна: 60 минут"; }
    else if (actKey === "sleep0") { payload = { action: "sleep", mins: 0, targetDevice: "all", ts: Date.now() }; msg = "☀ Таймер сна отключён"; }
    else if (actKey === "reload") msg = "♻ Обновляю плейлист на ТВ";
    await sendTvRemoteCmd(env, payload);
    return tgAnswerCb(env, cbId, msg);
  }
  if (data.startsWith("dig_rem:")) {
    if (!isAdmin) return tgAnswerCb(env, cbId, "Только для администратора", true);
    const [chName, tsStr] = data.slice(8).split("|");
    const startTs = parseInt(tsStr || "0", 10);
    if (chName && startTs > 0 && env.BOT_MEMORY) {
      let list = [];
      try { list = JSON.parse((await env.BOT_MEMORY.get("tv:reminders")) || "[]"); } catch {}
      list.push({ id: "d" + Date.now(), channel: chName.trim(), title: "Из вечернего дайджеста", startSec: startTs, startTs, autoSwitch: true, chatId });
      await env.BOT_MEMORY.put("tv:reminders", JSON.stringify(list.slice(-30)));
      return tgAnswerCb(env, cbId, `⏰ Напоминание и автопереключение на ${chName} поставлено!`);
    }
    return tgAnswerCb(env, cbId, "Не удалось поставить напоминание", true);
  }
    if (data.startsWith("rem_play:")) {
    if (!isAdmin) return tgAnswerCb(env, cbId, "Только для администратора", true);
    const chName = data.slice(9).trim();
    if (chName && env.BOT_MEMORY) {
      await sendTvRemoteCmd(env, { action: "play", targetDevice: "all", channel: chName, ts: Date.now() });
      return tgAnswerCb(env, cbId, `📺 Включаю на ТВ: ${chName}`);
    }
    return tgAnswerCb(env, cbId, "Канал не указан", true);
  }
  if (data === "refresh_status") {
    await tgAnswerCb(env, cbId, "Обновляю...");
    const v = await buildStatusView(env, isAdmin);
    return tgEdit(env, chatId, msgId, v.text, v.markup);
  }
  if (data === "cats_menu") {
    await tgAnswerCb(env, cbId);
    const v = await buildCategoriesView(env);
    return tgEdit(env, chatId, msgId, v.text, v.markup);
  }
  if (data.startsWith("cat:")) {
    const [, idxStr, pageStr] = data.split(":");
    await tgAnswerCb(env, cbId);
    const v = await buildCategoryDetailView(env, chatId, parseInt(idxStr, 10) || 0, parseInt(pageStr, 10) || 0);
    return tgEdit(env, chatId, msgId, v.text, v.markup);
  }
  if (data.startsWith("fav:")) {
    const [, chIdxStr, catIdxStr, pageStr] = data.split(":");
    const allTxt = await fetchRawFile(env, "tv_all_ottplay.m3u");
    const ch = parsePlaylistFull(allTxt).channels[parseInt(chIdxStr, 10)];
    if (ch) {
      const res = await toggleFavorite(env, chatId, ch.name);
      await tgAnswerCb(env, cbId, res.added ? `⭐ Добавлено: ${ch.name}` : `Убрано: ${ch.name}`);
    } else await tgAnswerCb(env, cbId);
    const v = await buildCategoryDetailView(env, chatId, parseInt(catIdxStr, 10) || 0, parseInt(pageStr, 10) || 0);
    return tgEdit(env, chatId, msgId, v.text, v.markup);
  }
  if (data.startsWith("favs:")) {
    const chIdx = parseInt(data.split(":")[1], 10);
    const allTxt = await fetchRawFile(env, "tv_all_ottplay.m3u");
    const ch = parsePlaylistFull(allTxt).channels[chIdx];
    if (ch) {
      const res = await toggleFavorite(env, chatId, ch.name);
      return tgAnswerCb(env, cbId, res.added ? `⭐ ${ch.name} в Избранном!` : `Убрано из Избранного`);
    }
    return tgAnswerCb(env, cbId);
  }
  if (data === "fav_clear") {
    if (env.BOT_MEMORY) await env.BOT_MEMORY.delete(`fav:${chatId}`);
    await tgAnswerCb(env, cbId, "Избранное очищено");
    const v = await buildFavoritesView(env, chatId, origin);
    return tgEdit(env, chatId, msgId, v.text, v.markup);
  }
  if (data.startsWith("ping:")) {
    const chIdx = parseInt(data.split(":")[1], 10);
    const allTxt = await fetchRawFile(env, "tv_all_ottplay.m3u");
    const ch = parsePlaylistFull(allTxt).channels[chIdx];
    if (!ch) return tgAnswerCb(env, cbId, "Канал не найден");
    const p = await toolPingChannel(env, ch.name);
    return tgAnswerCb(env, cbId, p.alive ? `🟢 ${ch.name}: живой (${p.latency_ms} мс)` : `🔴 ${ch.name}: не отвечает (${p.status || "таймаут"})`, true);
  }
  if (data.startsWith("dlcat:")) {
    const idx = parseInt(data.split(":")[1], 10) || 0;
    const allTxt = await fetchRawFile(env, "tv_all_ottplay.m3u");
    const ordered = Object.entries(parsePlaylistFull(allTxt).cats);
    if (idx >= 0 && idx < ordered.length) {
      const [cname] = ordered[idx];
      await tgAnswerCb(env, cbId, `Собираю ${cname}...`);
      return toolSendCustomPlaylist(env, chatId, [cname], false, `akivra_${idx + 1}.m3u`);
    }
    return tgAnswerCb(env, cbId, "Категория не найдена");
  }
  if (data.startsWith("m3u:")) {
    const preset = data.slice(4);
    await tgAnswerCb(env, cbId, "Собираю .m3u...");
    if (preset === "favs") {
      const favs = await getFavorites(env, chatId);
      if (!favs.length) return tgSend(env, chatId, "⭐ Сначала добавьте каналы в Избранное через 📂 Категории.", origin);
      const favSet = new Set(favs.map(normSearch));
      const allTxt = await fetchRawFile(env, "tv_all_ottplay.m3u");
      const picked = parsePlaylistFull(allTxt).channels.filter((c) => favSet.has(normSearch(c.name)));
      if (!picked.length) return tgSend(env, chatId, "Избранные каналы сейчас не найдены в плейлисте.", origin);
      const out = [EPG_HEADER, ...picked.flatMap((c) => [c.extinf, ...c.extra, c.url])].join("\n") + "\n";
      return tgSendDocument(env, chatId, "akivra_favorites.m3u", out, `⭐ <b>Ваше Избранное (${picked.length} каналов)</b>`);
    }
    if (preset === "archive") return toolSendCustomPlaylist(env, chatId, [], true, "akivra_archive_only.m3u");
    if (preset === "fed_samara") return toolSendCustomPlaylist(env, chatId, ["Федеральные", "Самара"], false, "akivra_fed_samara.m3u");
    if (preset === "kino") return toolSendCustomPlaylist(env, chatId, ["Кино и сериалы", "Кинозалы и марафоны"], false, "akivra_kino.m3u");
    if (preset === "sport") return toolSendCustomPlaylist(env, chatId, ["Спорт"], false, "akivra_sport.m3u");
    if (preset === "kids") return toolSendCustomPlaylist(env, chatId, ["Детские и мультфильмы"], false, "akivra_kids.m3u");
    return toolSendCustomPlaylist(env, chatId, [], false, "akivra_all.m3u");
  }

  if (!isAdmin) return tgAnswerCb(env, cbId, "🔒 Доступно только администратору", true);

  if (data.startsWith("run:")) {
    const wf = data.slice(4);
    const r = await toolTriggerWorkflow(env, wf, wf === "ai_maintainer.yml" ? { task: "" } : null);
    return tgAnswerCb(env, cbId, r.ok ? `✅ Запущен: ${wf}` : `⚠️ Ошибка: ${r.error || r.status}`, !r.ok);
  }
  if (data === "jobs_refresh") {
    await tgAnswerCb(env, cbId, "Обновляю статус задач...");
    const v = await buildJobsChatView(env);
    return tgEdit(env, chatId, msgId, v.text, v.markup);
  }
  if (data.startsWith("job_cancel:")) {
    const runId = data.slice(11);
    const r = await ghApi(env, `/actions/runs/${runId}/cancel`, { method: "POST" });
    await tgAnswerCb(env, cbId, r.ok ? "⏹ Остановка запрошена!" : `⚠️ HTTP ${r.status}`, !r.ok);
    const v = await buildJobsChatView(env);
    return tgEdit(env, chatId, msgId, v.text, v.markup);
  }
  if (data === "pr_list") {
    await tgAnswerCb(env, cbId, "Проверяю PR...");
    const v = await buildPrView(env);
    return tgEdit(env, chatId, msgId, v.text, v.markup);
  }
  if (data.startsWith("pr_merge:")) {
    const num = data.split(":")[1];
    const r = await ghApi(env, `/pulls/${num}/merge`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ merge_method: "squash" }) });
    if (r.ok) {
      await tgAnswerCb(env, cbId, `✅ PR #${num} влит в main!`, true);
      const v = await buildPrView(env);
      return tgEdit(env, chatId, msgId, v.text, v.markup);
    }
    return tgAnswerCb(env, cbId, `⚠️ Ошибка Merge #${num} (${r.status})`, true);
  }
  if (data.startsWith("vip_ok:")) {
    const tid = data.split(":")[1];
    const vips = await getVipIds(env);
    if (!vips.includes(tid)) {
      vips.push(tid);
      if (env.BOT_MEMORY) await env.BOT_MEMORY.put("home:vip", JSON.stringify(vips));
    }
    await tgCall(env, "sendMessage", {
      chat_id: tid,
      parse_mode: "HTML",
      text: "🎉 <b>Администратор одобрил ваш VIP-доступ в Akivra-IPTV!</b>\nПереоткройте приложение — теперь просмотр эфира работает через домашний сервер.",
    }).catch(() => {});
    await tgAnswerCb(env, cbId, "✅ VIP выдан!", true);
    return tgEdit(env, chatId, msgId, `✅ <b>VIP-доступ выдан</b> пользователю <code>${escHtml(tid)}</code>.`);
  }
  if (data.startsWith("vip_no:")) {
    const tid = data.split(":")[1];
    const st = await getVipStore(env);
    st.users[tid] = { ...(st.users[tid] || { granted_at: "", plays: 0, pings: 0 }), revoked: true };
    await saveVipStore(env, st);
    await tgCall(env, "sendMessage", {
      chat_id: tid,
      parse_mode: "HTML",
      text: "ℹ️ Администратор отключил ваш VIP-доступ к домашнему серверу. Вы по-прежнему можете бесплатно смотреть каналы по ссылке для ТВ (OTT-Play FOSS).",
    }).catch(() => {});
    await tgAnswerCb(env, cbId, "🚫 VIP отозван и заблокирован", true);
    return tgEdit(env, chatId, msgId, `🚫 <b>VIP-доступ отозван</b> у пользователя <code>${escHtml(tid)}</code>.`);
  }
  if (data.startsWith("pr_close:")) {
    const num = data.split(":")[1];
    const r = await ghApi(env, `/pulls/${num}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state: "closed" }) });
    if (r.ok) {
      await tgAnswerCb(env, cbId, `❌ PR #${num} закрыт.`);
      const v = await buildPrView(env);
      return tgEdit(env, chatId, msgId, v.text, v.markup);
    }
    return tgAnswerCb(env, cbId, `⚠️ Ошибка Close #${num} (${r.status})`, true);
  }
  return tgAnswerCb(env, cbId);
}

async function handleInlineQuery(env, iq) {
  const q = (iq.query || "").trim();
  const repo = env.GH_REPO || DEFAULT_REPO;
  const res = await toolSearchChannels(env, q || "Первый", false, false);
  const results = (res.matched_objects || []).slice(0, 15).map((c, i) => ({
    type: "article",
    id: `${i}_${c.idx}`,
    title: `${c.hasArchive ? "⏪" : "📡"} ${c.name}`,
    description: `Категория: ${c.group} · Akivra-IPTV`,
    input_message_content: {
      message_text:
        `📺 <b>${escHtml(c.name)}</b> (${c.hasArchive ? "⏪ с архивом" : "📡 live"})\n` +
        `📂 Категория: ${escHtml(c.group)}\n` +
        `🔗 Плейлист для ТВ: <code>https://raw.githubusercontent.com/${repo}/main/tv_all_ottplay.m3u</code>`,
      parse_mode: "HTML",
    },
  }));
  return tgCall(env, "answerInlineQuery", { inline_query_id: iq.id, results, cache_time: 60 });
}


// ==================== AKIVRA DISCOVERY MAX v14.9 (KV INDEX + SELF-LEARNING TELEMETRY) ====================
function _discJson(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
    },
  });
}
async function _discSig(secret, body) {
  const k = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(secret || "")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const b = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(String(body || "")));
  return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
}
function _discEq(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function _discCheckSig(request, env, payload) {
  if (!env.TG_BOT_TOKEN) return false;
  const got = request.headers.get("X-Akivra-Sig") || "";
  return _discEq(got, await _discSig(env.TG_BOT_TOKEN, payload));
}
function _discUrlOf(m) {
  return typeof m === "string" ? m : ((m && m.url) || "");
}
async function _discKvJson(env, key) {
  if (!env.BOT_MEMORY) return {};
  try {
    const raw = await env.BOT_MEMORY.get(key);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}
async function _discBumpMap(env, kvKey, urls, maxKeys) {
  if (!env.BOT_MEMORY || !urls || !urls.length) return;
  const map = await _discKvJson(env, kvKey);
  const now = Date.now();
  let changed = false;
  for (const u of urls) {
    const s = String(u || "").trim();
    if (!s || (!s.startsWith("http://") && !s.startsWith("https://"))) continue;
    const cur = (map[s] && typeof map[s] === "object") ? map[s] : { n: 0, t: now };
    cur.n = Math.min(999, Number(cur.n || 0) + 1);
    cur.t = now;
    map[s] = cur;
    changed = true;
  }
  if (!changed) return;
  const keys = Object.keys(map);
  if (keys.length > maxKeys) {
    keys.sort((a, b) => Number((map[b] && map[b].t) || 0) - Number((map[a] && map[a].t) || 0));
    const trimmed = {};
    for (const k of keys.slice(0, maxKeys)) trimmed[k] = map[k];
    await env.BOT_MEMORY.put(kvKey, JSON.stringify(trimmed));
  } else {
    await env.BOT_MEMORY.put(kvKey, JSON.stringify(map));
  }
}
async function handleDiscoveryIndexPush(request, env, url) {
  const body = await request.text();
  if (!(await _discCheckSig(request, env, body))) return _discJson({ ok: false, error: "bad sig" }, 403);
  try { JSON.parse(body); } catch (e) { return _discJson({ ok: false, error: "bad json" }, 400); }
  const kind = url.searchParams.get("kind") || "private";
  const allowed = { private: "index:private", public: "index:public", new_channels: "index:new_channels" };
  const kvKey = allowed[kind] || "index:private";
  await env.BOT_MEMORY.put(kvKey, body);
  return _discJson({ ok: true, kind, kvKey, bytes: body.length });
}
async function handleDiscoveryTelemetryExport(request, env) {
  const payload = request.headers.get("X-Akivra-Payload") || "telemetry-export";
  if (!(await _discCheckSig(request, env, payload))) return _discJson({ ok: false, error: "bad sig" }, 403);
  const [deadMap, aliveMap] = await Promise.all([
    _discKvJson(env, "dead:map"),
    _discKvJson(env, "alive:map"),
  ]);
  const cutoff = Date.now() - 14 * 86400 * 1000;
  const dead = {};
  const alive = {};
  for (const [u, v] of Object.entries(deadMap)) {
    if (v && Number(v.t || 0) >= cutoff && Number(v.n || 0) > 0) dead[u] = Number(v.n);
  }
  for (const [u, v] of Object.entries(aliveMap)) {
    if (v && Number(v.t || 0) >= cutoff && Number(v.n || 0) > 0) alive[u] = Number(v.n);
  }
  return _discJson({ ok: true, dead, alive });
}
async function handleDiscoveryDeadList(request, env) {
  const payload = request.headers.get("X-Akivra-Payload") || "dead-list";
  if (!(await _discCheckSig(request, env, payload))) return _discJson({ ok: false, error: "bad sig" }, 403);
  const deadMap = await _discKvJson(env, "dead:map");
  const cutoff = Date.now() - 14 * 86400 * 1000;
  const out = {};
  for (const [u, v] of Object.entries(deadMap)) {
    if (v && Number(v.t || 0) >= cutoff && Number(v.n || 0) > 0) out[u] = Number(v.n);
  }
  return _discJson(out);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const repo = env.GH_REPO || DEFAULT_REPO;

    // 1. Встроенное Telegram Mini App
    if (request.method === "GET" && url.pathname === "/app") {
      return new Response(buildMiniAppHtml(url.origin), {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    // 2. Расширенный JSON API для Mini App v5.0 (каналы, избранное, статусы, проверка админа)
    if ((request.method === "GET" || request.method === "POST") && url.pathname === "/api/channels") {
      let initData = url.searchParams.get("initData") || "";
      let clientUid = url.searchParams.get("uid") || "";
      let adminToken = url.searchParams.get("a") || "";
      if (request.method === "POST") {
        const b = await request.json().catch(() => ({}));
        if (b && b.initData) initData = b.initData;
        if (b && b.uid) clientUid = String(b.uid);
        if (b && b.a) adminToken = String(b.a);
      }
      const admUser = await verifyAdminRequest(env, initData, adminToken);
      const tgUser = admUser || (await verifyTelegramInitData(env, initData));
      const uid = tgUser ? String(tgUser.id) : clientUid;
      const isAdmin = Boolean(admUser || (uid && isAdminChat(env, uid)));

      const [allTxt, favs, runsRes, commitsRes, linksTxt, tgTxt, usersRaw, watch, histRaw, epgMap, new24Raw, guestAi] = await Promise.all([
        fetchRawFile(env, "tv_all_ottplay.m3u"),
        uid ? getFavorites(env, uid) : Promise.resolve([]),
        ghApi(env, "/actions/runs?per_page=6"),
        ghApi(env, "/commits?per_page=5"),
        isAdmin ? fetchRawFile(env, "links.txt") : Promise.resolve(""),
        isAdmin ? fetchRawFile(env, "tg_channels.txt") : Promise.resolve(""),
        isAdmin && env.BOT_MEMORY ? env.BOT_MEMORY.get("stats:users") : Promise.resolve(null),
        uid ? getWatchlist(env, uid) : Promise.resolve([]),
        env.BOT_MEMORY ? env.BOT_MEMORY.get("stats:history") : Promise.resolve(null),
        fetchEpgNowMap(env),
        env.BOT_MEMORY ? env.BOT_MEMORY.get("stats:new_24h") : Promise.resolve(null),
        getGuestAiStats(env, uid),
      ]);
      const st = parsePlaylistFull(allTxt);
      let runs = [], commits = [];
      if (runsRes.ok) {
        const rj = await runsRes.json();
        runs = (rj.workflow_runs || []).slice(0, 6).map((r) => ({ name: r.name, status: r.status, conclusion: r.conclusion, url: r.html_url }));
      }
      if (commitsRes.ok) {
        const cj = await commitsRes.json();
        commits = (Array.isArray(cj) ? cj : []).slice(0, 5).map((c) => ({
          msg: (c.commit?.message || "").split("\n")[0].slice(0, 80),
          date: c.commit?.author?.date || "",
        }));
      }
      const catArch = {};
      for (const c of st.channels) {
        if (c.hasArchive) catArch[c.group] = (catArch[c.group] || 0) + 1;
      }
      const linksCnt = linksTxt ? linksTxt.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#")).length : 0;
      const tgCnt = tgTxt ? tgTxt.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#")).length : 0;
      let usersCnt = 0;
      try { if (usersRaw) usersCnt = Object.keys(JSON.parse(usersRaw)).length; } catch {}

      const [tvStateRaw, deadRaw, privList, admTokForTv, tvDevsRaw, reminders, uiPrefs] = await Promise.all([
        env.BOT_MEMORY ? env.BOT_MEMORY.get("tv:live_state") : Promise.resolve(null),
        isAdmin && env.BOT_MEMORY ? env.BOT_MEMORY.get("tv:reported_dead") : Promise.resolve(null),
        isAdmin ? getPrivatePlaylists(env) : Promise.resolve([]),
        isAdmin ? makeAdminAppToken(env) : Promise.resolve(""),
        env.BOT_MEMORY ? env.BOT_MEMORY.get("tv:devices") : Promise.resolve(null),
        isAdmin ? getEpgReminders(env) : Promise.resolve([]),
        isAdmin ? getUiPrefs(env) : Promise.resolve(null),
      ]);
      let tvDevices = [];
      let tvState = null;
      try {
        const now = Date.now();
        if (tvDevsRaw) {
          const parsedD = JSON.parse(tvDevsRaw) || {};
          tvDevices = Object.values(parsedD)
            .map((d) => ({ ...d, online: Boolean(d.ts && now - d.ts < 360000) }))
            .sort((a, b) => (b.online - a.online) || ((b.ts || 0) - (a.ts || 0)))
            .slice(0, 8);
          tvState = tvDevices[0] ? { ...tvDevices[0], devices: tvDevices } : null;
        } else if (tvStateRaw) {
          const parsedSt = JSON.parse(tvStateRaw);
          tvState = { ...parsedSt, online: Boolean(parsedSt.ts && now - parsedSt.ts < 360000), devices: [] };
        }
      } catch {}
      let reportedDead = [];
      try { if (deadRaw) reportedDead = JSON.parse(deadRaw).slice(0, 15); } catch {}
      const safePrivList = (privList || []).map((p) => ({ name: p.name, host: jsUrlHost(p.url) }));
      const rawPrivHealth = isAdmin ? await getPrivateHealth(env) : null;
      const safePrivHealth = rawPrivHealth ? {
        checkedAt: rawPrivHealth.checkedAt || "",
        ts: rawPrivHealth.ts || 0,
        via: rawPrivHealth.via || "samara-pc",
        totalChecked: rawPrivHealth.totalChecked || 0,
        aliveCount: rawPrivHealth.aliveCount || 0,
        deadCount: rawPrivHealth.deadCount || 0,
        playlists: Array.isArray(rawPrivHealth.playlists) ? rawPrivHealth.playlists : [],
      } : null;

      return new Response(
        JSON.stringify({
          total: st.total,
          archive: st.archCount,
          live: st.liveCount,
          isAdmin: Boolean(isAdmin),
          tvUrl: admTokForTv ? `${url.origin}/tv?k=${encodeURIComponent(admTokForTv)}` : `${url.origin}/tv`,
          mergedM3uUrl: (isAdmin && admTokForTv) ? `${url.origin}/api/tv/merged.m3u?k=${encodeURIComponent(admTokForTv)}` : "",
          tvState,
          reportedDead,
          privatePlaylists: safePrivList,
          privateHealth: safePrivHealth,
          reminders,
          uiPrefs,
          guestAi,
          telemetry: isAdmin ? await (async () => {
            const [pcH, logRaw] = await Promise.all([
              checkHomeTunnelHealth(env),
              env.BOT_MEMORY ? env.BOT_MEMORY.get("telemetry:log") : Promise.resolve(null),
            ]);
            let logs = [];
            try { if (logRaw) logs = JSON.parse(logRaw); } catch {}
            return {
              pcConfigured: pcH.configured,
              pcOnline: pcH.online,
              pcMs: pcH.ms || 0,
              nextSched: getNextSchedInfo(),
              logs: logs.slice(0, 10),
            };
          })() : null,
          favs,
          watch,
          history: histRaw ? JSON.parse(histRaw) : [],
          new24: new24Raw ? JSON.parse(new24Raw) : [],
          runs,
          commits,
          meta: { links: linksCnt, tg: tgCnt, users: usersCnt, kv: Boolean(env.BOT_MEMORY) },
          m3u_url: `https://raw.githubusercontent.com/${repo}/main/tv_all_ottplay.m3u`,
          categories: Object.entries(st.cats).map(([name, cnt]) => [name, cnt, catArch[name] || 0]),
          channels: st.channels.map((c) => ({
            i: c.idx,
            n: c.name,
            g: c.group,
            a: c.hasArchive,
            hd: /\b(4k|uhd|fhd|full\s*hd|hd|1080|2160)\b/i.test(c.name),
            epg: epgMap[normEpgKey(c.name)] || null,
            h: jsUrlHost(c.url),
          })),
        }),
        { headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" } }
      );
    }

    // 2A-TV. Akivra TV Smart TV App (Samsung Tizen + Web)
    if (request.method === "GET" && url.pathname === "/api/tv/ota-bundle") {
      return new Response(JSON.stringify({ version: AKIVRA_TV_OTA_VER, html: buildTizenOtaHtml(AKIVRA_TV_OTA_VER, url.origin) }), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-cache" },
      });
    }
    if (request.method === "GET" && (url.pathname === "/tv" || url.pathname === "/tv/")) {
      return new Response(AKIVRA_TV_HTML, {
        headers: { "Content-Type": "text/html; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-cache" },
      });
    }
    if (request.method === "OPTIONS" && url.pathname.startsWith("/api/tv/")) {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, X-Akivra-Key",
          "Access-Control-Max-Age": "86400",
        },
      });
    }
    if (request.method === "GET" && url.pathname === "/api/tv/bootstrap") {
      const [allTxt, epgRaw, epgMap, proxyInfo, uiPrefs] = await Promise.all([
        fetchRawFile(env, "tv_all_ottplay.m3u"),
        fetchRawFile(env, "epg_now.json").catch(() => ""),
        fetchEpgNowMap(env),
        getActiveHomeProxyInfo(env),
        getUiPrefs(env),
      ]);
      const homeProxy = proxyInfo.url || "";
      const homeProxyLan = proxyInfo.lanUrl || "";
      let epgPrograms = {};
      try {
        const ej = JSON.parse(epgRaw || "{}");
        if (ej && ej.programs) epgPrograms = ej.programs;
      } catch {}
      const st = parsePlaylistFull(allTxt);
      const categories = Object.entries(st.cats || {});
      const channels = st.channels.map((c) => {
        const ext = c.extinf || "";
        const csM = ext.match(/catchup-source="([^"]*)"/i);
        const cuM = ext.match(/catchup="([^"]*)"/i);
        const cdM = ext.match(/(?:catchup-days|tvg-rec|timeshift)="(\d+)"/i);
        const logoM = ext.match(/tvg-logo="([^"]*)"/i);
        const idM = ext.match(/tvg-id="([^"]*)"/i);
        return {
          name: c.name,
          group: c.group,
          url: c.url,
          logo: logoM ? logoM[1] : "",
          tvgId: idM ? idM[1] : "",
          archive: Boolean(c.hasArchive),
          catchup: cuM ? cuM[1] : "",
          catchupDays: cdM ? Number(cdM[1]) : 0,
          catchupSource: csM ? csM[1] : "",
        };
      });
      const isAuthedBoot = await verifyTvAuthorized(env, request, url, null);
      let finalChannels = channels;
      let finalCategories = categories;
      let inlineReserves = {};
      let mergeStats = null;
      if (isAuthedBoot) {
        const [privChans, privHealth] = await Promise.all([
          fetchPrivateChannels(env),
          getPrivateHealth(env),
        ]);
        if (privChans.length) {
          const merged = mergePrivateAndPublicChannels(privChans, channels, privHealth, { dropDeadUnique: false });
          finalChannels = merged.channels;
          finalCategories = merged.categories;
          inlineReserves = merged.inlineReserves;
          mergeStats = merged.stats;
        }
      }
      return new Response(
        JSON.stringify({
          channels: finalChannels,
          categories: finalCategories,
          epgNow: epgMap || {},
          epgPrograms,
          reserveMap: inlineReserves,
          mergeStats,
          homeProxy: homeProxy || "",
          homeProxyLan: homeProxyLan || "",
          uiPrefs,
        }),
        {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": isAuthedBoot ? "private, no-store" : "no-cache",
          },
        }
      );
    }
    if (request.method === "GET" && url.pathname === "/api/tv/merged.m3u") {
      if (!(await verifyTvAuthorized(env, request, url, null))) {
        return new Response("#EXTM3U\n# Unauthorized: передайте ваш ключ ?k=...\n", {
          status: 403,
          headers: { "Content-Type": "audio/x-mpegurl; charset=utf-8", "Cache-Control": "no-store" },
        });
      }
      const [allTxt, extraTxt, privChans, privHealth] = await Promise.all([
        fetchRawFile(env, "tv_all_ottplay.m3u"),
        fetchRawFile(env, "public_discovered_extra.m3u").catch(() => ""),
        fetchPrivateChannels(env),
        getPrivateHealth(env),
      ]);
      const parseToObjs = (txt) => {
        if (!txt) return [];
        const parsed = parsePlaylistFull(txt);
        return (parsed.channels || []).map((c) => {
          const ext = c.extinf || "";
          const csM = ext.match(/catchup-source="([^"]*)"/i);
          const cuM = ext.match(/catchup="([^"]*)"/i);
          const cdM = ext.match(/(?:catchup-days|tvg-rec|timeshift)="(\d+)"/i);
          const logoM = ext.match(/tvg-logo="([^"]*)"/i);
          const idM = ext.match(/tvg-id="([^"]*)"/i);
          return {
            name: c.name,
            group: c.group,
            url: c.url,
            logo: logoM ? logoM[1] : "",
            tvgId: idM ? idM[1] : "",
            archive: Boolean(c.hasArchive),
            catchup: cuM ? cuM[1] : "",
            catchupDays: cdM ? Number(cdM[1]) : 0,
            catchupSource: csM ? csM[1] : "",
          };
        });
      };
      const basePub = parseToObjs(allTxt);
      const seenKeys = new Set(basePub.map((c) => jsCanonKey(c.name)).filter(Boolean));
      for (const ec of parseToObjs(extraTxt)) {
        const ck = jsCanonKey(ec.name);
        if (ck && !seenKeys.has(ck)) {
          seenKeys.add(ck);
          basePub.push(ec);
        }
      }
      const merged = mergePrivateAndPublicChannels(privChans, basePub, privHealth, { dropDeadUnique: true });
      return new Response(formatMergedM3u(merged.channels), {
        headers: {
          "Content-Type": "audio/x-mpegurl; charset=utf-8",
          "Content-Disposition": 'inline; filename="akivra_merged.m3u"',
          "Cache-Control": "private, no-store",
        },
      });
    }
    if (request.method === "POST" && url.pathname === "/api/tv/index-push") {
      return handleDiscoveryIndexPush(request, env, url);
    }
    if (request.method === "GET" && url.pathname === "/api/tv/telemetry-export") {
      return handleDiscoveryTelemetryExport(request, env);
    }
    if (request.method === "GET" && url.pathname === "/api/tv/dead-list") {
      return handleDiscoveryDeadList(request, env);
    }
    if (request.method === "GET" && url.pathname === "/api/tv/reserves") {
      const isAuthedRes = await verifyTvAuthorized(env, request, url, null);
      const [rpTxt, priv, aliveMap, deadMap] = await Promise.all([
        fetchRawFile(env, "reserve_pool.json"),
        isAuthedRes ? _discKvJson(env, "index:private") : Promise.resolve({}),
        _discKvJson(env, "alive:map"),
        _discKvJson(env, "dead:map"),
      ]);
      let rp = {};
      try { rp = JSON.parse(rpTxt || "{}"); } catch (e) {}
      const reserveMap = {};
      const allKeys = new Set([...Object.keys(rp), ...(isAuthedRes ? Object.keys(priv) : [])]);
      for (const k of allKeys) {
        const seen = new Set();
        const out = [];
        // 1. Приватные зеркала из KV index:private — только для авторизованных устройств владельца
        const privArr = (isAuthedRes && Array.isArray(priv[k])) ? priv[k] : [];
        for (const m of privArr) {
          const u = _discUrlOf(m);
          if (!u || seen.has(u)) continue;
          seen.add(u);
          out.push({
            url: u,
            name: (m && m.name) || "",
            has_archive: Boolean(m && m.has_archive),
            res: (m && m.res) || "",
            codec: (m && m.codec) || "",
          });
          if (out.length >= 8) break;
        }
        // 2. Публичные зеркала из reserve_pool.json — совместимость со строками и объектами + самообучение
        const pubArr = (Array.isArray(rp[k]) ? rp[k] : [])
          .map((m) => (typeof m === "string" ? { url: m } : m))
          .filter((m) => m && m.url && !seen.has(m.url))
          .sort((a, b) => {
            const aTok = jsHasExpiringToken(a.url) ? 1 : 0;
            const bTok = jsHasExpiringToken(b.url) ? 1 : 0;
            if (aTok !== bTok) return aTok - bTok;
            const aArch = a.has_archive ? 1 : 0;
            const bArch = b.has_archive ? 1 : 0;
            if (aArch !== bArch) return bArch - aArch;
            const aBoost = (aliveMap[a.url] ? Math.min(3, Number(aliveMap[a.url].n || 0)) * 12 : 0)
              - (deadMap[a.url] ? Math.min(5, Number(deadMap[a.url].n || 0)) * 20 : 0);
            const bBoost = (aliveMap[b.url] ? Math.min(3, Number(aliveMap[b.url].n || 0)) * 12 : 0)
              - (deadMap[b.url] ? Math.min(5, Number(deadMap[b.url].n || 0)) * 20 : 0);
            return (Number(b.score || 0) + bBoost) - (Number(a.score || 0) + aBoost);
          });
        for (const m of pubArr) {
          if (out.length >= 8) break;
          if (seen.has(m.url)) continue;
          seen.add(m.url);
          out.push({
            url: m.url,
            name: m.name || "",
            has_archive: Boolean(m.has_archive),
            res: m.res || "",
            codec: m.codec || "",
          });
        }
        if (out.length) reserveMap[k] = out;
      }
      return new Response(JSON.stringify(reserveMap), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": isAuthedRes ? "private, no-store" : "no-store",
        },
      });
    }
    if (request.method === "GET" && url.pathname === "/api/tv/play-url") {
      const target = url.searchParams.get("u") || "";
      if (!target.startsWith("http://") && !target.startsWith("https://")) {
        return new Response(JSON.stringify({ ok: false, error: "bad url" }), { status: 400, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
      }
      const [sig, homeProxy] = await Promise.all([signProxyUrl(env, target), getActiveHomeProxy(env)]);
      const hFlag = homeProxy ? "h=1&" : "";
      const playUrl = `${url.origin}/api/proxy?${hFlag}u=${encodeURIComponent(target)}&s=${sig}`;
      return new Response(JSON.stringify({ ok: true, playUrl, via: homeProxy ? "home-pc" : "cloud" }), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
      });
    }
    if (request.method === "GET" && url.pathname === "/api/tv/remote") {
      let cmd = null;
      if (env.BOT_MEMORY) {
        try {
          const raw = await env.BOT_MEMORY.get("tv:remote_cmd");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && parsed.ts && Date.now() - parsed.ts < 30000) cmd = parsed;
          }
        } catch {}
      }
      return new Response(JSON.stringify(cmd || {}), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" },
      });
    }
    if (request.method === "POST" && url.pathname === "/api/tv/state") {
      const body = await request.json().catch(() => ({}));
      if (body && env.BOT_MEMORY) {
        const devId = String(body.deviceId || "default").slice(0, 32);
        const stateSig = `${body.channel || ""}|${body.isArchive ? 1 : 0}|${body.mirrorIdx || 0}|${body.muted ? 1 : 0}|${body.aspect || ""}`;
        const prevW = LAST_STATE_WRITE.get(devId);
        if (prevW && prevW.sig === stateSig && Date.now() - prevW.ts < 240000) {
          return new Response(JSON.stringify({ ok: true, skipped: true }), {
            headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" },
          });
        }
        LAST_STATE_WRITE.set(devId, { sig: stateSig, ts: Date.now() });
        const clean = {
          deviceId: devId,
          deviceName: String(body.deviceName || "Akivra TV").slice(0, 32),
          channel: String(body.channel || "").slice(0, 80),
          group: String(body.group || "").slice(0, 50),
          mirrorIdx: Number(body.mirrorIdx || 0),
          mirrorTotal: Number(body.mirrorTotal || 0),
          host: String(body.host || "").slice(0, 60),
          isArchive: Boolean(body.isArchive),
          archiveTitle: String(body.archiveTitle || "").slice(0, 80),
          muted: Boolean(body.muted),
          aspect: String(body.aspect || "").slice(0, 24),
          sleepMins: Number(body.sleepMins || 0),
          engine: String(body.engine || "").slice(0, 24),
          ts: Date.now(),
        };
        let devs = {};
        try {
          const rawD = await env.BOT_MEMORY.get("tv:devices");
          if (rawD) devs = JSON.parse(rawD) || {};
        } catch {}
        devs[devId] = clean;
        const now = Date.now();
        const pruned = {};
        for (const [k, v] of Object.entries(devs)) {
          if (v && v.ts && now - v.ts < 86400000) pruned[k] = v;
        }
        await env.BOT_MEMORY.put("tv:devices", JSON.stringify(pruned));
      }
      return new Response(JSON.stringify({ ok: true }), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" },
      });
    }
    if (request.method === "GET" && url.pathname === "/api/tv/state") {
      let devices = [];
      let active = null;
      if (env.BOT_MEMORY) {
        try {
          const rawD = await env.BOT_MEMORY.get("tv:devices");
          const devs = rawD ? JSON.parse(rawD) : {};
          const now = Date.now();
          devices = Object.values(devs || {})
            .map((d) => ({ ...d, online: Boolean(d.ts && now - d.ts < 360000) }))
            .sort((a, b) => (b.online - a.online) || ((b.ts || 0) - (a.ts || 0)))
            .slice(0, 8);
          active = devices[0] || null;
        } catch {}
      }
      return new Response(JSON.stringify({ ...(active || { online: false }), devices }), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
      });
    }
    if (request.method === "GET" && url.pathname === "/api/tv/epg") {
      const ch = String(url.searchParams.get("ch") || "").trim();
      let programs = [];
      if (ch) {
        try {
          const nowMs = Date.now();
          let ej = (EPG_JSON_CACHE.data && nowMs - EPG_JSON_CACHE.ts < 600000) ? EPG_JSON_CACHE.data : null;
          if (!ej) {
            const epgTxt = await fetchRawFile(env, "epg_now.json");
            if (epgTxt) {
              ej = JSON.parse(epgTxt);
              EPG_JSON_CACHE.data = ej;
              EPG_JSON_CACHE.ts = nowMs;
            }
          }
          if (ej) {
            const progsMap = ej.programs || {};
            const key = normEpgKey(ch);
            let arr = progsMap[key] || null;
            if (!arr) {
              for (const [k, v] of Object.entries(progsMap)) {
                if (k === key || k.includes(key) || key.includes(k)) { arr = v; break; }
              }
            }
            if (Array.isArray(arr)) {
              const nowSec = Math.floor(Date.now() / 1000);
              programs = arr.map((p) => {
                const st = Array.isArray(p) ? Number(p[0] || 0) : Number(p.s || p.start || 0);
                const en = Array.isArray(p) ? Number(p[1] || 0) : Number(p.e || p.stop || 0);
                const title = Array.isArray(p) ? String(p[2] || "") : String(p.t || p.title || "");
                return {
                  s: st,
                  e: en,
                  t: title,
                  live: st <= nowSec && nowSec < en,
                  past: en <= nowSec,
                };
              }).filter((p) => p.s > 0 && p.t);
            }
          }
        } catch {}
      }
      return new Response(JSON.stringify({ ok: true, channel: ch, programs }), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" },
      });
    }
    if (request.method === "POST" && url.pathname === "/api/tv/ai-recommend") {
      const body = await request.json().catch(() => ({}));
      if (!(await verifyTvAuthorized(env, request, url, body))) {
        return new Response(JSON.stringify({ ok: false, error: "Привяжите ТВ через Telegram (🔑 Привязать ТВ)" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" } });
      }
      const out = await getAiTvRecommendations(env, { topChannels: body.topChannels || [], query: body.query || "" });
      return new Response(JSON.stringify(out), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" },
      });
    }
    if (request.method === "POST" && url.pathname === "/api/tv/ai-explain") {
      const body = await request.json().catch(() => ({}));
      if (!(await verifyTvAuthorized(env, request, url, body))) {
        return new Response(JSON.stringify({ ok: false, error: "Привяжите ТВ через Telegram (🔑 Привязать ТВ)" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" } });
      }
      const out = await getAiProgramExplain(env, body.channel || "", body.program || "");
      return new Response(JSON.stringify(out), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" },
      });
    }


    if (url.pathname.startsWith("/api/tv/dvr/")) {
      const dvrBody = request.method === "POST" ? await request.json().catch(() => ({})) : null;
      if (!(await verifyTvAuthorized(env, request, url, dvrBody))) {
        return new Response(JSON.stringify({ ok: false, error: "Привяжите ТВ через Telegram (🔑 Привязать ТВ) для управления DVR" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" } });
      }
      let pubBase = "", lanBase = "";
      if (env.BOT_MEMORY) {
        const raw = await env.BOT_MEMORY.get("home:proxy").catch(() => "");
        if (raw) {
          try {
            const o = JSON.parse(raw);
            pubBase = String(o.url || "").trim().replace(/\/+$/, "");
            lanBase = String(o.lanUrl || "").trim().replace(/\/+$/, "");
          } catch { pubBase = String(raw).trim().replace(/\/+$/, ""); }
        }
      }
      if (!pubBase.startsWith("http")) {
        return new Response(JSON.stringify({ ok: false, error: "Домашний мини-ПК сейчас оффлайн" }), { status: 503, headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" } });
      }
      if (request.method === "GET" && url.pathname === "/api/tv/dvr/list") {
        try {
          const dvrListSig = await signProxyUrl(env, "home_proxy_dvr");
          const r = await fetch(`${pubBase}/dvr/list?s=${dvrListSig}`);
          const d = await r.json();
          if (d && Array.isArray(d.files)) {
            for (const f of d.files) {
              const sig = await signProxyUrl(env, "dvr:" + f.id);
              f.playUrl = `${pubBase}/dvr/play?id=${encodeURIComponent(f.id)}&s=${sig}`;
              if (lanBase.startsWith("http")) f.lanPlayUrl = `${lanBase}/dvr/play?id=${encodeURIComponent(f.id)}&s=${sig}`;
            }
          }
          return new Response(JSON.stringify(d), { headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } });
        } catch (e) {
          return new Response(JSON.stringify({ ok: false, error: "Мини-ПК не отвечает" }), { status: 502, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
        }
      }
      if (request.method === "POST") {
        const body = dvrBody || {};
        if (url.pathname === "/api/tv/dvr/start" && !isSafePublicStreamUrl(body.url)) {
          return new Response(JSON.stringify({ ok: false, error: "Недопустимый URL потока для записи" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" } });
        }
        const auth = await signProxyUrl(env, "home_proxy_dvr");
        const ep = url.pathname.replace("/api/tv", "");
        try {
          const r = await fetch(`${pubBase}${ep}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...body, auth }),
          });
          const txt = await r.text();
          return new Response(txt, { status: r.status, headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" } });
        } catch (e) {
          return new Response(JSON.stringify({ ok: false, error: "Ошибка связи с мини-ПК" }), { status: 502, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
        }
      }
    }

    if (request.method === "GET" && url.pathname === "/api/tv/proxy-url") {
      if (!(await verifyTvAuthorized(env, request, url, null))) {
        return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), { status: 401, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
      }
      const target = String(url.searchParams.get("u") || "").trim();
      const transcode = url.searchParams.get("transcode_audio") === "1";
      const fanout = url.searchParams.get("fanout") === "1";
      if (!isSafePublicStreamUrl(target)) {
        return new Response(JSON.stringify({ ok: false, error: "bad_url" }), { status: 400, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
      }
      let base = "", lanBase = "";
      if (env.BOT_MEMORY) {
        const raw = await env.BOT_MEMORY.get("home:proxy").catch(() => "");
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            base = String(parsed.url || "").trim().replace(/\/+$/, "");
            lanBase = String(parsed.lanUrl || "").trim().replace(/\/+$/, "");
          } catch { base = String(raw).trim().replace(/\/+$/, ""); }
        }
      }
      if (!base.startsWith("http") && !lanBase.startsWith("http")) {
        return new Response(JSON.stringify({ ok: false, error: "no_home_proxy" }), { status: 404, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
      }
      const backups = url.searchParams.getAll("b").map(x => String(x || "").trim()).filter(x => isSafePublicStreamUrl(x) && x !== target).slice(0, 5);
      const allUrls = [target, ...backups];
      const sig = await signProxyUrl(env, allUrls.join("|"));
      const q = new URLSearchParams();
      q.append("u", target);
      for (const b of backups) q.append("b", b);
      q.append("s", sig);
      if (transcode) q.set("transcode_audio", "1");
      if (fanout) q.set("fanout", "1");
      const outObj = { ok: true, proxyUrl: base.startsWith("http") ? `${base}/proxy?${q.toString()}` : "" };
      if (lanBase.startsWith("http")) outObj.lanProxyUrl = `${lanBase}/proxy?${q.toString()}`;
      return new Response(JSON.stringify(outObj), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
      });
    }

    if (request.method === "POST" && url.pathname === "/api/tv/pair-start") {
      if (!env.BOT_MEMORY) {
        return new Response(JSON.stringify({ ok: false, error: "KV not configured" }), { status: 500, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
      }
      const now = Date.now();
      if (now - LAST_PAIR_START_TS < 5000) {
        return new Response(JSON.stringify({ ok: false, error: "rate_limited" }), { status: 429, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
      }
      LAST_PAIR_START_TS = now;
      const body = await request.json().catch(() => ({}));
      const devId = String(body.deviceId || "").trim().slice(0, 32);
      const code = String(Math.floor(100000 + Math.random() * 900000));
      await env.BOT_MEMORY.put(`tv:pair:${code}`, JSON.stringify({ status: "pending", deviceId: devId, createdAt: now }), { expirationTtl: 180 });
      return new Response(JSON.stringify({ ok: true, code, expiresIn: 180 }), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" },
      });
    }
    if (request.method === "GET" && url.pathname === "/api/tv/pair-poll") {
      const code = String(url.searchParams.get("code") || "").trim();
      const reqDev = String(url.searchParams.get("deviceId") || "").trim().slice(0, 32);
      if (!checkPairPollLimit()) {
        return new Response(JSON.stringify({ ok: false, status: "rate_limited" }), { status: 429, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" } });
      }
      if (!/^[0-9]{6}$/.test(code) || !env.BOT_MEMORY) {
        PAIR_POLL_FAILS.push(Date.now());
        return new Response(JSON.stringify({ ok: false, status: "invalid" }), { headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
      }
      const raw = await env.BOT_MEMORY.get(`tv:pair:${code}`);
      if (!raw) { PAIR_POLL_FAILS.push(Date.now()); return new Response(JSON.stringify({ ok: false, status: "expired" }), { headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" } }); }
      const parsed = JSON.parse(raw);
      if (parsed.deviceId && reqDev && parsed.deviceId !== reqDev) {
        return new Response(JSON.stringify({ ok: false, status: "device_mismatch" }), { status: 403, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
      }
      if (parsed.status === "approved" && parsed.key) {
        await env.BOT_MEMORY.delete(`tv:pair:${code}`);
        return new Response(JSON.stringify({ ok: true, status: "approved", key: parsed.key }), {
          headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
        });
      }
      return new Response(JSON.stringify({ ok: true, status: "pending" }), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
      });
    }
    if (request.method === "POST" && url.pathname === "/api/tv/report-dead") {
      const body = await request.json().catch(() => ({}));
      if (body.url && env.BOT_MEMORY) {
        try {
          const raw = await env.BOT_MEMORY.get("tv:reported_dead");
          const list = raw ? JSON.parse(raw) : [];
          list.unshift({ at: samaraNowStr(), ch: String(body.channel || ""), url: String(body.url).slice(0, 180) });
          await env.BOT_MEMORY.put("tv:reported_dead", JSON.stringify(list.slice(0, 50)));
          await _discBumpMap(env, "dead:map", [].concat(body.urls || [], body.url ? [body.url] : []), 400);
        } catch {}
      }
      return new Response(JSON.stringify({ ok: true }), {
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
      });
    }
    if (request.method === "POST" && url.pathname === "/api/tv/promote-mirror") {
      const body = await request.json().catch(() => ({}));
      const chName = String(body.channel || "").trim();
      const oldUrl = String(body.oldUrl || "").trim();
      const newUrl = String(body.newUrl || "").trim();
      if (newUrl && env.BOT_MEMORY) { try { await _discBumpMap(env, "alive:map", [newUrl], 400); } catch (e) {} }
      if (!chName || !oldUrl || !newUrl || oldUrl === newUrl) {
        return new Response(JSON.stringify({ ok: false }), { headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
      }
      try {
        // Анти-спам: не чаще 1 авто-коммита в 60 секунд
        if (env.BOT_MEMORY) {
          const lastTs = Number((await env.BOT_MEMORY.get("tv:last_promote_ts")) || 0);
          if (Date.now() - lastTs < 60000) {
            return new Response(JSON.stringify({ ok: false, reason: "rate_limited" }), { headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
          }
        }
        // Безопасность: проверяем, что newUrl действительно существует в нашем reserve_pool.json!
        const rpTxt = await fetchRawFile(env, "reserve_pool.json");
        if (!rpTxt || !rpTxt.includes(newUrl)) {
          return new Response(JSON.stringify({ ok: false, reason: "unverified_mirror" }), { status: 403, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
        }
        const m3uFile = await ghGetFileTextAndSha(env, "tv_all_ottplay.m3u");
        if (m3uFile.ok && m3uFile.text && m3uFile.text.includes(oldUrl)) {
          const updated = m3uFile.text.split(oldUrl).join(newUrl);
          const putR = await ghPutFileText(
            env,
            "tv_all_ottplay.m3u",
            updated,
            `Akivra TV Self-Learn: ${chName} -> ${jsUrlHost(newUrl)} [skip ci]`,
            m3uFile.sha
          );
          if (putR.ok) {
            if (env.BOT_MEMORY) await env.BOT_MEMORY.put("tv:last_promote_ts", String(Date.now()));
            // Заносим старый битый URL в .tv_strikes.json (+2 страйка)
            try {
              const stFile = await ghGetFileTextAndSha(env, ".tv_strikes.json");
              let strikes = {};
              if (stFile.ok && stFile.text) { try { strikes = JSON.parse(stFile.text); } catch {} }
              strikes[oldUrl] = Math.max(2, Number(strikes[oldUrl] || 0) + 2);
              await ghPutFileText(env, ".tv_strikes.json", JSON.stringify(strikes, null, 1), `Akivra TV strike: ${chName} [skip ci]`, stFile.sha);
            } catch {}
            await appendTelemetryLog(env, `🧠 Самообучение ТВ: ${chName} → ${jsUrlHost(newUrl)}`);
            return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
          }
        }
      } catch {}
      return new Response(JSON.stringify({ ok: false }), { headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
    }

    // 2B. Переключение Избранного из Mini App (защищено подписью Telegram)
    if (request.method === "POST" && url.pathname === "/api/fav") {
      const body = await request.json().catch(() => ({}));
      const tgUser = (await verifyAdminRequest(env, body.initData || "", body.a || "")) || (await verifyTelegramInitData(env, body.initData || ""));
      if (!tgUser) return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), { status: 401 });
      const res = await toggleFavorite(env, String(tgUser.id), String(body.name || ""));
      return new Response(JSON.stringify({ ok: true, ...res }), { headers: { "Content-Type": "application/json" } });
    }

    // 2C. Мгновенный Live Ping потока (через домашний ПК в Самаре, если онлайн, иначе облако)
    if (request.method === "GET" && url.pathname === "/api/ping") {
      const idx = parseInt(url.searchParams.get("idx") || "-1", 10);
      const allTxt = await fetchRawFile(env, "tv_all_ottplay.m3u");
      const ch = parsePlaylistFull(allTxt).channels[idx];
      if (!ch) return new Response(JSON.stringify({ alive: false, ms: 0 }), { headers: { "Content-Type": "application/json" } });
      const tgU = (await verifyAdminRequest(env, url.searchParams.get("initData") || "", url.searchParams.get("a") || "")) || (await verifyTelegramInitData(env, url.searchParams.get("initData") || ""));
      const homeProxy = tgU && (await canUseHomeProxy(env, String(tgU.id))) ? await getActiveHomeProxy(env) : "";
      if (homeProxy) {
        ctx.waitUntil(recordVipUsage(env, String(tgU.id), "ping", ch.name));
        try {
          const s = await signProxyUrl(env, ch.url);
          const hr = await fetch(`${homeProxy}/ping?u=${encodeURIComponent(ch.url)}&s=${s}`, { headers: { "X-Pinggy-No-Screen": "1", "User-Agent": "AkivraRelay/1.0" } });
          if (hr.ok) {
            const hd = await hr.json();
            return new Response(JSON.stringify({ alive: Boolean(hd.alive), ms: hd.ms || 0, status: hd.status || 0, via: "home-pc" }), {
              headers: { "Content-Type": "application/json" },
            });
          }
        } catch {}
      }
      const p = await toolPingChannel(env, ch.name);
      return new Response(JSON.stringify({ alive: Boolean(p.alive), ms: p.latency_ms || 0, status: p.status || 0, via: "cloud" }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    // 2D. Защищённый пульт Админа в Mini App (строго по HMAC-SHA256 подписи Telegram + TG_CHAT_ID)
    if (request.method === "POST" && url.pathname === "/api/admin") {
      const body = await request.json().catch(() => ({}));
      const tgUser = await verifyAdminRequest(env, body.initData || "", body.a || "");
      if (!tgUser) {
        return new Response(JSON.stringify({ ok: false, error: "Доступ только для администратора" }), { status: 403 });
      }
      let out = { ok: false, error: "unknown action" };
      if (body.action === "run") {
        out = await toolTriggerWorkflow(env, body.workflow, body.workflow === "ai_maintainer.yml" ? { task: "" } : null);
      } else if (body.action === "ai_task") {
        out = await toolTriggerWorkflow(env, "ai_maintainer.yml", { task: String(body.task || "") });
      } else if (body.action === "fix") {
        out = await toolFixChannel(env, String(body.channel || ""));
      } else if (body.action === "swap") {
        out = await toolInstantSwapChannel(env, String(body.channel || ""));
      } else if (body.action === "cast_tv") {
        const chName = String(body.channel || "").trim();
        if (chName && env.BOT_MEMORY) {
          await sendTvRemoteCmd(env, { action: "play", targetDevice: "all", channel: chName, ts: Date.now() });
          out = { ok: true, channel: chName };
        } else {
          out = { ok: false, error: "Не указан канал или не подключен KV" };
        }
      } else if (body.action === "remote_cmd") {
        const rAct = String(body.remoteAction || "").trim().toLowerCase();
        if (rAct && env.BOT_MEMORY) {
          const payload = {
            action: rAct,
            targetDevice: String(body.targetDevice || "all").slice(0, 32),
            channel: String(body.channel || "").trim(),
            startSec: Number(body.startSec || 0),
            archLabel: String(body.archLabel || "").slice(0, 80),
            offsetMin: Number(body.offsetMin || 0),
            deltaMin: Number(body.deltaMin || 0),
            text: String(body.text || "").slice(0, 120),
            ts: Date.now(),
          };
          await sendTvRemoteCmd(env, payload);
          out = { ok: true, action: rAct };
        } else {
          out = { ok: false, error: "Не указана команда или не подключен KV" };
        }
      } else if (body.action === "pair_approve") {
        const code = String(body.code || "").trim();
        if (!/^[0-9]{6}$/.test(code) || !env.BOT_MEMORY) {
          out = { ok: false, error: "Введите 6-значный код с экрана ТВ" };
        } else {
          const raw = await env.BOT_MEMORY.get(`tv:pair:${code}`);
          if (!raw) {
            out = { ok: false, error: "Код не найден или истёк (действует 3 мин)" };
          } else {
            const prev = JSON.parse(raw);
            const key = await makeAdminAppToken(env);
            await env.BOT_MEMORY.put(`tv:pair:${code}`, JSON.stringify({ status: "approved", deviceId: prev.deviceId || "", key, approvedAt: Date.now() }), { expirationTtl: 60 });
            out = { ok: true };
          }
        }
      } else if (body.action === "private_list") {
        const list = await getPrivatePlaylists(env);
        out = { ok: true, list: list.map((p) => ({ name: p.name, host: jsUrlHost(p.url) })) };
      } else if (body.action === "private_add") {
        const name = String(body.name || "").trim().slice(0, 60);
        const pUrl = String(body.url || "").trim();
        if (!name || !/^https?:\/\//i.test(pUrl)) {
          out = { ok: false, error: "Укажите корректное название и https:// ссылку" };
        } else {
          const list = await getPrivatePlaylists(env);
          const filtered = list.filter((p) => p.name.toLowerCase() !== name.toLowerCase());
          filtered.push({ name, url: pUrl, addedAt: samaraNowStr() });
          await savePrivatePlaylists(env, filtered);
          out = { ok: true, list: filtered.map((p) => ({ name: p.name, host: jsUrlHost(p.url) })) };
        }
      } else if (body.action === "private_del") {
        const idx = Number(body.index);
        const list = await getPrivatePlaylists(env);
        if (idx >= 0 && idx < list.length) {
          list.splice(idx, 1);
          await savePrivatePlaylists(env, list);
          out = { ok: true, list: list.map((p) => ({ name: p.name, host: jsUrlHost(p.url) })) };
        } else {
          out = { ok: false, error: "Плейлист не найден" };
        }
      } else if (body.action === "private_check_now") {
        const homeProxy = await getActiveHomeProxy(env);
        if (!homeProxy) {
          out = { ok: false, error: "Домашний мини-ПК в Самаре сейчас оффлайн" };
        } else {
          const auth = await signProxyUrl(env, "home_proxy_admin");
          try {
            const r = await fetch(`${homeProxy}/admin/check-private`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ auth }),
              signal: AbortSignal.timeout(8000),
            });
            const jr = await r.json().catch(() => ({}));
            out = jr && jr.ok ? { ok: true, status: jr.status || "started" } : { ok: false, error: (jr && jr.error) || `HTTP ${r.status}` };
          } catch (e) {
            out = { ok: false, error: "Не удалось связаться с мини-ПК в Самаре" };
          }
        }
      } else if (body.action === "dead_clear") {
        if (env.BOT_MEMORY) await env.BOT_MEMORY.put("tv:reported_dead", "[]");
        out = { ok: true };
      } else if (body.action === "reminder_list") {
        out = { ok: true, reminders: await getEpgReminders(env) };
      } else if (body.action === "reminder_add") {
        const ch = String(body.channel || "").trim().slice(0, 80);
        const title = String(body.title || "").trim().slice(0, 120);
        const startSec = Number(body.startSec || 0);
        const autoSwitch = Boolean(body.autoSwitch);
        const targetDev = String(body.targetDevice || "all").slice(0, 32);
        const nowSec = Math.floor(Date.now() / 1000);
        if (!ch || !title || startSec <= nowSec) {
          out = { ok: false, error: "Можно ставить напоминание только на будущую передачу" };
        } else {
          const list = await getEpgReminders(env);
          const filtered = list.filter((r) => !(r.channel === ch && r.startSec === startSec));
          filtered.push({
            id: `${startSec}_${Math.random().toString(36).slice(2, 6)}`,
            chatId: String(tgUser.id),
            channel: ch,
            title,
            startSec,
            autoSwitch,
            targetDevice: targetDev,
            createdAt: Date.now(),
          });
          filtered.sort((a, b) => a.startSec - b.startSec);
          await saveEpgReminders(env, filtered);
          out = { ok: true, reminders: filtered };
        }
      } else if (body.action === "reminder_del") {
        const rid = String(body.id || "").trim();
        const list = await getEpgReminders(env);
        const filtered = list.filter((r) => r.id !== rid);
        await saveEpgReminders(env, filtered);
        out = { ok: true, reminders: filtered };
      } else if (body.action === "ui_prefs_set") {
        const saved = await saveUiPrefs(env, body.uiPrefs || {});
        out = { ok: true, uiPrefs: saved };
      } else if (body.action === "backup_export") {
        const snap = await buildFullKvBackup(env, String(tgUser.id));
        out = { ok: true, backup: snap };
      } else if (body.action === "ai_cast_tv") {
        const q = String(body.query || "").trim();
        const targetDev = String(body.targetDevice || "all").slice(0, 32);
        const rec = await getAiTvRecommendations(env, { query: q });
        const best = rec.picks && rec.picks[0];
        if (best && env.BOT_MEMORY) {
          if (q) {
            await env.BOT_MEMORY.put("tv:remote_cmd", JSON.stringify({
              action: "play",
              targetDevice: targetDev,
              channel: best.channel,
              ts: Date.now(),
            }));
          }
          out = { ok: true, cast: Boolean(q), best, picks: rec.picks, fallback: Boolean(rec.fallback) };
        } else {
          out = { ok: false, error: "Не удалось подобрать канал из эфира" };
        }
      } else if (body.action === "sync_favs") {
        const favs = await getFavorites(env, String(tgUser.id));
        out = await syncFavoritesToTvGithub(env, favs, true);
      } else if (body.action === "ban") {
        out = await toolBanChannel(env, String(body.channel || ""));
      } else if (body.action === "prs") {
        const r = await ghApi(env, "/pulls?state=open&per_page=5");
        out = { ok: r.ok, prs: r.ok ? await r.json() : [] };
      } else if (body.action === "pr_merge") {
        const r = await ghApi(env, `/pulls/${body.number}/merge`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ merge_method: "squash" }) });
        out = { ok: r.ok, error: r.ok ? "" : `HTTP ${r.status}` };
      } else if (body.action === "pr_close") {
        const r = await ghApi(env, `/pulls/${body.number}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state: "closed" }) });
        out = { ok: r.ok, error: r.ok ? "" : `HTTP ${r.status}` };
      } else if (body.action === "users_vip") {
        const [rawU, vstore] = await Promise.all([
          env.BOT_MEMORY ? env.BOT_MEMORY.get("stats:users") : Promise.resolve(null),
          getVipStore(env),
        ]);
        const usersObj = rawU ? JSON.parse(rawU) : {};
        const allIds = new Set([...Object.keys(usersObj), ...Object.keys(vstore.users)]);
        const list = [...allIds]
          .filter((id) => !isAdminChat(env, id))
          .map((id) => {
            const u = usersObj[id] || {};
            const v = vstore.users[id] || null;
            return {
              id,
              name: (v && v.name) || u.name || "",
              username: (v && v.username) || u.username || "",
              count: u.count || 0,
              vip: Boolean(v && !v.revoked),
              revoked: Boolean(v && v.revoked),
              granted_at: (v && v.granted_at) || "",
              plays: (v && v.plays) || 0,
              pings: (v && v.pings) || 0,
              last_channel: (v && v.last_channel) || "",
            };
          })
          .sort((a, b) => (b.vip ? 1 : 0) - (a.vip ? 1 : 0) || b.plays - a.plays || b.count - a.count);
        out = { ok: true, users: list };
      } else if (body.action === "vip_toggle") {
        const tid = String(body.uid || "").trim();
        if (!/^\d+$/.test(tid)) {
          out = { ok: false, error: "Нужен числовой ID" };
        } else {
          const st = await getVipStore(env);
          const cur = st.users[tid];
          const isCurrentlyVip = Boolean(cur && !cur.revoked);
          if (isCurrentlyVip) {
            st.users[tid] = { ...cur, revoked: true };
          } else {
            st.users[tid] = {
              name: (cur && cur.name) || "",
              username: (cur && cur.username) || "",
              granted_at: (cur && cur.granted_at) || samaraNowStr(),
              plays: (cur && cur.plays) || 0,
              pings: (cur && cur.pings) || 0,
              last_channel: (cur && cur.last_channel) || "",
              last_active: (cur && cur.last_active) || "",
              revoked: false,
            };
            await tgCall(env, "sendMessage", {
              chat_id: tid,
              parse_mode: "HTML",
              text: "🎉 <b>Вам выдан VIP-доступ в Akivra-IPTV!</b>\nТеперь прямой эфир каналов в приложении открывается через выделенный сервер в РФ.",
            }).catch(() => {});
          }
          await saveVipStore(env, st);
          out = { ok: true, vip: !isCurrentlyVip };
        }
      } else if (body.action === "autosched_get") {
        const st = await getAutoSchedState(env);
        out = { ok: true, ...st };
      } else if (body.action === "autosched_toggle") {
        const cur = await getAutoSchedState(env);
        const upd = await setAutoSchedEnabled(env, !cur.enabled);
        out = { ok: true, ...upd };
      } else if (body.action === "home_tunnel_get") {
        const pInfo = await getActiveHomeProxyInfo(env);
        const pcH = await checkHomeTunnelHealth(env);
        out = { ok: true, url: pInfo.url || "", lanUrl: pInfo.lanUrl || "", online: Boolean(pcH && pcH.online), ms: Number((pcH && pcH.ms) || 0) };
      } else if (body.action === "home_tunnel_set") {
        const u = String(body.url || "").trim().replace(/\/+$/, "");
        if (!u) {
          if (env.BOT_MEMORY) await env.BOT_MEMORY.delete("home:proxy");
          out = { ok: true, url: "" };
        } else if (!/^https:\/\/[a-z0-9.-]+/i.test(u)) {
          out = { ok: false, error: "Нужен полный https:// адрес" };
        } else {
          if (env.BOT_MEMORY) {
            const prevP = await getActiveHomeProxyInfo(env);
            await env.BOT_MEMORY.put("home:proxy", JSON.stringify({ url: u, lanUrl: prevP.lanUrl || "", ts: Date.now() }), { expirationTtl: 86400 });
          }
          out = { ok: true, url: u };
        }
      } else if (body.action === "jobs") {
        out = { ok: true, runs: await fetchLiveWorkflowRuns(env, 6) };
      } else if (body.action === "job_cancel") {
        const r = await ghApi(env, `/actions/runs/${body.run_id}/cancel`, { method: "POST" });
        out = { ok: r.ok, error: r.ok ? "" : `HTTP ${r.status}` };
      } else if (body.action === "guest_ai_status") {
        const gs = await getGuestAiStats(env);
        out = { ok: true, ...gs, stats: gs };
      } else if (body.action === "guest_ai_toggle") {
        const cur = await getGuestAiConfig(env);
        const upd = await setGuestAiEnabled(env, !cur.enabled);
        const gs = await getGuestAiStats(env);
        out = { ok: true, ...gs, enabled: upd.enabled, stats: gs };
      }
      return new Response(JSON.stringify(out), { headers: { "Content-Type": "application/json" } });
    }

    
    
    // 2F. Watchlist API (Охотник за каналом)
    if (request.method === "POST" && url.pathname === "/api/watch") {
      const body = await request.json().catch(() => ({}));
      const tgUser = (await verifyAdminRequest(env, body.initData || "", body.a || "")) || (await verifyTelegramInitData(env, body.initData || ""));
      if (!tgUser) return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), { status: 401 });
      if (body.action === "del") {
        const list = await removeWatchItem(env, String(tgUser.id), body.query || "");
        return new Response(JSON.stringify({ ok: true, list }), { headers: { "Content-Type": "application/json" } });
      }
      const res = await addWatchItem(env, String(tgUser.id), body.query || "");
      return new Response(JSON.stringify(res), { headers: { "Content-Type": "application/json" } });
    }

    // 2E. Встроенный ИИ-чат с Gemini внутри Mini App (Админ: полный агент, Гость: ТВ-гид с лимитами)
    if (request.method === "POST" && url.pathname === "/api/chat") {
      const body = await request.json().catch(() => ({}));
      const q = String(body.text || body.message || "").trim();
      if (!q) return new Response(JSON.stringify({ ok: false, error: "Пустой запрос" }), { status: 400 });

      const admUser = await verifyAdminRequest(env, body.initData || "", body.a || "");
      if (admUser) {
        const reply = await runGeminiAgent(env, String(admUser.id), q);
        return new Response(JSON.stringify({ ok: true, reply }), { headers: { "Content-Type": "application/json" } });
      }

      const tgGuest = await verifyTelegramInitData(env, body.initData || "");
      if (!tgGuest) {
        return new Response(
          JSON.stringify({ ok: false, error: "Откройте приложение внутри Telegram, чтобы пользоваться ИИ-гидом." }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        );
      }
      const res = await runGuestGemini(env, String(tgGuest.id), q);
      return new Response(JSON.stringify(res), { headers: { "Content-Type": "application/json" } });
    }

    
    // 2F2. Умный нейропоиск по каналам, жанрам и EPG (Gemini + KV-кэш 15 мин)
    if (request.method === "GET" && url.pathname === "/api/proxy") {
      return handleStreamProxy(env, request, url);
    }

    // Регистрация адреса домашнего туннеля (POST /api/home-proxy с подписью TG_BOT_TOKEN)
    if (request.method === "POST" && url.pathname === "/api/home-proxy") {
      const body = await request.json().catch(() => ({}));
      const expected = await signProxyUrl(env, "home_proxy_register");
      if (!body.url || !timingSafeStrEq(String(body.auth || ""), expected)) {
        return new Response(JSON.stringify({ ok: false, error: "forbidden" }), { status: 403 });
      }
      if (env.BOT_MEMORY) {
        await env.BOT_MEMORY.put("home:proxy", JSON.stringify({ url: String(body.url).trim(), lanUrl: String(body.lanUrl || "").trim(), ts: Date.now() }), { expirationTtl: 86400 });
      }
      return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
    }

    // Закрытый обмен приватными плейлистами и результатами автопроверки с мини-ПК в Самаре (строго HMAC TG_BOT_TOKEN)
    if (request.method === "GET" && url.pathname === "/api/private/sources") {
      const sig = String(request.headers.get("X-Akivra-Sig") || "").trim();
      const expected = await signProxyUrl(env, "private_health_sources");
      if (!sig || !timingSafeStrEq(sig, expected)) {
        return new Response(JSON.stringify({ ok: false, error: "forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" },
        });
      }
      const list = await getPrivatePlaylists(env);
      const clean = list
        .filter((p) => p && typeof p.url === "string" && /^https?:\/\//i.test(p.url))
        .map((p) => ({ name: String(p.name || "Приват").slice(0, 60), url: p.url }));
      return new Response(JSON.stringify({ ok: true, playlists: clean }), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" },
      });
    }

    if (request.method === "POST" && url.pathname === "/api/private/health-push") {
      const sig = String(request.headers.get("X-Akivra-Sig") || "").trim();
      const expected = await signProxyUrl(env, "private_health_push");
      if (!sig || !timingSafeStrEq(sig, expected)) {
        return new Response(JSON.stringify({ ok: false, error: "forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" },
        });
      }
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") {
        return new Response(JSON.stringify({ ok: false, error: "bad_payload" }), {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" },
        });
      }
      const prevHealth = await getPrivateHealth(env);
      const safePlaylists = (Array.isArray(body.playlists) ? body.playlists : []).slice(0, 25).map((p) => ({
        name: String((p && p.name) || "Приват").slice(0, 60),
        ok: Boolean(p && p.ok),
        total: Math.max(0, Number((p && p.total) || 0)),
        alive: Math.max(0, Number((p && p.alive) || 0)),
        dead: Math.max(0, Number((p && p.dead) || 0)),
        avgMs: Math.max(0, Number((p && p.avgMs) || 0)),
        error: String((p && p.error) || "").slice(0, 120),
      }));
      const safeDead = {};
      if (body.deadUrls && typeof body.deadUrls === "object") {
        let cnt = 0;
        for (const [u, info] of Object.entries(body.deadUrls)) {
          if (cnt >= 2500) break;
          if (typeof u === "string" && /^https?:\/\//i.test(u)) {
            safeDead[u] = {
              code: Number((info && info.code) || 0),
              err: String((info && info.err) || "").slice(0, 80),
            };
            cnt += 1;
          }
        }
      }
      const safeAlive = {};
      if (body.aliveMs && typeof body.aliveMs === "object") {
        let cnt = 0;
        for (const [u, ms] of Object.entries(body.aliveMs)) {
          if (cnt >= 2500) break;
          if (typeof u === "string" && /^https?:\/\//i.test(u)) {
            safeAlive[u] = Math.max(1, Math.min(30000, Number(ms) || 1));
            cnt += 1;
          }
        }
      }
      const report = {
        checkedAt: String(body.checkedAt || samaraNowStr()).slice(0, 40),
        ts: Date.now(),
        via: String(body.via || "samara-pc").slice(0, 32),
        totalChecked: Math.max(0, Number(body.totalChecked || 0)),
        aliveCount: Math.max(0, Number(body.aliveCount || 0)),
        deadCount: Math.max(0, Number(body.deadCount || 0)),
        playlists: safePlaylists,
        deadUrls: safeDead,
        aliveMs: safeAlive,
      };
      await savePrivateHealth(env, report);

      // Если приватный плейлист полностью упал (и раньше не алертил), присылаем тихое уведомление админу
      const prevDown = new Set(
        ((prevHealth && Array.isArray(prevHealth.playlists)) ? prevHealth.playlists : [])
          .filter((p) => !p.ok || (p.total > 0 && p.alive === 0))
          .map((p) => String(p.name || "").toLowerCase())
      );
      const newlyDown = safePlaylists.filter(
        (p) => (!p.ok || (p.total > 0 && p.alive === 0)) && !prevDown.has(p.name.toLowerCase())
      );
      const adminChat = String(env.ADMIN_CHAT_ID || "").trim();
      if (newlyDown.length && adminChat) {
        const escTg = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const lines = newlyDown.map((p) => `• <b>${escTg(p.name)}</b>: ${escTg(p.error || `0/${p.total} живых`)}`);
        await tgSend(
          env,
          adminChat,
          `⚠️ <b>Автопроверка приватных плейлистов (Самара):</b>\n${lines.join("\n")}\n\nSmart Merge автоматически подставит рабочие резервы для совпавших каналов.`
        ).catch(() => {});
      }

      return new Response(
        JSON.stringify({ ok: true, aliveCount: report.aliveCount, deadCount: report.deadCount, playlists: safePlaylists.length }),
        { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" } }
      );
    }

    if (request.method === "POST" && url.pathname === "/api/request-vip") {
      const body = await request.json().catch(() => ({}));
      const tgU = await verifyTelegramInitData(env, body.initData || "");
      if (!tgU) return new Response(JSON.stringify({ ok: false, error: "Откройте приложение внутри Telegram" }), { status: 401, headers: { "Content-Type": "application/json" } });
      const uid = String(tgU.id);
      if (isAdminChat(env, uid)) {
        return new Response(JSON.stringify({ ok: true, granted: true, message: "У вас уже есть права администратора!" }), { headers: { "Content-Type": "application/json" } });
      }
      const st = await getVipStore(env);
      const existing = st.users[uid];
      if (existing && existing.revoked) {
        return new Response(JSON.stringify({ ok: false, error: "Администратор ограничил вам VIP-доступ. Вы можете смотреть каналы по обычной ссылке для ТВ." }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      if (existing && !existing.revoked) {
        return new Response(JSON.stringify({ ok: true, granted: true, message: "VIP-доступ уже активен!" }), { headers: { "Content-Type": "application/json" } });
      }

      const nowStr = samaraNowStr();
      const fullName = [tgU.first_name, tgU.last_name].filter(Boolean).join(" ") || "Гость";
      st.users[uid] = {
        name: fullName,
        username: tgU.username || "",
        granted_at: nowStr,
        plays: 0,
        pings: 0,
        last_channel: "",
        last_active: nowStr,
        revoked: false,
      };
      await saveVipStore(env, st);

      const who = tgU.username ? `@${tgU.username}` : escHtml(fullName);
      await tgCall(env, "sendMessage", {
        chat_id: String(env.TG_CHAT_ID),
        parse_mode: "HTML",
        text:
          `⭐ <b>Автоматически выдан VIP-доступ!</b>\n\n` +
          `👤 Пользователь: ${who} (${escHtml(fullName)})\n` +
          `🆔 ID: <code>${uid}</code>\n` +
          `🕒 Выдан: ${nowStr}`,
        reply_markup: {
          inline_keyboard: [[{ text: "🚫 Забрать VIP у пользователя", callback_data: `vip_no:${uid}` }]],
        },
      });
      return new Response(JSON.stringify({ ok: true, granted: true, message: "⭐ VIP-доступ активирован! Переоткройте канал для просмотра." }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    // 3. Вечная самообновляемая персональная ссылка Избранного: /my/<chatId>.m3u
    const myMatch = url.pathname.match(/^\/my\/(\d+)\.m3u$/);
    if (request.method === "GET" && myMatch) {
      const uid = myMatch[1];
      const favs = await getFavorites(env, uid);
      const favSet = new Set(favs.map(normSearch));
      const allTxt = await fetchRawFile(env, "tv_all_ottplay.m3u");
      const picked = parsePlaylistFull(allTxt).channels.filter((c) => favSet.has(normSearch(c.name)));
      const out = [EPG_HEADER, ...picked.flatMap((c) => [c.extinf, ...c.extra, c.url])].join("\n") + "\n";
      return new Response(out, { headers: { "Content-Type": "audio/x-mpegurl; charset=utf-8" } });
    }

    // 4. Регистрация webhook и меню команд (защищено админ-токеном ?a=... + secret_token для Telegram)
    if (request.method === "GET" && url.pathname === "/setup") {
      const admTok = await makeAdminAppToken(env);
      const qTok = url.searchParams.get("a") || (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
      if (admTok && !timingSafeStrEq(qTok, admTok)) {
        return new Response(JSON.stringify({ ok: false, error: "forbidden: pass ?a=<admin_token>" }), { status: 403, headers: { "Content-Type": "application/json" } });
      }
      const webhookUrl = `${url.origin}/webhook`;
      const whSecret = await signProxyUrl(env, "tg_webhook_secret_v1");
      if (env.BOT_MEMORY) {
        await env.BOT_MEMORY.put("webhook:secret_active", "1");
      }
      const [whRes] = await Promise.all([
        fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/setWebhook?url=${encodeURIComponent(webhookUrl)}&secret_token=${encodeURIComponent(whSecret)}`),
        tgCall(env, "setChatMenuButton", {
          menu_button: {
            type: "web_app",
            text: "Akivra IPTV",
            web_app: { url: `${url.origin}/app` },
          },
        }),
        (async () => {
          if (!env.TG_CHAT_ID) return;
          const tok = await makeAdminAppToken(env);
          return tgCall(env, "setChatMenuButton", {
            chat_id: Number(env.TG_CHAT_ID),
            menu_button: {
              type: "web_app",
              text: "Akivra IPTV",
              web_app: { url: `${url.origin}/app?a=${tok}` },
            },
          });
        })(),
        tgCall(env, "setMyCommands", {
          commands: [
            { command: "start", description: "Главное меню" },
            { command: "tv", description: "Ссылка плейлиста для ТВ" },
            { command: "fav", description: "Моё Избранное и личная ссылка" },
            { command: "m3u", description: "Собрать персональный .m3u файл" },
            { command: "categories", description: "Браузер категорий и каналов" },
            { command: "status", description: "Статус плейлиста" },
            { command: "help", description: "Инструкция подключения" },
          ],
        }),
      ]);
      return new Response(await whRes.text(), { headers: { "Content-Type": "application/json" } });
    }

    // 5. Telegram Webhook (проверка X-Telegram-Bot-Api-Secret-Token)
    if (request.method === "POST" && url.pathname === "/webhook") {
      const expectedWhSecret = await signProxyUrl(env, "tg_webhook_secret_v1");
      const gotWhSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
      const enforced = env.BOT_MEMORY ? Boolean(await env.BOT_MEMORY.get("webhook:secret_active").catch(() => null)) : false;
      if ((gotWhSecret || enforced) && !timingSafeStrEq(gotWhSecret, expectedWhSecret)) {
        return new Response("Forbidden", { status: 403 });
      }
      const update = await request.json().catch(() => ({}));
      if (update.inline_query) {
        ctx.waitUntil(handleInlineQuery(env, update.inline_query));
      } else if (update.callback_query) {
        ctx.waitUntil(handleCallback(env, update.callback_query, url.origin));
      } else if (update.message) {
        ctx.waitUntil(handleMessage(env, update.message, url.origin));
      }
      return new Response("OK");
    }

    return new Response("Akivra-IPTV Bot v15.0 MAX is running.");
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(Promise.all([runScheduledWatchdog(env), runAutoScheduler(env), checkCompletedRunsAndReport(env), monitorHomePcUptime(env), runReminderDispatcher(env), runAutoHealWatchdog(env), runEveningDigest(env)]));
  },
};