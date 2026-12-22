// The leaderboard lists every public GitHub repo with at least this many stars.
// Lower means more repos and longer crawls: about 13,000 repos at 5,000 stars and
// 68,000 at 1,000 (December 2026), at 100 repos per request and about 4 seconds each.
function minStars() {
    const n = Number(process.env.MIN_STARS);
    return Number.isInteger(n) && n > 0 ? n : 5000;
}

module.exports = { minStars };
