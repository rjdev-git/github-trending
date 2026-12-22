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
  databaseId: 5, name: 'a', nameWithOwner: 'o/a', description: null, url: 'https://github.com/o/a', stargazerCount: 7, isPrivate: false,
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
      { status: 'found', repo: { id: '5', name: 'a', full_name: 'o/a', description: null, html_url: 'https://github.com/o/a', stars: 7 } },
      { status: 'missing' }, { status: 'unknown' }, { status: 'missing' },
    ]);
  });
});

test('a response with no data is an error, not a list of missing repos', async () => {
  await withServer(200, { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] }, async (url) => {
    await assert.rejects(gh.getReposByName(['o/a'], url), /API rate limit exceeded/);
  });
});
