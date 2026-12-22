const test = require('node:test');
const assert = require('node:assert');

const { classify, CATEGORIES } = require('../src/classify');

const repo = (description, topics = [], extra = {}) => ({ name: 'x', full_name: 'a/x', description, topics, ...extra });

test('a repo belongs to every category it fits', () => {
    // BitterSecurity/Decepticon: used to be AI only, so it was missing from Security
    assert.deepStrictEqual(
        classify(repo('Autonomous Hacking Agent for Red Team', ['agent', 'ai', 'cybersecurity', 'hacking', 'llm', 'pentest'])),
        ['AI', 'Security']
    );
    assert.deepStrictEqual(classify(repo('Mobile Security Framework for Android/iOS malware analysis')), ['Mobile', 'Security']);
});

test('security words that used to be missed', () => {
    for (const text of ['A curated list of awesome Hacking tools', 'A Post-Exploitation Framework', 'Awesome reverse engineering resources', 'Find vulnerabilities']) {
        assert.ok(classify(repo(text)).includes('Security'), text);
    }
});

test('passing mentions do not make a repo a security, trading or devtools project', () => {
    assert.deepStrictEqual(classify(repo('React-based framework with performance, scalability, and security built in.')), ['Others']);
    assert.deepStrictEqual(classify(repo('A fast reverse proxy', ['expose', 'firewall', 'proxy'])), ['Others']);
    assert.deepStrictEqual(classify(repo('Bitcoin Core', ['cryptography'])), ['Trading']);
    assert.deepStrictEqual(classify(repo('A shop system with token login, deployed with Docker', ['jwt', 'mybatis'])), ['Others']);
});

test('whole words only: "maintain" is not AI, "github" is not DevTools', () => {
    assert.deepStrictEqual(classify(repo('maintain the details of a domain')), ['Others']);
    assert.deepStrictEqual(classify(repo('a mirror on github')), ['Others']);
});

test('hyphens, spaces and plurals are the same word', () => {
    assert.deepStrictEqual(classify(repo('', ['machine-learning'])), ['AI']);
    assert.deepStrictEqual(classify(repo('Machine Learning')), ['AI']);
    assert.deepStrictEqual(classify(repo('Tutorials')), ['Education']);
});

test('AI and developer tools described without the usual abbreviations', () => {
    assert.deepStrictEqual(classify(repo('The open source coding agent.')), ['AI']);
    assert.deepStrictEqual(classify(repo('dev tools, env vars, task runner')), ['DevTools']);
});

test('description alone is enough', () => {
    assert.deepStrictEqual(classify(repo('fine-tuning toolkit')), ['AI']);
    assert.deepStrictEqual(classify(repo('vulnerability scanner')), ['Security']);
    assert.deepStrictEqual(classify(repo('flutter app for ios and android')), ['Mobile']);
    assert.deepStrictEqual(classify(repo('nothing relevant')), ['Others']);
    assert.deepStrictEqual(classify(repo(null)), ['Others']);
});

test('the README decides only when nothing else does, and gives one category', () => {
    const readme = 'see how any website works, then have ai build your own version. ai and llm. one tutorial.';
    assert.deepStrictEqual(classify(repo('Understand how any software works', [], { readme })), ['AI']);
    assert.deepStrictEqual(classify(repo('Bitcoin node', [], { readme })), ['Trading']);
});

test('results are known categories, in display order', () => {
    const all = classify(repo('ai android pentesting bitcoin compiler tutorial'));
    assert.deepStrictEqual(all, CATEGORIES.filter((c) => c !== 'Others'));
});
