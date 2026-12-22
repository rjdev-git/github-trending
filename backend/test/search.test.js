const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Temp DB before requiring ./db (via server.js), so tests never touch trending.db.
const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-search-')), 'test.db');
process.env.DB_PATH = tmpDb;
process.env.APP_NO_AUTOSTART = '1';
process.on('exit', () => fs.rmSync(path.dirname(tmpDb), { recursive: true, force: true }));

const { initDb, query, get, upsertRepo, recordStars } = require('../src/db');
const search = require('../src/search');
const { build } = require('../src/server');

const fakeItem = {
  id: 999,
  name: 'FakeRepo',
  full_name: 'someone/FakeRepo',
  description: 'a fake repo for tests',
  html_url: 'https://github.com/someone/FakeRepo',
  created_at: '2026-01-01T00:00:00Z',
  stargazers_count: 123,
  topics: [],
};

test('canSearch boundary: never searched → ok', () => {
  search.markSearched(0);
  assert.deepStrictEqual(search.canSearch(100000), { ok: true });
});

test('canSearch boundary: 4000ms ago → 429 with msg', () => {
  const now = 30000;
  search.markSearched(now - 4000);
  const res = search.canSearch(now);
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.status, 429);
  assert.strictEqual(res.msg.includes('next search in'), true);
});

test('canSearch boundary: exactly 5000ms → ok (window rejects only < 5000ms)', () => {
  const now = 30000;
  search.markSearched(now - 5000);
  assert.deepStrictEqual(search.canSearch(now), { ok: true });
});

test('saveRepos twice with same item → 1 repo row, 1 snapshot for the day', async () => {
  await initDb();
  const first = await search.saveRepos([fakeItem]);
  const second = await search.saveRepos([fakeItem]);
  assert.strictEqual(first, 1);
  assert.strictEqual(second, 1);
  const repoRow = await get(`SELECT COUNT(*) AS n FROM repositories`);
  assert.strictEqual(repoRow.n, 1, 'repository rows');
  const snapRow = await get(`SELECT COUNT(*) AS n FROM star_snapshots`);
  assert.strictEqual(snapRow.n, 1, 'snapshot rows (one per day)');
  const idRow = await get(`SELECT id FROM repositories`);
  assert.strictEqual(idRow.id, '999');
});

test('route: cache hit short-circuits, cooldown is per time not per query', async () => {
  await initDb();
  search.clearCache();
  search.markSearched(0);
  const app = await build();

  let calls = 0;
  search.searchOnGitHub = async () => {
    calls++;
    return [fakeItem];
  };

  const first = await app.inject({ method: 'GET', url: '/api/search?q=React' });
  assert.strictEqual(first.statusCode, 200);
  assert.strictEqual(calls, 1);
  const body = first.json();
  assert.strictEqual(body.q, 'React');
  assert.strictEqual(body.count, 1);
  assert.strictEqual(body.repos[0].id, '999');

  // normalization: 'React ' same key as 'react'
  const second = await app.inject({ method: 'GET', url: '/api/search?q=React%20' });
  assert.strictEqual(second.statusCode, 200);
  assert.strictEqual(calls, 1, 'second same-query inject must be a cache hit');
  assert.deepStrictEqual(second.json(), body);

  // cooldown is per time, not per query: different q still 429 within 5s
  const third = await app.inject({ method: 'GET', url: '/api/search?q=rust' });
  assert.strictEqual(third.statusCode, 429);
  assert.strictEqual(third.json().error.includes('next search in'), true);
  assert.strictEqual(calls, 1, '429 writes nothing');

  await app.close();
});

test('route: failed search 502s AND consumes the 5s cooldown', async () => {
  await initDb();
  search.clearCache();
  search.markSearched(0);
  const app = await build();

  let calls = 0;
  search.searchOnGitHub = async () => { calls++; throw new Error('GitHub API 500'); };
  const first = await app.inject({ method: 'GET', url: '/api/search?q=outage' });
  assert.strictEqual(first.statusCode, 502);
  assert.strictEqual(first.json().error, 'GitHub API 500');
  assert.strictEqual(calls, 1);

  search.searchOnGitHub = async () => { calls++; return [fakeItem]; };
  const second = await app.inject({ method: 'GET', url: '/api/search?q=outage-two' });
  assert.strictEqual(second.statusCode, 429, 'failed search must start the cooldown');
  assert.strictEqual(calls, 1, '429 writes nothing');

  await app.close();
});

test('saveRepos: item without stargazers_count saves with 0 stars, others unharmed', async () => {
  await initDb();
  const bad = {
    id: 888, name: 'NoStars', full_name: 'x/NoStars', description: null,
    html_url: 'https://github.com/x/NoStars', created_at: '2026-01-01T00:00:00Z', topics: [],
  };
  const good = { ...fakeItem, id: 777 };
  const n = await search.saveRepos([bad, good]);
  assert.strictEqual(n, 2);
  const badSnap = await query('SELECT star_count FROM star_snapshots WHERE repo_id = 888');
  assert.strictEqual(Number(badSnap[0].star_count), 0);
  const goodSnap = await query('SELECT star_count FROM star_snapshots WHERE repo_id = 777');
  assert.strictEqual(Number(goodSnap[0].star_count), 123);
});

test('route: URL-encoded query with spaces, & and + survives normalization', async () => {
  await initDb();
  search.clearCache();
  search.markSearched(0);
  const app = await build();

  let calls = 0;
  search.searchOnGitHub = async () => { calls++; return [fakeItem]; };
  const res = await app.inject({ method: 'GET', url: '/api/search?q=react%20%26%20c%2B%2B' });
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.json().q, 'react & c++');
  assert.strictEqual(calls, 1);

  await app.close();
});

test('route: empty q → 400 and stale cache entry is treated as miss', async () => {
  await initDb();
  search.clearCache();
  const app = await build();

  let calls = 0;
  search.searchOnGitHub = async () => {
    calls++;
    return [fakeItem];
  };

  const empty = await app.inject({ method: 'GET', url: '/api/search?q=' });
  assert.strictEqual(empty.statusCode, 400);
  assert.deepStrictEqual(empty.json(), { error: 'empty query' });
  assert.strictEqual(calls, 0);

  const tooLong = await app.inject({ method: 'GET', url: `/api/search?q=${'x'.repeat(201)}` });
  assert.strictEqual(tooLong.statusCode, 400);

  // stale entry (> TTL old) → delete + refetch without the cooldown gate
  const stale = { cachedAt: Date.now() - (5 * 60 * 1000) - 1000, res: { q: 'stale', count: 0, repos: [] } };
  search.searchCache.set('stale', stale);
  search.markSearched(Date.now()); // would 429 a fresh miss; stale refetch skips the gate
  const res = await app.inject({ method: 'GET', url: '/api/search?q=stale' });
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(calls, 1, 'stale entry must be refetched');
  assert.notStrictEqual(search.searchCache.get('stale'), stale, 'stale entry replaced');

  await app.close();
});

async function seedRanked(id, fullName, stars) {
  await upsertRepo({ id, name: fullName.split('/')[1], full_name: fullName, description: null, html_url: `https://github.com/${fullName}`, created_at: '2020-01-01T00:00:00Z', category: 'Others' });
  await recordStars(id, stars);
}

test('route: five ranked name matches answer from our own data, with real ranks', async () => {
  await initDb();
  search.clearCache();
  search.markSearched(Date.now()); // cooldown active: our own data must not need it
  let calls = 0;
  search.searchOnGitHub = async () => { calls++; return []; };
  await seedRanked('top', 'o/unrelated', 90000);
  for (let i = 0; i < 6; i++) await seedRanked(`v${i}`, `o/Vue-${i}`, 50000 - i);
  const app = await build();
  const res = await app.inject({ url: '/api/search?q=vue' });
  await app.close();
  assert.strictEqual(calls, 0);
  assert.deepStrictEqual(res.json().repos.map((r) => [r.fullName, r.rank]), [
    ['o/Vue-0', 2], ['o/Vue-1', 3], ['o/Vue-2', 4], ['o/Vue-3', 5], ['o/Vue-4', 6],
  ]);
});

test('route: during the cooldown, partial matches from our data beat an error', async () => {
  await initDb();
  search.clearCache();
  search.markSearched(Date.now());
  await seedRanked('solo', 'o/zebra', 60000);
  const app = await build();
  const res = await app.inject({ url: '/api/search?q=zebra' });
  await app.close();
  assert.strictEqual(res.statusCode, 200);
  assert.deepStrictEqual(res.json().repos.map((r) => r.fullName), ['o/zebra']);
  assert.strictEqual(search.searchCache.has('zebra'), false, 'a partial answer must not be cached');
});

test('route: % and _ in a query are literal, not wildcards', async () => {
  await initDb();
  search.clearCache();
  search.markSearched(0);
  let calls = 0;
  search.searchOnGitHub = async () => { calls++; return []; };
  const app = await build();
  const res = await app.inject({ url: '/api/search?q=%25' });
  await app.close();
  assert.strictEqual(calls, 1);
  assert.strictEqual(res.json().count, 0);
});

test('route: a small repo found on GitHub has no rank', async () => {
  await initDb();
  search.clearCache();
  search.markSearched(0);
  search.searchOnGitHub = async () => [fakeItem];
  const app = await build();
  const res = await app.inject({ url: '/api/search?q=tiny' });
  await app.close();
  assert.strictEqual(res.json().repos[0].rank, null);
});

test('route: a repeated q parameter is rejected, not a crash', async () => {
  const app = await build();
  const res = await app.inject({ url: '/api/search?q=a&q=b' });
  await app.close();
  assert.strictEqual(res.statusCode, 400);
});

test('the search cache stays bounded', () => {
  search.clearCache();
  for (let i = 0; i < 700; i++) search.cacheResult(`q${i}`, { repos: [] });
  assert.strictEqual(search.searchCache.size, 500);
  assert.ok(search.searchCache.has('q699'));
});

test('a repo found by search is saved and returned with its language', async () => {
  await initDb();
  search.clearCache();
  search.markSearched(0);
  search.searchOnGitHub = async () => [{ ...fakeItem, id: 4242, language: 'Elixir' }];
  const app = await build();
  const res = await app.inject({ url: '/api/search?q=elixirish' });
  await app.close();
  assert.strictEqual(res.json().repos[0].language, 'Elixir');
  assert.strictEqual((await get("SELECT language FROM repositories WHERE id = '4242'")).language, 'Elixir');
});
