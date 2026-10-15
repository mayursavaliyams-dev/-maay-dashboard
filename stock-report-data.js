'use strict';
/** Factual, stock-only report inputs. Nothing starts at import/create. Only build()
 * may fetch the three required public NSE archives; news and live quotes are reads.
 * All providers/directories are injectable. No AI, broker API, orders or timers. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { dataPath } = require('./data-paths');

const DAY = 86400e3, IST = 19800e3, MAX_ZIP = 32 * 1024 * 1024, MAX_CSV = 128 * 1024 * 1024;
const flights = new Map();
let fetchLane = Promise.resolve();
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v) => { const n = typeof v === 'number' ? v : typeof v === 'string' && /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(v.trim()) ? Number(v) : NaN; return finite(n) ? n : null; };
const nonneg = (v) => { const n = num(v); return n !== null && n >= 0 ? n : null; };
const pos = (v) => { const n = num(v); return n !== null && n > 0 ? n : null; };
const dayOf = (t) => new Date(t + IST).toISOString().slice(0, 10);
const dateOK = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(Date.parse(s)).toISOString().slice(0, 10) === s;
const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const stamp = (v) => finite(v) ? v : typeof v === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v)) ? Date.parse(v) : null;
const iso = (v) => v === null ? null : new Date(v).toISOString();
const hash = (x) => crypto.createHash('sha256').update(String(x)).digest('hex').slice(0, 24);
const pct = (a, b) => finite(a) && finite(b) && b > 0 ? (a - b) / b * 100 : null;
const safeUrl = (u) => { try { const v = new URL(u); if (!['https:', 'http:'].includes(v.protocol) || v.username || v.password) return null; v.hash = ''; return v.href; } catch (_) { return null; } };
const archiveName = (d) => `BhavCopy_NSE_FO_0_0_0_${d.replace(/-/g, '')}_F_0000.csv.zip`;
const archiveUrl = (d) => `https://nsearchives.nseindia.com/content/fo/${archiveName(d)}`;
const contractKey = (r) => `${r.symbol}|${r.expiry}|${r.instrument}|${r.type || ''}|${r.strike ?? ''}`;
const fail = (code, reason) => Object.assign(new Error(reason), { code });

// Small RFC4180 reader: quoted commas/newlines are not silently misaligned.
function csvRows(text) {
  const out = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
    else if (!quoted && (c === ',' || c === '\n')) { row.push(cell.replace(/\r$/, '')); cell = ''; if (c === '\n') { out.push(row); row = []; } }
    else cell += c;
  }
  if (quoted) throw fail('ARCHIVE_PARSE', 'Unclosed quoted CSV field');
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); out.push(row); }
  return out;
}
function unzip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length > MAX_ZIP) throw fail('ARCHIVE_SIZE', 'Archive exceeds size limit');
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0 || buf.readUInt16LE(end + 10) !== 1) throw fail('ARCHIVE_PARSE', 'Expected a single-file NSE ZIP');
  const cd = buf.readUInt32LE(end + 16);
  if (cd + 46 > buf.length || buf.readUInt32LE(cd) !== 0x02014b50) throw fail('ARCHIVE_PARSE', 'Invalid ZIP directory');
  const method = buf.readUInt16LE(cd + 10), size = buf.readUInt32LE(cd + 20), rawSize = buf.readUInt32LE(cd + 24), offset = buf.readUInt32LE(cd + 42);
  if (rawSize > MAX_CSV || size > MAX_ZIP || offset + 30 > buf.length || buf.readUInt32LE(offset) !== 0x04034b50) throw fail('ARCHIVE_SIZE', 'Invalid or oversized ZIP member');
  const start = offset + 30 + buf.readUInt16LE(offset + 26) + buf.readUInt16LE(offset + 28);
  if (start + size > cd) throw fail('ARCHIVE_PARSE', 'Truncated ZIP member');
  const b = method === 0 ? buf.subarray(start, start + size) : method === 8 ? zlib.inflateRawSync(buf.subarray(start, start + size), { maxOutputLength: MAX_CSV }) : null;
  if (!b || b.length !== rawSize) throw fail('ARCHIVE_PARSE', 'Unsupported or invalid ZIP compression');
  return b.toString('utf8');
}
function parseBhav(text, day) {
  if (!dateOK(day)) throw fail('INVALID_DAY', 'Invalid archive date');
  if (Buffer.byteLength(text) > MAX_CSV) throw fail('ARCHIVE_SIZE', 'CSV exceeds size limit');
  const lines = csvRows(String(text).replace(/^\uFEFF/, '')), header = lines.shift() || [], ix = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
  for (const h of ['TradDt', 'FinInstrmTp', 'TckrSymb', 'XpryDt', 'ClsPric', 'OpnIntrst', 'ChngInOpnIntrst', 'StrkPric', 'OptnTp']) if (!(h in ix)) throw fail('ARCHIVE_SCHEMA', `Missing NSE column ${h}`);
  const by = new Map(), conflicts = new Set(); let duplicateRows = 0, invalidRows = 0;
  for (const c of lines) {
    const get = (k) => ix[k] === undefined ? null : (c[ix[k]] ?? '').trim();
    if (!['STF', 'STO'].includes(get('FinInstrmTp'))) continue;
    if (get('TradDt') !== day) throw fail('ARCHIVE_DATE', 'Archive contains another trade date');
    if (ix.Sgmt !== undefined && get('Sgmt') !== 'FO' || ix.Src !== undefined && get('Src') !== 'NSE') { invalidRows++; continue; }
    const r = { day, symbol: get('TckrSymb'), expiry: get('XpryDt'), instrument: get('FinInstrmTp') === 'STF' ? 'FUTSTK' : 'OPTSTK',
      securityId: get('FinInstrmId') || null, type: get('FinInstrmTp') === 'STO' ? get('OptnTp') : null,
      strike: get('FinInstrmTp') === 'STO' ? pos(get('StrkPric')) : null, price: pos(get('ClsPric')), oi: nonneg(get('OpnIntrst')),
      reportedOiChange: num(get('ChngInOpnIntrst')), reportedPreviousPrice: pos(get('PrvsClsgPric')), lot: pos(get('NewBrdLotQty')),
      oiUnit: 'NSE OpnIntrst as published (underlying units)', priceUnit: 'INR per underlying unit' };
    if (!/^[A-Z0-9][A-Z0-9&._-]{0,31}$/.test(r.symbol || '') || !dateOK(r.expiry) || r.expiry < day || r.instrument === 'OPTSTK' && (!['CE', 'PE'].includes(r.type) || r.strike === null)) { invalidRows++; continue; }
    const k = contractKey(r);
    if (by.has(k)) { if (JSON.stringify(by.get(k)) !== JSON.stringify(r)) conflicts.add(k); else duplicateRows++; }
    else by.set(k, r);
  }
  for (const k of conflicts) by.delete(k);
  return { day, rows: [...by.values()], conflicts: [...conflicts], duplicateRows, invalidRows };
}
function change(r, prev) {
  const reason = !prev ? 'same-contract previous-session baseline missing' : r.lot === null || prev.lot === null ? 'lot metadata missing; corporate-action comparability unknown' : r.lot !== prev.lot ? 'lot changed; raw OI and price are not comparable' : null;
  return { priceChangePct: reason ? null : pct(r.price, prev.price), oiChange: !reason && finite(r.oi) && finite(prev.oi) ? r.oi - prev.oi : null,
    oiChangePct: reason ? null : pct(r.oi, prev.oi), comparisonReason: reason, baselineDay: prev ? prev.day : null };
}
function buildup(price, oi) {
  if (!finite(price) || !finite(oi)) return null;
  if (price === 0 || oi === 0) return 'NO CLEAR BUILD-UP';
  return price > 0 ? oi > 0 ? 'LONG BUILD-UP' : 'SHORT COVERING' : oi > 0 ? 'SHORT BUILD-UP' : 'LONG UNWINDING';
}
function strictSum(rows, key) { return rows.length && rows.every((r) => finite(r[key])) ? rows.reduce((s, r) => s + r[key], 0) : null; }

async function responseBuffer(response) {
  if (!response || !response.ok) throw fail('ARCHIVE_HTTP', `NSE archive HTTP ${response && response.status || 'unavailable'}`);
  const size = num(response.headers && response.headers.get('content-length'));
  if (size !== null && size > MAX_ZIP) throw fail('ARCHIVE_SIZE', 'Archive exceeds size limit');
  if (response.body && response.body[Symbol.asyncIterator]) {
    const chunks = []; let total = 0;
    for await (const c of response.body) { total += c.length; if (total > MAX_ZIP) throw fail('ARCHIVE_SIZE', 'Archive exceeds size limit'); chunks.push(Buffer.from(c)); }
    return Buffer.concat(chunks);
  }
  const b = Buffer.from(await response.arrayBuffer());
  if (b.length > MAX_ZIP) throw fail('ARCHIVE_SIZE', 'Archive exceeds size limit');
  return b;
}

/** Cache-only current-connection observations. Unlike contract-name helpers this
 * reads each FUTSTK lot from its own master row, never from an option proxy. */
function createCachedIntraday(opts = {}) {
  const file = path.resolve(opts.masterFile || dataPath('dhan/api-scrip-master-detailed.csv', 'STOCK_REPORT_MASTER_FILE'));
  const feedFn = opts.feedFn || (() => require('./dhan-tick-feed').peek());
  let cache = null;
  return ({ symbol, expiry, now }) => {
    const out = { futures: [], options: [], missing: [] };
    let st, feed;
    try { st = fs.statSync(file); feed = feedFn(); } catch (_) { out.missing.push('Local master or cached feed unavailable'); return out; }
    if (st.mtimeMs > now || dayOf(st.mtimeMs) !== dayOf(now) || st.size > MAX_CSV) { out.missing.push('Current-day authoritative contract master unavailable'); return out; }
    if (!feed || typeof feed.snapshot !== 'function') { out.missing.push('Independent OI/price freshness unavailable on feed'); return out; }
    if (!cache || cache.mtime !== st.mtimeMs || cache.size !== st.size) {
      const lines = csvRows(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')), h = lines.shift() || [], ix = Object.fromEntries(h.map((v, i) => [v, i]));
      for (const key of ['EXCH_ID', 'SECURITY_ID', 'INSTRUMENT', 'UNDERLYING_SYMBOL', 'SM_EXPIRY_DATE', 'LOT_SIZE', 'STRIKE_PRICE', 'OPTION_TYPE']) if (!(key in ix)) throw fail('MASTER_SCHEMA', `Missing master column ${key}`);
      const rows = [], keys = new Map(), sids = new Map(), conflicts = new Set();
      for (const c of lines) {
        const g = (k) => (c[ix[k]] || '').trim(), instrument = g('INSTRUMENT');
        if (g('EXCH_ID') !== 'NSE' || !['FUTSTK', 'OPTSTK'].includes(instrument)) continue;
        const r = { symbol: g('UNDERLYING_SYMBOL'), expiry: g('SM_EXPIRY_DATE').slice(0, 10), securityId: g('SECURITY_ID'), instrument, segment: 'NSE_FNO', lot: pos(g('LOT_SIZE')),
          type: instrument === 'OPTSTK' ? g('OPTION_TYPE') : null, strike: instrument === 'OPTSTK' ? pos(g('STRIKE_PRICE')) : null };
        if (!dateOK(r.expiry) || !/^\d+$/.test(r.securityId) || !Number.isInteger(r.lot) || instrument === 'OPTSTK' && (!['CE', 'PE'].includes(r.type) || r.strike === null)) continue;
        const key = contractKey(r);
        if (keys.has(key) && keys.get(key) !== JSON.stringify(r)) { conflicts.add(key); }
        if (sids.has(r.securityId) && sids.get(r.securityId) !== key) { conflicts.add(key); conflicts.add(sids.get(r.securityId)); }
        keys.set(key, JSON.stringify(r)); sids.set(r.securityId, key); rows.push(r);
      }
      cache = { mtime: st.mtimeMs, size: st.size, rows: [...new Map(rows.filter((r) => !conflicts.has(contractKey(r))).map((r) => [contractKey(r), r])).values()] };
    }
    for (const r of cache.rows.filter((r) => r.symbol === symbol && r.expiry === expiry)) {
      const q = feed.snapshot(r.segment, r.securityId, now); if (!q) continue;
      out[r.instrument === 'FUTSTK' ? 'futures' : 'options'].push({ ...r, oi: q.oi, oiAt: q.oiAt, price: q.last_price, priceAt: q.priceAt, oiUnit: 'underlying units',
        oiConnectionFresh: q.connectionFresh === true && q.oiCurrent === true, priceConnectionFresh: q.connectionFresh === true && q.priceCurrent === true, source: 'Dhan cached WS; exact current-day master contract' });
    }
    return out;
  };
}

function create(opts = {}) {
  const root = path.resolve(opts.root || __dirname), dataRoot = path.resolve(opts.dataRoot || path.join(root, 'data'));
  const dir = path.resolve(opts.dir || process.env.STOCK_REPORT_DATA_DIR || path.join(dataRoot, 'stock-report-data'));
  const cacheDir = path.join(dir, 'tmp-archives'), rawDir = path.resolve(opts.archiveDir || path.join(root, 'data-s3', 'lake', 'raw', 'fo'));
  const nowFn = opts.now || Date.now, calendar = opts.calendar || require('./market-calendar');
  const fetchFn = opts.fetch === false ? null : opts.fetch || globalThis.fetch;
  const universe = opts.universe || (() => require('./contract-name').foStocks().map((r) => r.symbol));
  const intradayProvider = opts.intradayProvider === false ? null : opts.intradayProvider || createCachedIntraday({ masterFile: path.join(dataRoot, 'dhan', 'api-scrip-master-detailed.csv'), feedFn: opts.feedFn });
  const stats = { builds: 0, fetched: 0, cacheHits: 0, archiveErrors: 0 };

  async function archive(day) {
    const key = `${cacheDir}|${day}`;
    if (flights.has(key)) return flights.get(key);
    const work = (async () => {
      const source = { id: `nse-fo-${day}`, url: archiveUrl(day), title: `NSE F&O bhavcopy ${day}`, source: 'NSE', publishedAt: null, firstSeenAt: null, session: day, kind: 'OFFICIAL_EOD', oiUnit: 'underlying units as published', priceUnit: 'INR per underlying unit' };
      let b = null, location = null;
      for (const f of [path.join(rawDir, day.slice(0, 4), archiveName(day)), path.join(cacheDir, archiveName(day))]) {
        try { const st = fs.statSync(f); if (st.size > MAX_ZIP) throw fail('ARCHIVE_SIZE', 'Local archive exceeds size limit'); b = fs.readFileSync(f); location = f; stats.cacheHits++; break; }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
      let downloadedAt = null;
      if (!b) {
        if (!fetchFn) throw fail('ARCHIVE_UNAVAILABLE', `NSE archive ${day} unavailable locally; fetch disabled`);
        // One public archive request at a time across instances; no retries/crawl.
        const queued = fetchLane.catch(() => {}).then(async () => {
          stats.fetched++;
          return responseBuffer(await fetchFn(archiveUrl(day), { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/zip' }, redirect: 'error', signal: AbortSignal.timeout(20000) }));
        });
        fetchLane = queued.then(() => {}, () => {}); b = await queued; downloadedAt = nowFn();
      }
      const parsed = parseBhav(unzip(b), day);
      if (!location) {
        fs.mkdirSync(cacheDir, { recursive: true });
        const target = path.join(cacheDir, archiveName(day));
        require('./safe-write').writeFileAtomicSync(target, b);
        // Only this module's disposable ZIP cache, never raw archives or ledgers.
        const files = fs.readdirSync(cacheDir).filter((n) => /^BhavCopy_NSE_FO_0_0_0_\d{8}_F_0000\.csv\.zip$/.test(n)).sort();
        for (const n of files.slice(0, Math.max(0, files.length - 8))) fs.unlinkSync(path.join(cacheDir, n));
      }
      return { ...parsed, source: { ...source, retrievedAt: iso(downloadedAt), localCache: !!location, contentHash: crypto.createHash('sha256').update(b).digest('hex') } };
    })();
    flights.set(key, work);
    try { return await work; } catch (e) { stats.archiveErrors++; throw e; } finally { if (flights.get(key) === work) flights.delete(key); }
  }

  function readJson(file, coverage, max = 16 * 1024 * 1024) {
    try { const st = fs.statSync(file); if (st.size > max || coverage.bytes + st.size > 96 * 1024 * 1024) { coverage.skippedFiles++; return null; } coverage.bytes += st.size; return fs.readFileSync(file, 'utf8'); }
    catch (e) { if (e.code !== 'ENOENT') coverage.readErrors++; return null; }
  }
  function localNews(from, to) {
    const rows = [], details = [], coverage = { files: 0, missingFiles: 0, badLines: 0, skippedFiles: 0, readErrors: 0, bytes: 0 };
    for (let day = dayOf(from); day <= dayOf(to); day = plus(day, 1)) {
      for (const folder of ['news-panel', 'stock-news', 'nse-filings', 'news', 'news-panel/details']) {
        const file = path.join(dataRoot, folder, `${day}.jsonl`), text = readJson(file, coverage);
        if (text === null) { coverage.missingFiles++; continue; } coverage.files++;
        for (const line of text.split(/\r?\n/)) {
          if (!line.trim()) continue;
          try { const row = JSON.parse(line); if (!row || typeof row !== 'object') throw new Error('row'); (folder.endsWith('/details') ? details : rows).push({ ...row, _folder: folder }); }
          catch (_) { coverage.badLines++; }
        }
      }
    }
    return { rows, details, coverage };
  }
  function newsOf(pack, symbol, from, to) {
    const details = new Map();
    for (const d of pack.details || []) { const t = stamp(d.at); if (t === null || t > to) continue; const old = details.get(d.id); if (!old || stamp(old.at) <= t) details.set(d.id, d); }
    const groups = new Map(), aliases = new Map(); let futureExcluded = 0, unknownTime = 0;
    for (const r of pack.rows || []) {
      const pub = stamp(r.publishedAt) ?? stamp(r.at) ?? stamp(r.ts) ?? (typeof r.sortTime === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(r.sortTime) ? stamp(r.sortTime.replace(' ', 'T') + '+05:30') : null);
      const seen = stamp(r.firstSeenAt) ?? stamp(r.capturedAt) ?? stamp(r.seenAt) ?? stamp(r.seen);
      const written = stamp(r.writtenAt), orderTime = written ?? seen ?? pub;
      if ([pub, seen, written].some((x) => x !== null && x > to)) { futureExcluded++; continue; }
      if (orderTime === null) { unknownTime++; continue; }
      const url = safeUrl(r.url || r.link || r.file), rawId = String(r.id || url || `${r.symbol || ''}|${r.subject || r.title}|${pub}`);
      const symbols = (Array.isArray(r.symbols) ? r.symbols : Array.isArray(r.stocks) ? r.stocks : r.symbol ? [r.symbol] : []).map((s) => String(s).toUpperCase());
      const kind = r.kind || (r._folder === 'nse-filings' ? 'FILING' : 'MEDIA');
      const source = r.sourceName || r.srcName || r.source || (kind === 'FILING' ? 'NSE corporate announcement' : 'unknown');
      const detail = details.get(r.id);
      const normalized = { rawId, symbolClaims: symbols, id: `news-${hash(url || rawId)}`, url, title: String(r.title || [r.company, r.subject].filter(Boolean).join(' — ') || '').slice(0, 1200),
        summary: String(r.summary || r.text || r.detail || '').slice(0, 4000) || null, source, kind,
        publishedAt: iso(pub), firstSeenAt: iso(seen), recordedAt: iso(written), _time: pub ?? seen ?? written, _order: orderTime,
        detail: detail ? { status: detail.status || 'unknown', text: typeof detail.text === 'string' ? detail.text.slice(0, 12000) : null, at: iso(stamp(detail.at)), note: detail.note || detail.error || null,
          partial: detail.status !== 'ok' || (detail.text || '').length > 12000, originalChars: nonneg(detail.chars), how: detail.how || null } : null,
        duplicateOf: r.duplicateOf || null, correction: r.correction || (r.correctionOf || r.supersedes || r.retracts ? { correctionOf: r.correctionOf || r.supersedes || r.retracts, retracted: !!r.retracts } : null),
        attribution: { symbols, source: 'saved collector attribution; not independently verified', note: r.attributionNote || null, originalSymbols: r.symbolsAsCaptured || null },
        verification: r.verification || null, flags: Array.isArray(r.flags) ? r.flags : [] };
      const key = url || rawId; const list = groups.get(key) || []; list.push(normalized); groups.set(key, list); aliases.set(rawId, key);
    }
    const out = [], sources = [], superseded = new Map(); let duplicates = 0;
    for (const [key, versions] of groups) for (const r of versions) {
      const ref = r.correction && typeof r.correction === 'object' && (r.correction.correctionOf || r.correction.supersedes || r.correction.retracts);
      if (ref && aliases.has(String(ref)) && aliases.get(String(ref)) !== key) superseded.set(aliases.get(String(ref)), { status: 'superseded by saved correction', replacementId: r.id, retracted: !!r.correction.retracted });
    }
    for (const [key, versions] of groups) {
      versions.sort((a, b) => a._order - b._order); const newest = versions[versions.length - 1];
      const relevant = versions.some((r) => r.symbolClaims.includes(symbol));
      if (!relevant || newest._time < from || newest._time > to) continue;
      if (newest.duplicateOf && aliases.has(newest.duplicateOf) && aliases.get(newest.duplicateOf) !== key) { duplicates += versions.length; continue; }
      duplicates += versions.length - 1;
      const changed = versions.some((r) => r.title !== newest.title || r.symbolClaims.join('|') !== newest.symbolClaims.join('|'));
      const correction = superseded.get(key) || newest.correction || (changed ? { status: 'saved versions differ', previousTitles: [...new Set(versions.slice(0, -1).map((r) => r.title))], removedAttribution: !newest.symbolClaims.includes(symbol) } : null);
      const detail = newest.detail || [...versions].reverse().find((r) => r.detail)?.detail || null;
      const firstSeen = versions.map((r) => stamp(r.firstSeenAt)).filter((t) => t !== null), firstSeenAt = firstSeen.length ? iso(Math.min(...firstSeen)) : null;
      const summary = newest.summary || [...versions].reverse().find((r) => r.title === newest.title && r.summary)?.summary || null;
      const sid = `source-${hash(key)}`;
      sources.push({ id: sid, url: newest.url, title: newest.title, source: newest.source, publishedAt: newest.publishedAt, firstSeenAt, kind: newest.kind, verification: newest.verification });
      out.push({ id: newest.id, title: newest.title, summary, details: detail, sourceId: sid, publishedAt: newest.publishedAt, firstSeenAt,
        kind: newest.kind, partial: !detail || detail.partial, correction, duplicateCount: versions.length - 1, duplicateOf: newest.duplicateOf, attribution: newest.attribution, flags: newest.flags });
    }
    out.sort((a, b) => (stamp(b.publishedAt) ?? stamp(b.firstSeenAt) ?? 0) - (stamp(a.publishedAt) ?? stamp(a.firstSeenAt) ?? 0));
    const kept = out.slice(0, 80), ids = new Set(kept.map((x) => x.sourceId));
    return { news: kept, sources: sources.filter((s) => ids.has(s.id)), coverage: { ...(pack.coverage || {}), duplicates, futureExcluded, unknownTime, omittedByLimit: Math.max(0, out.length - kept.length), scope: 'Saved attributed news only; absence is not proof of no news' } };
  }

  function upcomingOf(symbol, now, sources) {
    const cov = { bytes: 0, skippedFiles: 0, readErrors: 0 }; let j;
    try { const text = readJson(opts.upcomingFile || path.join(root, 'bt-data', 'board-meetings.json'), cov); j = text ? JSON.parse(text) : null; } catch (_) { return []; }
    const rows = Array.isArray(j) ? j : j && Array.isArray(j.rows) ? j.rows : [];
    return rows.filter((r) => (r.sym || r.symbol) === symbol && dateOK(r.meetingDate || r.date) && (r.meetingDate || r.date) >= dayOf(now) && (r.meetingDate || r.date) <= plus(dayOf(now), 7) && (stamp(r.announcedAt) === null || stamp(r.announcedAt) <= now)).slice(0, 20).map((r) => {
      const id = `event-${hash(JSON.stringify(r))}`, url = safeUrl(r.url || r.link);
      sources.push({ id, url, source: 'Saved NSE board-meeting calendar', title: String(r.purpose || 'Board meeting'), publishedAt: iso(stamp(r.announcedAt)), firstSeenAt: null, kind: 'SCHEDULED_EVENT' });
      return { date: r.meetingDate || r.date, title: String(r.purpose || 'Board meeting'), sourceId: id, publishedAt: iso(stamp(r.announcedAt)), timingVerified: stamp(r.announcedAt) !== null, note: 'Saved schedule; later changes may be missing' };
    });
  }

  async function build(input = {}) {
    const now = input.now === undefined ? nowFn() : stamp(input.now), symbol = String(input.symbol || '').trim().toUpperCase(), expiry = input.expiry;
    if (!finite(now) || !dateOK(expiry) || !/^[A-Z0-9][A-Z0-9&._-]{0,31}$/.test(symbol)) throw fail('INVALID_INPUT', 'Valid stock symbol, expiry and timestamp required');
    if (input.newsDays !== undefined && input.newsDays !== 7) throw fail('INVALID_INPUT', 'News window must be seven days');
    const list = typeof universe === 'function' ? await universe() : universe, values = Array.isArray(list) ? list : list && Array.isArray(list.symbols) ? list.symbols : [];
    const symbols = values.map((r) => typeof r === 'string' ? r : r.symbol);
    if (['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50', 'SENSEX', 'BANKEX'].includes(symbol) || !symbols.includes(symbol)) throw fail('NOT_FO_STOCK', 'Symbol is not in the current NSE F&O stock universe');
    stats.builds++;
    // Seven IST calendar dates, including today. Stable between manual reports
    // on the same day; the changing upper timestamp is provenance, not news.
    const day = dayOf(now), from = Date.parse(plus(day, -6) + 'T00:00:00+05:30'), missing = [], sources = [], dates = [];
    let d = day;
    for (let i = 0; i < 40 && dates.length < 3; i++) {
      d = plus(d, -1);
      if (typeof calendar.yearCovered === 'function' && !calendar.yearCovered(d)) { missing.push(`Trading calendar coverage unavailable for ${d}`); break; }
      const special = typeof calendar.list === 'function' && (calendar.list().special || []).some((s) => s.date === d);
      if (special || calendar.isTradingDay(d)) dates.unshift(d);
    }
    const sessions = dates.length === 3 ? dates.slice(1) : [], baselineDay = dates.length === 3 ? dates[0] : null, archives = new Map();
    if (!sessions.length) missing.push('Cannot identify two completed sessions and their baseline');
    for (const date of dates.length === 3 ? dates : []) {
      try { const a = await archive(date); archives.set(date, a); sources.push(a.source); if (a.conflicts.length || a.invalidRows) missing.push(`${date}: ${a.conflicts.length} conflicting contracts and ${a.invalidRows} invalid rows excluded`); }
      catch (e) { missing.push(`${date}: ${e.code || 'ARCHIVE_UNAVAILABLE'} — ${e.message}`); }
    }
    const futures = { expiry, rows: [], aggregate: [], missing: [], oiUnit: 'underlying units as published', classification: 'Same exact FUTSTK expiry, price and OI; descriptive only' };
    const options = { expiry, rows: [], daily: [], missing: [], oiUnit: 'underlying units as published', interpretation: 'Option OI does not identify buying or writing' };
    for (let i = 0; i < sessions.length; i++) {
      const date = sessions[i], a = archives.get(date), previous = archives.get(i ? sessions[i - 1] : baselineDay);
      const previousRows = new Map((previous ? previous.rows : []).map((r) => [contractKey(r), r]));
      const all = a ? a.rows.filter((r) => r.symbol === symbol) : [], fut = all.filter((r) => r.instrument === 'FUTSTK'), selected = fut.find((r) => r.expiry === expiry);
      const badFut = !!a && a.conflicts.some((k) => k.startsWith(`${symbol}|`) && k.includes('|FUTSTK|'));
      const sourceIds = [a && `nse-fo-${date}`, previous && `nse-fo-${previous.day}`].filter(Boolean);
      futures.aggregate.push({ day: date, oi: badFut ? null : strictSum(fut, 'oi'), expiries: fut.map((r) => r.expiry), sourceIds: a ? [`nse-fo-${date}`] : [], coverage: { contracts: fut.length, knownOi: fut.filter((r) => finite(r.oi)).length, complete: !!a && fut.length > 0 && !badFut && fut.every((r) => finite(r.oi)) }, buildUp: null, scope: 'All listed futures expiries; no mixed-scope buildup classification' });
      if (selected) { const c = change(selected, previousRows.get(contractKey(selected))); futures.rows.push({ ...selected, ...c, buildUp: buildup(c.priceChangePct, c.oiChange), sourceId: `nse-fo-${date}`, sourceIds, baselineSourceId: previous ? `nse-fo-${previous.day}` : null }); if (c.comparisonReason) futures.missing.push(`${date}: ${c.comparisonReason}`); }
      else futures.missing.push(`${date}: exact FUTSTK ${symbol} ${expiry} unavailable; no expiry substitution`);
      const opt = all.filter((r) => r.instrument === 'OPTSTK' && r.expiry === expiry);
      for (const r of opt) { const c = change(r, previousRows.get(contractKey(r))); options.rows.push({ ...r, premium: r.price, premiumChangePct: c.priceChangePct, ...c, sourceId: `nse-fo-${date}`, sourceIds, baselineSourceId: previous ? `nse-fo-${previous.day}` : null }); }
      const ce = opt.filter((r) => r.type === 'CE'), pe = opt.filter((r) => r.type === 'PE'), badOpt = !!a && a.conflicts.some((k) => k.startsWith(`${symbol}|${expiry}|OPTSTK|`));
      const ceOi = badOpt ? null : strictSum(ce, 'oi'), peOi = badOpt ? null : strictSum(pe, 'oi');
      const sideChange = (type, rows, oi) => {
        const before = previous ? previous.rows.filter((r) => r.symbol === symbol && r.expiry === expiry && r.instrument === 'OPTSTK' && r.type === type) : [];
        const priorOi = strictSum(before, 'oi'), same = rows.length > 0 && rows.length === before.length && rows.every((r) => change(r, previousRows.get(contractKey(r))).comparisonReason === null);
        return { change: same && oi !== null && priorOi !== null ? oi - priorOi : null, pct: same ? pct(oi, priorOi) : null, comparable: same };
      };
      const cc = sideChange('CE', ce, ceOi), pc = sideChange('PE', pe, peOi);
      options.daily.push({ day: date, ceOi, peOi, ceOiChange: cc.change, peOiChange: pc.change, ceOiChangePct: cc.pct, peOiChangePct: pc.pct, pcr: ceOi !== null && ceOi > 0 && peOi !== null ? peOi / ceOi : null, sourceId: a ? `nse-fo-${date}` : null, sourceIds,
        coverage: { scope: 'All listed strikes of the selected expiry in the official archive', contracts: opt.length, ce: ce.length, pe: pe.length, missingOi: opt.filter((r) => r.oi === null).length, comparableRoster: cc.comparable && pc.comparable, complete: !!a && opt.length > 0 && opt.every((r) => r.oi !== null) && !badOpt } });
      if (!opt.length) options.missing.push(`${date}: selected expiry option archive rows unavailable`);
      if (opt.some((r) => !previousRows.has(contractKey(r)))) options.missing.push(`${date}: some same-contract baselines unavailable; new/removed strikes are not zero OI`);
    }
    let newsPack;
    try { newsPack = opts.newsProvider ? await opts.newsProvider({ symbol, from, to: now }) : localNews(from, now); }
    catch (_) { newsPack = { rows: [], details: [], coverage: { error: 'Saved news provider unavailable' } }; missing.push('Saved news provider failed'); }
    const news = newsOf(newsPack || {}, symbol, from, now);
    sources.push(...news.sources);
    if (!news.news.length) missing.push('No attributed news found in the saved seven-day window; source coverage may be incomplete');
    const intraday = { asOf: iso(now), day, futures: [], options: [], coverage: 'Cached observations only; today is separate from completed EOD sessions', missing: [] };
    let live = null;
    try { live = intradayProvider ? await intradayProvider({ symbol, expiry, now }) : null; } catch (_) { intraday.missing.push('Cached quote provider failed'); }
    if (live && Array.isArray(live.missing)) intraday.missing.push(...live.missing);
    const prior = archives.get(sessions[sessions.length - 1]), prevMap = new Map((prior ? prior.rows : []).map((r) => [contractKey(r), r]));
    for (const q of live ? [...(live.futures || []), ...(live.options || [])] : []) {
      if (q.symbol !== symbol || q.expiry !== expiry || !q.securityId || !['FUTSTK', 'OPTSTK'].includes(q.instrument) || q.segment !== 'NSE_FNO') continue;
      if (q.instrument === 'OPTSTK' && (!['CE', 'PE'].includes(q.type) || !pos(q.strike))) continue;
      const fresh = (t, connection) => connection === true && finite(t) && t <= now && now - t <= 5000 && dayOf(t) === day;
      const oiAt = stamp(q.oiAt), priceAt = stamp(q.priceAt), oiFresh = fresh(oiAt, q.oiConnectionFresh ?? q.connectionFresh), priceFresh = fresh(priceAt, q.priceConnectionFresh ?? q.connectionFresh);
      const row = { day, symbol, expiry, instrument: q.instrument, securityId: String(q.securityId), type: q.type || null, strike: q.type ? pos(q.strike) : null,
        lot: pos(q.lot), price: priceFresh ? pos(q.price ?? q.ltp) : null, oi: oiFresh ? nonneg(q.oi) : null, priceAt: iso(priceAt), oiAt: iso(oiAt), oiFresh, priceFresh, source: q.source || 'cached feed', oiUnit: 'underlying units as published' };
      const c = q.oiUnit === 'underlying units' ? change(row, prevMap.get(contractKey(row))) : { priceChangePct: null, oiChange: null, oiChangePct: null, comparisonReason: 'Live OI units unverified' };
      const sid = `live-${hash(`${q.securityId}|${q.oiAt}|${q.priceAt}`)}`;
      sources.push({ id: sid, url: null, title: `${symbol} ${expiry} ${row.type || 'FUT'} ${row.strike || ''}`.trim(), source: row.source, publishedAt: null, firstSeenAt: null, kind: 'CACHED_INTRADAY', oiAt: row.oiAt, priceAt: row.priceAt });
      intraday[q.instrument === 'FUTSTK' ? 'futures' : 'options'].push({ ...row, ...c, sourceId: sid, sourceIds: [sid, prior && `nse-fo-${prior.day}`].filter(Boolean), buildUp: q.instrument === 'FUTSTK' ? buildup(c.priceChangePct, c.oiChange) : null });
      if (!oiFresh || !priceFresh) intraday.missing.push(`${q.securityId}: stale/missing OI or price, or previous-connection evidence`);
    }
    if (!intraday.futures.length) intraday.missing.push('Today exact-contract futures observations unavailable');
    if (!intraday.options.length) intraday.missing.push('Today exact-contract CE/PE observations unavailable');
    const upcoming = upcomingOf(symbol, now, sources);
    return { symbol, expiry, asOf: iso(now), newsWindow: { from: iso(from), to: iso(now), days: 7, basis: 'Seven IST calendar dates including today' }, sessions, baselineDay, sources, news: news.news, futures, options, intraday, upcoming,
      missing, coverage: { news: news.coverage, archiveDays: [...archives.keys()], requiredDays: dates, completedSessionDefinition: 'Two previous trading sessions; today shown separately even after close', upcoming: 'Saved calendar only; missing announcements/corrections possible' } };
  }
  return { build, status: () => ({ ...stats, dir, archiveDir: rawDir }) };
}

module.exports = { create, parseBhav, buildup, createCachedIntraday };
