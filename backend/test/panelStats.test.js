const test = require('node:test');
const assert = require('node:assert');
const { panelStats } = require('../src/panelStats');

test('empty input → defaults', () => {
  assert.deepStrictEqual(panelStats([]), { gained: 0, topName: null, avg: '0.0' });
  assert.deepStrictEqual(panelStats(undefined), { gained: 0, topName: null, avg: '0.0' });
});

test('all-negative momentum → no gain, no top, avg 0.0', () => {
  const s = panelStats([
    { fullName: 'a/b', momentum: -5 },
    { fullName: 'c/d', momentum: -1 },
  ]);
  assert.strictEqual(s.gained, 0);
  assert.strictEqual(s.topName, null);
  assert.strictEqual(s.avg, '0.0');
});

test('missing / non-numeric momentum skipped in math but counted hosts', () => {
  const s = panelStats([
    { fullName: 'a/b', momentum: 10 },
    { fullName: 'c/d' },                 // missing
    { fullName: 'e/f', momentum: NaN },  // NaN
  ]);
  assert.strictEqual(s.gained, 10);
  assert.strictEqual(s.topName, 'a/b');
  assert.strictEqual(s.avg, '10.0'); // gained / count of numeric-momentum repos (1)
});

test('tie on positive max → first in given order wins', () => {
  const s = panelStats([
    { fullName: 'a/first', momentum: 50 },
    { fullName: 'b/second', momentum: 50 },
  ]);
  assert.strictEqual(s.topName, 'a/first');
});

test('sanity: plan values → gained 120, top a/b, avg 40.0', () => {
  const s = panelStats([
    { fullName: 'a/b', momentum: 100 },
    { fullName: 'c/d', momentum: -5 },
    { fullName: 'e/f', momentum: 20 },
  ]);
  assert.strictEqual(s.gained, 120);
  assert.strictEqual(s.topName, 'a/b');
  assert.strictEqual(s.avg, '40.0');
});
