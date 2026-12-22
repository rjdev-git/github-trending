const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Temp DB before requiring ./db, so tests never touch trending.db.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-refresh-'));
process.env.DB_PATH = path.join(tmpDir, 'test.db');
process.env.APP_NO_AUTOSTART = '1';
process.env.MIN_STARS = '1';
process.on('exit', () => fs.rmSync(tmpDir, { recursive: true, force: true }));

const { initDb, run, get, query, upsertRepo } = require('../src/db');
const { refreshTracked } = require('../src/refresh');
const { computeTrending } = require('../src/server');

const quiet = () => {};

// What GitHub would answer, keyed by the name we ask for. Unlisted names are gone.
function fakeGitHub(byName) {
  return async (names) => names.map((name) => byName[name] || { status: 'missing' });
}

function found(id, fullName, stars, extra = {}) {
  return {
    status: 'found',
    repo: {
      id: String(id), name: fullName.split('/')[1], full_name: fullName, description: 'fresh',
      html_url: `https://github.com/${fullName}`, stars, ...extra,
    },
  };
}

async function track(id, fullName, stars, capturedAt = '2026-01-01 00:00:00') {
  await upsertRepo({
    id: String(id), name: fullName.split('/')[1], full_name: fullName, description: 'old',
    html_url: `https://github.com/${fullName}`, created_at: '2025-12-01T00:00:00Z', category: 'DevTools',
  });
  await run('INSERT INTO star_snapshots (repo_id, star_count, captured_at) VALUES (?, ?, ?)', [String(id), stars, capturedAt]);
  await run('UPDATE repositories SET stars=?, stars_updated_at=? WHERE id=?', [stars, capturedAt, String(id)]);
}

async function rankedNames() {
  return (await computeTrending({ category: 'All', limit: 100, offset: 0 })).repos.map((r) => r.fullName);
}

test.beforeEach(async () => {
  await initDb();
  await run('DELETE FROM star_snapshots');
  await run('DELETE FROM repositories');
});

test('a repo outside the crawl gets a new snapshot, and ranks on it', async () => {
  await track(1, 'o/old', 100);
  await track(2, 'o/steady', 500);
  await refreshTracked(new Set(['2']), fakeGitHub({ 'o/old': found(1, 'o/old', 900) }), quiet);
  assert.deepStrictEqual(await rankedNames(), ['o/old', 'o/steady']);
});

test('repos the crawl just saved are not fetched or snapshotted again', async () => {
  await track(1, 'o/crawled', 100);
  await refreshTracked(new Set(['1']), fakeGitHub({ 'o/crawled': found(1, 'o/crawled', 900) }), quiet);
  assert.strictEqual((await get('SELECT COUNT(*) AS n FROM star_snapshots')).n, 1);
});

test('a renamed repo takes its new name and link, and keeps its category', async () => {
  await track(1, 'o/before', 100);
  await refreshTracked(new Set(), fakeGitHub({ 'o/before': found(1, 'n/after', 120) }), quiet);
  const row = await get('SELECT name, full_name, html_url, description, category FROM repositories');
  assert.deepStrictEqual({ ...row }, {
    name: 'after', full_name: 'n/after', html_url: 'https://github.com/n/after', description: 'fresh', category: 'DevTools',
  });
});

test('a repo that is gone from GitHub leaves the ranking but keeps its history', async () => {
  await track(1, 'o/gone', 100);
  await track(2, 'o/here', 50);
  await refreshTracked(new Set(), fakeGitHub({ 'o/here': found(2, 'o/here', 60) }), quiet);
  assert.deepStrictEqual(await rankedNames(), ['o/here']);
  assert.strictEqual((await get("SELECT COUNT(*) AS n FROM star_snapshots WHERE repo_id = '1'")).n, 1);
});

test('a different repo reusing an old name does not donate its stars', async () => {
  await track(1, 'o/reused', 100);
  await refreshTracked(new Set(), fakeGitHub({ 'o/reused': found(77, 'o/reused', 99999) }), quiet);
  assert.deepStrictEqual(await rankedNames(), []);
  assert.strictEqual((await get('SELECT MAX(star_count) AS n FROM star_snapshots')).n, 100);
});

test('a repo that comes back returns to the ranking', async () => {
  await track(1, 'o/back', 100);
  await refreshTracked(new Set(), fakeGitHub({}), quiet);
  assert.deepStrictEqual(await rankedNames(), []);
  await refreshTracked(new Set(), fakeGitHub({ 'o/back': found(1, 'o/back', 110) }), quiet);
  assert.deepStrictEqual(await rankedNames(), ['o/back']);
});

test('a hidden repo seen again by the crawl or search returns to the ranking', async () => {
  await track(1, 'o/back', 100);
  await refreshTracked(new Set(), fakeGitHub({}), quiet);
  await track(1, 'o/back', 110, '2026-02-01 00:00:00');
  assert.deepStrictEqual(await rankedNames(), ['o/back']);
});

test('a repo GitHub could not answer for is left exactly as it was', async () => {
  await track(1, 'o/unsure', 100);
  await refreshTracked(new Set(), async () => [{ status: 'unknown' }], quiet);
  assert.deepStrictEqual(await rankedNames(), ['o/unsure']);
  assert.strictEqual((await get('SELECT COUNT(*) AS n FROM star_snapshots')).n, 1);
});

test('a failed batch stops the refresh, keeps earlier batches, and goes first next time', async () => {
  for (let i = 1; i <= 60; i++) await track(i, `o/r${i}`, i, `2026-01-01 00:${String(i - 1).padStart(2, '0')}:00`);
  let calls = 0;
  const failsSecond = async (names) => {
    calls++;
    if (calls === 2) throw new Error('GitHub down');
    return names.map((n) => found(n.slice(3), n, 1000));
  };
  const result = await refreshTracked(new Set(), failsSecond, quiet);
  assert.deepStrictEqual(result, { refreshed: 50, unavailable: 0, skipped: 10 });

  let first;
  await refreshTracked(new Set(), async (names) => { first = first || names; return names.map(() => ({ status: 'unknown' })); }, quiet);
  assert.deepStrictEqual(first.slice(0, 10), Array.from({ length: 10 }, (_, i) => `o/r${51 + i}`));
});

test('databases created before this change gain the unavailable column', async () => {
  await run('DROP INDEX idx_repos_rank');
  await run('ALTER TABLE repositories DROP COLUMN unavailable');
  await initDb();
  const cols = (await query('PRAGMA table_info(repositories)')).map((c) => c.name);
  assert.ok(cols.includes('unavailable'));
});

test('the refresh updates the language', async () => {
  await track(1, 'o/a', 100);
  await refreshTracked(new Set(), fakeGitHub({ 'o/a': found(1, 'o/a', 110, { language: 'Zig' }) }), quiet);
  assert.strictEqual((await get('SELECT language FROM repositories')).language, 'Zig');
});
