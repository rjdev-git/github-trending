const { db, upsertRepo, recordStars } = require('./db');
const { classify } = require('./classify');
const { searchByStars } = require('./github');

const PAGE_SIZE = 100;
const MAX_PAGES = 10; // GitHub search never returns more than 1,000 results per query

async function savePage(items) {
    // One transaction per page: far fewer disk syncs than one per row.
    db.exec('BEGIN');
    try {
        for (const r of items) {
            const id = String(r.id);
            await upsertRepo({
                id, name: r.name, full_name: r.full_name, description: r.description,
                html_url: r.html_url, created_at: r.created_at, category: classify(r).join(','), language: r.language,
            });
            await recordStars(id, r.stargazers_count);
        }
        db.exec('COMMIT');
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
}

// Saves every repo with at least `min` stars, most stars first, and returns their ids.
// Each 1,000-result window starts at the lowest star count the previous one reached.
async function crawlByStars({ min, search = searchByStars, log = console.log }) {
    const seen = new Set();
    let max = null;
    for (;;) {
        let lowest = null;
        let full = true;
        for (let page = 1; page <= MAX_PAGES && full; page++) {
            let items;
            try {
                items = await search({ min, max, page });
            } catch (err) {
                if (seen.size === 0) throw err;
                log(`Crawl stopped early after ${seen.size} repos: ${err.message}`);
                return seen;
            }
            await savePage(items);
            for (const r of items) {
                seen.add(String(r.id));
                lowest = lowest === null ? r.stargazers_count : Math.min(lowest, r.stargazers_count);
            }
            full = items.length === PAGE_SIZE;
        }
        if (!full) break;
        // Over 1,000 repos share this exact count: the rest are unreachable, so step past them.
        max = lowest === max ? lowest - 1 : lowest;
        if (max < min) break;
    }
    log(`Crawl: ${seen.size} repos with ${min}+ stars.`);
    return seen;
}

module.exports = { crawlByStars };
