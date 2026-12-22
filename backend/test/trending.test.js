const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Temp DB before requiring ./db (via server.js), so tests never touch trending.db.
const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-test-')), 'test.db');
process.env.DB_PATH = tmpDb;
process.env.APP_NO_AUTOSTART = '1';
process.on('exit', () => fs.rmSync(path.dirname(tmpDb), { recursive: true, force: true }));

const { initDb, run } = require('../src/db');
const { computeTrending } = require('../src/server');

async function seedRepo(id, name, createdAt, category, stars) {
  await run(
    `INSERT INTO repositories (id, name, full_name, description, html_url, created_at, category)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, name, `${name.toLowerCase()}/${id}`, `${name} desc`, `https://github.com/${name}/${id}`, createdAt, category]
  );
  await run(`INSERT INTO star_snapshots (repo_id, star_count, captured_at) VALUES (?, ?, ?)`, [id, stars, createdAt]);
}

test('stars order desc, tie broken by newer created_at', async () => {
  await initDb();
  await seedRepo('a', 'RepoA', '2026-01-01T00:00:00Z', 'AI', 5000);
  await seedRepo('b', 'RepoB', '2026-06-01T00:00:00Z', 'DevTools', 9000);
  await seedRepo('c', 'RepoC', '2026-03-01T00:00:00Z', 'AI', 5000);
  // noise snapshot that must be ignored (older, per repo latest only)
  await run(`INSERT INTO star_snapshots (repo_id, star_count, captured_at) VALUES (?, ?, ?)`, ['a', 1, '2025-01-01T00:00:00Z']);

  const { repos, total } = await computeTrending(100, 'All');
  assert.deepStrictEqual(repos.map((r) => r.id), ['b', 'c', 'a']);
  // stars arrives as a number (SQLite INTEGER → node:sqlite), never a string
  assert.strictEqual(repos[0].stars, 9000);
  assert.strictEqual(typeof repos[0].stars, 'number');
  assert.strictEqual(total, 3);
});

test('category filter returns only rows of that category', async () => {
  const { repos } = await computeTrending(100, 'AI');
  assert.deepStrictEqual(repos.map((r) => r.category), ['AI', 'AI']);
});

test('repo with no snapshots is omitted', async () => {
  await seedRepo('d', 'RepoD', '2026-02-01T00:00:00Z', 'Others', 999);
  await run(`DELETE FROM star_snapshots WHERE repo_id = 'd'`);
  const { repos, total } = await computeTrending(100, 'All');
  assert.strictEqual(repos.find((r) => r.id === 'd'), undefined);
  assert.strictEqual(total, 3);
});

test('pagination shape of a computeTrending-sized list', async () => {
  const { repos, total } = await computeTrending(100, 'All');
  assert.deepStrictEqual({ total, page: 1, totalPages: 1, count: repos.length }, { total: 3, page: 1, totalPages: 1, count: 3 });
});

test('row shape: legacy per-window fields removed', async () => {
  const { repos } = await computeTrending(1, 'All');
  const keys = Object.keys(repos[0]).sort();
  assert.deepStrictEqual(keys, ['category', 'createdAt', 'description', 'fullName', 'id', 'name', 'stars', 'url']);
});
