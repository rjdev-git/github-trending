const axios = require('axios');

const BASE = 'https://api.github.com';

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

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const SEARCH_ATTEMPTS = 4;
let lastSearchStart = 0;

function retryDelay(err) {
    const res = err.response;
    if (!res || res.status >= 500) return 5000;
    if (res.status !== 403 && res.status !== 429) return null; // retrying cannot help
    const after = Number(res.headers['retry-after']);
    if (after > 0) return after * 1000;
    const reset = Number(res.headers['x-ratelimit-reset']) * 1000 - Date.now();
    return Math.min(Math.max(reset + 1000, 1000), 90000) || 60000;
}

// One page of repos within a star range, most stars first. Paced to stay inside
// GitHub's search limit: 30 requests a minute with a token, 10 without.
async function searchByStars({ min, max, page }, { base = BASE, wait = sleep } = {}) {
    const params = {
        q: max === null ? `stars:>=${min}` : `stars:${min}..${max}`,
        sort: 'stars', order: 'desc', per_page: 100, page,
    };
    for (let attempt = 1; ; attempt++) {
        const spacing = process.env.GITHUB_TOKEN ? 2100 : 6500;
        await wait(Math.max(0, lastSearchStart + spacing - Date.now()));
        lastSearchStart = Date.now();
        try {
            const res = await axios.get(`${base}/search/repositories`, { params, headers: headers(), timeout: 30000 });
            // GitHub's own query timed out: another try usually returns the full page.
            if (res.data.incomplete_results && attempt < SEARCH_ATTEMPTS) continue;
            return (res.data.items || []).map((r) => ({ ...r, topics: r.topics || [] }));
        } catch (err) {
            const delay = retryDelay(err);
            if (delay === null || attempt === SEARCH_ATTEMPTS) throw err;
            await wait(delay);
        }
    }
}

// First README chunk is enough for keyword matching and keeps memory small.
const README_CHARS = 3000;

async function getReadme(fullName) {
    const res = await axios.get(`${BASE}/repos/${fullName}/readme`, {
        headers: { ...headers(), Accept: 'application/vnd.github.raw' },
        timeout: 30000,
        responseType: 'text',
        transformResponse: [(d) => d],
    });
    return typeof res.data === 'string' ? res.data.slice(0, README_CHARS).toLowerCase() : '';
}

// Current details for many repos in one GraphQL request (needs GITHUB_TOKEN).
// Returns one answer per name, in order: found (with the repo), missing, or unknown.
async function getReposByName(fullNames, url = `${BASE}/graphql`) {
    const variables = {};
    const params = [];
    const fields = fullNames.map((fullName, i) => {
        [variables[`o${i}`], variables[`n${i}`]] = fullName.split('/');
        params.push(`$o${i}: String!, $n${i}: String!`);
        return `r${i}: repository(owner: $o${i}, name: $n${i}) { ...details }`;
    });
    const gql = `query (${params.join(', ')}) { ${fields.join(' ')} }
        fragment details on Repository {
            databaseId name nameWithOwner description url stargazerCount isPrivate primaryLanguage { name }
        }`;
    const res = await axios.post(url, { query: gql, variables }, { headers: headers(), timeout: 30000 });
    const { data, errors = [] } = res.data;
    if (!data) throw new Error(errors.map((e) => e.message).join('; ') || 'GitHub returned no data');

    const notFound = new Set(errors.filter((e) => e.type === 'NOT_FOUND' && e.path).map((e) => e.path[0]));
    return fullNames.map((_, i) => {
        const r = data[`r${i}`];
        if (!r) return { status: notFound.has(`r${i}`) ? 'missing' : 'unknown' };
        // The token may be able to see a private repo; the public leaderboard must not.
        if (r.isPrivate) return { status: 'missing' };
        return {
            status: 'found',
            repo: {
                id: String(r.databaseId), name: r.name, full_name: r.nameWithOwner,
                description: r.description, html_url: r.url, stars: r.stargazerCount,
                language: r.primaryLanguage ? r.primaryLanguage.name : null,
            },
        };
    });
}

module.exports = { searchByStars, getReadme, getReposByName };
