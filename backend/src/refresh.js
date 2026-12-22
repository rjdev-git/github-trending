const { query, insertSnapshot, updateRepoDetails, setUnavailable } = require('./db');
const { getReposByName } = require('./github');

const BATCH_SIZE = 50;

// The crawl only sees the newest repos. Everything else we track is refreshed here,
// otherwise it would stay ranked on the star count it had when it was last seen.
async function refreshTracked(skipIds, fetchBatch = getReposByName, log = console.log) {
    // Stalest first, so a run that stops early never starves the same repos twice.
    const tracked = await query(
        `SELECT r.id, r.full_name FROM repositories r
         LEFT JOIN star_snapshots s ON s.repo_id = r.id
         GROUP BY r.id ORDER BY MAX(s.captured_at), r.id`
    );
    const due = tracked.filter((r) => !skipIds.has(r.id));
    const result = { refreshed: 0, unavailable: 0, skipped: 0 };

    for (let i = 0; i < due.length; i += BATCH_SIZE) {
        const batch = due.slice(i, i + BATCH_SIZE);
        let answers;
        try {
            answers = await fetchBatch(batch.map((r) => r.full_name));
        } catch (err) {
            log(`Refresh stopped: ${err.message}`);
            result.skipped += due.length - i;
            break;
        }
        for (const [j, tracked] of batch.entries()) {
            const answer = answers[j];
            if (answer.status === 'unknown') {
                result.skipped++;
            } else if (answer.status === 'found' && answer.repo.id === tracked.id) {
                await updateRepoDetails(answer.repo);
                await insertSnapshot(tracked.id, answer.repo.stars);
                result.refreshed++;
            } else {
                // Gone, private, or the name now belongs to a different repo.
                await setUnavailable(tracked.id);
                result.unavailable++;
            }
        }
    }
    log(`Refresh: ${result.refreshed} updated, ${result.unavailable} unavailable, ${result.skipped} left for next run.`);
    return result;
}

module.exports = { refreshTracked };
