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

const { initDb, query, get } = require('../src/db');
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

test('saveRepos twice with same item → 1 repo row, 2 snapshots', async () => {
  await initDb();
  const first = await search.saveRepos([fakeItem]);
  const second = await search.saveRepos([fakeItem]);
  assert.strictEqual(first, 1);
  assert.strictEqual(second, 1);
  const repoRow = await get(`SELECT COUNT(*) AS n FROM repositories`);
  assert.strictEqual(repoRow.n, 1, 'repository rows');
  const snapRow = await get(`SELECT COUNT(*) AS n FROM star_snapshots`);
  assert.strictEqual(snapRow.n, 2, 'snapshot rows (one per save)');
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
