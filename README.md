# GitHub Trending — Top Projects by Stars

Lists every public GitHub repository with at least 5,000 stars (configurable), most stars first.

## Architecture

- `backend/` — Node.js + Fastify + SQLite. Crawls GitHub Search by star range, stores current star counts plus one history row per repo per day, classifies repos into categories, and serves `/api/trending`.
- `frontend/` — Vite + React + Tailwind CSS leaderboard UI.

## Features

- Ranking: total **stars**, highest first (ties → newest repo).
- Categories: **AI**, **Mobile**, **Security**, **Trading**, **DevTools**, **Education**, **Others** (from the name, description and topics, or the README when those say nothing). A repo can be in several.
- Programming language filter, using the main language GitHub detects.
- Repo search by name, answered from the database when it can be and from GitHub otherwise; found repos are saved.
- Pagination across the full table.
- Crawler runs from cron three times a day (no button in the UI). Each run covers every repo above the threshold and, with `GITHUB_TOKEN` set, refreshes every other tracked repo. Repos that are gone from GitHub are hidden.

## Prerequisites

- **Node.js** >= 22.13 (includes npm; older versions lack `node:sqlite`)
- **SQLite** — bundled via Node's built-in `node:sqlite` module (no separate install needed)
- **Git** (optional, for cloning)
- A GitHub **Personal Access Token** (needed in production: without it a crawl is slower and repos below the threshold are not refreshed)

## Manual Installation (Web Hosting / Production)

1. **Clone the repository**
   ```bash
   git clone <repo-url> github-trending
   cd github-trending
   ```

2. **Install backend dependencies**
   ```bash
   cd backend
   npm install --production
   cp .env.example .env
   # Edit .env: set PORT and optionally GITHUB_TOKEN
   npm run initdb
   ```

3. **Install frontend dependencies and build**
   ```bash
   cd ../frontend
   npm install
   npm run build
   # Output is in frontend/dist/
   ```

4. **Run the backend in production**
   ```bash
   cd ../backend
   NODE_ENV=production PORT=3001 node src/server.js
   ```
   Use a process manager (pm2, systemd) to keep it running:
   ```bash
   npm install -g pm2
   pm2 start src/server.js --name github-trending-api
   ```
   The backend serves `frontend/dist/` itself, so one process serves
   the app, the PWA files and `/api/*` on the same origin.

5. **Alternative: separate static host**
   - Static host (Nginx, Vercel, Netlify): point document root to `frontend/dist/`.
   - Configure a reverse proxy so `/api/*` requests reach the backend (port 3001).
   - Example Nginx:
     ```nginx
     server {
       listen 80;
       root /var/www/github-trending/frontend/dist;
       types { application/manifest+json webmanifest; } # so Chrome accepts the PWA manifest
       location / { try_files $uri $uri/ /index.html; }
       location /api/ { proxy_pass http://127.0.0.1:3001; }
     }
     ```
     Check the MIME type right after deploy: `curl -I https://<host>/manifest.webmanifest` must say `application/manifest+json`, and `curl -I https://<host>/sw.js` must say `application/javascript`.
   - Shared cPanel hosting (e.g. Jagoan Hosting): cPanel → Setup Node.js App, Node 22+, startup file `backend/src/server.js`, with `package.json` + `package-lock.json` moved to the Application root (the selector manages `node_modules` there; modules resolve from `backend/` by folder walk-up). App URL at your domain root. Use the single-process mode above; put `GITHUB_TOKEN` in the app's environment variables, and schedule the worker with cPanel Cron (`node backend/src/worker.js`, using the node binary path shown in the Node.js App page).

6. **Seed data**
   ```bash
   cd backend
   npm run worker   # crawl + snapshot (cron job on the host)
   ```
   Schedule `npm run worker` via cron to keep star counts fresh.

   `MIN_STARS` in `backend/.env` sets the threshold (default 5000). A crawl makes about one request per 100 repos, and GitHub takes about 4 seconds to answer each: expect roughly 10 minutes at 5,000 stars and 50 at 1,000.

## Releases

GitHub Actions runs the tests, builds the frontend and starts the packaged app on every pull request. After each merge to `master`, the run also has a `github-trending-<commit>` download under **Actions → CI → Artifacts**, kept for 30 days. It is laid out for the cPanel setup above:

1. Upload its contents over the Application root. It contains no `.env` or database, so yours stay as they are.
2. If `package-lock.json` changed, run **NPM Install** in the Node.js App page.
3. Restart the app there.

To build the same folder locally: `npm ci` in both packages, `npm run build` in `frontend/`, then `scripts/bundle.sh`.

## Setup (Local Development)

### Backend

```bash
cd backend
npm install
cp .env.example .env   # optional: set GITHUB_TOKEN for higher rate limits
npm run initdb
npm run worker         # crawl + snapshot repos
npm run server         # http://localhost:3001
```

Run `npm run worker` periodically (cron; three times a day on the host) to refresh star counts.

Tests: `cd backend && npm test` (node:test; uses a temp DB, never touches `trending.db`).

### Frontend

```bash
cd frontend
npm install
npm run dev            # http://localhost:5173 (proxies /api to backend)
npm run build          # production build
```

## API

- `GET /api/health`
- `GET /api/categories` — list of categories
- `GET /api/trending?category=All&language=All&page=1&pageSize=20` — `pageSize` up to 100
- `GET /api/languages` — languages with their number of ranked repos
- `GET /api/search?q=react`

## PWA (offline)

The frontend is an installable PWA in production builds. `frontend/public/` holds
the manifest, icon and hand-written service worker; online traffic is always
network-first, so cached data only shows when the device is offline. Old asset
cache entries are pruned automatically on each activation (newest 20 kept).

Smoke check after deploy (DevTools → Network → Offline → reload):

1. The app shell (HTML, CSS, JS) still loads from cache.
2. The first page of the last-fetched rankings still renders from the cached
   `/api/trending` response.
3. Going back online shows fresh data again.
4. If anything failed to register, `SW registration failed` appears in the
   console (see `frontend/src/main.jsx`).
EOF
echo done