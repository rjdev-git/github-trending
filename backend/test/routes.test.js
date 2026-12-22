const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-routes-'));
process.env.DB_PATH = path.join(tmpDir, 'test.db');
process.env.APP_NO_AUTOSTART = '1';
process.on('exit', () => fs.rmSync(tmpDir, { recursive: true, force: true }));

const { build } = require('../src/server');

test('visitors cannot start a crawl', async () => {
  const app = await build();
  const res = await app.inject({ method: 'POST', url: '/api/fetch' });
  await app.close();
  assert.strictEqual(res.statusCode, 404);
});
