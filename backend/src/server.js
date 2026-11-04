require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const path = require('path');
const Fastify = require('fastify');
const cors = require('@fastify/cors');
const fastifyStatic = require('@fastify/static');
const { initDb, query } = require('./db');
const search = require('./search');
const { classify } = require('./classify');
const { spawn } = require('child_process');

const VALID_CATEGORIES = ['AI', 'Machine Learning', 'Mobile', 'Security', 'Trading', 'DevTools', 'Education', 'Others'];

// In-memory fetch guard (single process; resets on restart), spec 2026-11-03.
let lastFetchAt = 0;
let inFlight = false;

function canFetch(now = Date.now()) {
    if (inFlight) return { ok: false, status: 409, msg: 'fetch already running' };
    const left = 60000 - (now - lastFetchAt);
    if (left > 0) return { ok: false, status: 429, msg: `next fetch in ~${Math.ceil(left / 1000)}s` };
    return { ok: true };
}
function markFetched(now = Date.now()) {
    lastFetchAt = now;
}
function setInFlight(value) {
    inFlight = value;
}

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

async function main() {
    const app = await build();
    const port = Number(process.env.PORT) || 3001;
    await app.listen({ port, host: '0.0.0.0' });
    console.log(`Backend listening on http://localhost:${port}`);
}

// App constructor; main() calls it. Kept exported so tests can app.inject against routes.
async function build() {
    const app = Fastify({ logger: true });
    await initDb();
    await app.register(cors, { origin: true });

    app.get('/api/health', async () => ({ ok: true }));

    // Serve the built frontend (single-origin deploy, e.g. cPanel/Passenger).
    const distDir = path.join(__dirname, '..', '..', 'frontend', 'dist');
    app.register(fastifyStatic, { root: distDir });
    app.setNotFoundHandler((req, reply) => {
        if (req.raw.url && req.raw.url.startsWith('/api/')) {
            reply.code(404).send({ error: 'not found' });
        } else {
            reply.sendFile('index.html');
        }
    });

    app.get('/api/categories', async () => ({ categories: VALID_CATEGORIES }));

    app.post('/api/fetch', async (req, reply) => {
        const guard = canFetch();
        if (!guard.ok) return reply.code(guard.status).send({ error: guard.msg });
        setInFlight(true);
        markFetched();
        return new Promise((resolve) => {
            const workerPath = path.join(__dirname, 'worker.js');
            const child = spawn(process.execPath, [workerPath], {
                cwd: path.join(__dirname, '..'),
                env: process.env,
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            let out = '';
            let err = '';
            child.stdout.on('data', (d) => { out += d.toString(); });
            child.stderr.on('data', (d) => { err += d.toString(); });
            child.on('close', (code) => {
                setInFlight(false);
                if (code === 0) resolve({ ok: true, output: out.trim() });
                else reply.code(500).send({ ok: false, error: err.trim() || `exit ${code}` });
            });
        });
    });

    app.get('/api/search', async (req, reply) => {
        const q = (req.query.q || '').trim().replace(/\s+/g, ' ').toLowerCase();
        if (!q) return reply.code(400).send({ error: 'empty query' });
        if (q.length > 200) return reply.code(400).send({ error: 'query too long' });

        // cache hits are free: 200 without touching lastSearchAt
        const hit = search.searchCache.get(q);
        if (hit) {
            if (Date.now() - hit.cachedAt <= search.CACHE_TTL) return hit.res;
            search.searchCache.delete(q); // stale → single delete, refetch without re-gating cooldown
        } else {
            const guard = search.canSearch();
            if (!guard.ok) return reply.code(guard.status).send({ error: guard.msg });
        }
        // consumed even when the upstream call fails: a GitHub outage must not
        // turn retries into unthrottled quota burn (mirrors markFetched before spawn)
        search.markSearched();

        try {
            const items = await search.searchOnGitHub(req.query.q.trim());
            await search.saveRepos(items);
            const rows = items.map((r) => ({
                id: String(r.id), name: r.name, fullName: r.full_name,
                description: r.description, url: r.html_url,
                createdAt: r.created_at, category: classify(r), stars: r.stargazers_count,
            }));
            search.markSearched();
            const res = { q: req.query.q, count: rows.length, repos: rows };
            search.searchCache.set(q, { cachedAt: Date.now(), res });
            return res;
        } catch (e) {
            // sqlite/sql and other internals must not reach the browser
            return reply.code(502).send({ error: e.message.startsWith('GitHub API') ? e.message : 'upstream error' });
        }
    });

    app.get('/api/trending', async (req) => {
        const limit = Math.min(Number(req.query.limit) || 100, 100);
        const category = req.query.category || 'All';
        const page = Math.max(Number(req.query.page) || 1, 1);
        const pageSize = Math.min(Number(req.query.pageSize) || 20, 100);

        const { repos, total } = await computeTrending(limit, category);
        const start = (page - 1) * pageSize;
        const pageRepos = repos.slice(start, start + pageSize);

        return {
            // constant 'all': old service-worker-cached clients keep their shape check happy
            window: 'all',
            category,
            total,
            page,
            pageSize,
            totalPages: Math.ceil(total / pageSize),
            repos: pageRepos,
        };
    });

    return app;
}

// LiteSpeed's lsnode.js loader require()s this file, so require.main is not this
// module in production. Tests set APP_NO_AUTOSTART to require without listening.
if (!process.env.APP_NO_AUTOSTART) {
    main().catch((err) => {
        console.error(err);
        process.exit(1);
    });
}

module.exports = { computeTrending, canFetch, markFetched, setInFlight, build };
