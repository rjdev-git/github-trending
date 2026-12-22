require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { initDb, query, setCategory } = require('./db');
const gh = require('./github');
const { classify } = require('./classify');
const { refreshTracked } = require('./refresh');
const { crawlByStars } = require('./crawl');
const { minStars } = require('./config');

// With GITHUB_TOKEN (5000/hour) one run can scan every repo; without it the
// 60/hour core limit stops the loop early and the rest resume next run.
const README_BUDGET = 500;

async function refineCategories() {
    const pending = await query(
        `SELECT id, name, full_name, description, category FROM repositories
         WHERE category = 'Others' AND readme_checked = 0 AND unavailable = 0
         ORDER BY stars DESC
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
        const category = classify({ ...repo, readme }).join(',');
        await setCategory(repo.id, category, true);
        if (category !== 'Others') changed++;
    }
    console.log(`README check: ${pending.length} scanned, ${changed} reclassified.`);
    return changed;
}

async function run() {
    await initDb();
    console.log(`Crawling repos with ${minStars()}+ stars...`);
    const seen = await crawlByStars({ min: minStars() });

    if (process.env.GITHUB_TOKEN) {
        await refreshTracked(seen);
    } else {
        console.log('Refresh skipped: set GITHUB_TOKEN to update repos outside this crawl.');
    }

    await refineCategories();
}

run().catch((err) => {
    console.error('Worker failed:', err && err.message ? err.message : err);
    process.exit(1);
});
