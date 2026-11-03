import { useEffect, useRef, useState } from 'react';

const WINDOWS = [
  { label: '24H', key: '24h' },
  { label: '7D', key: '7d' },
  { label: '1M', key: '30d' },
];

const CATEGORIES = ['All', 'AI', 'Security', 'Trading', 'DevTools', 'Education', 'Others'];

const pad2 = (n) => String(n).padStart(2, '0');

function StatCell({ label, value }) {
  return (
    <div className="p-6 md:p-8">
      <div className="text-[10px] md:text-xs uppercase tracking-widest text-[#FAF9F6]/60">{label}</div>
      <div className="mt-2 font-mono text-2xl md:text-4xl text-[#FAF9F6] truncate [font-variant-numeric:tabular-nums]">{value}</div>
    </div>
  );
}

function RepoRow({ repo, rank }) {
  const delta = repo.momentum;
  const positive = delta > 0;
  const top3 = rank <= 3;
  return (
    <div className={`grid grid-cols-12 gap-3 items-center px-4 py-4 border-b border-[var(--hairline)] ${top3 ? 'bg-black/[0.03]' : ''}`}>
      <div className="col-span-1 min-w-0">
        {top3 ? (
          <span className="inline-flex h-7 w-7 items-center justify-center bg-black text-[#FAF9F6] font-mono text-sm">{pad2(rank)}</span>
        ) : (
          <span className="font-mono text-sm text-[var(--ink)]">{pad2(rank)}</span>
        )}
      </div>
      <div className="col-span-4 min-w-0">
        <a href={repo.url} target="_blank" rel="noreferrer" className="font-semibold text-[var(--ink)] truncate block">
          {repo.fullName}
        </a>
        <p className="text-sm text-[var(--ink)]/60 truncate">{repo.description || 'No description'}</p>
      </div>
      <div className="col-span-2 min-w-0">
        <span className="text-xs px-2 py-0.5 border border-[var(--hairline)] text-[var(--ink)]">
          {repo.category}
        </span>
      </div>
      <div className="col-span-2 text-right font-mono text-[var(--ink)] [font-variant-numeric:tabular-nums]">{repo.stars.toLocaleString()}</div>
      <div className="col-span-2 text-right font-mono [font-variant-numeric:tabular-nums]">
        {positive ? (
          <span className="inline-block bg-[var(--lime)] px-2 py-0.5 text-[var(--ink)]">
            +{delta.toLocaleString()}
          </span>
        ) : (
          <span className="text-[var(--ink)]">{delta >= 0 ? '+' : ''}{delta.toLocaleString()}</span>
        )}
      </div>
      <div className="col-span-1 text-right">
        {repo.hasBaseline ? (
          <span className="text-xs px-2 py-0.5 border border-[var(--hairline)] text-[var(--ink)]/60">tracked</span>
        ) : (
          <span className="text-xs px-2 py-0.5 bg-[var(--lime)] text-[var(--ink)] font-semibold">new</span>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const [windowKey, setWindowKey] = useState('24h');
  const [category, setCategory] = useState('All');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ repos: [], total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [fetching, setFetching] = useState(false);
  const [fetchMsg, setFetchMsg] = useState('');
  const abortRef = useRef(null);

  const load = () => {
    // New request supersedes any in-flight one; in-flight is aborted by ref.
    const mine = new AbortController();
    const prev = abortRef.current;
    abortRef.current = mine;
    if (prev) prev.abort();
    setLoading(true);
    setError(null);
    fetch(`/api/trending?window=${windowKey}&category=${encodeURIComponent(category)}&limit=100&page=${page}&pageSize=20`, { signal: mine.signal })
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d) => setData(d))
      .catch((e) => { if (e.name !== 'AbortError') setError(e.message); })
      .finally(() => { if (abortRef.current === mine) setLoading(false); });
  };

  // load() already aborts any in-flight request via abortRef; cleanup covers unmount.
  useEffect(() => {
    load();
    return () => abortRef.current?.abort();
  }, [windowKey, category, page]);

  const fetchRepos = async () => {
    setFetching(true);
    setFetchMsg('Fetching repositories…');
    try {
      const r = await fetch('/api/fetch', { method: 'POST' });
      if (!r.ok) {
        let msg = `HTTP ${r.status}`;
        try { const j = await r.json(); if (j.error) msg = j.error; } catch { /* html/plain body → keep HTTP status */ }
        throw new Error(msg);
      }
      await r.json();
      setFetchMsg('Done. Refreshing…');
      load();
    } catch (e) {
      setFetchMsg(`Error: ${e.message}`);
    } finally {
      setFetching(false);
    }
  };

  const s = data.stats || { gained: 0, topName: null, avg: '0.0' };
  const activeWindow = WINDOWS.find((w) => w.key === windowKey)?.label || '';

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      <header className="border-b border-[var(--hairline)]">
        <div className="max-w-6xl mx-auto px-6 py-4 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <span className="text-xs uppercase tracking-widest text-[var(--ink)]/60">01 — Rank by momentum</span>
          <div className="flex flex-wrap gap-4 items-center">
            <span className="font-bold tracking-tight">GitHub Momentum</span>
            <button
              onClick={fetchRepos}
              disabled={fetching}
              className="px-4 py-2 bg-[var(--lime)] text-[var(--ink)] text-sm font-semibold hover:opacity-90 disabled:opacity-50 transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
            >
              {fetching ? 'Fetching…' : 'Fetch Repos'}
            </button>
          </div>
        </div>
        {fetchMsg && (
          <div role="status" aria-live="polite" className="max-w-6xl mx-auto px-6 pb-3 text-xs text-[var(--ink)]/60">{fetchMsg}</div>
        )}
      </header>

      <main className="max-w-6xl mx-auto px-6 py-10">
        <span className="text-xs uppercase tracking-widest text-[var(--ink)]/60">02 — Last 24h/7d/30d star velocity</span>
        <h1 className="mt-3 text-5xl md:text-7xl font-bold tracking-tight leading-[1.05] [text-wrap:balance]">
          The fastest-growing GitHub repos, ranked by{' '}
          <span className="bg-[var(--lime)] px-2">momentum</span>
        </h1>

        {/* dark stats panel */}
        <section aria-label="Stats" className="mt-10 bg-[var(--panel)] rounded-none">
          <div className="p-6 md:px-8 md:pt-8 md:pb-0">
            <span className="text-[10px] md:text-xs uppercase tracking-widest text-[#FAF9F6]/60">
              Stats — {activeWindow}{category !== 'All' ? ` · ${category}` : ''} window
            </span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-y md:divide-y-0 divide-[rgba(255,255,255,0.15)] border-t border-[rgba(255,255,255,0.15)]">
            <StatCell label="Tracked" value={data.total.toLocaleString()} />
            <StatCell label={`Stars gained (${activeWindow})`} value={s.gained.toLocaleString()} />
            <StatCell label="Top mover" value={s.topName || '—'} />
            <StatCell label="Avg +" value={s.avg} />
          </div>
        </section>

        {/* filters */}
        <div className="mt-10 flex flex-wrap items-center gap-2">
          {WINDOWS.map((w) => (
            <button
              key={w.key}
              onClick={() => { setWindowKey(w.key); setPage(1); }}
              aria-pressed={windowKey === w.key}
              className={`px-4 py-1.5 text-xs font-bold uppercase tracking-widest transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black ${
                windowKey === w.key
                  ? 'bg-[var(--lime)] text-[var(--ink)]'
                  : 'border border-[var(--hairline)] text-[var(--ink)] hover:bg-black/[0.03]'
              }`}
            >
              {w.label}
            </button>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {CATEGORIES.map((c, i) => (
            <button
              key={c}
              onClick={() => { setCategory(c); setPage(1); }}
              aria-pressed={category === c}
              className={`px-3 py-1 text-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black ${
                category === c
                  ? 'bg-black text-[#FAF9F6]'
                  : 'border border-[var(--hairline)] text-[var(--ink)] hover:bg-black/[0.03]'
              }`}
            >
              {String(i + 1).padStart(2, '0')} {c}
            </button>
          ))}
        </div>

        {/* table */}
        <div className="mt-8 grid grid-cols-12 gap-3 px-4 py-2 border-b border-[var(--hairline)] text-[10px] uppercase tracking-widest text-[var(--ink)]/60">
          <div className="col-span-1">#</div>
          <div className="col-span-4">Repository</div>
          <div className="col-span-2">Category</div>
          <div className="col-span-2 text-right">Stars</div>
          <div className="col-span-2 text-right">Momentum</div>
          <div className="col-span-1 text-right">Status</div>
        </div>

        {loading && <div className="py-12 text-center text-sm text-[var(--ink)]/50">Loading…</div>}
        {error && <div className="py-12 text-center text-sm text-red-700">{error}</div>}
        {!loading && !error && data.repos.length === 0 && (
          <div className="py-12 text-center text-sm text-[var(--ink)]/50">No data yet. Fetch repositories.</div>
        )}
        {!loading && !error && data.repos.map((repo, i) => (
          <RepoRow key={repo.id} repo={repo} rank={(page - 1) * 20 + i + 1} />
        ))}

        {data.totalPages > 1 && (
          <div className="flex items-center justify-between mt-6 pt-6 border-t border-[var(--hairline)] text-sm">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous page"
              className="px-3 py-1.5 border border-[var(--hairline)] hover:bg-black/[0.03] disabled:opacity-40 disabled:cursor-not-allowed transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
            >
              Previous
            </button>
            <span className="font-mono text-sm text-[var(--ink)]/70">
              {pad2(data.page)} / {pad2(data.totalPages)}
            </span>
            <button
              disabled={page >= data.totalPages}
              onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
              aria-label="Next page"
              className="px-3 py-1.5 border border-[var(--hairline)] hover:bg-black/[0.03] disabled:opacity-40 disabled:cursor-not-allowed transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
            >
              Next
            </button>
          </div>
        )}
      </main>

      <footer className="border-t border-[var(--hairline)]">
        <div className="max-w-6xl mx-auto px-6 py-4 text-xs uppercase tracking-widest text-[var(--ink)]/50">
          03 — GitHub Trending data
        </div>
      </footer>
    </div>
  );
}
