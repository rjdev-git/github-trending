const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

// DB_PATH env lets tests point node:sqlite at a temp file before requiring this module.
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'trending.db');
const SCHEMA_PATH = path.join(__dirname, '..', 'db', 'schema.sql');

const db = new DatabaseSync(DB_PATH);

function initDb() {
    const schema = fs.readFileSync(SCHEMA_PATH, 'utf8');
    db.exec(schema);
    // Existing databases predate the README check; add the column on first boot.
    const columns = db.prepare('PRAGMA table_info(repositories)').all().map((c) => c.name);
    if (!columns.includes('readme_checked')) {
        db.exec('ALTER TABLE repositories ADD COLUMN readme_checked INTEGER NOT NULL DEFAULT 0');
    }
    if (!columns.includes('unavailable')) {
        db.exec('ALTER TABLE repositories ADD COLUMN unavailable INTEGER NOT NULL DEFAULT 0');
    }
    return Promise.resolve();
}

function query(sql, params = []) {
    try {
        const stmt = db.prepare(sql);
        const rows = stmt.all(...params);
        return Promise.resolve(rows);
    } catch (err) {
        return Promise.reject(err);
    }
}

function get(sql, params = []) {
    try {
        const stmt = db.prepare(sql);
        const row = stmt.get(...params);
        return Promise.resolve(row);
    } catch (err) {
        return Promise.reject(err);
    }
}

function run(sql, params = []) {
    try {
        const stmt = db.prepare(sql);
        const info = stmt.run(...params);
        return Promise.resolve({ lastID: Number(info.lastInsertRowid), changes: info.changes });
    } catch (err) {
        return Promise.reject(err);
    }
}

async function upsertRepo(repo) {
    await run(
        `INSERT INTO repositories (id, name, full_name, description, html_url, created_at, category)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, full_name=excluded.full_name, description=excluded.description,
           html_url=excluded.html_url, created_at=excluded.created_at, unavailable=0,
           -- a README-refined category must survive later metadata-only crawls
           category=CASE WHEN repositories.readme_checked=1 THEN repositories.category ELSE excluded.category END`,
        [repo.id, repo.name, repo.full_name, repo.description, repo.html_url, repo.created_at, repo.category || 'Others']
    );
}

// Refresh of a repo we already track: its category and creation date stay as they are.
async function updateRepoDetails(repo) {
    await run(
        `UPDATE repositories SET name=?, full_name=?, description=?, html_url=?, unavailable=0 WHERE id=?`,
        [repo.name, repo.full_name, repo.description, repo.html_url, repo.id]
    );
}

// Hides the repo from the leaderboard; its snapshots stay in case it comes back.
async function setUnavailable(repoId) {
    await run('UPDATE repositories SET unavailable=1 WHERE id=?', [repoId]);
}

async function insertSnapshot(repoId, starCount) {
    await run(
        `INSERT INTO star_snapshots (repo_id, star_count, captured_at) VALUES (?, ?, CURRENT_TIMESTAMP)`,
        [repoId, starCount]
    );
}

// readme_checked=1 also when the repo simply has no README, so it is not retried forever.
async function setCategory(repoId, category, readmeChecked) {
    await run('UPDATE repositories SET category=?, readme_checked=? WHERE id=?', [category, readmeChecked ? 1 : 0, repoId]);
}

module.exports = { db, initDb, query, get, run, upsertRepo, updateRepoDetails, setUnavailable, insertSnapshot, setCategory };
