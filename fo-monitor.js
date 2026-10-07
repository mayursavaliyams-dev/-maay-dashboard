/* fo-monitor.js — Task 1 of the 10-task monitoring design: the F&O gate.
 *
 * WHAT THIS IS, AND WHAT IT IS NOT
 *
 * `docs/116` researched the "INDIAN F&O BIG MOVEMENT" design and found that most
 * of Task 1 already exists here and is simply not connected:
 *
 *   agents-engine.js   EVENT_TYPES + detectDealEvents — M&A, order wins,
 *                      regulatory, capital actions, results, with weights.
 *                      Exactly the document's Task 1 categories.
 *   news-engine.js     five feeds, sentiment, recency, impact scoring
 *   alerts.js          delivery, de-duplication, a rate cap  (added 2026-09-08)
 *   stock-universe     210 F&O underlyings from the broker's contract master
 *
 * So this file writes no detector. It applies the one gate the document opens
 * every single task with — *"only cover stocks currently eligible for NSE equity
 * derivatives"* — and hands what survives to a transport that exists.
 *
 * THE GATE IS NOT COSMETIC. MEASURED 2026-09-08:
 *
 *   news-engine recognises 49 company names by alias.
 *   46 of them are F&O-eligible.
 *   1  is not: IRCTC (f=0). Every alert about it is one the design says to reject.
 *   2  are STALE AFTER A RENAME: TATAMOTORS and ZOMATO are not in the universe at
 *      all — they are now TMPV and ETERNAL, both F&O-eligible. So the detector
 *      alerts under a dead symbol AND is blind to the live one.
 *   164 of 210 F&O names cannot be detected at all.
 *
 * That last number is the finding. A monitor for "Indian F&O stocks" that can see
 * 46 of 210 covers 22%% of the universe it names. This file cannot fix that — the
 * alias table is news-engine's — but it MEASURES it and says so on every run,
 * because a coverage number nobody prints is a coverage number nobody improves.
 *
 * THE SOURCE TIER, STATED ON EVERY ALERT
 *
 * The document's hierarchy is Tier A1 official filings first, media as discovery
 * only. This repository reads **five RSS feeds, all Tier B** by that definition,
 * and no exchange, SEBI, RBI or FDA source at all. Nothing here pretends
 * otherwise: every alert carries `tier: 'B'` and says the claim is not traced to
 * a filing. An alert that looks like it came from an exchange when it came from a
 * headline is exactly the failure this repository keeps writing documents about.
 */

'use strict';

const { dataPath } = require('./data-paths.js');
const spec = require('./fo-spec');
const rules = require('./fo-rules');

/* ── the gate ───────────────────────────────────────────────────────────────── */

/**
 * Classify one detected symbol against the F&O universe.
 *
 * Three outcomes, and the third is the one worth having:
 *   ELIGIBLE     f === 1 — the document's gate passes
 *   NOT_FO       in the universe, f !== 1 — reject, as the design requires
 *   UNKNOWN      not in the universe AT ALL — almost always a rename the alias
 *                table has not caught up with. Rejected, and reported loudly,
 *                because it means the detector is blind to that company under
 *                its current symbol. TATAMOTORS→TMPV and ZOMATO→ETERNAL are both
 *                live examples today.
 */
function gate(symbol, universe) {
  const s = String(symbol || '').trim().toUpperCase();
  if (!s) return { symbol: s, status: 'UNKNOWN', reason: 'no symbol' };
  const row = universe.get(s);
  if (!row) {
    return { symbol: s, status: 'UNKNOWN',
             reason: 'not in the instrument master at all — usually a symbol that was renamed '
                   + '(TATAMOTORS→TMPV, ZOMATO→ETERNAL). The alias that produced it is stale, '
                   + 'and the company is invisible under its current name.' };
  }
  if (row.f !== 1) {
    return { symbol: s, status: 'NOT_FO',
             reason: 'listed but not eligible for equity derivatives — the design rejects these' };
  }
  return { symbol: s, status: 'ELIGIBLE' };
}

/** Build the lookup once per run. */
function loadUniverse(store) {
  const u = store || require('./data/stock-universe.json');
  const m = new Map();
  for (const s of (u.stocks || [])) m.set(String(s.s).toUpperCase(), s);
  return { map: m, builtAt: u.builtAt || null, fnoCount: (u.stocks || []).filter((x) => x.f === 1).length };
}

/* ── materiality ────────────────────────────────────────────────────────────── */

/**
 * A 0-10 score, from disclosed parts.
 *
 * The document asks for >=8/10 before alerting. That threshold is a judgement and
 * this score is a heuristic — NEITHER is a measurement, and the alert says so.
 * The parts are returned so a reader can disagree with the weighting rather than
 * with a number.
 */
function materiality({ eventWeight = 0, impact = 0, sourceWeight = 1, ageMs = 0, symbols = 0 } = {}) {
  /* Event class carries the most: an M&A headline moves a stock, a results
     preview usually does not. agents-engine's EVENT_TYPES supplies the weight. */
  const ev = Math.max(0, Math.min(1, eventWeight)) * 4.0;
  /* news-engine's own 0-100 impact, which already folds in sentiment strength,
     confidence and reach. */
  const im = Math.max(0, Math.min(100, impact)) / 100 * 3.0;
  /* Every source here is Tier B, so this varies little today — it is present so
     that adding a Tier A1 source later changes the score rather than needing a
     new formula. */
  const src = Math.max(0, Math.min(1, sourceWeight)) * 1.5;
  /* Freshness. The design's whole premise is "new since the previous run". */
  const hrs = ageMs / 3600000;
  const fresh = (hrs <= 1 ? 1 : hrs <= 4 ? 0.7 : hrs <= 12 ? 0.4 : 0.1) * 1.5;
  /* One named company is a stock story. Eight is a sector piece, and a sector
     piece is not a Reg-30 catalyst. */
  const focus = symbols === 1 ? 1 : symbols === 2 ? 0.6 : symbols >= 3 ? 0.2 : 0;

  const raw = ev + im + src + fresh + focus * 0;   // focus adjusts, see below
  const score = Math.max(0, Math.min(10, raw * (0.7 + 0.3 * focus)));
  return {
    score: +score.toFixed(1),
    /* The prompt's bands (docs/158 MATERIALITY SCORE): 1–4 ignore · 5–6 minor ·
       7 watch · 8 meaningful · 9 major · 10 exceptional. A label, not a second number. */
    band: spec.materialityBand(+score.toFixed(1)),
    parts: { eventClass: +ev.toFixed(2), newsImpact: +im.toFixed(2), sourceWeight: +src.toFixed(2),
             freshness: +fresh.toFixed(2), focusMultiplier: +(0.7 + 0.3 * focus).toFixed(2), namedSymbols: symbols },
    /* Said every time it is returned. */
    basis: 'heuristic over disclosed parts — NOT a measured probability of a move',
  };
}

/* ── one scan ───────────────────────────────────────────────────────────────── */

/**
 * Turn news items into gated, scored candidates.
 *
 * Pure: no I/O, no clock of its own, no delivery. `run()` below does those.
 *
 * @param {object[]} items    news-engine items ({ id, title, stocks, ts, weight, impact, … })
 * @param {Function} detect   agents-engine.detectDealEvents
 * @param {Map}      universe symbol → row
 * @param {object}   [opts]   { now, minScore }
 */
function scan(items, detect, universe, opts = {}) {
  const now = opts.now || Date.now();
  const minScore = opts.minScore != null ? opts.minScore : 8;

  /* The scan's clock is handed to the detector: agents-engine's 24-hour window
     must be measured from the same `now` the freshness priority uses, or a
     replay (and a test with a fixed clock) drops every event as too old. */
  const events = detect(items || [], { now }) || [];
  const candidates = [];
  const rejected = { NOT_FO: [], UNKNOWN: [], BELOW_THRESHOLD: [], DUPLICATE: [], STALE: [] };

  for (const ev of events) {
    /* The prompt's FRESHNESS ENGINE rejects "duplicate articles" and "old
       recycled headlines". A duplicate is the same story already seen from
       another outlet or an earlier day (news-engine marks it, never drops it);
       STALE is older than 48 hours. Both are counted, so a quiet scan can be
       told from a scan that threw everything away. */
    if (ev.duplicateOf) { rejected.DUPLICATE.push({ id: ev.id, duplicateOf: ev.duplicateOf }); continue; }
    const fresh = spec.freshnessPriority(ev.ts, now);
    if (fresh.reject) { rejected.STALE.push({ id: ev.id, ageH: fresh.ageH }); continue; }
    const syms = ev.stocks || ev.symbols || [];
    const gated = syms.map((s) => gate(s, universe));
    const eligible = gated.filter((g) => g.status === 'ELIGIBLE');

    for (const g of gated) {
      if (g.status === 'NOT_FO') rejected.NOT_FO.push(g);
      else if (g.status === 'UNKNOWN') rejected.UNKNOWN.push(g);
    }
    /* The design's first gate: no eligible symbol, no alert. Not a low-scoring
       alert — no alert. */
    if (!eligible.length) continue;

    const m = materiality({
      eventWeight: ev.eventWeight ?? ev.weight ?? 0,
      impact: ev.impact ?? 0,
      sourceWeight: ev.sourceWeight ?? ev.weight ?? 1,
      ageMs: Math.max(0, now - (ev.ts || now)),
      symbols: eligible.length,
    });

    const row = {
      /* STABLE ACROSS RUNS, and it carries nothing mutable. The score must not be
         in the id: a headline that scores 8.1 then 8.4 an hour later is the same
         event, and an id containing the score would alert twice. This is the
         defect that split 55 records in the outcome ledger on 2026-09-07. */
      id: `fo1:${eligible.map((g) => g.symbol).sort().join('+')}:${ev.id || ev.newsId || slugOf(ev.title)}`,
      symbols: eligible.map((g) => g.symbol),
      eventType: ev.type || ev.eventType || 'UNCLASSIFIED',
      title: ev.title || '',
      url: ev.url || ev.link || null,
      source: ev.sourceName || ev.source || null,
      at: new Date(ev.ts || now).toISOString(),
      ...m,
      /* NEVER OMITTED — and, since 2026-09-11, no longer always 'B'.
       *
       * This was hardcoded, with the note "Every source here is Tier B". That was
       * true for as long as every lane read only media, and `nse-announcements.js`
       * made it false: an exchange Reg-30 filing is Tier A1 by the design's own
       * hierarchy. The rule the hardcode was protecting is that a tier is ALWAYS
       * stated, never that it is always the same one — so the tier now comes from
       * the event and defaults to B, which is what an unlabelled source is.
       *
       * Defaulting the other way would let a new source silently inherit the
       * exchange's authority by saying nothing. */
      /* docs/158 FRESHNESS ENGINE priority 1–6, and whether the headline is the
         REPORT of a move rather than its cause. `lagging` rows still score and
         still reach the lanes; the commander leaves them out (see below). */
      priority: fresh.priority, priorityLabel: fresh.label, sessionsSince: fresh.sessionsSince,
      lagging: spec.laggingHeadline(ev.title),
      tier: ev.tier || 'B',
      tierNote: ev.tierNote
        || 'media headline, NOT traced to an exchange/regulator filing. The design calls this '
         + 'discovery-only; a Tier A1 source would be an exchange, SEBI, RBI or FDA document.',
      rejectedSymbols: gated.filter((g) => g.status !== 'ELIGIBLE'),
    };

    if (m.score < minScore) { rejected.BELOW_THRESHOLD.push({ id: row.id, score: m.score }); continue; }
    candidates.push(row);
  }

  candidates.sort((a, b) => b.score - a.score);
  return { candidates, rejected, eventsSeen: events.length };
}

const slugOf = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'untitled';

/* ── coverage, measured every run ───────────────────────────────────────────── */

/**
 * How much of the F&O universe this pipeline can even see.
 *
 * Printed on every run on purpose. A monitor that covers 22% of the universe it
 * claims is a fact the operator should meet in the output, not in a document.
 */
function coverage(universe, detectableSymbols) {
  const fno = [...universe.values()].filter((r) => r.f === 1).map((r) => String(r.s).toUpperCase());
  const seen = new Set((detectableSymbols || []).map((s) => String(s).toUpperCase()));
  const covered = fno.filter((s) => seen.has(s));
  const stale = [...seen].filter((s) => !universe.has(s));
  const notFo = [...seen].filter((s) => universe.has(s) && universe.get(s).f !== 1);
  return {
    fnoTotal: fno.length,
    detectable: covered.length,
    pct: fno.length ? +(covered.length / fno.length * 100).toFixed(1) : null,
    blindTo: fno.length - covered.length,
    staleAliases: stale,
    detectableButNotFo: notFo,
    note: 'the alias table lives in news-engine.js; this only measures it',
  };
}

/* ── THE TEN LANES ───────────────────────────────────────────────────────────
 *
 * `scan()` above is lane 1's shape. These run any lane, and the important part is
 * what they REFUSE to do:
 *
 *   a NO_SOURCE lane never returns a candidate, and says why;
 *   a PARTIAL lane returns candidates and says its silence means nothing;
 *   a sector lane does not apply the F&O symbol gate, because it is not about
 *     symbols — and it says that rather than quietly skipping the gate.
 *
 * A lane that went quiet because it has no eyes must never read the same as a
 * lane that looked and found nothing. That distinction is the whole file.
 */

/* Whole-word keyword matchers, built once per lane. Until 2026-09-17 this was a
   substring test: "ban" matched IPO "price band", "war" matched "Stalwart",
   "ed " matched every past-tense verb — measured, fo-lanes.js header. */
const _laneRe = new WeakMap();
const _escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function laneKeywordRes(lane) {
  if (!_laneRe.has(lane)) {
    _laneRe.set(lane, (lane.require || []).map((k) =>
      new RegExp(`(?:^|[^a-z0-9])${_escRe(String(k).trim().toLowerCase())}(?=$|[^a-z0-9])`, 'i')));
  }
  return _laneRe.get(lane);
}

/** Does this event belong to this lane? */
function laneMatches(lane, ev) {
  /* A source that STATES its lane is not re-guessed by keyword: a SEBI order is
     governance, an openFDA recall is pharma, an NSE deal is flows, an RBI
     direction is India macro. Before this, an NSE bulk deal (CAPITAL) also landed
     in lane 1 as if a third party's trade were the company's corporate action. */
  if (ev && ev.laneHint) return ev.laneHint === lane.id;
  if (lane.hintOnly) return false;
  if (Array.isArray(lane.types) && lane.types.length) {
    const t = ev.type || ev.eventType || '';
    if (!lane.types.includes(t)) return false;
  }
  if (Array.isArray(lane.require) && lane.require.length) {
    const hay = String(`${ev.title || ''} ${ev.summary || ''}`);
    if (!laneKeywordRes(lane).some((re) => re.test(hay))) return false;
  }
  return true;
}

/**
 * Run one detection lane (1-8).
 *
 * @returns {{lane, status, candidates, rejected, cannotLook, note}}
 */
/**
 * @param {object} [opts]  { now, status, missingNow, ruleCtx }
 *   status      the COMPUTED status (fo-lanes.laneStatusNow); the declared one when absent
 *   missingNow  the computed missing sentence, failing sources first
 *   ruleCtx     context for fo-rules (the world snapshot, for lane 7's driver size)
 */
function runLane(lane, items, detect, universe, opts = {}) {
  const status = opts.status || lane.status;
  const missing = opts.missingNow || lane.missing;
  const base = { lane: { n: lane.n, id: lane.id, name: lane.name, status, declared: lane.status },
                 candidates: [], rejected: { NOT_FO: [], UNKNOWN: [], BELOW_THRESHOLD: [] } };

  if (status === 'NO_SOURCE') {
    /* Not "found nothing". Never looked. */
    return { ...base, cannotLook: true,
             note: `lane ${lane.n} (${lane.id}) has NO SOURCE — ${missing}` };
  }

  const events = (detect(items || []) || []).filter((ev) => laneMatches(lane, ev));
  /* The lane's own question, answered from each event's words with no model —
     over EVERY event it saw, including those below the 8/10 bar, so a lane that
     alerts on nothing still says what it read. Never a direction or a stance. */
  const ruleTally = rules.tally(lane.id, events, opts.ruleCtx);
  const tierCount = events.reduce((m, ev) => { const t = ev.tier || 'B'; m[t] = (m[t] || 0) + 1; return m; }, {});

  if (lane.sectorLane) {
    /* Index/sector level. The F&O symbol gate does not apply and is not silently
       skipped — it is reported as not applicable, with the reason, because a
       reader who knows every other lane is gated will assume this one is too. */
    const hits = events.map((ev) => ({
      id: `fo${lane.n}:${slugOf(ev.title)}`,
      sectors: ev.sectors || [], title: ev.title || '', url: ev.url || null,
      source: ev.sourceName || ev.source || null,
      at: new Date(ev.ts || Date.now()).toISOString(),
      /* The tier comes from the event. A hardcoded 'B' here called the Fed's
         FOMC statement and an RBI direction "media headline". */
      tier: ev.tier || 'B',
      tierNote: ev.tierNote || 'media headline, not a policy document',
      rule: rules.read(lane.id, ev, opts.ruleCtx),
      gate: 'NOT APPLICABLE — this lane is about indices and sectors, not F&O symbols. '
          + 'The design does not say what should gate it, so nothing is claimed.',
    }));
    return { ...base, candidates: hits, eventsSeen: events.length, ruleTally, tierCount,
             note: status === 'LIVE'
               ? `lane ${lane.n} is LIVE (${tierCount.A1 || 0} primary, ${tierCount.B || 0} media this run). Still missing: ${missing}`
               : `lane ${lane.n} is ${status} — ${missing}` };
  }

  const out = scan(events, (x) => x, universe, { ...opts, minScore: lane.minScore });
  const evByKey = new Map(events.map((ev) => [String(ev.id || ev.newsId || slugOf(ev.title)), ev]));
  for (const c of out.candidates) {
    c.lane = lane.id; c.laneN = lane.n; c.id = `fo${lane.n}:${c.id.replace(/^fo1:/, '')}`;
    const key = c.id.slice(c.id.indexOf(':', c.id.indexOf(':') + 1) + 1);
    c.rule = rules.read(lane.id, evByKey.get(key) || c, opts.ruleCtx);
  }

  return {
    ...base,
    candidates: out.candidates,
    rejected: out.rejected,
    eventsSeen: events.length,
    ruleTally, tierCount,
    note: status === 'PARTIAL'
      ? `lane ${lane.n} is PARTIAL — a quiet run here means "I cannot look", not "nothing happened". Missing: ${missing}`
      : `lane ${lane.n} is LIVE (${tierCount.A1 || 0} primary, ${tierCount.B || 0} media events this run). Still missing: ${missing}`,
  };
}

/**
 * Lane 9 — confirmation against live market data.
 *
 * THE HONEST PART: the chain available here is INDEX-ONLY. A single-stock
 * catalyst from lanes 1-8 cannot be confirmed on its own futures or options,
 * which is exactly the confirmation the document asks for. So a stock candidate
 * returns UNEVALUABLE with that reason — never CONFIRMED on index data, and never
 * NOT_CONFIRMED either, because neither was measured.
 *
 * @param {object[]} candidates  from lanes 1-8
 * @param {object}   market      { index: { NIFTY: {changePct, ...}, ... } } or null
 */
function confirmLane(candidates, market, opts = {}) {
  const INDEXES = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY', 'BANKEX']);
  const rows = (candidates || []).map((c) => {
    const syms = c.symbols || [];
    const indexOnly = syms.every((s) => INDEXES.has(s));
    if (!indexOnly) {
      /* THE INDEX-ONLY LIMIT WAS A TABLE, NOT A SUBSCRIPTION.
       *
       * This branch used to return UNEVALUABLE for every stock, because
       * upstox-connector.js restricts the chain to three hardcoded INDEX keys
       * while the broker endpoint takes any instrument_key. [VERIFIED 2026-09-11]
       * on RELIANCE, TCS, ABCAPITAL and 360ONE — full strikes, OI, volume and IV
       * on the existing subscription.
       *
       * `opts.stock` is a symbol → stock-chain summary map, supplied only for the
       * candidates that actually reached this lane. Absent, the old honest
       * refusal stands: still UNEVALUABLE, never NOT_CONFIRMED. */
      const s = opts.stock && opts.stock[syms[0]];
      if (!s) {
        return { id: c.id, symbols: syms, verdict: 'UNEVALUABLE',
                 reason: 'no single-stock chain was fetched for this candidate. The capability '
                       + 'exists; this particular lookup was not made or is still in flight. This '
                       + 'is not "not confirmed"; it is "not measured".' };
      }
      if (!s.ok) {
        return { id: c.id, symbols: syms, verdict: 'UNEVALUABLE',
                 reason: `the stock chain could not be read (${s.reason})`,
                 detail: s.detail || null,
                 note: 'a chain that FAILED to load is not a quiet chain. Reporting this as '
                     + 'NOT_CONFIRMED would turn a broken lookup into evidence against the catalyst.' };
      }
      if (s.reason === 'NO_CONTRACTS') {
        return { id: c.id, symbols: syms, verdict: 'UNEVALUABLE',
                 reason: 'the broker lists no option contracts for this stock, so there are no '
                       + 'derivatives to confirm on. Measured, and still not a confirmation.' };
      }
      /* Both sides must be READ before either can be judged. `null` here means
         the field was absent, and Number(null) is 0 — the coercion that has bitten
         this codebase at four layers. A zero OI on a listed strike is a real
         fact; a missing one is not that fact. */
      if (s.ceOi === null && s.peOi === null && s.ceVol === null && s.peVol === null) {
        return { id: c.id, symbols: syms, verdict: 'UNEVALUABLE',
                 reason: 'the chain loaded but carried no open interest or volume figures at all — '
                       + 'absent, which is not the same as zero' };
      }
      const oi = (s.ceOi || 0) + (s.peOi || 0);
      const vol = (s.ceVol || 0) + (s.peVol || 0);
      const dead = oi <= 0 && vol <= 0;
      return { id: c.id, symbols: syms, verdict: dead ? 'NOT_CONFIRMED' : 'MOVING',
               expiry: s.expiry, strikes: s.strikes, ceOi: s.ceOi, peOi: s.peOi,
               ceVol: s.ceVol, peVol: s.peVol, atmIv: s.atmIv,
               reason: dead
                 ? 'the stock\'s own options show no open interest and no volume — the catalyst has '
                   + 'not reached its derivatives'
                 : `the stock's own options are active: OI ${oi}, volume ${vol} across ${s.strikes} `
                   + `strikes (${s.expiry})`,
               note: 'MOVING is not CONFIRMED. Activity says the derivatives are alive, NOT that '
                   + 'they moved in the catalyst\'s direction — that pairing is still not computed, '
                   + 'because the catalyst direction is a media-derived sentiment and joining two '
                   + 'weak signals produces a confident-looking one.' };
    }
    const m = market && market.index && market.index[syms[0]];
    if (!m || !Number.isFinite(Number(m.changePct))) {
      return { id: c.id, symbols: syms, verdict: 'UNEVALUABLE',
               reason: 'no live quote for that index at this moment' };
    }
    const move = Number(m.changePct);
    const flat = Math.abs(move) < (opts.flatPct ?? 0.25);
    return { id: c.id, symbols: syms, movePct: move,
             verdict: flat ? 'NOT_CONFIRMED' : 'MOVING',
             reason: flat ? 'the index has not moved materially since the catalyst'
                          : `the index has moved ${move.toFixed(2)}% — direction agreement is NOT checked here`,
             note: 'MOVING is not CONFIRMED. Agreement between the catalyst direction and the move '
                 + 'is not computed, because the catalyst direction is a media-derived sentiment '
                 + 'and pairing two weak signals produces a confident-looking one.' };
  });
  return { lane: { n: 9, id: 'confirm', status: 'LIVE' }, rows,
           note: 'index-only. Per-stock derivatives are the largest gap in this build (docs/116).' };
}

/**
 * Lane 10 — deduplicate across lanes and rank.
 *
 * Carries the FIELD it ranked over. A confident top-2 drawn from a field where
 * six of nine lanes were blind is the most misleading output this system could
 * produce, so the blindness travels with the ranking.
 */
function commanderLane(laneResults, opts = {}) {
  const minScore = opts.minScore ?? 8.5;
  const all = [];
  /* docs/157 §3 measured that 66.5% of the headlines that would clear the bar
     REPORT a move already made ("shares jump 11%"). The prompt's own test —
     "MOVE ALREADY HAPPENED?" — says do not chase those. They stay in the lanes
     as candidates; they are not ranked for the top-2, and the count is carried. */
  let laggingExcluded = 0;
  for (const r of (laneResults || [])) for (const c of (r.candidates || [])) {
    if (c.score == null) continue;
    if (c.lagging) { laggingExcluded++; continue; }
    all.push(c);
  }

  /* One event can reach two lanes (an M&A headline is lane 1; a block deal is 1
     and 8). Keyed on the symbols, keeping the highest score and naming both. */
  const byKey = new Map();
  for (const c of all) {
    const k = (c.symbols || []).slice().sort().join('+');
    const prev = byKey.get(k);
    if (!prev || c.score > prev.score) byKey.set(k, { ...c, alsoLanes: prev ? [...(prev.alsoLanes || [prev.lane])] : [] });
    else prev.alsoLanes = [...new Set([...(prev.alsoLanes || []), c.lane])];
  }

  const ranked = [...byKey.values()].sort((a, b) => b.score - a.score);
  const top = ranked.filter((c) => c.score >= minScore).slice(0, 2);

  const blind = (laneResults || []).filter((r) => r.cannotLook || r.lane.status !== 'LIVE');
  return {
    lane: { n: 10, id: 'commander', status: 'LIVE' },
    top, minScore,
    consideredCandidates: all.length, afterDedupe: ranked.length,
    field: {
      laggingExcluded,
      lanesRun: (laneResults || []).length,
      lanesWithRealSource: (laneResults || []).filter((r) => r.lane.status === 'LIVE').length,
      blindLanes: blind.map((r) => `${r.lane.n} ${r.lane.id} (${r.lane.status})`),
    },
    note: top.length
      ? `ranked over a field in which ${blind.length} of ${(laneResults || []).length} lanes could not look. `
        + 'A top-2 is only as good as the field it was drawn from.'
      : `nothing reached ${minScore}/10 — and ${blind.length} lanes could not look, so this is not `
        + 'evidence that nothing happened.',
  };
}

module.exports = { gate, loadUniverse, materiality, scan, coverage, slugOf,
                   laneMatches, runLane, confirmLane, commanderLane,
                   LEDGER: dataPath('fo-monitor.json', 'FO_MONITOR_FILE') };
