const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

const gh = require('../src/github');

// A local server stands in for GitHub, so the real request and parsing code runs.
async function withServer(status, body, fn) {
  const seen = {};
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      seen.auth = req.headers.authorization;
      seen.body = JSON.parse(raw);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const before = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = 'test-token';
  try {
    return await fn(`http://127.0.0.1:${server.address().port}/graphql`, seen);
  } finally {
    if (before === undefined) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN = before;
    server.close();
  }
}

const node = {
  databaseId: 5, name: 'a', nameWithOwner: 'o/a', description: null, url: 'https://github.com/o/a', stargazerCount: 7, isPrivate: false, primaryLanguage: { name: 'Go' },
};

test('names go as variables and answers come back in the order asked', async () => {
  const body = {
    data: { r0: node, r1: null, r2: null, r3: { ...node, isPrivate: true } },
    errors: [{ type: 'NOT_FOUND', path: ['r1'] }, { type: 'SERVICE_UNAVAILABLE', path: ['r2'] }],
  };
  await withServer(200, body, async (url, seen) => {
    const res = await gh.getReposByName(['o/a', 'o/gone', 'o/flaky', 'o/hidden'], url);
    assert.strictEqual(seen.auth, 'Bearer test-token');
    assert.strictEqual(seen.body.variables.o1, 'o');
    assert.strictEqual(seen.body.variables.n1, 'gone');
    assert.deepStrictEqual(res, [
      { status: 'found', repo: { id: '5', name: 'a', full_name: 'o/a', description: null, html_url: 'https://github.com/o/a', stars: 7, language: 'Go' } },
      { status: 'missing' }, { status: 'unknown' }, { status: 'missing' },
    ]);
  });
});

test('a response with no data is an error, not a list of missing repos', async () => {
  await withServer(200, { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] }, async (url) => {
    await assert.rejects(gh.getReposByName(['o/a'], url), /API rate limit exceeded/);
  });
});

// Star search answers in sequence; waits are recorded instead of slept.
async function withResponses(responses, fn) {
  const urls = [];
  const server = http.createServer((req, res) => {
    urls.push(new URL(req.url, 'http://x').searchParams);
    const [status, headers, body] = responses[Math.min(urls.length, responses.length) - 1];
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const waits = [];
  const opts = { base: `http://127.0.0.1:${server.address().port}`, wait: async (ms) => { waits.push(ms); } };
  try { return await fn(opts, urls, waits); } finally { server.close(); }
}

test('star search asks for the range, most stars first', async () => {
  await withResponses([[200, {}, { items: [{ id: 1 }] }]], async (opts, urls) => {
    const items = await gh.searchByStars({ min: 5000, max: 9000, page: 2 }, opts);
    assert.deepStrictEqual(items, [{ id: 1, topics: [] }]);
    assert.strictEqual(urls[0].get('q'), 'stars:5000..9000');
    assert.strictEqual(urls[0].get('sort'), 'stars');
    assert.strictEqual(urls[0].get('page'), '2');
    await gh.searchByStars({ min: 5000, max: null, page: 1 }, opts);
    assert.strictEqual(urls[1].get('q'), 'stars:>=5000');
  });
});

test('star search counts request time towards the pause between requests', async () => {
  await withResponses([[200, {}, { items: [] }]], async (opts, urls, waits) => {
    await gh.searchByStars({ min: 1, max: null, page: 1 }, opts);
    await new Promise((r) => { setTimeout(r, 300); });
    await gh.searchByStars({ min: 1, max: null, page: 2 }, opts);
    const spacing = process.env.GITHUB_TOKEN ? 2100 : 6500;
    assert.ok(waits.at(-1) > 0 && waits.at(-1) <= spacing - 300, `waited ${waits.at(-1)}`);
  });
});

test('star search waits out a rate limit and tries again', async () => {
  await withResponses([[429, { 'retry-after': '7' }, {}], [200, {}, { items: [{ id: 1 }] }]], async (opts, urls, waits) => {
    assert.strictEqual((await gh.searchByStars({ min: 1, max: null, page: 1 }, opts)).length, 1);
    assert.ok(waits.includes(7000));
  });
});

test('star search retries when GitHub says the results are incomplete', async () => {
  await withResponses([[200, {}, { incomplete_results: true, items: [] }], [200, {}, { items: [{ id: 1 }] }]], async (opts) => {
    assert.strictEqual((await gh.searchByStars({ min: 1, max: null, page: 1 }, opts)).length, 1);
  });
});

test('star search gives up on a bad token instead of retrying', async () => {
  await withResponses([[401, {}, {}]], async (opts, urls) => {
    await assert.rejects(gh.searchByStars({ min: 1, max: null, page: 1 }, opts), /401/);
    assert.strictEqual(urls.length, 1);
  });
});

test('a repo with no detected language is fine', async () => {
  await withServer(200, { data: { r0: { ...node, primaryLanguage: null } } }, async (url) => {
    assert.strictEqual((await gh.getReposByName(['o/a'], url))[0].repo.language, null);
  });
});
