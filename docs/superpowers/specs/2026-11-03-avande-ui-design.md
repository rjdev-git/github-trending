# Avande-style UI update — GitHub Momentum

Date: 2026-11-03 · Status: awaiting approval · Size: small change (one page)

## Intent & why

The user wants the leaderboard at rjdev.fun to adopt the look and feel of the
Webflow "Avande" template: warm off-white canvas, near-black contrast, electric
lime highlights, oversized headlines with lime-highlighted keywords, numbered
section labels, hairline grid dividers, dark statistics panels with large
callouts, monospace data details. Brutalist, technical, data-first.

## Goals

- Landing first impression: giant headline + dark stats panel (AoV-style "data panel").
- Avande visual tokens applied consistently: off-white bg, near-black ink,
  electric lime accents, hairline borders (no filled cards), numbered labels.
- Keep every existing function working: window tabs, category filters,
  pagination, Fetch Repos, PWA install/offline.

## Non-goals

- No new pages (about/solutions/pricing clones from the template).
- No new dependencies beyond a Google Fonts <link> (Space Grotesk + JetBrains Mono).
- No backend changes.

## Anti-goals (failure even if it works)

- Losing contrast/accessibility (lime on white must stay AA with dark ink).
- Renaissance/amber theme remnants.
- Over animation — GSAP is out; CSS transitions only.

## Approach chosen

**B: Restyle + restructure** (A was tokens-only and stayed table-like; C
multi-page clone was rejected as padding for a single-tool site).

## The parts (builder-facing)

1. `frontend/src/index.css` — design tokens: `--bg` warm off-white (#FAF9F6-ish),
   `--ink` near-black (#0A0A0A), `--lime` electric lime (#D6FF3F-ish), hairline
   `rgba(10,10,10,0.12)`; font stacks; zero amber/parchment remnants.
2. `frontend/src/App.jsx` — restructure:
   - Header: minimal, numbered label ("01 — Rank by momentum"), name, Fetch button.
   - Hero: oversized headline, e.g. "The fastest-growing GitHub repos this week."
     with lime-highlighted keyword span.
   - Dark stats panel: black panel, huge off-white/lime numbers — repos tracked,
     total stars gained in active window, top mover (+name), avg momentum.
     Computed client-side from the trending response.
   - Window tabs styled as Avande-style pills, category chips with leading numbers
     (01 All … 06 Others).
   - Rows: hairline-divided grid rows, no boxes; rank column shows numbered
     label style; momentum column lime when positive, near-black when zero;
     top 3 rows get a repeated-lime or inverted treatment; "new" tag becomes a
     lime chip.
   - Pagination: hairline-number style ("Previous / 02 / Next").
3. `frontend/index.html` — Google Fonts link (Space Grotesk 500/700, JetBrains Mono 400/600),
   theme-color #FAF9F6, bg matches.
4. `frontend/public/manifest.webmanifest` — theme_color/background_color to off-white.
5. `frontend/public/icon.svg` — lime bg version (Avande icon feel), plus dark-on-lime glyphs.
6. `frontend/public/sw.js` — bump `CACHE` name (gt-cache-v2) so clients re-cache.
7. Verification: `npm run build`; serve dist; check root HTML references fonts;
   run web-design-guidelines check on the whole frontend; then code-reviewer agent
   on the diff; deploy = rebuild dist + re-upload (same Jagoan flow as before).

## Constraints

- React 19 + Tailwind 4, single App.jsx — keep stack as-is.
- PWA/manifest/sw behavior must keep working (registration stays prod-only).
- The API payload stays unchanged.

## Left to the builder

- Exact hex values can drift slightly from Avande (no official export); the
  builder picks closest tokens matching the description.
- Copy of headline text (keep it short; user wording welcome).
