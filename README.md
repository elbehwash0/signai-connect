# SignAI Connect

Arabic Sign Language translation platform. Type Arabic or English text and get an
animated sign-language skeleton back; sign into a webcam and get text. Includes a
browsable dictionary of 2,009 signs.

The stack is a React SPA, a Node animation bridge, a Python sign engine and a Django
auth backend. All four run behind a single origin, so the whole app can be opened and
tested from one URL with nothing installed locally.

- [Testing it in the browser](#testing-it-in-the-browser)
- [Features](#features)
- [Architecture](#architecture)
- [Running locally](#running-locally)
- [Project structure](#project-structure)
- [Performance](#performance)
- [License](#license)

## Testing it in the browser

The repo ships a dev container, so GitHub Codespaces installs every dependency and
starts all three servers for you. It runs on GitHub's free tier, needs no credit card,
and nothing is installed on your own machine.

### Opening it

1. Open <https://github.com/elbehwash0/signai-connect>.
2. Click the green **Code** button above the file list.
3. In the dropdown that appears, switch from the **Local** tab to the **Codespaces**
   tab.
4. Click **Create codespace on main**.
5. A VS Code editor opens in a new browser tab and starts building. The first build
   takes roughly 3 to 5 minutes while it installs the system libraries, CPU PyTorch,
   MediaPipe, the Node packages and the Django schema. Progress is printed in the
   terminal panel at the bottom of the editor.
6. When the build finishes, the servers start automatically and the terminal prints
   `SignAI is starting up`. Click the **PORTS** tab in that bottom panel, next to
   TERMINAL and PROBLEMS.
7. Find the row for port **5173**, hover over its *Forwarded Address* cell, and click
   the globe icon.
8. The app loads in a new browser tab. Register an account inside the app to log in.

Step 7 usually happens on its own, because the container is configured to open port
5173 as soon as it is forwarded. Do it manually if your browser blocked the popup. If
the page is unavailable for a moment, Vite is still booting; wait a few seconds and
refresh.

Only port 5173 is exposed. Vite proxies everything else internally, so there is nothing
else to open and no environment variables to set.

The one exception is **Log in with Google**, which needs a Google OAuth client id that
this repository does not ship. Press it without one and the page says so; register with
an email address instead, which needs no configuration.

Shortcut: <https://codespaces.new/elbehwash0/signai-connect> goes straight to step 4.

### Starting the servers by hand

The servers are started by `.devcontainer/start.sh`, which the container runs for you
each time you attach. Run it yourself if you stopped the servers, or if the terminal
never printed `SignAI is starting up`.

Open a terminal in the Codespace with the **TERMINAL** tab, or with Ctrl+` , then:

```bash
bash .devcontainer/start.sh
```

The script is safe to run repeatedly. Anything already running is left alone and
reported as `already on`, so running it a second time doubles as a status check. All
three services should be listed:

```
• Django already on :8000
• API bridge already on :3001
• Vite already on :5173
```

Each server writes to its own log, which is the first place to look if a page misbehaves:

```bash
tail -f /tmp/signai/vite.log        # frontend build and proxy errors
tail -f /tmp/signai/api-server.log  # animation requests, Python daemon output
tail -f /tmp/signai/django.log      # auth and API requests
```

To restart everything from scratch, stop the three processes and run the script again:

```bash
pkill -f "manage.py runserver"; pkill -f "node server.js"; pkill -f "npm run dev"; pkill -f vite
bash .devcontainer/start.sh
```

### Reopening a Codespace you already made

Codespaces stop when idle but keep their state, so you do not have to rebuild. Go to
<https://github.com/codespaces> (or the **Code > Codespaces** tab on the repo) and click
the existing Codespace for this repository. It resumes in well under a minute and the
servers start again on attach.

### What works in a Codespace

Everything the browser can reach: Text to Sign, Sign to Text, the dictionary,
registration and login, profiles, and the community feed.

Sign to Text works because the camera is yours, not the container's. The page
captures frames in the browser and sends them over the socket, so the recognizer
never needs a device of its own. Allow the camera prompt when the page asks. The
engine is started on demand the first time you press start, which takes a few
seconds.

Two things stay off unless you supply a key, and both say so in the page rather
than failing: **Log in with Google** needs a client id, and AI sentence rewriting
needs a Groq key. Without the Groq key the offline rule engine writes the
sentences instead. The admin tools that record clips or clear caches on the host
are deliberately not reachable through the forwarded port; they answer with a
short explanation if you press them.

### Sharing it with people who have no GitHub account

Create one Codespace yourself, then in the **PORTS** tab right-click the port 5173 row,
choose **Port Visibility > Public**, and share the forwarded URL. Anyone with that link
can use the app for as long as your Codespace stays running.

Testers who follow the steps above instead get their own Codespace on their own free
GitHub quota, which costs the repository owner nothing.

## Features

**Text to Sign.** Type Arabic or English and watch an animated skeleton sign it word by
word. The language layer resolves Egyptian Arabic slang, multi-word phrases and English
contractions rather than doing literal word-for-word lookups.

**Sign to Text.** Real-time recognition of signs from a webcam feed.

**Dictionary.** 2,009 signs, each with its own playback controls.

**Sprite-sheet rendering.** Rendered animations are cached as sprite sheets, so playing
a word that has been seen before takes about 15 ms.

**Accounts and community.** Registration and login over JWT, user profiles, and a
shared feed.

## Architecture

Four services, one origin. On a remote host only the Vite port is exposed; it proxies
every other path to the services on localhost, so nothing is cross-origin and a visitor
only ever sees one URL.

```
Browser (one forwarded URL)
   |
   v
Vite :5173
   |
   |-- /api, /media ------------> Django REST + JWT  :8000 --> SQLite
   |-- /sign-api (allowlisted) -> Express bridge     :3001 --> Python animator
   |                                                           (OpenCV, MediaPipe)
   `-- /sign-ws ----------------> WebSocket recognizer :8002
```

`frontend/src/lib/serviceOrigin.ts` decides at load time whether to address the
services absolutely (when the page came from localhost) or by relative path (when it
came from anywhere else). One build therefore works both locally and on a remote host
with no configuration.

`frontend/vite.config.ts` holds the proxy. `/api` and `/media` go to Django, `/sign-ws`
to the recognizer, and an explicit allowlist of `/sign-api` routes to the bridge. The
allowlist is a security boundary rather than housekeeping: the bridge exposes endpoints
that spawn processes and open a camera on the machine hosting it, and those are
deliberately never forwarded.

## Tech stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18, TypeScript, Vite 5, Tailwind CSS, Framer Motion |
| API bridge | Node.js, Express |
| Sign engine | Python, OpenCV, MediaPipe, PyTorch (CPU) |
| Auth and data | Django 4.2, Django REST Framework, SimpleJWT |
| Real-time | WebSocket |

## Running locally

Use a [Codespace](#testing-it-in-the-browser) for a quick look. Run it locally when you
want the full stack, including the webcam recognizer.

Requirements: Node.js 18 or newer, Python 3.10 or 3.11, Git.

```bash
git clone https://github.com/elbehwash0/signai-connect.git
cd signai-connect

# Frontend and API bridge
( cd frontend && npm install )
( cd api-server && npm install )

# Python sign engine
cd sign_translator
python -m venv venv
venv\Scripts\activate          # Windows
# source venv/bin/activate     # macOS or Linux
pip install -r requirements.txt
cd ..

# Django backend
cd backend
python -m venv venv
# activate the same way, then:
pip install -r requirements.txt
python manage.py migrate
cd ..
```

Two optional keys. Both `.env` files are gitignored, so a clone has neither. Copy the
examples if you want the integrations:

```bash
cp frontend/.env.example frontend/.env      # VITE_GOOGLE_CLIENT_ID — Google sign-in
cp api-server/.env.example api-server/.env  # GROQ_API_KEY — AI sentence rewriting
```

Neither is required. Without a Google client id the sign-in page uses its email form;
without a Groq key, sentence rewriting falls back to the offline rule engine.

Start all four services at once on Windows:

```bash
.\start-all.bat
```

Or start them individually, on any platform:

```bash
# Django backend
cd backend && python manage.py runserver 8000

# API bridge and animation daemon
cd api-server && node server.js

# Frontend dev server
cd frontend && npm run dev
```

Then open <http://localhost:5173>.

## Project structure

```
signai-connect/
├── .devcontainer/     Codespaces setup: installs dependencies, starts services
├── frontend/          React SPA (Vite, Tailwind)
├── api-server/        Express bridge and animation daemon
├── backend/           Django auth, profiles, community feed
├── sign_translator/   Python sign engine
│   ├── arabic_to_sign/    Arabic NLP and skeleton animator
│   ├── config/            Vocabulary and settings
│   ├── data/              Landmark corpus and model data
│   └── utils/             Shared helpers
├── start-all.bat      Launch all servers (Windows)
└── start.ps1          Launch all servers (PowerShell)
```

## Performance

| Operation | Time |
|-----------|------|
| Cached word animation | 15 ms |
| Fresh render from landmarks | 300 to 500 ms |
| API cache hit | 70 ms |

## License

MIT.
