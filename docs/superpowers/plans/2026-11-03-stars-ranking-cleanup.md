# Stars ranking + fetch cooldown + UI cleanup — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rank repos by total stars (momentum deleted everywhere), remove the stats box / window tabs / header strip / status column, resize title and columns, move the Fetch button to the filter row with a 30s cooldown enforced server-side.

**Architecture:** Backend loses the per-repo snapshot-pairing loop (one join query on the latest snapshot, sort stars desc → createdAt desc) and the `/api/fetch` route gains an in-memory 30s + in-flight guard. `panelStats` and its test are deleted. The frontend loses the header/windows/stats/status/momentum UI and gains a countdown on the Fetch button. Single process, single origin — all in-memory state is safe.

**Tech Stack:** Fastify + node:sqlite (CommonJS, no new deps), React 19 + Tailwind 4 utility classes, vite build.

**Spec:** `docs/superpowers/specs/2026-11-03-stars-ranking-cleanup-design.md` (read it; decisions below carry the same values)

## Global Constraints

- No new dependencies, backend or frontend.
- Backend is CommonJS (`require`); tests are CommonJS using `node:test` + `node:assert`.
- Keep the Avande token palette (`--bg #FAF9F6`, `--ink #0A0A0A`, `--lime #D8F838`) and fonts untouched.
- Category list stays `['All','AI','Security','Trading','DevTools','Education','Others']`.
- `star_snapshots` table and worker.js stay exactly as they are (cron keeps writing history).
- Never kill services running on :5173 / :3001 except the final restart step of Task 5.
- Dev servers are running; `npm run build` is safe while they run.

## Review Focus

- A category filter URL reaches the API wrong after the window param removal → list shows unfiltered rows. Test: request `/api/trending?category=AI` softly in Task 4's manual check (curl shows only AI rows).
- `computeTrending` sorts by `stars`, previously a string from SQLite? `star_count` arrives as number via node:sqlite INTEGER; Task 1's test pins ordering numerically (bug would surface as wrong rank).
- Double POST burst from a second tab hits the guard — pinned by the Task 3 test suite.
- Restarting the backend resets the in-memory fetch timestamp — acceptable (spec records this); no test, documented behavior.
- Cooldown tooltip/countdown accessibility: countdown text inherits `aria-live` from the relocated `fetchMsg` — checked in Task 4 manual pass.

---

### Task 1: Backend — stars ranking, delete momentum/panelStats

**Files:**
- Modify: `backend/src/server.js:8,16-65,106-129`
- Delete: `backend/src/panelStats.js`
- Delete: `backend/test/panelStats.test.js`
- Test: replace with `backend/test/trending.test.js`

**Interfaces:**
- Consumes: `query`, `get` from `./db`; `star_snapshots` table.
- Produces: `computeTrending(limit, category)` → `{ repos, total }` where each repo = `{ id, name, fullName, description, url, createdAt, category, stars }` (numeric `stars`, no `momentum`, no `hasBaseline`). `/api/trending` response = `{ window:'all', category, total, page, pageSize, totalPages, repos }` — no `stats`, no `windowHours`.

- [ ] **Step 1: Write the failing test `backend/test/trending.test.js`**

Node:test, CommonJS. Do not hit a real DB for ordering — test the pure sort by extracting it: in `server.js`, export nothing; instead the test builds a real temp DB via `initDb` on a temp file (mirror how `db.js` resolves its path; simplest: `process.env.DB_PATH = tmpfile` before requiring `./db` — check `backend/src/db.js` for the env var it honors; if there is none, set `process.env.TRENDING_DB` only if the code supports it, else copy the repo fixture style: insert 3 repos + snapshots for each, then call `computeTrending(100, 'All')`).
Required cases:
- stars order: repo A 5000★ (created 2026-01-01), repo B 9000★ (2026-06-01), repo C 5000★ (2026-03-01) → order B, C, A (C beats A by newer `created_at`).
- category filter: request `category='AI'` returns only AI rows.
- no snapshots → repo omitted (`stars:0` row absent).
Pagination shape asserted once: `{ total:3, page:1, totalPages:1, repos.length:3 }`.

- [ ] **Step 2: Run test, expect FAIL** — `node --test backend/test/` (panelStats tests still pass; new file fails on JSON shape mismatch)

- [ ] **Step 3: Rewrite `computeTrending`**

```js
async function computeTrending(limit, category) {
    const repos = await query(
        `SELECT r.*, s.star_count AS stars FROM repositories r
         JOIN (SELECT repo_id, MAX(captured_at) AS t FROM star_snapshots GROUP BY repo_id) m
           ON m.repo_id = r.id
         JOIN star_snapshots s ON s.repo_id = m.repo_id AND s.captured_at = m.t
         ORDER BY stars DESC, r.created_at DESC`,
        []
    );
    const results = repos.map((repo) => ({
        id: repo.id, name: repo.name, fullName: repo.full_name,
        description: repo.description, url: repo.html_url,
        createdAt: repo.created_at, category: repo.category, stars: Number(repo.stars),
    }));
    const filtered = category && category !== 'All'
        ? results.filter((r) => r.category === category) : results;
    return { repos: filtered.slice(0, limit), total: filtered.length };
}
```

- [ ] **Step 4: Delete the window path in `/api/trending`** — remove `windowKey`/`windowHours` parsing; call `const { repos, total } = await computeTrending(limit, category);`; response keys exactly `window:'all'` (constant, kept so old cached SW data doesn't crash the shape check), `category`, `total`, `page`, `pageSize`, `totalPages`, `repos`. Remove `stats` and `windowHours` fields. Remove the `panelStats` require (line 8) and `WINDOWS` map (line 11).

- [ ] **Step 5: Delete `backend/src/panelStats.js` and `backend/test/panelStats.test.js`** (`git rm`).

- [ ] **Step 6: Run tests** — `node --test backend/test/` → PASS, and `grep -rn "panelStats\|momentum\|hasBaseline" backend/src backend/test` → empty.

- [ ] **Step 7: Commit** — `git add -A backend/ && git commit -m "feat(api): rank by total stars, drop momentum, delete panelStats"`

### Task 2: Backend — /api/fetch 30s guard + in-flight lock

**Files:**
- Modify: `backend/src/server.js` (route at current lines 86-103)
- Test: add cases to `backend/test/trending.test.js`? NO — separate file `backend/test/fetchGuard.test.js` testing via `app.inject` against a started app instance.

**Interfaces:**
- Consumes: `/api/fetch` route.
- Produces: validation helper `canFetch(now = Date.now())` → `{ ok:true } | { ok:false, status:429|409, msg:string }`, defined at module scope in `server.js` (extracted so the test can import it without spawning a worker), plus module vars `let lastFetchAt = 0; let inFlight = false;`. POST `/api/fetch` behavior: `409` with `{error:'fetch already running'}` when inFlight; then `429` with `{error:'next fetch in ~Ns'}` (N = ceil((30000-(now-lastFetchAt))/1000)) when `now - lastFetchAt < 30000`; otherwise proceed (set inFlight, lastFetchAt, spawn worker as today, clear inFlight in `child.on('close')`).

- [ ] **Step 1: Write failing test `backend/test/fetchGuard.test.js`** — assert `canFetch` on three timelines: never fetched → ok; fetched 10s ago (inject a fake `lastFetchAt` by exporting a setter `markFetched(now)`) → `{ok:false, status:429}` and msg contains `"next fetch in"`; fetched 31s ago → ok. Also: `markFetched` then `setInFlight(true)` → `{ok:false, status:409}`. (If exporting setters feels heavy, an alternative: test the full route via app.inject with `GITHUB_TOKEN=''` and a worker that fails fast — richer but slower; pick the pure-helper route.)

- [ ] **Step 2: Run, expect FAIL** — `node --test backend/test/fetchGuard.test.js`

- [ ] **Step 3: Implement `canFetch` + setters + route wiring in `server.js`** exactly per Interfaces block; keep the existing spawn promise shape.

- [ ] **Step 4: Run, expect PASS** — all backend tests (`node --test backend/test/`), plus `fastify route not found` sanity: `curl -s -o /dev/null -w '%{http_code}' -X POST localhost:3001/api/fetch` may be 202-style ok or 429 — but DO NOT curl a real fetch in dev if a crawl would run; guard test covers it, skip manual curl.

- [ ] **Step 5: Commit** — `git commit -am "feat(api): 30s cooldown + in-flight guard on /api/fetch"`

### Task 3: Frontend — cleanup + Fetch cooldown UI

**Files:**
- Modify: `frontend/src/App.jsx` (whole-file rework of the sections below)
- Modify: `frontend/public/sw.js:1-10` (cache name only)

**Interfaces:**
- Consumes: `/api/trending` response shape from Task 1; `/api/fetch` 429/409 error bodies from Task 2 (`{error}`).
- Produces: rows keyed by `repo.id`, rendering `stars`.

- [ ] **Step 1: App.jsx removals** — delete: `WINDOWS`, `StatCell`, `windowKey` state, header block (lines 124-141 area: strip with `01 — Rank by momentum`, "GitHub Momentum" wordmark, Fetch button), stats `<section aria-label="Stats">` block, momentum `<div className="col-span-2 ...">` cell in RepoRow, status `<div className="col-span-1 text-right">` cell, `Momentum`/`Status` header cells, the `02 — Last 24h/7d/30d star velocity` span. RepoRow grid becomes 4 columns: `#` col-span-1, repo col-span-**6**, category col-span-2, stars col-span-3 text-right (adjust header row identically).

- [ ] **Step 2: App.jsx title** — replace the `02` section label + h1 with:

```jsx
<span className="text-xs uppercase tracking-widest text-[var(--ink)]/60">01 — Total stars</span>
<h1 className="mt-3 text-2xl md:text-4xl font-bold tracking-tight leading-[1.1] [text-wrap:balance]">
  The fastest-growing GitHub repos, ranked by{' '}
  <span className="bg-[var(--lime)] px-2">stars</span>
</h1>
```

- [ ] **Step 3: Filters row** — replace both filter rows with one row: category chips (existing chip markup, unchanged style) + spacer + Fetch button (`flex flex-wrap items-center gap-4`). Relocate the `fetchMsg` block right below this row (keep `role="status" aria-live="polite"`).

- [ ] **Step 4: Fetch URL** — remove `window=${windowKey}` param from the load fetch.

- [ ] **Step 5: Cooldown countdown** — in `App()`: `const [cooldown, setCooldown] = useState(0);` plus a `useEffect` started by `fetchRepos` that ticks 1s intervals from 30 → 0 (store id via `useRef`, clearInterval on unmount and re-fire). Button label logic: `fetching ? 'Fetching…' : cooldown > 0 ? \`Wait ${cooldown}s\` : 'Fetch Repos'`; `disabled={fetching || cooldown > 0}`. Keep existing focus-visible outline classes. Error path: catch keeps the Task-2 error-body parse and shows `Error: ${e.message}` in fetchMsg; countdown starts on **any** completion (finally → start countdown).

- [ ] **Step 6: sw.js cache bump** — `const CACHE = 'gt-cache-v3';`

- [ ] **Step 7: Verify** — `npm run build --prefix frontend` PASS; `grep -rn "momentum\|hasBaseline\|StatCell\|windowKey\|WINDOWS\|24H\|7D\|30d\|gt-cache-v2" frontend/src frontend/public frontend/index.html` → empty; `node --test backend/test/` still PASS.

- [ ] **Step 8: Commit** — `git add -A frontend/ && git commit -m "feat(ui): stars-first leaderboard, fetch cooldown countdown, cleaner chrome"`

### Task 4: Integration check (both tasks' outputs meet)

- [ ] Restart backend (kill :3001 PID only, not dev server), `curl -s 'http://localhost:3001/api/trending?category=AI&pageSize=2'` → JSON contains no `stats`, no `momentum`, only AI rows; `curl -s -X POST -w '\n%{http_code}' http://localhost:3001/api/fetch` (task 4 deliberately issues one real crawl — verify it starts, then a second immediate POST → 429).
- [ ] Frontend npm run dev is untouched; visually confirm on :5173.

### Task 5: Review handoff

- [ ] After Tasks 1-4 pass, this plan hands off to the code-reviewer agent (outside the plan itself), then findings get fixed, then `npm run build --prefix frontend` and the deployment-bundle refresh happen.
