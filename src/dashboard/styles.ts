/** The dashboard's styles. No font or file is loaded from outside. */
export const styles = `
:root {
  color-scheme: light dark;
  --page: #f9f9f9;
  --surface: #ffffff;
  --subtle: #f3f3f3;
  --slot: #e9e9e9;
  --line: #e2e2e2;
  --ink: #191919;
  --ink-soft: #444444;
  --muted: #666666;
  --all: #257de0;
  --slow: #f47230;
  --danger: #dc3c3d;
  --danger-ink: #b42a2b;
  --good: #008a17;
  --focus: #257de0;
}
@media (prefers-color-scheme: dark) {
  :root {
    --page: #0b0b0b;
    --surface: #191919;
    --subtle: #222222;
    --slot: #2c2c2c;
    --line: #303030;
    --ink: #efefef;
    --ink-soft: #c8c8c8;
    --muted: #9c9c9c;
    --all: #338ced;
    --slow: #e76624;
    --danger: #eb6263;
    --danger-ink: #f08a8b;
    --good: #53c556;
    --focus: #6aabf1;
  }
}
* { box-sizing: border-box; }
html { overflow-x: clip; }
body {
  margin: 0;
  overflow-x: clip;
  background: var(--page);
  color: var(--ink);
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  -webkit-text-size-adjust: 100%;
}
main { max-width: 1280px; margin: 0 auto; padding: 20px 16px 40px; display: flex; flex-direction: column; gap: 16px; }
h1, h2, p, ol { margin: 0; }
ol { padding: 0; list-style: none; }
code, pre { font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.loading { padding: 64px 0; text-align: center; color: var(--muted); }
.notice { padding: 10px 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); }
.notice.is-danger { border-color: var(--danger); color: var(--danger-ink); }
.top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; }
.top h1 { font-size: 18px; font-weight: 650; }
.controls { display: flex; flex-wrap: wrap; gap: 8px; }
.tabs { display: inline-flex; padding: 3px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); }
.tabs button {
  padding: 5px 10px; border: 0; border-radius: 7px; background: none; color: var(--ink-soft);
  font: inherit; cursor: pointer;
}
.tabs button:hover { color: var(--ink); }
.tabs button[aria-pressed="true"] { background: var(--subtle); color: var(--ink); font-weight: 600; }
.hint { color: var(--muted); font-size: 13px; }
.grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.card {
  container-type: inline-size; min-width: 0; display: flex; flex-direction: column; gap: 14px;
  padding: 16px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface);
}
.card header { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; }
.card h2 { font-size: 15px; font-weight: 650; }
.card h2 small { margin-inline-start: 8px; color: var(--muted); font-size: 12px; font-weight: 400; }
.card .aside { color: var(--ink-soft); font-size: 13px; font-variant-numeric: tabular-nums; }
.empty { min-height: 120px; flex: 1; display: grid; place-content: center; gap: 4px; text-align: center; color: var(--muted); }
.empty.is-good::before { content: "✓"; color: var(--good); font-size: 20px; }
.rows { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
.row { display: flex; align-items: center; gap: 12px; padding: 8px 12px; border-radius: 8px; background: var(--subtle); }
.row .name { min-width: 0; flex: 1; }
.row .name > p { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row .name > p:first-child { font-weight: 550; }
.row .name > p + p { color: var(--muted); font-size: 12px; }
.badge {
  display: inline-block; margin-inline-end: 8px; padding: 0 6px; border: 1px solid var(--line); border-radius: 5px;
  background: var(--surface); color: var(--ink-soft); font-size: 11px; font-weight: 600; vertical-align: 1px;
}
.amount { flex: none; text-align: end; white-space: nowrap; }
.amount b { display: block; font-weight: 650; font-variant-numeric: tabular-nums; }
.amount span { display: block; color: var(--muted); font-size: 12px; }
.amount.is-alert b { color: var(--danger-ink); }
.amount.is-alert b::before { content: "▲ "; font-size: 10px; }
.bars { display: flex; height: 28px; width: 120px; flex: none; }
.bars > span { flex: 1; min-width: 0; display: flex; align-items: flex-end; justify-content: center; }
.bars > span > i { width: 75%; height: 100%; display: flex; align-items: flex-end; overflow: hidden; border-radius: 1px; background: var(--slot); }
.bars > span > i > b { width: 100%; min-height: 2px; border-radius: 1px; background: var(--all); }
.bars.is-slow b { background: var(--slow); }
.bars b.is-alert { background: var(--danger); }
.bars > span.is-active > i { outline: 1px solid var(--ink); }
@container (max-width: 520px) { .row .bars, .axis span:nth-child(even) { display: none; } }
details.row { display: block; padding: 0; }
details.row > summary { display: flex; align-items: center; gap: 12px; padding: 8px 12px; border-radius: 8px; cursor: pointer; list-style: none; }
details.row > summary::-webkit-details-marker { display: none; }
details.row > pre { margin: 0; padding: 4px 12px 12px; overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ink-soft); }
.figures { display: flex; gap: 40px; }
.figures p:first-child { display: flex; align-items: center; gap: 8px; color: var(--ink-soft); }
.figures p:first-child::before { content: ""; width: 10px; height: 10px; border-radius: 2px; background: var(--all); }
.figures .is-slow p:first-child::before { background: var(--slow); }
.figures strong { display: block; font-size: 24px; font-weight: 650; font-variant-numeric: tabular-nums; }
.figures small { display: block; height: 16px; color: var(--muted); font-size: 12px; }
.strip { flex: 1; display: flex; flex-direction: column; gap: 6px; border-radius: 6px; touch-action: pan-y; }
.strip .bars { width: auto; height: auto; }
.strip .bars:first-child { flex: 2 1 112px; }
.strip .bars:nth-child(2) { flex: 1 1 64px; }
.axis { position: relative; height: 18px; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.axis span { position: absolute; top: 0; padding-inline-start: 6px; border-inline-start: 1px solid var(--line); white-space: nowrap; }
.user { position: relative; overflow: hidden; }
.user::before { content: ""; position: absolute; inset: 0 auto 0 0; width: var(--share); background: var(--slot); }
.user > * { position: relative; }
.user .amount b { font-size: 16px; }
.note { max-width: 70ch; color: var(--muted); font-size: 12px; }
@media (min-width: 1024px) {
  .grid { grid-template-columns: repeat(12, minmax(0, 1fr)); }
  .grid > .card { grid-column: span 6; }
  .grid > .card.is-wide { grid-column: span 8; }
  .grid > .card.is-narrow { grid-column: span 4; }
  .grid > .card.is-full { grid-column: span 12; }
  .card.is-full .rows { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (prefers-reduced-motion: no-preference) {
  #app[aria-busy="true"] .grid { opacity: 0.6; transition: opacity 150ms; }
}
`;
