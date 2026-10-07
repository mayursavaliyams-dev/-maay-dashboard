'use strict';
/**
 * fo-calibration — the ledger that turns a stated likelihood into a measurable one.
 *
 * WHY THIS FILE IS THE POINT
 *
 * The design forbids "direction probability" as certainty language, and the
 * charter forbids stating an accuracy no test produced. Both are aimed at the
 * same thing: **a number nobody ever checks.**
 *
 * A forecast becomes legitimate the moment it can be scored. So every likelihood
 * an agent emits is written here with:
 *
 *   scenario     the concrete claim ("closes >= 3% lower within 3 sessions")
 *   likelihood   0-100, the model's degree of belief in THAT claim
 *   resolveAt    when it can be checked
 *   anchor       the price it was made against
 *
 * and later resolved to HIT / MISS / UNRESOLVABLE against real prices. Until
 * enough are resolved, `report()` returns `UNCALIBRATED` and refuses to publish a
 * hit rate. That refusal is the feature.
 *
 * THREE RESOLUTIONS, AND THE THIRD IS NOT A MISS
 *
 *   HIT           the scenario happened
 *   MISS          the horizon passed and it did not
 *   UNRESOLVABLE  no price at the horizon — delisted, halted, no quote
 *
 * Folding UNRESOLVABLE into MISS would quietly flatter or punish the model
 * depending on which way the data happened to be missing, and would make the hit
 * rate depend on feed uptime. They are counted separately and a report says how
 * many it could not judge.
 *
 * WHAT IS DELIBERATELY NOT HERE
 *
 * No Brier score, no reliability curve, no "the model is 68% accurate". Those
 * need a sample this ledger does not have yet. `report()` states the counts and
 * says what is missing. When there is a sample, the arithmetic is four lines —
 * the hard part was never the arithmetic.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const safeWrite = require('./safe-write');
const { dataPath } = require('./data-paths');

const LEDGER = dataPath('fo-calibration.json', 'FO_CALIBRATION_FILE');

/* Below this, no rate is published at all. Not a tuned number — it is the point
   below which a percentage is theatre. Ten resolved forecasts can produce "70%"
   from seven coin flips. */
const MIN_RESOLVED = 30;
const MAX_ROWS = 5000;

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const HORIZON_MS = {
  INTRADAY: 8 * 3600 * 1000,
  ONE_TO_THREE_SESSIONS: 3 * 24 * 3600 * 1000,
  LONGER: 10 * 24 * 3600 * 1000,
  /* A scheduled event resolves at a KNOWN moment (the meeting day's close), so
     the caller passes resolveAfter explicitly; the window carries no horizon of
     its own and record() requires that explicit moment. */
  SCHEDULED_DAY: null,
  UNCLEAR: null,
};

function load(file) {
  const f = file || LEDGER;
  try {
    const raw = fs.readFileSync(f, 'utf8');
    const j = JSON.parse(raw);
    return { rows: Array.isArray(j.rows) ? j.rows : [], readable: true, error: null };
  } catch (e) {
    if (e.code === 'ENOENT') return { rows: [], readable: true, error: null };
    /* An unreadable ledger is not an empty ledger. Returning [] would let
       `report()` say "0 resolved" for a file that is full of resolved rows, and a
       later `record()` would overwrite it. */
    return { rows: [], readable: false, error: `${e.code || 'ERR'}: ${e.message}` };
  }
}

/* Through `safe-write`, not a raw writeFileSync — and not only because
   test/perf-budget.test.js ratchets those. A half-written ledger loses RESOLVED
   forecasts, which are the only thing here that took real time to earn: a
   forecast can be re-made, a scored outcome cannot. The atomic write is also why
   `load()` treats an unreadable file as unreadable rather than empty. */
function save(rows, file) {
  const f = file || LEDGER;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const keep = rows.slice(-MAX_ROWS);
  safeWrite.writeJsonSync(f, { savedAt: new Date().toISOString(), rows: keep });
  return keep.length;
}

/**
 * Record one forecast. Refuses anything that cannot later be scored — a forecast
 * that cannot be resolved is exactly the unfalsifiable number the design forbids,
 * and letting one in would corrupt the only honest measurement here.
 */
function record(entry, opts = {}) {
  const now = typeof opts.now === 'function' ? opts.now() : Date.now();
  const file = opts.file || LEDGER;

  const symbol = String(entry && entry.symbol || '').trim().toUpperCase();
  const likelihood = num(entry && entry.likelihood);
  const scenario = String(entry && entry.scenario || '').trim();
  const anchorPrice = num(entry && entry.anchorPrice);
  const window = String(entry && entry.window || 'UNCLEAR').toUpperCase();
  const horizon = HORIZON_MS[window];
  /* An explicit resolution moment, for a forecast about a SCHEDULED day. It is
     accepted only while it is still in the future: a forecast registered after
     its own resolution time is not a forecast, it is a memory. */
  const explicitAt = entry && entry.resolveAfter ? Date.parse(entry.resolveAfter) : NaN;
  const hasExplicit = Number.isFinite(explicitAt);

  const why = [];
  if (!symbol) why.push('no symbol');
  if (likelihood === null || likelihood < 0 || likelihood > 100) why.push('likelihood is not an integer 0-100');
  if (!scenario) why.push('no scenario — a likelihood about nothing can never be wrong');
  if (anchorPrice === null) why.push('no anchor price — there is nothing to measure the move against');
  if (hasExplicit && explicitAt <= now) why.push('resolveAfter is already in the past: a forecast registered after its own resolution moment is not a forecast');
  if (!horizon && !hasExplicit) why.push(`window ${window} has no horizon and no explicit resolveAfter, so there is no moment at which to resolve it`);
  if (why.length) return { recorded: false, reason: why.join('; ') };

  const st = load(file);
  if (!st.readable) {
    /* Writing now would overwrite a ledger we could not read. */
    return { recorded: false, reason: `the ledger is unreadable (${st.error}), so nothing is written — `
                                    + 'overwriting it would destroy resolved forecasts' };
  }

  const row = {
    id: `${entry.id || symbol}:${now}`,
    at: new Date(now).toISOString(),
    agent: entry.agent == null ? null : entry.agent,
    agentId: entry.agentId || null,
    symbol, scenario, likelihood, window,
    anchorPrice,
    /* The direction the scenario is about, so a resolver knows which way counts. */
    /* EITHER is for a forecast about a MOVE rather than a side - the board-meeting
       calendar measures the day, and says nothing about direction. Scoring it as
       though it had picked a side would be scoring a claim it never made. */
    direction: entry.direction === 'POSITIVE' ? 'POSITIVE' : entry.direction === 'NEGATIVE' ? 'NEGATIVE'
             : entry.direction === 'EITHER' ? 'EITHER' : null,
    /* The move the scenario asserts, in percent. Parsed from the scenario text
       when the model wrote one; null when it did not, and a null here makes the
       row resolvable only by an explicit threshold at resolve time. */
    thresholdPct: num(entry.thresholdPct) ?? parseThreshold(scenario),
    invalidation: entry.invalidation || null,
    /* WHERE THE ANCHOR CAME FROM. A forecast is measured against this price, so
       how it was obtained is part of the forecast, not a note about it: a row
       anchored on a fetched quote and one anchored on a cached sweep are not
       equally trustworthy, and a reader must be able to tell them apart years
       later. It is inside the frozen hash for the same reason. */
    anchorSource: entry.anchorSource || null,
    resolveAfter: new Date(hasExplicit ? explicitAt : now + horizon).toISOString(),
    resolution: null, resolvedAt: null, observedPct: null, note: null,
  };

  /* PRE-REGISTERED CRITERIA. The rule that will score this row is written out in
     words AT RECORD TIME, so the goalposts cannot move later and the resolver
     cannot be suspected of moving them. */
  row.criteria = criteriaOf(row);
  /* FROZEN, AND LAST: criteria is part of what is hashed, so it must exist
     before the hash is taken. A hash over every forecast field; resolve() only
     fills the null resolution fields, so it still matches afterwards, and
     report() recomputes it and counts any row whose FORECAST changed after the
     fact as TAMPERED. */
  row.frozen = frozenHash(row);
  /* Stamped so a row that later LOSES its hash cannot pass for one written
     before hashing existed. Deleting `frozen` was otherwise a way to launder a
     tampered row into the innocent "unfrozen" bucket. */
  row.frozenAt = row.at;
  st.rows.push(row);
  const kept = save(st.rows, file);
  return { recorded: true, row, rows: kept };
}

/* The fields that constitute the forecast. Everything else on a row is either
   the outcome or a note about it, and may legitimately change. */
/* `criteria` IS INSIDE THE HASH. Its entire purpose is that the rule which will
   score a row cannot move after the row was written; leaving it outside the hash
   meant it could be rewritten and report() would see nothing. */
const FORECAST_FIELDS = ['id', 'at', 'agent', 'agentId', 'symbol', 'scenario', 'likelihood', 'window',
                         'anchorPrice', 'anchorSource', 'direction', 'thresholdPct', 'invalidation', 'resolveAfter',
                         'criteria'];
function frozenHash(row) {
  const shape = FORECAST_FIELDS.map((k) => (row[k] === undefined ? null : row[k]));
  return crypto.createHash('sha1').update(JSON.stringify(shape)).digest('hex');
}

/** The scoring rule, in words, fixed at record time. */
function criteriaOf(row) {
  if (row.thresholdPct === null || row.direction === null) {
    return { rule: 'UNSCORABLE: the scenario states no numeric threshold or no direction',
             thresholdPct: row.thresholdPct, direction: row.direction, fixedAt: row.at };
  }
  const t = row.thresholdPct;
  const rule = row.direction === 'EITHER'
    ? `HIT if |price - anchor| / anchor >= ${t}% at or after ${row.resolveAfter}, in either direction`
    : row.direction === 'NEGATIVE'
      ? `HIT if price <= anchor - ${t}% at or after ${row.resolveAfter}`
      : `HIT if price >= anchor + ${t}% at or after ${row.resolveAfter}`;
  return { rule, thresholdPct: t, direction: row.direction, anchorPrice: row.anchorPrice,
           resolveAfter: row.resolveAfter,
           scoredBy: 'fo-calibration.resolve() against the price the caller supplies at the horizon; '
                   + 'UNRESOLVABLE when there is no price, never a MISS',
           fixedAt: row.at };
}

/** "closes at least 3% lower" → 3. Returns null rather than a default. */
function parseThreshold(scenario) {
  const m = String(scenario || '').match(/(\d+(?:\.\d+)?)\s*%/);
  return m ? Number(m[1]) : null;
}

/**
 * Resolve everything whose horizon has passed, against a symbol->price map the
 * caller supplies. The caller owns the price fetch; this file owns the scoring,
 * so the scoring is testable without a network.
 */
function resolve(priceBySymbol, opts = {}) {
  const now = typeof opts.now === 'function' ? opts.now() : Date.now();
  const file = opts.file || LEDGER;
  const st = load(file);
  if (!st.readable) return { resolved: 0, unresolvable: 0, pending: 0, error: st.error };

  let hit = 0, miss = 0, unres = 0, pending = 0, changed = 0;
  for (const r of st.rows) {
    if (r.resolution) continue;
    if (new Date(r.resolveAfter).getTime() > now) { pending++; continue; }

    const price = num(priceBySymbol && priceBySymbol[r.symbol]);
    if (price === null || r.anchorPrice === null || r.anchorPrice === 0) {
      r.resolution = 'UNRESOLVABLE';
      r.resolvedAt = new Date(now).toISOString();
      r.note = price === null ? 'no price at the horizon — delisted, halted, or no quote. This is NOT '
                              + 'a miss: folding it into one would make the hit rate depend on feed uptime.'
                              : 'no usable anchor price';
      unres++; changed++; continue;
    }

    const movedPct = ((price - r.anchorPrice) / r.anchorPrice) * 100;
    r.observedPct = Math.round(movedPct * 100) / 100;
    r.resolvedAt = new Date(now).toISOString();

    /* ABSENT IS NOT THE SAME AS null, AND NEITHER IS SCORABLE.
       This tested `=== null` only, so a row whose thresholdPct or direction KEY
       was missing fell through and was scored MISS, with a fabricated
       dayMoveHit:false and a note reading "against a undefined% threshold". A
       missing field must refuse to score, exactly as an explicit null does. */
    const th = num(r.thresholdPct);
    const dir = r.direction === 'POSITIVE' || r.direction === 'NEGATIVE' || r.direction === 'EITHER' ? r.direction : null;
    if (th === null || dir === null) {
      r.resolution = 'UNRESOLVABLE';
      r.note = 'the scenario states no numeric threshold or no usable direction, so "did it happen" has no '
             + 'answer. The forecast was recorded; it cannot be scored.';
      unres++; changed++; continue;
    }
    r.thresholdPct = th;
    r.direction = dir;
    const need = r.direction === 'NEGATIVE' ? -r.thresholdPct : r.thresholdPct;
    const ok = r.direction === 'EITHER' ? Math.abs(movedPct) >= r.thresholdPct
             : r.direction === 'NEGATIVE' ? movedPct <= need : movedPct >= need;
    r.resolution = ok ? 'HIT' : 'MISS';
    /* Whether the price MOVED by the threshold, regardless of side, stored beside
       the directional verdict. A forecast that called the day right and the side
       wrong is a MISS on direction and a hit on movement, and report() must be
       able to say both without re-deriving either. */
    r.dayMoveHit = Math.abs(movedPct) >= r.thresholdPct;
    r.note = r.direction === 'EITHER'
      ? `moved ${r.observedPct}% against a ${r.thresholdPct}% either-way threshold`
      : `moved ${r.observedPct}% against a ${need}% threshold`;
    ok ? hit++ : miss++;
    changed++;
  }

  if (changed) save(st.rows, file);
  return { resolved: hit + miss, hit, miss, unresolvable: unres, pending, error: null };
}

/**
 * What the ledger can honestly say. Below MIN_RESOLVED it says nothing about a
 * rate — deliberately, and it says why.
 */
function report(opts = {}) {
  const file = opts.file || LEDGER;
  const st = load(file);
  if (!st.readable) {
    return { status: 'UNREADABLE', error: st.error, total: null,
             note: 'the ledger could not be read. That is not an empty ledger, and no rate is '
                 + 'reported from it.' };
  }
  const rows = st.rows;
  const counts = { HIT: 0, MISS: 0, UNRESOLVABLE: 0, PENDING: 0 };
  for (const r of rows) counts[r.resolution || 'PENDING']++;
  const scored = counts.HIT + counts.MISS;

  /* THREE METRICS, SEPARATELY, NEVER ONE NUMBER.
       direction : the price crossed the threshold the way the forecast said it would
       dayMove   : the price moved at least the threshold in ANY direction
       pnl       : UNAVAILABLE. No forecast here is linked to a paper fill, and a
                   P&L computed from the anchor price would be a backtest wearing
                   a ledger's clothes. Reporting one would be the exact dishonesty
                   this file exists to prevent. */
  const scoredRows = rows.filter((r) => r.resolution === 'HIT' || r.resolution === 'MISS');
  const dm = scoredRows.filter((r) => typeof r.dayMoveHit === 'boolean');
  const dmHit = dm.filter((r) => r.dayMoveHit).length;
  const rate = (h, n) => (n >= MIN_RESOLVED ? Math.round((h / n) * 1000) / 10 : null);
  const metrics = {
    direction: { scored, hit: counts.HIT, ratePct: rate(counts.HIT, scored) },
    dayMove: { scored: dm.length, hit: dmHit, ratePct: rate(dmHit, dm.length),
               note: dm.length < scoredRows.length
                 ? `${scoredRows.length - dm.length} row(s) were resolved before the day-move fact was stored and carry none`
                 : null },
    pnl: { status: 'UNAVAILABLE',
           why: 'no forecast is linked to a paper fill; a P&L computed from the anchor price would be a backtest, not a result' },
    minResolved: MIN_RESOLVED,
    rule: 'ratePct is null below minResolved, for each metric separately',
  };
  /* Has any recorded forecast been edited after the fact? */
  const integrity = rows.reduce((m, r) => {
    /* A row that carries frozenAt or criteria was written AFTER hashing began.
       If its hash is gone, it was removed - which is tampering, not age. Without
       this, deleting `frozen` laundered a tampered row into the innocent bucket
       and report() then asserted it "pre-dates the hash", a claim that is false
       for every row this ledger will ever hold. */
    const postHash = !!(r.frozenAt || r.criteria);
    if (!r.frozen) { if (postHash) m.tampered++; else m.unfrozen++; }
    else if (frozenHash(r) !== r.frozen) m.tampered++;
    else m.frozen++;
    return m;
  }, { frozen: 0, tampered: 0, unfrozen: 0,
       note: 'unfrozen rows pre-date the hash entirely; a row written after hashing began that has LOST its hash '
           + 'counts as tampered, not unfrozen; a tampered row had a FORECAST field changed after record()' });

  const base = {
    total: rows.length, ...counts, scored, minResolved: MIN_RESOLVED, metrics, integrity,
    byAgent: rows.reduce((m, r) => {
      const k = r.agentId || 'unknown';
      m[k] = m[k] || { total: 0, HIT: 0, MISS: 0, UNRESOLVABLE: 0, PENDING: 0 };
      m[k].total++; m[k][r.resolution || 'PENDING']++;
      return m;
    }, {}),
  };

  if (scored < MIN_RESOLVED) {
    return { ...base, status: 'UNCALIBRATED', hitRate: null,
             note: `${scored} of a minimum ${MIN_RESOLVED} forecasts have been scored. No hit rate is `
                 + 'published, because a percentage from a handful of cases is theatre. Every '
                 + 'likelihood in the system is an UNSCORED FORECAST until this passes.' };
  }
  /* Reached only once there is a real sample. The arithmetic was never the hard
     part; having something honest to put into it was. */
  const bands = {};
  for (const r of rows) {
    if (r.resolution !== 'HIT' && r.resolution !== 'MISS') continue;
    const b = `${Math.floor(r.likelihood / 10) * 10}-${Math.floor(r.likelihood / 10) * 10 + 9}`;
    bands[b] = bands[b] || { n: 0, hit: 0 };
    bands[b].n++; if (r.resolution === 'HIT') bands[b].hit++;
  }
  for (const b of Object.keys(bands)) bands[b].observedPct = Math.round((bands[b].hit / bands[b].n) * 1000) / 10;
  return { ...base, status: 'CALIBRATED', hitRate: Math.round((counts.HIT / scored) * 1000) / 10,
           bands,
           note: 'observedPct in each band is what actually happened when the model said that band. '
               + 'A calibrated forecaster\'s 70-79 band resolves near 75%.' };
}

module.exports = { LEDGER, MIN_RESOLVED, HORIZON_MS, load, save, record, resolve, report, parseThreshold, frozenHash, criteriaOf };
