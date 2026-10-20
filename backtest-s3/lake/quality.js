#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/lake/quality.js — DATA LAKE A3 coverage (T252, data-s3/lake/DATA-LAKE.md §5): per dataset × year, how many
 * exchange sessions have data, and every missing session with its reason. Writes BOTH
 *   reports/s3/data-lake-quality-<date>.md  and  reports/s3/data-lake-quality-<date>.json
 * the .json in the docs/261 §1 shape (GET /api/lake/coverage, served by S1 T256). Read-only, 0 network, 0 Dhan calls.
 *
 * Sessions (the "expected" days) = NIFTY daily dates (Dhan, data-s3/daily) ∪ days with an `fo` file — two independent
 * sources; days on which they disagree are listed in the report (special sessions, holes). A dataset is measured only
 * inside its span: from its start to the last day the fetcher has ASKED (a stored file or a recorded absent answer) —
 * days not asked yet are "not fetched yet", never a gap; while T250 runs the answer says stale:true with the reason.
 * A missing number is null, never 0.
 *
 *   node backtest-s3/lake/quality.js [--date YYYY-MM-DD] [--no-l1]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const LAKE = path.join(ROOT, 'data-s3', 'lake');
const TARGET_END = '2026-10-14';                       // T250 range end (fo / poi / ban)
const CM_RAW_TO = '2014-08-31';                        // raw cm / mto end; cash_daily after it = bt-data/bhav-equity
const RAW_KINDS = [
  { id: 'fo', label: 'F&O bhavcopy (raw)', from: '2012-01-01', to: TARGET_END },
  { id: 'cm', label: 'Cash bhavcopy (raw, 2012-01 → 2014-08)', from: '2012-01-01', to: '2014-08-31' },
  { id: 'mto', label: 'Delivery MTO (raw, 2012-01 → 2014-08)', from: '2012-01-01', to: '2014-08-31' },
  { id: 'poi', label: 'Participant-wise OI (raw)', from: '2012-01-01', to: TARGET_END },
  { id: 'ban', label: 'F&O ban list (raw)', from: '2012-01-01', to: TARGET_END },
];
/* L1 tables: coverage = sessions with ≥ 1 row. ban_list has no row on a day with no banned stock → not a coverage
   measure (raw `ban` is); index_daily is Dhan's own calendar (spans its own dates). */
const L1_TABLES = [
  { id: 'cash_daily', label: 'Cash daily (L1)', from: '2012-01-01' },
  { id: 'fut_daily', label: 'Futures daily (L1)', from: '2012-01-01' },
  { id: 'opt_daily', label: 'Options daily, every strike (L1)', from: '2012-01-01' },
  { id: 'participant_oi', label: 'Participant OI (L1)', from: '2012-01-01' },
  { id: 'index_vix', table: 'index_daily', label: 'Index + VIX daily (L1, Dhan)', from: '2012-01-01' },
];
const MON = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const pad = (n) => String(n).padStart(2, '0');

/** File name → ISO date (legacy foDDMONYYYYbhav / UDiFF _YYYYMMDD_F_ / DDMMYYYY.csv|DAT), else null. */
function dateOf(name) {
  let m = /(\d{2})([A-Z]{3})(\d{4})bhav/.exec(name);
  if (m && MON[m[2]]) return `${m[3]}-${pad(MON[m[2]])}-${m[1]}`;
  m = /_(\d{4})(\d{2})(\d{2})_F_/.exec(name);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /(\d{2})(\d{2})(\d{4})\.(csv|DAT)$/i.exec(name);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
}

/** Coverage of one dataset. dates: Set of ISO dates it holds; sessions: sorted ISO dates; span {from, to} (to = last
 *  asked day, null = nothing asked yet); absent: {date: httpStatus}, or a function date → reason (L1 tables).
 *  → {coverage{year}, gaps[]} for the given years. */
function coverage(dates, sessions, span, years, absent = {}) {
  const cov = {}, gaps = [];
  for (const y of years) cov[y] = { days: null, expected: null, pct: null };
  if (!span || !span.to) return { coverage: cov, gaps };
  let run = null;
  const close = () => { if (run) { gaps.push(run); run = null; } };
  for (const d of sessions) {
    if (d < span.from || d > span.to) continue;
    const y = Number(d.slice(0, 4));
    if (!cov[y]) continue;
    const c = cov[y]; c.expected = (c.expected || 0) + 1; c.days = c.days || 0;
    if (dates.has(d)) { c.days++; close(); continue; }
    const why = typeof absent === 'function' ? absent(d) : absentWhy(absent[d]) || 'not asked (no file, no absent answer)';
    if (run && run.why === why) run.to = d; else { close(); run = { from: d, to: d, why }; }
  }
  close();
  for (const y of years) { const c = cov[y]; if (c.expected) c.pct = Math.round((c.days / c.expected) * 1000) / 10; }
  return { coverage: cov, gaps };
}

const absentWhy = (s) => (s == null ? null : s === 404 ? 'archive 404' : `archive HTTP ${s}`);

/** Why an L1 table has no row on a session: named from the raw source it is built from (raw maps kind → readRaw). */
function l1Why(id, d, raws) {
  const kind = { fut_daily: 'fo', opt_daily: 'fo', participant_oi: 'poi', cash_daily: d <= CM_RAW_TO ? 'cm' : null }[id];
  if (id === 'cash_daily' && !kind) return 'no L1 row — no bt-data/bhav-equity file that day';
  if (!kind) return 'no L1 row — not in the source';
  const r = raws[kind];
  if (r && absentWhy(r.absent[d])) return `no L1 row — raw ${kind} ${absentWhy(r.absent[d])}`;
  if (r && r.dates.has(d)) return `no L1 row — raw ${kind} file present, 0 rows read`;
  return `no L1 row — raw ${kind} not asked`;
}

/** The last session on or before `to` (a target end on a weekend/holiday is met by the session before it). */
function lastSessionBy(sessions, to) { let m = null; for (const d of sessions) if (d <= to) m = d; return m; }

/** Sessions = calendar ∪ fo days; also the days only one source has (inside the range both cover). */
function sessionsOf(calendar, foDates, foTo) {
  const all = new Set([...calendar, ...foDates]), calSet = new Set(calendar);
  const calTo = calendar.length ? calendar[calendar.length - 1] : null;
  const both = (d) => d >= '2012-01-01' && (!foTo || d <= foTo) && (!calTo || d <= calTo);
  return {
    sessions: [...all].sort(),
    foOnly: [...foDates].filter((d) => both(d) && !calSet.has(d)).sort(),
    calendarOnly: calendar.filter((d) => both(d) && !foDates.has(d)),
  };
}

function istDay(ms) { return new Date(ms + 19800e3).toISOString().slice(0, 10); }

function readRaw(kind) {
  const dir = path.join(LAKE, 'raw', kind);
  const dates = new Set(); let files = 0, newest = 0;
  if (!fs.existsSync(dir)) return { dates, files, absent: {}, lastUpdate: null };
  for (const y of fs.readdirSync(dir)) {
    const yd = path.join(dir, y);
    if (!/^\d{4}$/.test(y) || !fs.statSync(yd).isDirectory()) continue;
    for (const f of fs.readdirSync(yd)) {
      const d = dateOf(f); if (!d) continue;
      dates.add(d); files++;
      newest = Math.max(newest, fs.statSync(path.join(yd, f)).mtimeMs);
    }
  }
  const ap = path.join(dir, 'absent.json');
  const absent = fs.existsSync(ap) ? JSON.parse(fs.readFileSync(ap, 'utf8')) : {};
  return { dates, files, absent, lastUpdate: newest ? istDay(newest) : null };
}

function lastAsked(raw) {
  let m = null;
  for (const d of raw.dates) if (!m || d > m) m = d;
  for (const d of Object.keys(raw.absent)) if (!m || d > m) m = d;
  return m;
}

function niftyCalendar() {
  const f = path.join(ROOT, 'data-s3', 'daily', 'NIFTY.json.gz');
  if (!fs.existsSync(f)) return [];
  const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
  return [...new Set(j.t.map((t) => istDay(t * 1000)))].sort();
}

function l1Dates() {
  const r = spawnSync('python', [path.join(__dirname, 'l1_dates.py')], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0) return { error: (r.stderr || r.error && r.error.message || 'python failed').trim().split('\n').pop() };
  return { tables: JSON.parse(r.stdout) };
}

/** seam / survivorship / outliers from L2 (l2_checks.py); null + reason when it cannot run */
function l2Checks() {
  const r = spawnSync('python', [path.join(__dirname, 'l2_checks.py')], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0) return { error: (r.stderr || r.error && r.error.message || 'python failed').trim().split('\n').pop() };
  return JSON.parse(r.stdout);
}

function build({ date, withL1 = true } = {}) {
  const asOfDay = date || istDay(Date.now());
  const raws = Object.fromEntries(RAW_KINDS.map((k) => [k.id, readRaw(k.id)]));
  const foTo = lastAsked(raws.fo);
  const cal = sessionsOf(niftyCalendar(), raws.fo.dates, foTo);
  const lastYear = Number((foTo || TARGET_END).slice(0, 4));
  const years = []; for (let y = 2012; y <= Math.max(lastYear, Number(TARGET_END.slice(0, 4))); y++) years.push(y);
  const datasets = [], staleWhy = [];
  for (const k of RAW_KINDS) {
    const r = raws[k.id], asked = lastAsked(r);
    const to = asked ? (asked < k.to ? asked : k.to) : null;
    if (!asked || asked < (lastSessionBy(cal.sessions, k.to) || k.to)) staleWhy.push(`${k.id} asked through ${asked || 'nothing'} of ${k.to}`);
    const c = coverage(r.dates, cal.sessions, to ? { from: k.from, to } : null, years, r.absent);
    for (const y of years) if (Number(y) > Number(k.to.slice(0, 4))) c.coverage[y] = { days: null, expected: null, pct: null };
    datasets.push({ id: k.id, label: k.label, layer: 'raw', lastUpdate: r.lastUpdate, rows: null, files: r.files, askedThrough: asked, coverage: c.coverage, gaps: c.gaps });
  }
  let l1Error = null;
  if (withL1) {
    const l1 = l1Dates();
    if (l1.error) l1Error = l1.error;
    else for (const t of L1_TABLES) {
      const byDate = l1.tables[t.table || t.id];
      if (!byDate) { datasets.push({ id: t.id, label: t.label, layer: 'L1', lastUpdate: null, rows: null, coverage: coverage(new Set(), cal.sessions, null, years).coverage, gaps: [] }); continue; }
      const ds = Object.keys(byDate).sort(), dates = new Set(ds);
      const pq = path.join(LAKE, 'parquet', t.table || t.id);
      let newest = 0; (function walk(p) { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const q = path.join(p, e.name); if (e.isDirectory()) walk(q); else newest = Math.max(newest, fs.statSync(q).mtimeMs); } })(pq);
      /* span = the L1 table's own first..last date (built so far); the build lag shows as stale, not as gaps */
      const span = { from: ds[0] > t.from ? ds[0] : t.from, to: ds[ds.length - 1] };
      const c = coverage(dates, cal.sessions, span, years, (d) => l1Why(t.id, d, raws));
      datasets.push({ id: t.id, label: t.label, layer: 'L1', lastUpdate: newest ? istDay(newest) : null, rows: Object.values(byDate).reduce((a, b) => a + b, 0), builtThrough: span.to, coverage: c.coverage, gaps: c.gaps });
    }
    if (l1Error) staleWhy.push(`L1 not read: ${l1Error}`);
  }
  const checks = withL1 ? l2Checks() : null;
  const t = new Date(Date.now() + 19800e3).toISOString().slice(0, 19) + '+05:30';
  return {
    ok: true, asOf: t, stale: staleWhy.length > 0, staleWhy: staleWhy.length ? 'T250/T251 in progress: ' + staleWhy.join('; ') : null,
    asOfDay, years, sessionsSource: 'NIFTY daily (Dhan) ∪ days with an NSE fo file',
    calendarCheck: { foOnly: cal.foOnly, calendarOnly: cal.calendarOnly },
    datasets, checks,
  };
}

/** md lines for the L2 checks; a missing part says why, never an empty table */
function checksMd(k) {
  const L = ['', '## L2 checks (seam, survivorship, outliers — backtest-s3/lake/l2_checks.py)', ''];
  if (!k) return L.concat('not run (--no-l1)');
  if (k.error) return L.concat(`not run: ${k.error}`);
  const s = k.seam, v = k.survivorship, o = k.outliers;
  L.push(`**Legacy → UDiFF seam** (${s.legacyLast} vs ${s.udiffFirst}): FUTSTK symbols on both days ${s.futstkBoth}, only legacy ${s.futstkOnlyLegacy}, only UDiFF ${s.futstkOnlyUdiff}; rows fut_daily ${s.rows.fut_daily[s.legacyLast]} → ${s.rows.fut_daily[s.udiffFirst]}, opt_daily ${s.rows.opt_daily[s.legacyLast]} → ${s.rows.opt_daily[s.udiffFirst]}; near-future close move median ${s.nearFutCloseMovePct.median} %, max ${s.nearFutCloseMovePct.max} %.`);
  L.push(`Lot: legacy lot is INFERRED (value ÷ contracts × settle), UDiFF lot is STATED — same on ${s.lotSame} of ${s.lotCompared} stocks; differ: ${s.lotDiffer.length ? s.lotDiffer.join(', ') : 'none'}${s.lotCompared - s.lotSame > s.lotDiffer.length ? ' …' : ''}. → an inferred lot is close, not exact: use it for size only, never as a key.`, '');
  L.push(`**Survivorship** (fo_membership to ${v.lastDay}): ${v.symbolsEver} stocks were ever in F&O; ${v.left} LEFT (kept for their F&O dates, never dropped), ${v.stillIn} still in. A renamed symbol (e.g. MCDOWELL-N → UNITDSPR) counts as one left + one new — no rename map yet. Per year: ${Object.entries(v.symbolsPerYear).map(([y, n]) => `${y} ${n}`).join(', ')}.`, '');
  L.push(`**Outliers** (${o.rule}): ${o.flagged} of ${o.stockDays} stock-days (${o.down} down, ${o.up} up); ${o.notComparedGap} jumps not compared (previous close > 5 days back = stock re-entered F&O). Flagged only, never fixed; ${o.explained == null ? 'explained = NULL — ' + o.explainedWhy + '. Down jumps near −33 / −50 / −80 / −90 % match the usual split / bonus factors (0.67 / 0.5 / 0.2 / 0.1) but are NOT verified here' : `explained ${o.explained} of ${o.flagged} (${o.explainedWhy}); unexplained down ${o.unexplainedDown} = real moves or actions the rule could not verify`}; real moves are in the list too. Full list in the .json (checks.outliers.rows).`);
  if (k.corpActions) L.push('', `**corp_actions (L2)** (${k.corpActions.rule}): ${k.corpActions.candidates} candidates → ${Object.entries(k.corpActions.counts).map(([v, n]) => `${v} ${n}`).join(', ')}; VERIFIED factors: ${Object.entries(k.corpActions.factors).map(([f, n]) => `${f} ×${n}`).join(', ')}. kind (split / bonus) is NULL — a factor alone cannot tell them apart.`);
  if (k.adjustmentCheck) { const a = k.adjustmentCheck; L.push('', `**Adjustment check** (cash_adjusted = cash_daily × the VERIFIED factors after each date; ${a.rule}): ${a.actions} verified actions — inside with RAW previous prices ${a.insideRaw}, with ADJUSTED ${a.insideAdjusted}.`); }
  return L;
}

function toMd(j) {
  const L = [];
  L.push(`# DATA LAKE quality — coverage (T252) — ${j.asOfDay}`, '');
  L.push(`Generated ${j.asOf} by backtest-s3/lake/quality.js (read-only, 0 network, 0 Dhan calls). Same numbers as the .json next to this file (docs/261 §1 shape).`, '');
  L.push(`**${j.stale ? 'PARTIAL — ' + j.staleWhy : 'complete'}**`, '');
  L.push(`Sessions = ${j.sessionsSource}. A dataset is measured only from its start to the last day already asked / built; later days are "not fetched yet", not gaps. pct = days ÷ expected × 100; "—" = outside the dataset's measured span.`, '');
  L.push(`| Dataset | Layer | Through | ${j.years.join(' | ')} |`, `|---|---|---|${j.years.map(() => '---:').join('|')}|`);
  for (const d of j.datasets) L.push(`| ${d.id} | ${d.layer} | ${d.askedThrough || d.builtThrough || '—'} | ${j.years.map((y) => { const c = d.coverage[y]; return c && c.pct != null ? `${c.pct} (${c.days}/${c.expected})` : '—'; }).join(' | ')} |`);
  L.push('', '## Calendar check (inside the range both sources cover)', '');
  L.push(`- fo file but no NIFTY daily bar: ${j.calendarCheck.foOnly.length ? j.calendarCheck.foOnly.join(', ') : 'none'}`);
  L.push(`- NIFTY daily bar but no fo file: ${j.calendarCheck.calendarOnly.length ? j.calendarCheck.calendarOnly.join(', ') : 'none'}`);
  L.push('', '## Gaps (sessions without data, oldest first)', '');
  for (const d of j.datasets) {
    if (!d.gaps.length) continue;
    L.push(`- **${d.id}** (${d.gaps.length}): ` + d.gaps.slice(0, 40).map((g) => `${g.from}${g.to !== g.from ? '→' + g.to : ''} ${g.why}`).join('; ') + (d.gaps.length > 40 ? `; … ${d.gaps.length - 40} more in the .json` : ''));
  }
  if (!j.datasets.some((d) => d.gaps.length)) L.push('none');
  L.push(...checksMd(j.checks));
  L.push('', 'Notes:', '');
  L.push('- "not asked" on a weekend session: fetch-archives.js asks cm / mto / poi / ban for a weekend date only when that day\'s fo file already exists (the 6 cm / mto weekend sessions 2012–2014 were asked 2026-10-19).');
  L.push('- An archive 404 can be asked once more with `fetch-archives.js --kinds <k> --from D --to D --reask` (a file then → stored, absent row removed).');
  L.push('- cash_daily has TWO universes: 2012-01 → 2014-08 raw cm = every EQ symbol (~1,400 a day); 2014-09 → = bt-data/bhav-equity, S1\'s parse = F&O stocks only (~140–220 a day). Fine for F&O-stock studies; a count across all listed stocks is not comparable across the seam. Its post-2014 gaps are sessions with no bhav-equity file (weekend special sessions: budget / muhurat / DR drills).');
  L.push('- index_vix is part of the session calendar (NIFTY daily) → 100 % by construction; it says nothing about other symbols in that table.');
  L.push('- Not in this report yet (DATA-LAKE.md §5): the adjustment check and "explained" outliers — both need L2 corp_actions (verified by option re-pricing on opt_daily) and cash_adjusted, not built yet.', '');
  return L.join('\n');
}

if (require.main === module) {
  const a = process.argv.slice(2);
  const opt = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  const j = build({ date: opt('--date'), withL1: !a.includes('--no-l1') });
  const base = path.join(ROOT, 'reports', 's3', `data-lake-quality-${j.asOfDay}`);
  fs.writeFileSync(base + '.json', JSON.stringify(j, null, 1));
  fs.writeFileSync(base + '.md', toMd(j));
  console.log(`wrote ${path.relative(ROOT, base)}.{md,json} stale=${j.stale}`);
  for (const d of j.datasets) console.log(d.id.padEnd(15), d.layer.padEnd(4), String(d.askedThrough || d.builtThrough || '—').padEnd(11), j.years.map((y) => d.coverage[y].pct == null ? '—' : d.coverage[y].pct).join(' '));
}

module.exports = { dateOf, coverage, sessionsOf, toMd, build, l1Why, lastSessionBy, checksMd };
