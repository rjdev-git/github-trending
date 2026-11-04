import { useEffect, useRef, useState } from 'react';

const CATEGORIES = ['All', 'AI', 'Security', 'Trading', 'DevTools', 'Education', 'Others'];

const pad2 = (n) => String(n).padStart(2, '0');

function RepoRow({ repo, rank }) {
  const top3 = rank <= 3;
  return (
    <div className={`grid grid-cols-12 gap-2 md:gap-3 items-center px-3 md:px-4 py-3 md:py-4 border-b border-[var(--hairline)] ${top3 ? 'bg-black/[0.03]' : ''}`}>
      <div className="col-span-1 min-w-0">
        {top3 ? (
          <span className="inline-flex h-7 w-7 items-center justify-center bg-black text-[#FAF9F6] font-mono text-sm">{pad2(rank)}</span>
        ) : (
          <span className="font-mono text-sm text-[var(--ink)]">{pad2(rank)}</span>
        )}
      </div>
      <div className="col-span-8 md:col-span-7 min-w-0">
        <a href={repo.url} target="_blank" rel="noreferrer" title={repo.fullName} className="font-semibold text-[var(--ink)] truncate block">
          {repo.fullName}
        </a>
        <p title={repo.description} className="text-sm text-[var(--ink)]/60 truncate">{repo.description || 'No description'}</p>
      </div>
      <div className="hidden md:block md:col-span-1 min-w-0">
        <span className="text-xs px-2 py-0.5 border border-[var(--hairline)] text-[var(--ink)]">
          {repo.category}
        </span>
      </div>
      <div className="col-span-3 text-right font-mono text-sm md:text-base text-[var(--ink)] [font-variant-numeric:tabular-nums]">{repo.stars.toLocaleString()}</div>
    </div>
  );
}

export default function App() {
  const [category, setCategory] = useState('All');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ repos: [], total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [fetching, setFetching] = useState(false);
  const [fetchMsg, setFetchMsg] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [query, setQuery] = useState('');
  const [searchMode, setSearchMode] = useState(false);
  const [searchData, setSearchData] = useState(null);
  const [searching, setSearching] = useState(false);
  const abortRef = useRef(null);
  const tickRef = useRef(null);
  const debounceRef = useRef(null);

  const load = () => {
    // New request supersedes any in-flight one; in-flight is aborted by ref.
    const mine = new AbortController();
    const prev = abortRef.current;
    abortRef.current = mine;
    if (prev) prev.abort();
    setLoading(true);
    setError(null);
    fetch(`/api/trending?category=${encodeURIComponent(category)}&limit=100&page=${page}&pageSize=20`, { signal: mine.signal })
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d) => setData(d))
      .catch((e) => { if (e.name !== 'AbortError') setError(e.message); })
      .finally(() => { if (abortRef.current === mine) setLoading(false); });
  };

  // load() already aborts any in-flight request via abortRef; cleanup covers unmount.
  useEffect(() => {
    load();
    return () => abortRef.current?.abort();
  }, [category, page]);

  // Cleanup the cooldown + debounce timers on unmount.
  useEffect(() => () => { clearInterval(tickRef.current); clearTimeout(debounceRef.current); }, []);

  const startCooldown = () => {
    clearInterval(tickRef.current);
    setCooldown(60);
    tickRef.current = setInterval(() => {
      setCooldown((c) => {
        if (c <= 1) { clearInterval(tickRef.current); return 0; }
        return c - 1;
      });
    }, 1000);
  };

  // Debounced by the input's onChange (500ms); visits /api/search once per pause.
  const runSearch = (v) => {
    const t = v.trim();
    if (!t) { setSearchMode(false); setSearchData(null); return; }
    setSearching(true);
    fetch('/api/search?q=' + encodeURIComponent(t))
      .then(async (r) => {
        if (!r.ok) {
          let msg = `HTTP ${r.status}`;
          try { const j = await r.json(); if (j.error) msg = j.error; } catch { /* html/plain body → keep HTTP status */ }
          throw new Error(msg);
        }
        return r.json();
      })
      .then((d) => { setSearchData(d); setSearchMode(true); })
      .catch((e) => { setSearchData(null); setFetchMsg(`Search: ${e.message}`); })
      .finally(() => setSearching(false));
  };

  // Back to leaderboard keeps the query text in the input.
  const clearSearch = () => { setSearchMode(false); setSearchData(null); };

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
      startCooldown();
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      <main className="max-w-6xl mx-auto px-4 md:px-6 py-6 md:py-10">
        <span className="text-xs uppercase tracking-widest text-[var(--ink)]/60">01 — Total stars</span>
        <h1 className="mt-3 text-2xl md:text-4xl font-bold tracking-tight leading-[1.1] [text-wrap:balance]">
          The fastest-growing GitHub repos, ranked by{' '}
          <span className="bg-[var(--lime)] px-2">stars</span>
        </h1>

        {/* filters */}
        <div className="mt-6 md:mt-10 flex flex-wrap items-center gap-2 md:gap-4">
          {CATEGORIES.map((c, i) => (
            <button
              key={c}
              onClick={() => { setCategory(c); setPage(1); clearSearch(); }}
              aria-pressed={category === c}
              className={`px-2 md:px-3 py-1 text-[11px] md:text-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black ${
                category === c
                  ? 'bg-black text-[#FAF9F6]'
                  : 'border border-[var(--hairline)] text-[var(--ink)] hover:bg-black/[0.03]'
              }`}
            >
              {String(i + 1).padStart(2, '0')} {c}
            </button>
          ))}
          <div className="hidden md:block flex-1" />
          <input
            value={query}
            placeholder="Search a repo…"
            onChange={(e) => {
              const v = e.target.value;
              setQuery(v);
              clearTimeout(debounceRef.current);
              debounceRef.current = setTimeout(() => runSearch(v), 500);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { clearTimeout(debounceRef.current); setQuery(''); runSearch(''); }
            }}
            className="px-3 py-1.5 text-sm border border-[var(--hairline)] bg-transparent min-w-0 flex-1 md:flex-none md:w-56"
            aria-label="Search repositories"
          />
          <button
            onClick={fetchRepos}
            disabled={fetching || cooldown > 0}
            className="shrink-0 px-4 py-2 bg-[var(--lime)] text-[var(--ink)] text-sm font-semibold hover:opacity-90 disabled:opacity-50 transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
          >
            {fetching ? 'Fetching…' : cooldown > 0 ? `Wait ${cooldown}s` : 'Fetch Repos'}
          </button>
        </div>
        {fetchMsg && (
          <div role="status" aria-live="polite" className="mt-3 text-xs text-[var(--ink)]/60">{fetchMsg}</div>
        )}

        {/* table */}
        <div className="mt-6 md:mt-8 grid grid-cols-12 gap-2 md:gap-3 px-3 md:px-4 py-2 border-b border-[var(--hairline)] text-[10px] uppercase tracking-widest text-[var(--ink)]/60">
          <div className="col-span-1">#</div>
          <div className="col-span-8 md:col-span-7">Repository</div>
          <div className="hidden md:block md:col-span-1">Category</div>
          <div className="col-span-3 text-right">Stars</div>
        </div>

        {(loading || searching) && <div className="py-12 text-center text-sm text-[var(--ink)]/50">Loading…</div>}
        {error && <div className="py-12 text-center text-sm text-red-700">{error}</div>}
        {searchMode && searchData ? (
          <>
            <button
              onClick={clearSearch}
              className="mt-4 mb-2 text-xs underline text-[var(--ink)]/70 hover:text-[var(--ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
            >
              ← Back to leaderboard
            </button>
            {searchData.repos.length === 0 && (
              <div className="py-12 text-center text-sm text-[var(--ink)]/50">No repos match “{query.trim()}”.</div>
            )}
            {searchData.repos.map((repo, i) => (
              <RepoRow key={repo.id} repo={repo} rank={i + 1} />
            ))}
          </>
        ) : (
          <>
            {!loading && !error && data.repos.length === 0 && (
              <div className="py-12 text-center text-sm text-[var(--ink)]/50">No data yet. Fetch repositories.</div>
            )}
            {!loading && !error && data.repos.map((repo, i) => (
              <RepoRow key={repo.id} repo={repo} rank={(page - 1) * 20 + i + 1} />
            ))}
          </>
        )}

        {!searchMode && data.totalPages > 1 && (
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
        <div className="max-w-6xl mx-auto px-4 md:px-6 py-4 text-xs uppercase tracking-widest text-[var(--ink)]/50">
          03 — GitHub Trending data
        </div>
      </footer>
    </div>
  );
}
