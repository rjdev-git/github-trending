require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { initDb, upsertRepo, insertSnapshot, query, setCategory } = require('./db');
const gh = require('./github');
const { classify } = require('./classify');
const { refreshTracked } = require('./refresh');

// With GITHUB_TOKEN (5000/hour) one run can scan every repo; without it the
// 60/hour core limit stops the loop early and the rest resume next run.
const README_BUDGET = 100;

async function refineCategories() {
    const pending = await query(
        `SELECT id, name, full_name, description, category FROM repositories
         WHERE category = 'Others' AND readme_checked = 0
         LIMIT ${README_BUDGET}`,
        []
    );
    if (pending.length === 0) return 0;

    let changed = 0;
    for (const repo of pending) {
        let readme = '';
        try {
            readme = await gh.getReadme(repo.full_name);
        } catch (err) {
            // 404 = no README, so nothing more to learn: mark it checked.
            if (err.response && err.response.status === 404) {
                readme = '';
            } else {
                // Rate limit or GitHub outage: leave the rest for the next run.
                console.log(`README check stopped: ${err.message}`);
                break;
            }
        }
        const category = classify({ ...repo, readme });
        await setCategory(repo.id, category, true);
        if (category !== 'Others') changed++;
    }
    console.log(`README check: ${pending.length} scanned, ${changed} reclassified.`);
    return changed;
}

async function run() {
    await initDb();
    console.log('Discovering candidate repositories...');
    const items = await gh.searchRecentRepos(30, 100);
    console.log(`Found ${items.length} candidates`);

    let saved = 0;
    for (const r of items) {
        const repo = {
            id: String(r.id),
            name: r.name,
            full_name: r.full_name,
            description: r.description,
            html_url: r.html_url,
            created_at: r.created_at,
            category: classify(r),
        };
        await upsertRepo(repo);
        await insertSnapshot(repo.id, r.stargazers_count);
        saved++;
    }
    console.log(`Saved ${saved} repositories with star snapshots.`);

    if (process.env.GITHUB_TOKEN) {
        await refreshTracked(new Set(items.map((r) => String(r.id))));
    } else {
        console.log('Refresh skipped: set GITHUB_TOKEN to update repos outside this crawl.');
    }

    await refineCategories();
}

run().catch((err) => {
    console.error('Worker failed:', err && err.message ? err.message : err);
    process.exit(1);
});
