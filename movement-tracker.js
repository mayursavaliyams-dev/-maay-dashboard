'use strict';
/**
 * movement-tracker.js — measures HOW LATE an alert is, from the news to the alert.  (Claude, 2026-11-15)
 *
 * Every 5 minutes it reads the EMA scanner feed (/api/ema-scanner) and, for each new card, logs four times:
 *   T1  news / filing published   — NSE filing `sortTime` (IST) or the media item's `publishedAt`
 *   T2  our system first saw it    — the filing's `seenAt` / the media item's `capturedAt`
 *   T3  WATCH / alert created      — the scanner card's `emittedAt` (fallback `calcEndAt`)
 *   T4  alert delivered            — the first alerts-inbox entry (data/alerts-inbox.json) that names the symbol
 *                                    after T3. NOTE: Telegram push was removed by the owner (2026-09-14) and there
 *                                    is no phone-push channel in this repo, so T4 is the time the alert reached
 *                                    the in-app alerts inbox — NOT a phone receipt. Phone delivery cannot be measured here.
 * A card with no news for its symbol in the lookback window keeps T1/T2 = null and newsMatch = 'none' (most crosses
 * are price-only; that is a finding, not an error).
 *
 * It also measures the option-chain polling rate from the shared Dhan call counter (data/api-calls/<IST day>.json,
 * byEndpoint 'lane:chain', plus 'lane:quote' and 'lane:data'): calls per minute between two samples.
 *
 * Output: data/movement-tracker.json   API: GET /api/movement-tracker   (POST /api/movement-tracker/tick runs one poll now)
 * READ ONLY: no Dhan call, no order, no setting changed. Runs inside server.js (mount) or alone:
 *   node movement-tracker.js --once        one poll, print summary
 *   node movement-tracker.js               poll every 5 minutes
 */
const fs = require('fs');
const path = require('path');

const IST_MS = 5.5 * 3600e3;
const dayOf = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const istParse = (s) => { if (!s) return null; const t = Date.parse(String(s).trim().replace(' ', 'T') + '+05:30'); return Number.isFinite(t) ? t : null; };
const ms = (v) => { if (v == null) return null; if (typeof v === 'number') return v; const t = Date.parse(v); return Number.isFinite(t) ? t : null; };
const iso = (t) => (t == null ? null : new Date(t).toISOString());
const secs = (a, b) => (a == null || b == null ? null : Math.round((b - a) / 1000));
function readJsonl(f) {
  try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); }
  catch (_) { return []; }
}
function readJson(f, fb) { try { return require('./safe-write').readJsonSync(f); } catch (_) { return fb; } }
function pct(arr, p) { const a = arr.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); if (!a.length) return null; return a[Math.min(a.length - 1, Math.floor(p * (a.length - 1) + 0.5))]; }
function stat(arr) { const a = arr.filter((x) => Number.isFinite(x)); return { n: a.length, medianSec: pct(a, 0.5), p90Sec: pct(a, 0.9), worstSec: a.length ? Math.max(...a) : null }; }

function create(deps = {}) {
  const root = deps.root || __dirname;
  const dataDir = deps.dataDir || path.join(root, 'data');
  const outFile = deps.outFile || path.join(dataDir, 'movement-tracker.json');
  const now = deps.now || Date.now;
  const lookbackMs = (deps.lookbackHours || 6) * 3600e3;    // news must be seen at most this long before T3
  const t4WindowMs = (deps.t4WindowMin || 30) * 60e3;       // an inbox entry later than this is not this alert's delivery
  const t4RetryMs = 2 * 3600e3;                              // keep looking for T4 this long after T3
  const fetchJson = deps.fetchJson || (async (p) => { const r = await fetch(`http://127.0.0.1:${deps.port || process.env.PORT || 3000}${p}`, { headers: { 'cache-control': 'no-store' } }); return r.json(); });
  const write = deps.writeJson || ((f, v) => { try { require('./safe-write').writeJsonSync(f, v); } catch (_) { const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(v, null, 2)); fs.renameSync(tmp, f); } });

  const st = readJson(outFile, null) || {};
  st.alerts = Array.isArray(st.alerts) ? st.alerts : [];
  st.chainSamples = Array.isArray(st.chainSamples) ? st.chainSamples : [];
  st.polls = st.polls || { ok: 0, failed: 0, lastAt: null, lastError: null };
  const known = new Set(st.alerts.map((a) => a.id));

  /* ── news for one symbol, latest item seen at or before T3 and inside the lookback ── */
  const newsCache = new Map();
  function newsOf(day) {
    if (newsCache.has(day)) return newsCache.get(day);
    const filings = readJsonl(path.join(dataDir, 'nse-filings', `${day}.jsonl`)).map((r) => ({
      kind: 'NSE filing', symbols: [String(r.symbol || '').toUpperCase()], t1: istParse(r.sortTime), t2: ms(r.seenAt),
      title: `${r.subject || ''} — ${String(r.detail || '').slice(0, 160)}`, link: r.file || null }));
    const media = readJsonl(path.join(dataDir, 'news', `news-${day}.jsonl`)).filter((r) => !r.duplicateOf).map((r) => ({
      kind: `news (${r.sourceName || r.source || '?'})`, symbols: (r.stocks || []).map((s) => String(s).toUpperCase()), t1: ms(r.publishedAt), t2: ms(r.capturedAt),
      title: String(r.title || '').slice(0, 200), link: r.url || null }));
    const all = filings.concat(media).filter((x) => x.t2 != null);
    newsCache.set(day, all);
    return all;
  }
  function matchNews(symbol, t3) {
    const days = [dayOf(t3), dayOf(t3 - 86400e3)];
    let best = null;
    for (const d of days) for (const x of newsOf(d)) {
      if (!x.symbols.includes(symbol)) continue;
      if (x.t2 > t3 || t3 - x.t2 > lookbackMs) continue;
      if (!best || x.t2 > best.t2 || (x.t2 === best.t2 && (x.t1 || 0) < (best.t1 || 0))) best = x;
    }
    return best;
  }

  /* ── T4: first inbox entry naming the symbol, at or after T3 ── */
  function findT4(symbol, t3, inbox) {
    const re = new RegExp(`(^|[^A-Z0-9])${symbol.replace(/[^A-Z0-9&-]/g, '')}([^A-Z0-9]|$)`);
    let best = null;
    for (const e of inbox) {
      const t = ms(e.at); if (t == null || t < t3 || t - t3 > t4WindowMs) continue;
      if (!re.test(String(e.title || '').toUpperCase() + ' ' + String(e.body || '').toUpperCase().slice(0, 400))) continue;
      if (!best || t < best.t) best = { t, title: String(e.title || '').slice(0, 160), kind: e.kind || null };
    }
    return best;
  }

  /* ── option-chain polling rate from the shared counter file ── */
  function sampleRates(t) {
    const day = dayOf(t);
    const c = readJson(path.join(dataDir, 'api-calls', `${day}.json`), null);
    if (!c || !c.byEndpoint) return null;
    const cur = { at: iso(t), day, chain: c.byEndpoint['lane:chain'] || 0, quote: c.byEndpoint['lane:quote'] || 0, data: c.byEndpoint['lane:data'] || 0, total: c.total || 0, counterUpdatedAt: c.updatedAt || null };
    const prev = st.chainSamples[st.chainSamples.length - 1];
    if (prev && prev.day === day) {
      const mins = (t - Date.parse(prev.at)) / 60e3;
      if (mins > 0) {
        cur.chainPerMin = +((cur.chain - prev.chain) / mins).toFixed(2);
        cur.quotePerMin = +((cur.quote - prev.quote) / mins).toFixed(2);
        cur.dataPerMin = +((cur.data - prev.data) / mins).toFixed(2);
        cur.windowMin = +mins.toFixed(1);
        /* Dhan allows 1 option-chain call per 3 s = 20/min (dhan-chain.js). One full pass over N underlyings takes N / rate minutes. */
        cur.secondsPerChainCall = cur.chainPerMin > 0 ? +(60 / cur.chainPerMin).toFixed(1) : null;
      }
    }
    st.chainSamples.push(cur);
    if (st.chainSamples.length > 288 * 3) st.chainSamples.splice(0, st.chainSamples.length - 288 * 3);   // ~3 days of 5-min samples
    return cur;
  }

  function summary() {
    const done = st.alerts;
    const withNews = done.filter((a) => a.T1 != null);
    const goodT1 = withNews.filter((a) => !a.t1Suspect);
    const last = st.chainSamples.filter((s) => s.chainPerMin != null).slice(-12);   // last hour
    return {
      alerts: done.length, withNews: withNews.length, t1Suspect: withNews.length - goodT1.length, withoutNews: done.length - withNews.length,
      withT4: done.filter((a) => a.T4 != null).length,
      gaps: {
        'T1→T2 (published → we saw it)': stat(goodT1.map((a) => a.gapSec.t1t2)),
        'T2→T3 (we saw it → alert created)': stat(withNews.map((a) => a.gapSec.t2t3)),
        'T3→T4 (alert created → inbox)': stat(done.map((a) => a.gapSec.t3t4)),
        'T1→T4 (published → inbox)': stat(goodT1.map((a) => a.gapSec.t1t4)),
      },
      optionChain: {
        lastSample: st.chainSamples[st.chainSamples.length - 1] || null,
        lastHourChainPerMin: last.length ? +(last.reduce((s, x) => s + x.chainPerMin, 0) / last.length).toFixed(2) : null,
        dhanLimitPerMin: 20,
        note: 'Calls per minute counted by the shared Dhan counter (lane:chain). Dhan allows one option-chain call per 3 s.',
      },
    };
  }

  async function tick() {
    const t = now();
    let feed = null;
    try { feed = await fetchJson('/api/ema-scanner?limit=500'); st.polls.ok++; st.polls.lastError = null; }
    catch (e) { st.polls.failed++; st.polls.lastError = String(e && e.message || e).slice(0, 200); }
    st.polls.lastAt = iso(t);
    newsCache.clear();
    const inbox = readJson(path.join(dataDir, 'alerts-inbox.json'), []);
    const cards = feed && feed.ok !== false ? [].concat(feed.cards || [], (feed.lastSession && feed.lastSession.cards) || []) : [];
    let added = 0;
    for (const c of cards) {
      const id = c.id || `${c.symbol}|${c.tf}|${c.barT}|${c.cross || ''}`;
      if (!c.symbol || known.has(id)) continue;
      const t3 = ms(c.emittedAt) ?? ms(c.calcEndAt) ?? ms(c.barEnd);
      if (t3 == null) continue;
      const sym = String(c.symbol).toUpperCase();
      const n = matchNews(sym, t3);
      const rec = {
        id, symbol: sym, tf: c.tf ?? null, cross: c.cross ?? null, state: c.state ?? (c.verdict && c.verdict.status) ?? null,
        late: !!c.late, catchUp: !!c.catchUp, barEnd: iso(ms(c.barEnd)),
        T1: n ? iso(n.t1) : null, T2: n ? iso(n.t2) : null, T3: iso(t3), T4: null,
        news: n ? { kind: n.kind, title: n.title, link: n.link } : null, newsMatch: n ? 'matched' : 'none',
        t4Source: null, loggedAt: iso(t),
      };
      st.alerts.push(rec); known.add(id); added++;
    }
    /* fill / refresh T4 and the gaps */
    for (const a of st.alerts) {
      const t3 = ms(a.T3);
      if (a.T4 == null && t - t3 <= t4RetryMs) {
        const d = findT4(a.symbol, t3, inbox);
        if (d) { a.T4 = iso(d.t); a.t4Source = `alerts inbox: ${d.title}`; }
      }
      if (a.T4 == null && t - t3 > t4RetryMs) a.t4Source = a.t4Source || 'no inbox entry within 30 min (phone push not available in this repo)';
      const [t1, t2, t4] = [ms(a.T1), ms(a.T2), ms(a.T4)];
      a.gapSec = { t1t2: secs(t1, t2), t2t3: secs(t2, t3), t3t4: secs(t3, t4), t1t4: secs(t1, t4) };
      /* a source time after we saw it, or more than a day before, is a bad source stamp (old filing re-listed,
         wrong time zone) — kept in the row, left out of the T1 statistics */
      a.t1Suspect = a.gapSec.t1t2 != null && (a.gapSec.t1t2 < 0 || a.gapSec.t1t2 > 86400) || undefined;
    }
    if (st.alerts.length > 5000) st.alerts.splice(0, st.alerts.length - 5000);
    const rate = sampleRates(t);
    const out = {
      v: 1, savedAt: iso(t), note: 'READ ONLY measurement. T4 = in-app alerts inbox time, not a phone receipt (no phone push channel exists).',
      polls: st.polls, scannerReachable: !!feed, scannerCardsSeen: cards.length, newThisPoll: added,
      summary: summary(), chainSamples: st.chainSamples, alerts: st.alerts,
    };
    write(outFile, out);
    return { added, rate, out };
  }

  let timer = null;
  function start(intervalMs = 5 * 60e3, firstDelayMs = 20e3) {
    if (timer) return;
    setTimeout(() => tick().catch(() => {}), firstDelayMs).unref?.();
    timer = setInterval(() => tick().catch(() => {}), intervalMs);
    timer.unref?.();
  }
  function view(limit = 100) {
    const f = readJson(outFile, null);
    if (!f) return { ok: true, empty: true, note: 'no poll has run yet' };
    return { ok: true, savedAt: f.savedAt, note: f.note, polls: f.polls, scannerReachable: f.scannerReachable, summary: f.summary,
      chainRecent: (f.chainSamples || []).slice(-12), alerts: (f.alerts || []).slice(-limit).reverse() };
  }
  return { tick, start, view, summary, _st: st };
}

function mount(app, deps = {}) {
  const T = create(deps);
  T.start(deps.intervalMs || 5 * 60e3);
  app.get('/api/movement-tracker', (req, res) => {
    try { res.json(T.view(Math.min(1000, Number(req.query.limit) || 100))); }
    catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });
  app.post('/api/movement-tracker/tick', async (_req, res) => {
    try { const r = await T.tick(); res.json({ ok: true, added: r.added, rate: r.rate, summary: r.out.summary }); }
    catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });
  return T;
}

module.exports = { create, mount, _util: { istParse, dayOf, stat } };

if (require.main === module) {
  const T = create({});
  const once = process.argv.includes('--once');
  const run = () => T.tick().then((r) => {
    const s = r.out.summary;
    console.log(`[movement-tracker] ${r.out.savedAt} scanner ${r.out.scannerReachable ? 'OK' : 'UNREACHABLE (' + r.out.polls.lastError + ')'} · cards ${r.out.scannerCardsSeen} · new ${r.added} · alerts ${s.alerts} (news ${s.withNews}) · chain/min ${r.rate && r.rate.chainPerMin != null ? r.rate.chainPerMin : 'n/a (first sample)'}`);
  }).catch((e) => console.error('[movement-tracker] error', e.message));
  run();
  if (!once) setInterval(run, 5 * 60e3);
}
