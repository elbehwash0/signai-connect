<div align="center">

# SignAI Connect

**An AI-powered Arabic Sign Language platform — turn text into sign-language animation, and sign back into text, in real time.**

[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-5-646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)
[![Django](https://img.shields.io/badge/Django-4.2-092E20?logo=django&logoColor=white)](https://www.djangoproject.com/)
[![Python](https://img.shields.io/badge/Python-3.11-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![MediaPipe](https://img.shields.io/badge/MediaPipe-OpenCV-FF6F00?logo=google&logoColor=white)](https://developers.google.com/mediapipe)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](#-license)

[**▶ Try it online — no install**](#-try-it-online-no-install) &nbsp;·&nbsp; [Features](#-features) &nbsp;·&nbsp; [Architecture](#-architecture) &nbsp;·&nbsp; [Run locally](#-run-locally)

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/elbehwash0/signai-connect)

</div>

---

## Overview

SignAI Connect translates written Arabic (and English) into an animated sign-language
skeleton, recognises signs back into text from a webcam, and ships a browsable
dictionary of **2,000+** signs. The language layer understands Egyptian Arabic slang,
common phrases and English contractions, and animations are rendered from a curated
corpus of motion landmarks with sprite-sheet caching for sub-second playback.

The whole stack — a React SPA, a Node animation bridge, a Python sign engine and a
Django auth backend — runs behind a **single origin**, so it can be opened and tested
from one URL with nothing installed locally.

## ✨ Features

| | |
|---|---|
| 🖐️ **Text → Sign** | Type Arabic or English; watch an animated sign-language skeleton render it word by word. |
| 📷 **Sign → Text** | Recognise signs from a live webcam feed in real time *(requires a camera — see note below)*. |
| 📖 **Dictionary** | Browse **2,009** signs with per-word playback controls. |
| 🧠 **Smart Arabic NLP** | Handles Egyptian slang, multi-word phrases and English contractions, not just literal lookups. |
| ⚡ **Sprite-sheet rendering** | Animations are cached as sprite sheets for ~15 ms repeat playback. |
| 👥 **Accounts & community** | Sign up / log in (JWT), profiles, and a shared community feed. |

## 🚀 Try it online (no install)

You don't need to download anything or run a server on your own machine — open the
whole app in a **GitHub Codespace** (free tier, no credit card):

1. Click the **[Open in GitHub Codespaces](https://codespaces.new/elbehwash0/signai-connect)**
   badge above (or **Code ▸ Codespaces ▸ Create codespace on main**).
2. Wait ~3–5 min the first time while it installs dependencies and starts every
   service — this happens once, automatically.
3. When the **PORTS** tab shows port **5173**, click the 🌐 to open the app. Create an
   account in-app and start translating.

Everything is proxied through that one port, so there are no URLs to juggle.
**Text → Sign, the dictionary, sign-up / login and the community feed all work.**

> [!NOTE]
> **Sign → Text** is the one feature a Codespace can't run — a container has no camera.
> [Run it locally](#-run-locally) to try the webcam recogniser.

Each tester's Codespace runs on their **own** free GitHub quota, so it costs the repo
owner nothing and never touches anyone's local machine. To let people try it *without
even a GitHub account*, open one Codespace yourself, set port 5173 to **Public** in the
PORTS tab, and share that URL.

## 🏗️ Architecture

Four services, one origin. In a Codespace (or any remote host) only the Vite port is
exposed; it proxies every other path to the services on `localhost`, so nothing is
cross-origin and a visitor only ever sees one URL.

```mermaid
flowchart LR
    U["Browser<br/>(one forwarded URL)"] --> V["Vite<br/>:5173"]
    V -->|"/api · /media"| D["Django REST + JWT<br/>:8000"]
    V -->|"/sign-api (allowlisted)"| A["Express bridge<br/>:3001"]
    V -->|"/sign-ws"| W["WebSocket recogniser<br/>:8002"]
    A -->|spawns| P["Python animator<br/>OpenCV · MediaPipe"]
    D --> DB[("SQLite")]
```

- **`frontend/src/lib/serviceOrigin.ts`** decides, at load, whether to call services by
  absolute address (served from `localhost`) or by relative path (served from anywhere
  else) — so the same build works locally and in a Codespace with no config.
- **`frontend/vite.config.ts`** proxies `/api` and `/media` to Django, `/sign-ws` to the
  recogniser, and an **allowlist** of `/sign-api` routes to the bridge. The allowlist is
  security, not tidiness: the bridge has endpoints that spawn processes and open a
  camera on *its own* machine, and they are deliberately never forwarded.

## 🧰 Tech stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18 · TypeScript · Vite 5 · Tailwind CSS · Framer Motion |
| API bridge | Node.js · Express |
| Sign engine | Python · OpenCV · MediaPipe · PyTorch (CPU) |
| Auth & data | Django 4.2 · Django REST Framework · SimpleJWT |
| Real-time | WebSocket |

## 💻 Run locally

Prefer the [Codespace](#-try-it-online-no-install) for a quick look. To run the full
stack — including the webcam recogniser — on your own machine:

**Prerequisites:** Node.js 18+, Python 3.10 or 3.11, Git.

```bash
# Clone
git clone https://github.com/elbehwash0/signai-connect.git
cd signai-connect

# Frontend + API bridge
( cd frontend && npm install )
( cd api-server && npm install )

# Python sign engine
cd sign_translator
python -m venv venv
# Windows:            venv\Scripts\activate
# macOS / Linux:      source venv/bin/activate
pip install -r requirements.txt
cd ..

# Django backend
cd backend
python -m venv venv
# activate as above, then:
pip install -r requirements.txt
python manage.py migrate
cd ..
```

**Run all four services:**

```bash
# Windows — one click:
.\start-all.bat
```

<details>
<summary>Or start each service manually (any OS)</summary>

```bash
# 1) Django backend
cd backend && python manage.py runserver 8000

# 2) API bridge + animation daemon
cd api-server && node server.js

# 3) Frontend dev server
cd frontend && npm run dev
```
</details>

Then open **http://localhost:5173**.

## 📁 Project structure

```
signai-connect/
├── .devcontainer/     # Codespaces: auto-install + auto-start (browser testing)
├── frontend/          # React SPA (Vite + Tailwind)
├── api-server/        # Express bridge + animation daemon
├── backend/           # Django auth, profiles, community feed
├── sign_translator/   # Python sign engine
│   ├── arabic_to_sign/    # Arabic NLP + skeleton animator
│   ├── config/            # Vocabulary, settings
│   ├── data/              # Landmark corpus, model data
│   └── utils/             # Helpers
├── start-all.bat      # Launch all servers (Windows)
└── start.ps1          # Launch all servers (PowerShell)
```

## ⚡ Performance

| Operation | Time |
|-----------|------|
| Cached word animation | **~15 ms** |
| Fresh render (from landmarks) | **300–500 ms** |
| API cache hit | **~70 ms** |

## 📄 License

Released under the [MIT License](#-license).
