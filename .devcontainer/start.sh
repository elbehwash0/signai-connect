#!/usr/bin/env bash
# ── Bring the stack up (runs as postAttachCommand, i.e. on every connect) ─────
# Starts Django (8000), the API bridge (3001) and Vite (5173) in the background.
# Idempotent: a service already listening is left alone, so reconnecting doesn't
# spawn duplicates. Only 5173 is forwarded out of the Codespace — Vite proxies
# /api → Django, /sign-api → the bridge and /sign-ws → the recogniser, so a tester
# only ever opens one URL (see frontend/vite.config.ts).
set -uo pipefail
cd "$(dirname "$0")/.."
LOGS=/tmp/signai; mkdir -p "$LOGS"

# True when something is already listening on the given localhost port.
listening() { (exec 3<>"/dev/tcp/localhost/$1") 2>/dev/null && { exec 3>&-; return 0; } || return 1; }

if listening 8000; then echo "• Django already on :8000"
else echo "▸ Django → :8000"
  ( cd backend && nohup python manage.py runserver 0.0.0.0:8000 >"$LOGS/django.log" 2>&1 & )
fi

if listening 3001; then echo "• API bridge already on :3001"
else echo "▸ API bridge → :3001"
  ( cd api-server && nohup node server.js >"$LOGS/api-server.log" 2>&1 & )
fi

if listening 5173; then echo "• Vite already on :5173"
else echo "▸ Vite → :5173  (this is the one to open)"
  ( cd frontend && nohup npm run dev -- --host 0.0.0.0 >"$LOGS/vite.log" 2>&1 & )
fi

cat <<'MSG'

  SignAI is starting up. In a few seconds:
    → open the PORTS tab, find port 5173, click the 🌐 (Open in Browser).
    → if it says "not available" for a moment, Vite is still booting — refresh.

  Working here: text-to-sign, sign-to-text, dictionary, sign-up / login, feed.
  Sign-to-text uses your own camera: the browser captures the frames and sends
  them in, so allow the camera prompt when the page asks for it.

  Server logs: /tmp/signai/{django,api-server,vite}.log
MSG
