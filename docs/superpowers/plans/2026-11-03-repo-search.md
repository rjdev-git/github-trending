# Repo search + save-to-DB + 60s cooldown + column/tooltip polish — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `GET /api/search?q=…` (GitHub top-5 by name, results saved into the local DB with a first snapshot) with cache + per-route cooldown + client debounce, change the fetch cooldown 30s → 60s end-to-end, and widen the Repository column with native `title` tooltips on truncated text.

**Architecture:** New pure-ish module `backend/src/search.js` (GitHub call + save), a route in `server.js` guarded by `canSearch` (same module-scope guard pattern as `canFetch`; separate 5s budget), an in-memory normalized-query cache with 5-min TTL. Frontend: search input in the filter row, result-view swap of the table, 60s countdown on Fetch. No new dependencies, no worker spawn for search saves.

**Tech Stack:** Fastify + node:sqlite (CommonJS), global fetch (Node 24 has it — no axios needed for the new call), React 19 + Tailwind utilities, vite build.

**Spec:** `docs/superpowers/specs/2026-11-03-repo-search-design.md` (read it; decisions pinned there)

## Global Constraints

- No new dependencies. Node's built-in `fetch` for the GitHub call in `search.js` (axios stays only in `github.js`).
- Backend CommonJS; tests CommonJS `node:test` + `node:assert`, booting modules clean via the existing `require.main === module` guard in `server.js`.
- Keep the Avande palette, fonts, existing a11y attributes and focus-visible outlines.
- `worker.js`, the cron path, and `/api/fetch`'s spawn shape unchanged (only the 60000ms constant changes).
- Dev servers run on :5173 (vite) and :3001 (backend). Kill by PID only (`pgrep -f 'node src/server'` — bare `pkill -f 'node src/server.js'` has self-killed shells in this session). Never kill the vite process except the final restart step.
- Search route never paginates GitHub results (`per_page=5`) and never fans out per-repo core calls.

## Review Focus

- Concurrent same-query double-click before cache populates → both requests are GitHub calls. Pinned by: Task 2 route test using a stubbed `searchOnGitHub` counter, two `app.inject` calls, spy count must be 1 and second response is a cache hit (read more in Task 2 step 1).
- Query normalization means `React` and `react ` become one cache key — pinned in Task 2 test.
- Cache growth unbounded (attacker sends many unique queries) — pinned spec says fine for the hosting load, but Task 2 keeps insertion-capped? Not needed: assert only TTL behavior; growth documented in Task 2 code comment as the shortcut it is (`shortcut: unbounded cache, fine at this traffic; revisit if public load`)
- 60s boundary exactly — `left > 0` allows at exactly 60000ms; Task 1 test pins both 59000 → 429 and 60000 → ok.
- Search save of an already-tracked repo must not duplicate rows — pinned by Task 2 test: upsert task 3 times, one snapshot＆one repo row only.

---

### Task 1: Backend — fetch cooldown 60s

**Files:**
- Modify: `backend/src/server.js` (`canFetch`, one constant)
- Test: `backend/test/fetchGuard.test.js` (adjust cases)

**Interfaces:**
- Produces: `canFetch(now)` unchanged signature; window constant `60000`; `429` message format `next fetch in ~${Math.ceil(left/1000)}s`.

- [ ] **Step 1: Update the test cases** — 59000 → `{ok:false, status:429, msg contains "next fetch in"}`; 60000 → `{ok:true}`. Remove/replace the old 31s case.

- [ ] **Step 2: Run — expect FAIL** (`node --test backend/test/fetchGuard.test.js`)

- [ ] **Step 3: Change the constant `30000` → `60000` in `canFetch`.** No other change.

- [ ] **Step 4: Run — expect PASS** (`node --test backend/test/`)

- [ ] **Step 5: Commit** `feat(api): fetch cooldown 30s → 60s`

### Task 2: Backend — search module + route

**Files:**
- Create: `backend/src/search.js`
- Modify: `backend/src/server.js` (new route at line ~92, after `/api/categories`)
- Test: create `backend/test/search.test.js`

**Interfaces:**
- Consumes: `db.js` (`upsertRepo`, `insertSnapshot`, `query`), `classify.js` (`classify`), GitHub search API.
- Produces: `searchOnGitHub(term)` → array of GitHub repo items (top 5); `saveRepos(items)` → count saved (upsert + one snapshot each); `canSearch(now)` → `{ok:true}` | `{ok:false,status:429,msg:'next search in ~Ns'}`; module-level `searchCache` Map with `TTL = 5*60*1000` and `lastSearchAt`, plus `markSearched()` and `clearCache()` (exported for tests). `server.js` route `GET /api/trending` untouched; new route logic:
  1. `q = req.query.q` → normalize `q.trim().replace(/\s+/g,' ').toLowerCase()`; empty after trim → `400 {error:'empty query'}`; len > 200 → 400 too (keep the cache bounded per entry count, not size).
  2. If `canSearch()` fails → `reply.code(429).send({error})` **before** the cache check? NO — cache hit short-circuits: check cache first, hit → 200 from cache without touching `lastSearchAt` (cache hits are free). Miss → `canSearch()` → 429 writes nothing.
  3. On miss: `searchOnGitHub(term)` → `saveRepos(items)` → build response rows `{id,name,fullName,description,url,createdAt,category,stars}` (read the just-upserted star counts via a single `query('SELECT * FROM repositories WHERE id IN (...)')`-style lookup or directly from the upsert result — implementer's call, keep it one query), cache `{q-normalized → response}` with timestamp, `markSearched()`.
  4. Cache hit that is stale (now - cachedAt > TTL) → treat as miss; delete the stale entry then continue (single delete + flow reentry — do not re-run step 2's cooldown logic on it since the entry is expired; still assign `lastSearchAt`).
  5. Response: `{ q: rawQuery, count, repos }`.
- route comment over cache line: `// shortcut: unbounded in-memory cache; fine at this traffic, revisit if public`

- [ ] **Step 1: Write failing tests `backend/test/search.test.js`** — pure-helper cases with a temp DB (existing `process.env.DB_PATH` mechanism from `trending.test.js`): (a) `canSearch` boundary: never-searched → ok; 4000ms ago → 429 with msg; 5000ms exactly → ok (5000 boundary: window is `< 5000` reject — pin precise constant `5000`). (b) `saveRepos` twice with the same GitHub item → 1 repository row, snapshot count = 2 (one per save), same repo id. (c) Route-level: `app.inject` with `searchOnGitHub` stubbed to a counter of 1 fake item (`id: '999'`) — first inject → 200 and counter 1; immediate second inject same q → 200, counter still 1 (cache); third inject different q but within 5s of second? Route cooldown is per time not per query — use `markSearched(Date.now())` reset per case; assert `400` on `?q=` empty. Server boot: app starts fresh — build the app via `require('../src/server')`'s exported pieces; if `main()` isn't exported, export a `build()` style constructor (fastify pattern: `module.exports.build = async () => { const app=Fastify(); …routes…; return app; }`) — refactor ONLY the route-registration part if needed; keep `main()` calling `build()` internally. DB_PATH env var before requiring server.
- [ ] **Step 2: Run — expect FAIL** (module missing)
- [ ] **Step 3: Implement `backend/src/search.js` + route + `build()` refactor in `server.js`**, exactly per Interfaces. Use Node `fetch` with the same `headers()` shape (copy from `github.js`, keep token optional — duplicate the small function locally rather than exporting from github.js).
- [ ] **Step 4: Run** — full suite `node --test backend/test/` → PASS.
- [ ] **Step 5: Commit** `feat(api): repo search with cache+cooldown, list saves to db`

### Task 3: Frontend — search UI, 60s countdown, column widen, tooltips

**Files:**
- Modify: `frontend/src/App.jsx` (~15-line sections, in place)
- Modify: `frontend/src/index.css` if a shared `.truncate` tweak is warranted — only if needed; all tooltip work is the `title` attribute, nothing else.

**Interfaces:**
- Consumes: `GET /api/search?q=` `{q,count,repos}` from Task 2.
- Produces: two table render modes — normal list & search-result view.

- [ ] **Step 1: Search state + input.** Add `const [query,setQuery]=useState(''); const [searchMode,setSearchMode]=useState(false); const [searchData,setSearchData]=useState(null); const [searching,setSearching]=useState(false);` + `debounceRef = useRef(null);` Input element before the Fetch button in the filter row: `<input value={query} placeholder="Search a repo…" onChange… onKeyDown={Escape → clear} className="px-3 py-1.5 text-sm border border-[var(--hairline)] bg-transparent w-48 md:w-56" aria-label="Search repositories" />`. onChange: `setQuery(v)` + clearTimeout + setTimeout 500ms → `runSearch(v)` (fire only trimmed non-empty; empty string clears the view back to normal mode).
- [ ] **Step 2: `runSearch(q)`** — set `searching:true`; `fetch('/api/search?q='+encodeURIComponent(q))`; error path mirrors `fetchRepos` (parse JSON error body; on HTTP 429 show `Search: ${e.message}` in fetchMsg; keep searchMode off so the leaderboard stays visible); success: `setSearchData(d); setSearchMode(true);`. Loading indicator for search = reuse the table's `Loading…` line only when `searching`.
- [ ] **Step 3: Conditional table render.** When `searchMode && searchData`: render `<button onClick={clearSearch} className="…text-xs underline…">← Back to leaderboard</button>` above the table + rows from `searchData.repos` numbered `pad2(i+1)` (no pagination block). `clearSearch()` sets searchMode false, searchData null, leaves query text in the input. Normal mode renders exactly as today.
- [ ] **Step 4: Fetch cooldown 60s.** `startCooldown()` → `setCooldown(60)`; label logic (`Wait ${cooldown}s`) unchanged otherwise. Note: the countdown's existing `finally → startCooldown()` on every completion now enforces the server-matched 60s client-side.
- [ ] **Step 5: Column widths + tooltips.** RepoRow and header: `#` col-span-1 (unchanged), repo **col-span-8**, category col-span-2, stars col-span-2 (was 3). On the repo `<a>`: add `title={repo.fullName}`; on the description `<p>`: add `title={repo.description}` (undefined when null — attribute skipped automatically by React, matching the "No description" text).
- [ ] **Step 6: Verify** — `npm run build --prefix frontend` PASS; grep `col-span-3|col-span-6|startCooldown() → 30|30000` over frontend/src → empty except col headers if any remains from other elements; `node --test backend/test/` still PASS.
- [ ] **Step 7: Commit** `feat(ui): repo search view, 60s fetch cooldown, wider repo column + title tooltips`

### Task 4: Integration check (live)

- [ ] Kill :3001 only (PID via pgrep), relaunch backend.
- `curl 'http://localhost:3001/api/search?q=react'` → 200 `{q:'react', count ≤5, repos:[…]}` + **one real GitHub call happened**; verify a saved repo appears in the leaderboard: `curl 'http://localhost:3001/api/trending?pageSize=200'` and check one searched id is present.
- [ ] Immediate same `?q=react` again → 200, **no second GitHub call** (observable via response timing < 50ms or server log absence).
- [ ] Different `?q=rust` within 5s of the last real search → 429 `{"error":"next search in ~Ns"}`. After >5s, ok.
- [ ] `POST /api/fetch` twice: second → 429 `next fetch in` (~60s window).
- [ ] Search an already-crawled repo id's name (e.g. `cleanyourtv`) → 200, and DB repo/snapshot counts show NO new repository row, but one *extra* snapshot row for it (the fresh save snapshot).
- [ ] UI on :5173 — search 'foo' → table swaps to result view, back button restores; description reads fully on hover via title tooltip; fetch button labels `Wait 60s`→...→`Fetch Repos` at 1s cadence.

### Task 5: Review handoff

- [ ] After Tasks 1-4 pass, hand off to the code-reviewer agent (findings fixed, then build+deploy refresh outside this plan).
