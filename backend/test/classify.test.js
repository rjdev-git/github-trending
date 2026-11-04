const test = require('node:test');
const assert = require('node:assert');

const { classify } = require('../src/classify');

test('whole-word match: "maintain" does not mean AI', () => {
    const repo = { name: 'thing', full_name: 'me/thing', description: 'maintain the details of a domain' };
    assert.strictEqual(classify(repo), 'Others');
});

test('whole-word match: "github" does not mean DevTools', () => {
    const repo = { name: 'thing', full_name: 'me/thing', description: 'a mirror on github' };
    assert.strictEqual(classify(repo), 'Others');
});

test('README text is scanned', () => {
    const repo = {
        name: 'craft-anything',
        full_name: 'storytold/craft-anything',
        description: 'Craft Anything: understand how any software works, and craft your own.',
        readme: 'see how any website works, then have ai build your own version',
    };
    assert.strictEqual(classify(repo), 'AI');
});

test('metadata alone still classifies when README is missing', () => {
    assert.strictEqual(classify({ name: 'x', full_name: 'a/x', description: 'fine-tuning toolkit' }), 'AI');
    assert.strictEqual(classify({ name: 'x', full_name: 'a/x', description: 'vulnerability scanner' }), 'Security');
    assert.strictEqual(classify({ name: 'x', full_name: 'a/x', description: 'nothing relevant' }), 'Others');
});

test('topics participate in classification', () => {
    const repo = { name: 'x', full_name: 'a/x', description: '', topics: ['machine-learning'] };
    assert.strictEqual(classify(repo), 'Machine Learning');
});

test('Mobile and Machine Learning are separate from AI', () => {
    assert.strictEqual(classify({ name: 'x', full_name: 'a/x', description: 'flutter app for ios and android' }), 'Mobile');
    assert.strictEqual(classify({ name: 'x', full_name: 'a/x', description: 'pytorch training scripts' }), 'Machine Learning');
    assert.strictEqual(classify({ name: 'x', full_name: 'a/x', description: 'llm agent framework' }), 'AI');
});
