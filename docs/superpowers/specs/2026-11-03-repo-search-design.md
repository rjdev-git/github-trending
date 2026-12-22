# Repo search (GitHub-side) + save to DB — design

Date: 2026-11-03 · Feature: user can search any repo by name — even one our DB has never
crawled — see it listed in the table, and the repo is **saved** into the local DB so it
joins the leaderboard and gains snapshot history from that moment on.

## User-approved scope additions (2026-11-03, same task)

- **Fetch cooldown 30s → 60s** everywhere: `canFetch` window (server.js), the
  `fetchGuard.test.js` timeline cases (10s → 429, 61s → ok, msg `next fetch in ~Ns`),
  and the frontend countdown (`startCooldown(60)`, label `Wait ${cooldown}s`).
  Rationale: the user wants the button effectively rate-pinned; search keeps its own 5s.
- **Repository column wider + truncated descriptions get tooltips**: row grid changed
  from `#`1 / repo 6 / category 2 / stars 3 to `#`1 / **repo 8** / category 2 / stars 2
  ("50,699" style numbers still fit in 2 columns — measured ~52px vs ~162px available).
  Both truncated elements — the repo `<a>` and the description `<p>` — get a native
  `title` attribute so mouse-over shows the full text in the browser's small
  default tooltip box. No custom tooltip component (smallest change that fully works).

## Intent & why

The crawler only sees repos created in the last 30 days ranked by stars. Anything older
or smaller is invisible. Search removes that ceiling. Every found repo starts a
`star_snapshots` trail on save, so it behaves exactly like one of the crawled 100 from
then on (future momentum revival = free).

## The user decision set (recorded from conversation)

- Found repos are **saved to DB** (upsert + snapshot), not display-only.
- Match scope: **name contains query**, not exact full-name-only.
- Protection: the proposed 3 layers — backend proxy only, result cache, per-route cooldown. All agreed verbatim.

## How it works

### Backend: `backend/src/search.js` (new)

- `searchOnGitHub(term)` — calls `GET /search/repositories?q=<term> in:name&sort=stars&per_page=5` with
  the `headers()` shape already used by `github.js` (token optional). Returns the top 5
  items only (per_page pins it; we don't paginate — leaderboards don't need page 2 of a search).
- `backfill(results)` — for each hit: `classify()`, `db.upsertRepo`, `db.insertSnapshot`
  (same functions `worker.js` already calls at crawl time — one snapshot row per repo
  saved, marking today as the first capture).
- Route `GET /api/search?q=…` in `server.js`:
  1. Normalize query (trim, lowercase, collapse spaces); empty → 400.
  2. **Cache first**: in-memory `Map` keyed by normalized query, TTL 5 minutes. Hit →
     respond from cache, zero GitHub traffic, zero DB churn. Miss → continue.
  3. **Cooldown**: this route enforces 1 search per 5 seconds (`searchLastAt`),
     `429 {"error":"next search in ~Ns"}`. Separate budget from `/api/fetch`'s 30s —
     a search should never block a bulk crawl. Both guards live in the same module
     scope (`canFetch`/`canSearch` pair).
  4. On success: cache the response (`{ repos, saved }` shape, 5 min), then respond.
- Response shape: `{ q, count, repos: [ …same row shape as /api/trending… ] }`.

### Frontend: search input + result view

- Search input sits in the filter row's right side, before the Fetch button (fetch keeps
  its place; a search and a fetch never overlap — both are backend-guarded independently).
- Typing debounced ≥500ms since last keystroke (one request per pause).
- While a search result is displayed, the table area shows **only the found repos**
  (rank column = their rank among all DB rows by stars, computed client-side from the
  response's `dbRank` or just numbered 1..n locally — the found set rarely fills a page;
  numbered locally is enough — ranked `01..` styling kept), plus a "← Back to leaderboard"
  text button above the table that clears the search view and restores the normal list.
- 404-style case ("no repo matches"): message inside the table area, table empty.
- Existing pagination/rendering untouched; the search result bypasses it.

### GitHub API budget (why the limits hold)

- Search route worst case without a token: 1 distinct call per 5s = 12/min ceiling, but
  cache + debounce make real behavior ~1 call per distinct word. Free limit is 10/min →
  we are inside it in bursts, and a token (30/min) makes it a non-topic. Bulk crawl
  remains 1 call per run and the cron 3×/day.
- Backfill of a saved repo costs **zero** search calls (the top-5 results already carry
  the repo data; no need for a per-repo core-API call).

## Non-goals

- No pagination of search results (top 5 only).
- No autocomplete-as-you-type hitting GitHub (only that debounce; the cache is the safety
  net, not a feature).
- No worker process spawn for search saves.
- No search over already-crawled DB rows — if your repo is local, it is in the normal
  leaderboard already.

## Approaches considered

- **Backend proxy + cache + cooldown (picked)** — the only shape where the token stays
  server-side and the guard is real.
- Client-runs-GitHub-search directly — rejected: token must not live in the browser,
  rate-limit guard becomes impossible to enforce.
- Search-only later saving adds possibility — rejected by user: "the found repo save to db."
- Exact-name lookup (`repo:<full_name>` core API) — rejected: user wants contains-match,
  and it would need the core bucket (60/hr) instead of the search bucket.

## Left to the builder

- Test list for search route (cache hit returns without refetch — assert via a
  `fetchSpy`-style injection or by timing; simplest: call twice, second must not change
  `lastSearchAt`), modulo what keeps the test free of network — mirror the pure-helper
  shape of `canFetch` (`canSearch(now)`), then one integration-ish test with a stubbed
  `searchOnGitHub`.
- Exact debounce utility choice (plain setTimeout ref — no new dependency).
