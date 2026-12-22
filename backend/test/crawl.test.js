const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-crawl-'));
process.env.DB_PATH = path.join(tmpDir, 'test.db');
process.on('exit', () => fs.rmSync(tmpDir, { recursive: true, force: true }));

const { initDb, run, get } = require('../src/db');
const { crawlByStars } = require('../src/crawl');

const quiet = () => {};

// Behaves like GitHub search: star range filter, stars desc, 100 a page, 1000 results at most.
function fakeSearch(repos, calls = []) {
  return async ({ min, max, page }) => {
    calls.push({ min, max, page });
    const hits = repos
      .filter((r) => r.stargazers_count >= min && (max === null || r.stargazers_count <= max))
      .sort((a, b) => b.stargazers_count - a.stargazers_count);
    return hits.slice(0, 1000).slice((page - 1) * 100, page * 100);
  };
}

const repo = (id, stars) => ({
  id, name: `r${id}`, full_name: `o/r${id}`, description: null, html_url: `https://github.com/o/r${id}`,
  created_at: '2020-01-01T00:00:00Z', stargazers_count: stars, topics: [],
});

test.beforeEach(async () => {
  await initDb();
  await run('DELETE FROM star_snapshots');
  await run('DELETE FROM repositories');
});

test('finds every repo above the threshold, past the 1,000-result search limit', async () => {
  const all = Array.from({ length: 2500 }, (_, i) => repo(i + 1, 5000 + Math.floor(i / 3)));
  const seen = await crawlByStars({ min: 5000, search: fakeSearch([...all, repo(9999, 4999)]), log: quiet });
  assert.strictEqual(seen.size, 2500);
  assert.strictEqual((await get('SELECT COUNT(*) AS n FROM repositories')).n, 2500);
  assert.strictEqual(seen.has('9999'), false);
});

test('more than 1,000 repos tied on one star count does not loop forever', async () => {
  const tied = Array.from({ length: 1200 }, (_, i) => repo(i + 1, 5005));
  const seen = await crawlByStars({ min: 5000, search: fakeSearch([...tied, repo(5000, 5001)]), log: quiet });
  assert.strictEqual(seen.size, 1001); // 1,000 reachable ties + the one below
  assert.ok(seen.has('5000'));
});

test('an outage part way through keeps what was already found', async () => {
  const all = Array.from({ length: 300 }, (_, i) => repo(i + 1, 9000 - i));
  const real = fakeSearch(all);
  const breaks = async (q) => { if (q.page === 3) throw new Error('GitHub API 500'); return real(q); };
  const seen = await crawlByStars({ min: 5000, search: breaks, log: quiet });
  assert.strictEqual(seen.size, 200);
  assert.strictEqual((await get('SELECT COUNT(*) AS n FROM repositories')).n, 200);
});

test('an outage on the first request is an error, so cron reports it', async () => {
  await assert.rejects(crawlByStars({ min: 5000, search: async () => { throw new Error('GitHub API 401'); }, log: quiet }), /401/);
});

test('the crawl saves the language, and updates it when it changes', async () => {
  const go = { ...repo(1, 9000), language: 'Go' };
  await crawlByStars({ min: 5000, search: fakeSearch([go]), log: quiet });
  assert.strictEqual((await get('SELECT language FROM repositories')).language, 'Go');
  await crawlByStars({ min: 5000, search: fakeSearch([{ ...go, language: 'Rust' }]), log: quiet });
  assert.strictEqual((await get('SELECT language FROM repositories')).language, 'Rust');
});

test('the crawl saves every category that fits', async () => {
  await crawlByStars({ min: 5000, search: fakeSearch([{ ...repo(1, 9000), topics: ['ai', 'pentest'] }]), log: quiet });
  assert.strictEqual((await get('SELECT category FROM repositories')).category, 'AI,Security');
});
