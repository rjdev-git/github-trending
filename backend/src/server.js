require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const path = require('path');
const Fastify = require('fastify');
const cors = require('@fastify/cors');
const fastifyStatic = require('@fastify/static');
const { initDb, query } = require('./db');
const search = require('./search');
const { classify, CATEGORIES } = require('./classify');
const { minStars } = require('./config');

const SEARCH_RESULTS = 5;

function toRow(repo) {
    return {
        id: repo.id, name: repo.name, fullName: repo.full_name,
        description: repo.description, url: repo.html_url,
        createdAt: repo.created_at, categories: repo.category.split(','), language: repo.language, stars: repo.stars,
    };
}

// Only repos at or above the crawl threshold are ranked: below it we know just the few
// that someone searched for, so a position among them would be meaningless.
async function computeTrending({ category, language = 'All', limit, offset }) {
    let where = 'unavailable = 0 AND stars >= ?';
    const params = [minStars()];
    if (category !== 'All') { where += " AND instr(',' || category || ',', ?) > 0"; params.push(`,${category},`); }
    if (language !== 'All') { where += ' AND language = ?'; params.push(language); }
    const [{ total }] = await query(`SELECT COUNT(*) AS total FROM repositories WHERE ${where}`, params);
    const rows = await query(
        `SELECT * FROM repositories WHERE ${where} ORDER BY stars DESC, created_at DESC, id LIMIT ? OFFSET ?`,
        [...params, limit, offset]
    );
    return { repos: rows.map(toRow), total };
}

// Languages of the ranked repos, most common first.
async function listLanguages() {
    const rows = await query(
        `SELECT language AS name, COUNT(*) AS count FROM repositories
         WHERE unavailable = 0 AND stars >= ? AND language IS NOT NULL
         GROUP BY language ORDER BY count DESC, name`,
        [minStars()]
    );
    return rows.map((r) => ({ name: r.name, count: r.count }));
}

const RANKED = `SELECT *, ROW_NUMBER() OVER (ORDER BY stars DESC, created_at DESC, id) AS rank
                FROM repositories WHERE unavailable = 0 AND stars >= ?`;

async function searchRanked(name) {
    const rows = await query(
        `SELECT * FROM (${RANKED}) WHERE instr(lower(name), ?) > 0 ORDER BY rank LIMIT ?`,
        [minStars(), name, SEARCH_RESULTS]
    );
    return rows.map((r) => ({ ...toRow(r), rank: r.rank }));
}

async function ranksOf(ids) {
    const rows = await query(
        `SELECT id, rank FROM (${RANKED}) WHERE id IN (${ids.map(() => '?').join(',')})`,
        [minStars(), ...ids]
    );
    return new Map(rows.map((r) => [r.id, r.rank]));
}

function clampInt(value, fallback, max) {
    const n = Math.trunc(Number(value));
    return value === undefined || !Number.isFinite(n) ? fallback : Math.min(Math.max(n, 1), max);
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

    app.get('/api/categories', async () => ({ categories: CATEGORIES }));

    app.get('/api/languages', async () => ({ languages: await listLanguages() }));

    app.get('/api/search', async (req, reply) => {
        if (Array.isArray(req.query.q)) return reply.code(400).send({ error: 'one query at a time' });
        const q = (req.query.q || '').trim().replace(/\s+/g, ' ').toLowerCase();
        if (!q) return reply.code(400).send({ error: 'empty query' });
        if (q.length > 200) return reply.code(400).send({ error: 'query too long' });

        // cache hits are free: 200 without touching lastSearchAt
        const hit = search.searchCache.get(q);
        if (hit) {
            if (Date.now() - hit.cachedAt <= search.CACHE_TTL) return hit.res;
            search.searchCache.delete(q); // stale → single delete, refetch without re-gating cooldown
        } else {
            // We hold every repo above the threshold, so a full set of local matches is
            // already GitHub's top answer. Only rarer names need a request to GitHub.
            const local = await searchRanked(q);
            const res = { q: req.query.q, count: local.length, repos: local };
            if (local.length === SEARCH_RESULTS) return res;
            const guard = search.canSearch();
            if (!guard.ok && local.length > 0) return res;
            if (!guard.ok) return reply.code(guard.status).send({ error: guard.msg });
        }
        // consumed even when the upstream call fails: a GitHub outage must not
        // turn retries into unthrottled quota burn
        search.markSearched();

        try {
            const items = await search.searchOnGitHub(req.query.q.trim());
            await search.saveRepos(items);
            const ranks = await ranksOf(items.map((r) => String(r.id)));
            const rows = items.map((r) => ({
                id: String(r.id), name: r.name, fullName: r.full_name,
                description: r.description, url: r.html_url,
                createdAt: r.created_at, categories: classify(r), language: r.language ?? null, stars: r.stargazers_count,
                rank: ranks.get(String(r.id)) ?? null,
            }));
            search.markSearched();
            const res = { q: req.query.q, count: rows.length, repos: rows };
            search.cacheResult(q, res);
            return res;
        } catch (e) {
            // sqlite/sql and other internals must not reach the browser
            return reply.code(502).send({ error: e.message.startsWith('GitHub API') ? e.message : 'upstream error' });
        }
    });

    app.get('/api/trending', async (req) => {
        const category = String(req.query.category || 'All');
        const language = String(req.query.language || 'All');
        const page = clampInt(req.query.page, 1, 1e6);
        const pageSize = clampInt(req.query.pageSize, 20, 100);

        const { repos, total } = await computeTrending({ category, language, limit: pageSize, offset: (page - 1) * pageSize });

        return {
            // constant 'all': old service-worker-cached clients keep their shape check happy
            window: 'all',
            category,
            language,
            total,
            page,
            pageSize,
            totalPages: Math.ceil(total / pageSize),
            minStars: minStars(),
            repos,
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

module.exports = { computeTrending, build };
