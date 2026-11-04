const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Temp DB before requiring ./db (via server.js).
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-guard-'));
process.env.DB_PATH = path.join(tmpDir, 'test.db');
process.env.APP_NO_AUTOSTART = '1';
process.on('exit', () => fs.rmSync(tmpDir, { recursive: true, force: true }));

const { canFetch, markFetched, setInFlight } = require('../src/server');

test('never fetched → ok', () => {
  markFetched(0);
  setInFlight(false);
  assert.deepStrictEqual(canFetch(100000), { ok: true });
});

test('fetched 59s ago → 429, "next fetch in" message', () => {
  const now = 30000; // 30s after boot-zero
  markFetched(now - 59000);
  assert.strictEqual(canFetch(now).ok, false);
  const res = canFetch(now);
  assert.strictEqual(res.status, 429);
  assert.strictEqual(res.msg.includes('next fetch in'), true);
  assert.strictEqual(typeof res.msg, 'string');
});

test('fetched exactly 60s ago → ok (boundary)', () => {
  const now = 100000;
  markFetched(now - 60000);
  const res = canFetch(now);
  assert.deepStrictEqual(res, { ok: true });
  markFetched(now);
});

test('in-flight → 409 even within cooldown', () => {
  setInFlight(true);
  const res = canFetch(Date.now());
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.status, 409);
  setInFlight(false);
});
