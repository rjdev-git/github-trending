const { upsertRepo, recordStars } = require('./db');
const { classify } = require('./classify');

const BASE = 'https://api.github.com';
const SEARCH_WINDOW_MS = 5000; // window rejects only left > 0; exactly 5000ms elapsed is ok
const CACHE_TTL = 5 * 60 * 1000;

const CACHE_MAX = 500;
const searchCache = new Map();

function cacheResult(q, res) {
    searchCache.delete(q);
    searchCache.set(q, { cachedAt: Date.now(), res });
    // Maps keep insertion order, so the first key is the oldest entry.
    if (searchCache.size > CACHE_MAX) searchCache.delete(searchCache.keys().next().value);
}

let lastSearchAt = 0;

// Same headers shape as github.js; duplicated locally (token optional) rather than exported.
function headers() {
    const h = {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
    };
    if (process.env.GITHUB_TOKEN) {
        h.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    }
    return h;
}

function canSearch(now = Date.now()) {
    const left = SEARCH_WINDOW_MS - (now - lastSearchAt);
    if (left > 0) return { ok: false, status: 429, msg: `next search in ~${Math.ceil(left / 1000)}s` };
    return { ok: true };
}

function markSearched(now = Date.now()) {
    lastSearchAt = now;
}

function clearCache() {
    searchCache.clear();
}

// Top 5 name-contains hits, no pagination, no per-repo core calls (per_page=5 pins it).
async function searchOnGitHub(term) {
    const url = `${BASE}/search/repositories?q=${encodeURIComponent(term)}%20in:name&sort=stars&order=desc&per_page=5`;
    const res = await fetch(url, { headers: headers(), signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`GitHub API ${res.status}`);
    const data = await res.json();
    return (data.items || []).map((r) => ({ ...r, topics: r.topics || [] }));
}

// Upsert + one snapshot each, same shape worker.js saves at crawl time.
async function saveRepos(items) {
    let saved = 0;
    for (const r of items) {
        const repo = {
            id: String(r.id),
            name: r.name,
            full_name: r.full_name,
            description: r.description,
            html_url: r.html_url,
            created_at: r.created_at,
            category: classify(r).join(','),
            language: r.language,
        };
        await upsertRepo(repo);
        await recordStars(repo.id, Number(r.stargazers_count) || 0);
        saved++;
    }
    return saved;
}

module.exports = { searchOnGitHub, saveRepos, canSearch, markSearched, clearCache, cacheResult, searchCache, CACHE_TTL };
