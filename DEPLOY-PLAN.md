# Shipping SignAI for free

Constraint: **no credit card, no trial credits, no "free for 12 months".** Everything below is
a permanent free tier you can sign up for with an email address. Nothing in the UI changes.

Facts checked on 2026-08-31, because free tiers move.

---

## 1. The verdict

| Piece | Host | Free tier, verified |
| --- | --- | --- |
| `frontend/` | **Cloudflare Pages** | unlimited bandwidth, 500 builds/mo, no card |
| `backend/` (Django) | **Render** free web service | 750 instance-hours/mo, no card needed to start |
| Postgres | **Supabase** free | 500 MB, no card |
| Uploaded avatars | **Supabase Storage** | 1 GB + 5 GB egress, no card |
| Sentence gloss (LLM) | **Groq** free tier | rate-limited, no card — and the code already falls back to offline rules without it |
| Sign landmark data | **Cloudflare Pages** (same deploy) | ~31 MB built, ~6 KB per word over the wire — see §4 |
| `api-server/` + Python animator | **not hosted** | they become your local authoring tools — see §4 |
| Sign-to-text recogniser | **the browser** | the model is 4 MB; it runs client-side |

Three accounts: Cloudflare, Render, Supabase. Plus GitHub and (optional) Groq.

### Ruled out, with reasons

- **Hugging Face Spaces** — was my first instinct and it is no longer free. Docker and Gradio
  Spaces now "require a paid plan to create: PRO for personal accounts." Only *static* Spaces
  are free. Dead end for the Python animator.
- **Render's own free Postgres** — expires 30 days after creation, then is deleted. Fine for a
  demo, useless for a live site. Hence Supabase for the database.
- **Fly.io, Railway, Google Cloud Run, Oracle Always Free** — all require a card or a billing
  account, even at $0. Out by your rule.
- **Vercel / Netlify functions for Django** — workable (Hobby caps functions at 10 s, 60 s max),
  but you lose WebSockets and get a colder start than Render for no gain. Render keeps Django
  as ordinary Django.

---

## 2. The two costs of free

Be clear-eyed about these; everything else is genuinely equivalent to paid hosting.

1. **Render free spins down after 15 minutes with no traffic.** The next request wakes it and
   takes about a minute, with a loading page. So the *first* visitor after a quiet spell waits.
2. **Supabase pauses a free project after 1 week of inactivity.** You restart it from the
   dashboard.

One fix for both: a scheduled ping every 10 minutes. Use a free external pinger
(cron-job.org needs no card) rather than a GitHub Actions cron — Actions schedules are
unreliable and get disabled after 60 days of repo inactivity. Note that 24/7 warm is 744 h in
a month against a 750 h allowance, so it fits with almost nothing spare. Pinging only 07:00–01:00
leaves comfortable headroom and nobody notices.

---

## 3. Getting it onto GitHub

The repo is in good shape for this: 152 tracked files, no remote yet, no nested git repos, and
the largest tracked file is `X_data_original.npy` at 35.5 MB — under GitHub's 100 MB hard
limit, so no LFS needed.

Two decisions:

- **Public or private.** Public gives unlimited Actions minutes; private gives 2,000/mo. Either
  works. Nothing secret is committed — `.env` is gitignored and `SECRET_KEY` moves to an env
  var in §5 — so public is safe once §5 is done. **Do §5 before making it public.**
- **`db.sqlite3` and `backend/media/` are already gitignored.** Good: the four dev accounts and
  their 20 avatar files stay off GitHub. They also will not come with you — see §7.
- **The sign corpus is now committed.** `data/processed/landmarks/`, `my_data/`, `word_cache/`
  and `sfix_data/` — 1,045 files, 59 MB, largest single file 8.1 MB — used to be gitignored, so
  a fresh clone had an empty vocabulary and CI had nothing to build from. They are in.
  `data/raw/` stays out: 861 MB of upstream WLASL mp4s belong on your disk, not in git. No LFS
  needed anywhere.

```bash
git add -A && git commit -m "Pre-deploy: content fixes, session propagation, avatar dedup"
```

Then create the repo on GitHub and push. `gh repo create` will do both.

---

## 4. The idea that makes the sign engine free

This is the part worth reading twice.

Right now a translation is: browser → `api-server` (Node, 3001) → Python animator daemon →
frames → browser. Hosting that means hosting a long-lived Python process with OpenCV, MediaPipe
and a writable cache directory. There is no free-no-card host for that. It is the one thing
that genuinely does not fit.

But it does not need to be hosted, because **the animator is a pure function of the word**, and
**the browser already does the drawing**. `frontend/src/lib/skeleton.ts` takes `LandmarkSet[]`
and renders it — `drawSkeleton`, `createLandmarkSampler(frames)`, `labelAtFrame`. The server's
only job in landmarks mode is to hand over frames and word boundaries.

So: render every word once, ahead of time, and ship the frames as static files.

**What one word actually weighs.** I measured this against the existing cache rather than
estimating it. A word averages 30.5 frames of `pose` + `left_hand` + `right_hand`, which the
animator emits as **142 KB of JSON** at full float precision. Rounding the coordinates to 4
decimals — 0.1 px of precision at 1000 px wide, far below anything an eye can catch — and
letting the CDN compress it:

| | raw | gzip | brotli |
| --- | --- | --- | --- |
| as the animator emits it | 133 KB | 34 KB | 26 KB |
| rounded to 4 decimals | 70 KB | 10 KB | **6 KB** |

Cloudflare Pages serves brotli by default, so **a word costs a visitor about 6 KB** and a
five-word sentence about 30 KB. Do the rounding in the export step; across a full vocabulary it
is the difference between a 62 MB build and a 31 MB one.

- **The corpus is not in the repo, and this is the one thing blocking phase 2.**
  `.gitignore:33-35` excludes `landmarks/`, `my_data/` and `sfix_data/`, so the extracted data
  everything above is rendered *from* exists only on your machine — of the whole project only
  12 files under `data/processed/` are tracked. Un-ignore the four corpus directories
  (`landmarks/` 37 MB, `my_data/` 16 MB, `word_cache/` 6.3 MB, `sfix_data/` 0.4 MB — ~60 MB
  across ~1,045 files, taking the repo from 54 MB to ~114 MB, no single file anywhere near
  GitHub's 100 MB cap) so the corpus is versioned and CI has something to build from. Commit the
  `.npy`/`.npz` source, never the generated JSON: that keeps the JSON a build artifact like any
  other. Leave `data/raw/` ignored — 861 MB of WLASL mp4s belongs on your disk, not in git.
- A GitHub Actions job converts `.npy` → rounded JSON on every push and hands the result to
  Pages as part of the build. Newly-acquired words go live by committing one `.npy`.
- `signApi.requestSign` changes from `POST /api/text-to-sign` to: resolve the sentence to an
  ordered word list, fetch `<CDN>/signs/<word>.json` per word, concatenate, compute boundaries.
  Same data, same player, same animation — no server.

**The 190 MB `public/animations/` directory is not part of this.** If you run `du` you will see
it and it looks alarming next to the numbers above. It is 394 cache entries keyed on the whole
*request*, so a word's frames are stored again inside every sentence that used it, at full
precision. It is gitignored, it is derived, and it never ships. The per-word set replaces it.

**Vocabulary reality check — `renderable-words.json` is ahead of the data on disk.** It lists
2,009 words and marks **908 as `ready`**, but only **357 of those 908 have extracted landmarks**
anywhere on your machine (`landmarks/` 448 files, `word_cache/` 225, `my_data/` 13,
`sfix_data/` 7). The other 551 are marked `ready` / `source: acquired` with nothing to render
from. That is not lost work: **all but one of them still have their raw clip** in
`sign_translator/data/raw/` (1,963 WLASL mp4s, 861 MB), so they are one local extraction run
away. The lone exception is `at`, which has no source anywhere.

Worth knowing before launch, because the UI trusts this file: it will offer words that cannot
render until that extraction runs. So phase 2 is either

- **ship 357 words now** — ~25 MB built, ~2.1 MB over the wire — and regenerate the export so
  the 551 read `fetch` rather than `ready`, so nothing is offered that cannot be drawn; or
- **run the extractor over the 551 first** and ship 908 — ~62 MB built, ~5.3 MB over the wire.

The second is better and it is a local batch job, not a hosting problem. Either way the export
needs regenerating so `ready` means renderable.

**Your local `api-server` + animator stop being production infrastructure and become authoring
tools.** The workflow becomes: acquire a word locally → extract → commit → CI renders → CDN.
That matches how you already work (probe → AcquireQueue → `extract_acquired`).

What is left dynamic is the **gloss** — turning an Arabic sentence into an ordered word list.
Two ways, both free:

- **Offline rules in the browser.** `api-server/gloss.js` already has a complete non-LLM path
  (`provider: 'rules-nokey'`). It is plain JS with no Node-only dependencies. Port it into
  `frontend/src/lib/` and the whole feature works with zero backend.
- **Groq, server-side.** Better sentences. Put the Groq call in one Django view (`POST
  /api/gloss/`) so `GROQ_API_KEY` stays on the server. **Never put the key in the frontend
  bundle** — `import.meta.env` values are compiled into the JS and readable by anyone.

Do the rules version first; add the Groq view when you want the quality back.

### Sign-to-text

`ws://localhost:8002` cannot be hosted for free either. It does not need to be:
`sign_translator/models/checkpoints/best_model.pth` is **4 MB**. Convert it to ONNX, run it
with `onnxruntime-web`, and feed it landmarks from MediaPipe Tasks JS in the browser. No
server, no round trip, and it gets *faster* — the current version streams landmarks over a
socket for every frame.

This is the largest piece of new work in the whole plan. §8 stages it last.

---

## 5. Changes to `backend/`

All of these are things production needs regardless of who hosts it. Six of them are the
blockers from the pre-production audit.

**`backend/backend/settings.py`**

| Line | Now | Needs to be |
| --- | --- | --- |
| 10 | `SECRET_KEY = 'django-insecure-…'` | `os.environ['DJANGO_SECRET_KEY']` |
| 12 | `DEBUG = True` | `os.environ.get('DEBUG') == '1'` |
| 14 | `ALLOWED_HOSTS = ['*']` | the Render hostname, from env |
| 63–66 | SQLite at `BASE_DIR / 'db.sqlite3'` | `dj-database-url` reading `DATABASE_URL` |
| 85–86 | `MEDIA_URL` / `MEDIA_ROOT` on local disk | `django-storages[s3]` → Supabase Storage |
| 110 **and** 122 | `CORS_ALLOWED_ORIGINS` **declared twice** | one declaration, from env |

That duplicate CORS block is a live bug, not just untidiness: the second assignment silently
shadows the first, so whichever origins you add to the top one do nothing. It is why I could
not verify against port 5199 earlier.

The media change is not optional. **Render free has no persistent disk** — every spin-down
wipes the filesystem, so avatars uploaded through the profile page would vanish within the
hour. Supabase Storage exposes an S3-compatible endpoint that `django-storages` speaks
directly. This also fixes the `DEBUG=False` problem, where Django stops serving `/media/`
altogether.

**`backend/requirements.txt`** — add `gunicorn`, `dj-database-url`, `psycopg[binary]`,
`django-storages[s3]`, `whitenoise`. The existing five are light; Django + DRF + gunicorn fits
Render's free instance with room to spare.

**New: `backend/build.sh`** — `pip install -r requirements.txt && python manage.py collectstatic
--no-input && python manage.py migrate`.

**Also worth doing while you are in here** (from the audit, unrelated to hosting):
`admin_stats_view` still reports `total_signs = 9` as a hard-coded literal. The admin page
already ignores it and asks the animator instead, so the field is dead — delete it.

---

## 6. Changes to `frontend/`

**Done.** All five hardcoded hosts are gone. `src/lib/serviceOrigin.ts` now decides all three
addresses in one place: when the page is served from loopback it uses the same absolute URLs the
call sites used to hardcode, so nothing about running this locally changed. Served from anywhere
else, it uses relative paths and `vite.config.ts` proxies them — `/api` and `/media` to Django,
`/sign-api` to the api-server, `/sign-ws` to the recogniser. One origin, so one forwarded port
and no CORS at all.

| File | Line | Was |
| --- | --- | --- |
| `src/api.ts` | 5 | `baseURL: 'http://localhost:8000/api'` |
| `src/lib/signApi.ts` | 14 | `?? 'http://localhost:3001'` |
| `src/pages/TranslationDashboard.tsx` | 130 | `http://localhost:3001/api/tts?…` |
| `src/pages/TranslationDashboard.tsx` | 183 | `ws://localhost:8002` |
| `src/pages/TranslationDashboard.tsx` | 305 | `http://localhost:3001/api/start-ws-server` |

The proxy is an **allowlist** of the seven api-server routes the UI calls, and that is
load-bearing rather than tidy: `localGuard.js` decides whether to run a process by reading
`req.socket.remoteAddress`, and a proxy makes every request arrive from loopback. A blanket
forward would therefore hand a remote visitor `collect-data`, `clear-cache`, `animator-utility`
and `sfix-record` — which open a camera window, delete rendered frames and spawn CLIs on the host.
Those four return 403 before the proxy sees them.

`VITE_API_BASE_URL` in `frontend/.env` was read by nothing before and now works. Set
`VITE_API_BASE_URL`, `VITE_SIGN_API_URL` and `VITE_SIGN_WS_URL` in Cloudflare Pages' env vars for
a real deployment; an explicit value always wins over both branches above.
`VITE_GOOGLE_CLIENT_ID` is already plumbed through `main.tsx` and `AuthPage.tsx`.

Build command `npm run build`, output `frontend/dist`, and an SPA redirect rule so deep links
like `/profile/5` do not 404 — Pages does this with a `_redirects` file containing
`/* /index.html 200`.

**No component, style, token or animation changes anywhere.** The design system, the route
reveals, the aurora, the sweep buttons, the new avatars — all untouched.

---

## 7. Your existing data

Four accounts and 20 avatar files live in gitignored local state. They will not travel to the
new Postgres.

- `media/profile_pics/` holds **20 files for 4 users**, 16 of them belonging to user 2 alone —
  the duplicate-upload bug, now fixed at both ends. Only one file per user is actually
  referenced. The other 16 are orphans that can be deleted.
- If you want the accounts to survive: `manage.py dumpdata accounts --indent 2 > seed.json`
  locally, then `loaddata` against Supabase after the first migrate. If you would rather start
  clean, just re-register — you are the only real user.

Recommendation: start clean, and delete the 16 orphans. Say the word and I will do both.

---

## 8. Order of work

**Phase 1 — the site is live.** Everything works except the two sign features.
GitHub push → §5 backend env/DB/storage → Render + Supabase → §6 frontend env vars →
Cloudflare Pages. Landing, auth, profile, community, lessons, dictionary browsing, admin, and
the whole design system are all fully live. Text-to-sign and sign-to-text show an honest "runs
on your machine" panel — which is already true and already what the landing page says.

**Phase 2 — text-to-sign goes live.** §4: extract the 551 acquired-but-unextracted words from
the raw clips you already have, regenerate `renderable-words.json` so `ready` means renderable,
un-ignore and commit the corpus, precompute every ready word to rounded static frames, port the
offline gloss rules into the browser, repoint `signApi`. This is the phase that gets you a real
demo you can send someone.

**Phase 3 — sentence quality and sign-to-text.** The Groq gloss view, then the ONNX
recogniser in the browser.

Phase 1 is a day. Phase 2 is the interesting one. Phase 3 is real work.

---

## 9. What I need from you

1. **The production hostnames**, once Render and Cloudflare give them to you — they go into
   `ALLOWED_HOSTS` and `CORS_ALLOWED_ORIGINS`.
2. **Google OAuth client ID**, or a decision to drop the Google button. Sign-in with email
   already works; the button currently does nothing without `VITE_GOOGLE_CLIENT_ID`, and a
   dead button is worse than no button. If you keep it, the new origins must be added to the
   Google console.
3. **Repo public or private**, and **keep or wipe the four dev accounts and 8 test posts.**
4. Whether you want the **Groq key** wired up in phase 1 or left for phase 3.
5. For phase 2: **ship the 357 words that render today, or run the extractor over the 551 first**
   and ship 908 (§4). This one you can defer — it does not block phase 1.

Nothing above needs a card, and nothing above changes how the site looks.
