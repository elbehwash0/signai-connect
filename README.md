# SignAI Connect

> Arabic Sign Language translation platform powered by AI — translate text to sign language animations in real-time.

## Features

- **Text to Sign** — Type Arabic or English text, see animated sign language skeleton
- **Sign to Text** — Use webcam to recognize sign language gestures (real-time)
- **Dictionary** — Browse 2000+ sign language words with playback controls
- **Smart NLP** — Understands Egyptian Arabic slang, phrases, and English contractions
- **Sprite Sheet Rendering** — Sub-second animation loading with intelligent caching

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React + TypeScript + Vite + Tailwind CSS |
| API Server | Node.js + Express |
| Sign Animation | Python + OpenCV + MediaPipe |
| Auth Backend | Django + Django REST Framework |
| Real-time | WebSocket (FastAPI) |

## Project Structure

```
signai-connect/
├── frontend/          # React SPA (Vite + Tailwind)
├── api-server/        # Express API bridge + animation daemon
├── backend/           # Django auth + user management
├── sign_translator/   # Python sign language engine
│   ├── arabic_to_sign/   # Arabic NLP + skeleton animator
│   ├── config/           # Vocabulary, settings
│   ├── data/             # Landmarks, model data
│   └── utils/            # Helpers
├── public/            # Static files + animation cache
├── start-all.bat      # Launch all servers (Windows)
└── start.ps1          # Launch all servers (PowerShell)
```

## Quick Start

### Prerequisites
- Node.js 18+
- Python 3.10+
- Git

### Setup

```bash
# Clone
git clone https://github.com/YOUR_USERNAME/signai-connect.git
cd signai-connect

# Frontend
cd frontend && npm install && cd ..

# API Server
cd api-server && npm install && cd ..

# Python environment
cd sign_translator
python -m venv venv
venv\Scripts\activate  # Windows
pip install -r requirements.txt
cd ..

# Django backend
cd backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
python manage.py migrate
cd ..
```

### Run

```bash
# Windows — start everything
.\start-all.bat

# Or manually:
# Terminal 1: Django backend
cd backend && venv\Scripts\python manage.py runserver 8000

# Terminal 2: API bridge + animation daemon
cd api-server && node server.js

# Terminal 3: Frontend dev server
cd frontend && npm run dev
```

Open http://localhost:5173

## Performance

| Operation | Time |
|-----------|------|
| Cached word animation | **15ms** |
| Fresh render (with landmarks) | **300-500ms** |
| Cache hit (API response) | **~70ms** |

## License

MIT
