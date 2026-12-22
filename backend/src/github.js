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

async function searchRecentRepos(days = 30, perPage = 100) {
    const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const url = `${BASE}/search/repositories?q=created:>${since}&sort=stars&order=desc&per_page=${perPage}`;
    const res = await axios.get(url, { headers: headers(), timeout: 30000 });
    return (res.data.items || []).map((r) => ({ ...r, topics: r.topics || [] }));
}

async function getRepo(fullName) {
    const res = await axios.get(`${BASE}/repos/${fullName}`, { headers: headers(), timeout: 30000 });
    return res.data;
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
            databaseId name nameWithOwner description url stargazerCount isPrivate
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
            },
        };
    });
}

module.exports = { searchRecentRepos, getRepo, getReadme, getReposByName };
