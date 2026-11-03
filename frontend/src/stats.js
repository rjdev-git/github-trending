// Pure stats helper for the dark stats panel. Exported for review/testing.
// avg = sum of positive momentum / repo count (per the pinned plan test).
export function computeStats(repos, total) {
  const list = Array.isArray(repos) ? repos : [];
  let gained = 0;
  let posCount = 0;
  let posSum = 0;
  let top = null;
  for (const r of list) {
    const m = Number(r && r.momentum);
    if (!Number.isFinite(m) || m <= 0) continue;
    gained += m;
    posCount++;
    posSum += m;
    if (!top || m > top.momentum) top = { fullName: r.fullName, momentum: m };
  }
  return {
    tracked: total || 0,
    gained,
    top,
    avg: posCount ? (gained / list.length).toFixed(1) : '0.0',
  };
}
