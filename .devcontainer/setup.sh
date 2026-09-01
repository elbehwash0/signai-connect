#!/usr/bin/env bash
# ── One-time Codespace setup (runs as postCreateCommand) ──────────────────────
# Installs everything the browser-testable slice of SignAI needs: the Python
# animator, the Node frontend + API bridge, and the Django schema. After this,
# .devcontainer/start.sh brings the three services up on every attach.
#
# Runs once when the Codespace is built, so a few minutes here is fine; the CPU
# torch wheel is the bulk of it.
set -euo pipefail
cd "$(dirname "$0")/.."   # repo root

echo "▸ System libs MediaPipe links even in headless mode (libGL, glib)…"
sudo apt-get update -y
sudo apt-get install -y --no-install-recommends libgl1 libglib2.0-0

echo "▸ Python — CPU-only torch first (≈190 MB, not the 3 GB CUDA default)…"
python -m pip install --upgrade pip
python -m pip install torch --index-url https://download.pytorch.org/whl/cpu

echo "▸ Python — the rest of the animator deps…"
python -m pip install -r .devcontainer/requirements-codespace.txt

echo "▸ Python — Django backend deps…"
python -m pip install -r backend/requirements.txt

echo "▸ Node — frontend + API bridge…"
( cd frontend   && npm install )
( cd api-server && npm install )

echo "▸ Env files — both are gitignored, so a clone starts from the examples…"
# Neither has to be filled in: with no Google client id the sign-in page offers
# the email form, and with no Groq key sentence rewriting uses the offline rule
# engine. Copied anyway so a tester can see what there is to set and where.
[ -f frontend/.env ]   || cp frontend/.env.example   frontend/.env
[ -f api-server/.env ] || cp api-server/.env.example api-server/.env

echo "▸ Django — create the SQLite schema (db.sqlite3 is gitignored; a clone has none)…"
( cd backend && python manage.py migrate --noinput )

echo "✓ Setup complete. Services start on attach — then open forwarded port 5173."
