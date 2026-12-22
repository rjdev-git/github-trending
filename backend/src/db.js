const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

// DB_PATH env lets tests point node:sqlite at a temp file before requiring this module.
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'trending.db');
const SCHEMA_PATH = path.join(__dirname, '..', 'db', 'schema.sql');

const db = new DatabaseSync(DB_PATH);
// The crawler and the server write to the same file: wait for a lock instead of failing.
db.exec('PRAGMA busy_timeout = 5000');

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
    // Ranking used to read the newest snapshot of every repo; it now reads the repo row.
    if (!columns.includes('stars')) {
        db.exec(`
            BEGIN;
            ALTER TABLE repositories ADD COLUMN stars INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE repositories ADD COLUMN stars_updated_at DATETIME;
            UPDATE repositories SET (stars, stars_updated_at) = (
                SELECT star_count, captured_at FROM star_snapshots
                WHERE repo_id = repositories.id ORDER BY captured_at DESC, id DESC LIMIT 1
            ) WHERE id IN (SELECT repo_id FROM star_snapshots);
            COMMIT;
        `);
    }
    if (!columns.includes('language')) {
        db.exec('ALTER TABLE repositories ADD COLUMN language TEXT');
    }
    // Version 1: new category rules. Forget README results from the old ones; the next runs redo them.
    if (db.prepare('PRAGMA user_version').get().user_version < 1) {
        db.exec(`
            BEGIN;
            UPDATE repositories SET category = 'Others', readme_checked = 0 WHERE readme_checked = 1;
            PRAGMA user_version = 1;
            COMMIT;
        `);
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_repos_rank ON repositories(unavailable, stars DESC, created_at DESC)');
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
        `INSERT INTO repositories (id, name, full_name, description, html_url, created_at, category, language)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, full_name=excluded.full_name, description=excluded.description,
           html_url=excluded.html_url, created_at=excluded.created_at, unavailable=0,
           language=excluded.language,
           -- a category found in the README survives crawls that find nothing in the metadata
           category=CASE WHEN repositories.readme_checked=1 AND excluded.category='Others' THEN repositories.category ELSE excluded.category END`,
        [repo.id, repo.name, repo.full_name, repo.description, repo.html_url, repo.created_at, repo.category || 'Others', repo.language ?? null]
    );
}

// Refresh of a repo we already track: its category and creation date stay as they are.
async function updateRepoDetails(repo) {
    await run(
        `UPDATE repositories SET name=?, full_name=?, description=?, html_url=?, language=?, unavailable=0 WHERE id=?`,
        [repo.name, repo.full_name, repo.description, repo.html_url, repo.language ?? null, repo.id]
    );
}

// Hides the repo from the leaderboard; its snapshots stay in case it comes back.
async function setUnavailable(repoId) {
    await run('UPDATE repositories SET unavailable=1 WHERE id=?', [repoId]);
}

// Sets the current star count and keeps one history row per repo per UTC day.
async function recordStars(repoId, starCount) {
    await run('UPDATE repositories SET stars=?, stars_updated_at=CURRENT_TIMESTAMP WHERE id=?', [starCount, repoId]);
    const today = await run(
        `UPDATE star_snapshots SET star_count=?, captured_at=CURRENT_TIMESTAMP WHERE repo_id=? AND captured_at >= date('now')`,
        [starCount, repoId]
    );
    if (Number(today.changes) === 0) {
        await run('INSERT INTO star_snapshots (repo_id, star_count) VALUES (?, ?)', [repoId, starCount]);
    }
}

// readme_checked=1 also when the repo simply has no README, so it is not retried forever.
async function setCategory(repoId, category, readmeChecked) {
    await run('UPDATE repositories SET category=?, readme_checked=? WHERE id=?', [category, readmeChecked ? 1 : 0, repoId]);
}

module.exports = { db, initDb, query, get, run, upsertRepo, updateRepoDetails, setUnavailable, recordStars, setCategory };
