# Stars ranking + fetch cooldown + UI cleanup — design

Date: 2026-11-03 · Approved approach: **Option A** (user picked from A/B/C earlier today).
Confirmed: momentum is removed entirely (user's "make momentum column big enough" was a
misspelling/mistake-list artifact). Tie-break decided by me: equal stars → newer repo first.

## Intent

Rebrand the leaderboard from "momentum" to "total stars" ranking, shrink UI chrome the user finds noisy, and rate-limit the manual crawl to protect GitHub's free search quota (10/min no token, 30/min token; crawl = 1 search call). Cron stays 3×/day.

## Changes

### Backend (`backend/src/server.js`, `backend/src/panelStats.js`, `backend/test/panelStats.test.js`)

1. `computeTrending`: rank by **stars desc**, tie-break `created_at` desc (newer repos first). Drop the per-repo baseline/cutoff snapshot loop → one join query on the latest snapshot. Delete `momentum` and `hasBaseline` from row objects. `window` query param is gone (accepted by API but ignored? NO — removed; frontend stops sending it).
2. `panelStats` **deleted** along with its test file — the stats box the user removes was the only consumer. `/api/trending` response loses the `stats` field.
3. `/api/fetch` guard: module-level `lastFetchAt` timestamp + `inFlight` boolean. A POST within 30s of the last → `429 {"error":"next fetch in ~Ns"}`; POST while a crawl is running → `409 {"error":"fetch already running"}`. In-memory only — correct for the single-process deployment. In-memory timestamp resets on server restart; harmless (quota is per-minute).
4. Keep everything else: worker, snapshot table, classify, pagination `total/totalPages`. `star_snapshots` keeps receiving rows from cron — free history for a future momentum/columns comeback.

### Frontend (`frontend/src/App.jsx`, `frontend/public/sw.js`)

1. **Remove the whole top `<header>` area** (the `01 — Rank by momentum` strip + "GitHub Momentum" wordmark). The `fetchMsg` status line (`role="status" aria-live="polite"`) survives — it moves just under the filter row so screen readers still announce fetch results.
2. **Fetch button moves to the filter row**, right of the window buttons' slot. Since window tabs die (below), the row = category chips + Fetch button, gap widened a little (`gap-4`).
3. **Title**: "The fastest-growing GitHub repos, ranked by **stars**" (lime highlight stays on `stars`). Size halved: `text-5xl md:text-7xl` → `text-2xl md:text-4xl` (exact 3rem→1.5rem / 4.5rem→2.25rem).
4. **Stats box (dark panel)** deleted; `StatCell` component goes with it. Section labels "02 — Last 24h/7d/30d star velocity" → "01 — Total stars".
5. **Window tabs (24H/7D/1M) removed** — consequence of Option A; `windowKey` state and `window=` fetch param go with it.
6. **Status column** (+ `new`/`tracked` chips) removed — that display was momentum's baseline story. Repository-row grid goes from 6 to 4 columns: `#` (1), Repository (**6**, widened), Category (2), Stars (3, right-aligned).
7. **Fetch cooldown**: after `fetchRepos` completes (success or error), button disabled for 30s with a live countdown label ("Wait 21s"), then re-enables. Backend guard is the real rejection path; the countdown mirrors it for humans with no wasted requests.
8. **sw.js cache name** `gt-cache-v2` → `gt-cache-v3` (structure changed → stale `index.html` must not survive the upgrade).

## Goals / non-goals / anti-goals

- Goals: honest "stars richest" list, quieter chrome, quota-proof manual crawling.
- Non-goals: any per-window columns (Option B), stargazers backfill (Option C), backend worker changes, PWA behavior changes beyond the cache bump.
- Anti-goals: client-only rate limiting (guardrails belong in the API route).

## Approaches considered

- **A — rank by stars, no windows (picked):** smallest backend change, kills N+1 audit finding, zero added quota.
- **B — stars + per-window columns:** more data shown, denser UI, per-repo snapshot queries — deferred.
- **C — stargazers backfill:** real retroactive history; expensive, skipped.

## Left to the builder

- Exact spacing classes inside the filter row; nothing structural beyond what's pinned above.
- Test file for the guard: one test asserting second prompt POST within 30s → 429, using fastify inject + a faked clock or short window category (implementer's choice, keep it simple).
- Console check that nothing references `momentum`, `hasBaseline`, `panelStats`, `windowKey`, or `StatCell` left over.
