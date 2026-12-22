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

const { initDb, run, get, upsertRepo, recordStars, setCategory } = require('../src/db');
const { build } = require('../src/server');

async function seed(id, stars, createdAt = '2026-01-01T00:00:00Z', category = 'AI', language = null) {
  await upsertRepo({ id, name: id, full_name: `o/${id}`, description: null, html_url: `https://github.com/o/${id}`, created_at: createdAt, category, language });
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

test('language filter covers rows and total, and combines with category', async () => {
  await seed('a', 6000, undefined, 'AI', 'Python');
  await seed('b', 7000, undefined, 'DevTools', 'Python');
  await seed('c', 8000, undefined, 'AI', 'C++');
  const python = await list('language=Python');
  assert.deepStrictEqual(python.repos.map((r) => [r.id, r.language]), [['b', 'Python'], ['a', 'Python']]);
  assert.strictEqual(python.total, 2);
  assert.deepStrictEqual((await list('language=Python&category=AI')).repos.map((r) => r.id), ['a']);
  assert.deepStrictEqual((await list('language=C%2B%2B')).repos.map((r) => r.id), ['c']);
});

test('languages are listed by number of ranked repos', async () => {
  await seed('a', 6000, undefined, 'AI', 'Go');
  await seed('b', 6000, undefined, 'AI', 'Python');
  await seed('c', 6000, undefined, 'AI', 'Python');
  await seed('none', 6000);
  await seed('small', 10, undefined, 'AI', 'Perl');
  const app = await build();
  const res = await app.inject({ url: '/api/languages' });
  await app.close();
  assert.deepStrictEqual(res.json(), { languages: [{ name: 'Python', count: 2 }, { name: 'Go', count: 1 }] });
});

test('databases created before this change gain the language column', async () => {
  await run('ALTER TABLE repositories DROP COLUMN language');
  await initDb();
  await seed('a', 6000, undefined, 'AI', 'Go');
  assert.strictEqual((await list()).repos[0].language, 'Go');
});

test('a repo in two categories is listed, and counted, under both', async () => {
  await seed('decepticon', 22000, undefined, 'AI,Security');
  await seed('course', 15000, undefined, 'Security');
  await seed('model', 30000, undefined, 'AI');
  const security = await list('category=Security');
  assert.deepStrictEqual(security.repos.map((r) => r.id), ['decepticon', 'course']);
  assert.deepStrictEqual(security.repos[0].categories, ['AI', 'Security']);
  assert.strictEqual(security.total, 2);
  assert.strictEqual((await list('category=AI')).total, 2);
});

test('a README-based category gives way once the repo itself says what it is', async () => {
  await seed('a', 6000, undefined, 'Others');
  await setCategory('a', 'AI', true);
  await seed('a', 6000, undefined, 'Others');
  assert.deepStrictEqual((await list()).repos[0].categories, ['AI']);
  await seed('a', 6000, undefined, 'Security');
  assert.deepStrictEqual((await list()).repos[0].categories, ['Security']);
});

test('READMEs checked under the old category rules are checked again, once', async () => {
  await seed('a', 6000, undefined, 'Others');
  await setCategory('a', 'Trading', true);
  await run('PRAGMA user_version = 0');
  await initDb();
  assert.deepStrictEqual({ ...(await get('SELECT category, readme_checked FROM repositories')) }, { category: 'Others', readme_checked: 0 });
  await setCategory('a', 'AI', true);
  await initDb();
  assert.strictEqual((await get('SELECT readme_checked AS c FROM repositories')).c, 1);
});
