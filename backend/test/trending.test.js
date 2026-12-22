const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Temp DB before requiring ./db (via server.js), so tests never touch trending.db.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-test-'));
process.env.DB_PATH = path.join(tmpDir, 'test.db');
process.env.APP_NO_AUTOSTART = '1';
process.env.MIN_STARS = '5000';
process.on('exit', () => fs.rmSync(tmpDir, { recursive: true, force: true }));

const { initDb, run, get, upsertRepo, recordStars } = require('../src/db');
const { build } = require('../src/server');

async function seed(id, stars, createdAt = '2026-01-01T00:00:00Z', category = 'AI') {
  await upsertRepo({ id, name: id, full_name: `o/${id}`, description: null, html_url: `https://github.com/o/${id}`, created_at: createdAt, category });
  await recordStars(id, stars);
}

async function list(params = '') {
  const app = await build();
  const res = await app.inject({ url: `/api/trending?${params}` });
  await app.close();
  return res.json();
}

test.beforeEach(async () => {
  await initDb();
  await run('DELETE FROM star_snapshots');
  await run('DELETE FROM repositories');
});

test('most stars first, ties broken by newer repo', async () => {
  await seed('a', 5000, '2026-01-01T00:00:00Z');
  await seed('b', 9000, '2026-06-01T00:00:00Z');
  await seed('c', 5000, '2026-03-01T00:00:00Z');
  const { repos, total } = await list();
  assert.deepStrictEqual(repos.map((r) => r.id), ['b', 'c', 'a']);
  assert.strictEqual(repos[0].stars, 9000);
  assert.strictEqual(total, 3);
});

test('category filter covers rows and total', async () => {
  await seed('a', 6000);
  await seed('b', 7000, undefined, 'DevTools');
  const { repos, total } = await list('category=AI');
  assert.deepStrictEqual(repos.map((r) => r.id), ['a']);
  assert.strictEqual(total, 1);
});

test('repos below the threshold are not ranked, because coverage there is partial', async () => {
  await seed('a', 5000);
  await seed('small', 4999);
  const { repos, total, minStars } = await list();
  assert.deepStrictEqual(repos.map((r) => r.id), ['a']);
  assert.strictEqual(total, 1);
  assert.strictEqual(minStars, 5000);
});

test('the last page has rows, beyond the first 100 repos', async () => {
  for (let i = 0; i < 130; i++) await seed(`r${i}`, 6000 + i);
  const last = await list('page=3&pageSize=50');
  assert.strictEqual(last.totalPages, 3);
  assert.strictEqual(last.repos.length, 30);
  assert.strictEqual(last.repos[29].stars, 6000);
});

test('nonsense paging values fall back to safe ones', async () => {
  for (let i = 0; i < 30; i++) await seed(`r${i}`, 6000 + i);
  const res = await list('page=-4&pageSize=-5');
  assert.strictEqual(res.page, 1);
  assert.strictEqual(res.repos.length, 1);
  assert.strictEqual((await list('page=1.5&pageSize=abc')).repos.length, 20);
});

test('several updates in one day keep one history row, holding the latest count', async () => {
  await seed('a', 6000);
  await recordStars('a', 6010);
  const row = await get('SELECT COUNT(*) AS n, MAX(star_count) AS stars FROM star_snapshots');
  assert.deepStrictEqual({ ...row }, { n: 1, stars: 6010 });
});

test('an existing database keeps its ranking when the stars column is added', async () => {
  await seed('a', 1);
  await run('DELETE FROM star_snapshots');
  await run("INSERT INTO star_snapshots (repo_id, star_count, captured_at) VALUES ('a', 7000, '2026-11-01 00:00:00'), ('a', 8000, '2026-11-02 00:00:00')");
  await run('DROP INDEX idx_repos_rank');
  await run('ALTER TABLE repositories DROP COLUMN stars');
  await run('ALTER TABLE repositories DROP COLUMN stars_updated_at');
  assert.strictEqual((await list()).repos[0].stars, 8000);
});
