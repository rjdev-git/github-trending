// Window-wide panel stats over the full (unfiltered) result list.
// Pure; CommonJS.
function panelStats(repos) {
  const list = Array.isArray(repos) ? repos : [];
  let gained = 0;
  let numericCount = 0;
  let topName = null;
  let topMomentum = -Infinity;
  for (const r of list) {
    const m = Number(r && r.momentum);
    if (!Number.isFinite(m)) continue; // missing/non-numeric/NaN skipped
    numericCount++;
    if (m > 0) {
      gained += m;
      // strict > keeps first-of-tie in given order
      if (m > topMomentum) {
        topMomentum = m;
        topName = r.fullName;
      }
    }
  }
  return {
    gained,
    topName,
    avg: numericCount ? (gained / numericCount).toFixed(1) : '0.0',
  };
}

module.exports = { panelStats };
