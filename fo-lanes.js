/* fo-lanes.js — the ten tasks of the monitoring design, defined honestly.
 *
 * `docs/116` researched the "INDIAN F&O BIG MOVEMENT" document and found the
 * uncomfortable half of the answer: **five of its ten tasks had no source in this
 * repository at all**, and the five that did read Tier B media, which that
 * document's own hierarchy calls discovery-only.
 *
 * So this file does not define ten working lanes. It defines ten lanes and states,
 * per lane, whether it can see anything — because ten lanes that all look alive
 * while five are blind is exactly the failure this repository writes documents
 * about. A monitoring system's most dangerous output is silence that reads like
 * "nothing happened" when it means "I cannot look".
 *
 * THE THREE STATUSES
 *
 *   LIVE        a primary (Tier A1) source reaches it. It can fire.
 *   PARTIAL     only media (Tier B) reaches it, so a quiet lane here means nothing.
 *   NO_SOURCE   nothing reaches it. It is defined so the gap is visible and
 *               countable, and it never returns a candidate.
 *
 * THE STATUS IS COMPUTED, NOT WRITTEN DOWN (2026-09-17)
 *
 * Until 2026-09-17 each lane's status and its `missing` sentence were typed here on
 * 2026-09-11 and never changed. Between then and 2026-09-15 SEBI, RBI, NSE deals,
 * openFDA and the NSE filings RSS were all built and wired (docs/139, docs/147) —
 * and the page went on saying "PARTIAL — missing: SEBI orders", "missing: RBI press
 * releases" about feeds that were answering every scan. A status that does not
 * move when the world does is the same defect as a quiet feed that reads as a
 * quiet day, pointed the other way.
 *
 * Now each lane declares the SOURCES it reads, and `laneStatusNow` decides the
 * status from those sources' health at scan time:
 *
 *   any A1 source of the lane answered   → LIVE
 *   else media answered                   → PARTIAL
 *   else                                  → NO_SOURCE
 *
 * `status` below is the DECLARED status — what the lane is when its sources work.
 * `missing` is what stays missing even then; it is the build order. A source that
 * is declared but failing is added to the computed `missingNow`, with its reason.
 *
 * WHAT IS DELIBERATELY NOT HERE
 *
 * No lane invents a detector. Classification is `agents-engine.detectDealEvents`
 * and its `EVENT_TYPES`; scoring is `fo-monitor.materiality`; the F&O gate is
 * `fo-monitor.gate`; the lane's question is answered without a model by
 * `fo-rules`. A lane is a filter over those plus a threshold plus an honest label.
 */

'use strict';

/* Event classes, as `agents-engine.EVENT_TYPES` names them. Referenced by string
   so a rename there is a loud mismatch here rather than a silent empty lane —
   `assertLaneTypes()` below is what makes it loud. */
const T = {
  MA: 'M&A / STAKE',
  ORDER: 'ORDER / DEAL',
  REG: 'REGULATORY',
  CAPITAL: 'CAPITAL',
  RESULTS: 'RESULTS',
};

/**
 * Every source a lane can read, keyed as server.js reports its health. `tier` is
 * the design's own hierarchy: A1 is an exchange or regulator document, B a media
 * report.
 */
const SOURCES = Object.freeze({
  media:        { name: 'media RSS (ET Markets, Business Standard, Mint, Moneycontrol, ET Economy)', tier: 'B' },
  nseFilings:   { name: 'NSE corporate announcements (Reg-30 API + RSS)', tier: 'A1' },
  sebi:         { name: 'SEBI RSS (orders, press releases)', tier: 'A1' },
  rbi:          { name: 'RBI RSS (press releases, notifications)', tier: 'A1' },
  nseDeals:     { name: 'NSE bulk / block deal disclosures', tier: 'A1' },
  fdaRecalls:   { name: 'openFDA drug enforcement, India', tier: 'A1' },
  centralBanks: { name: 'Federal Reserve, ECB and Bank of England RSS', tier: 'A1' },
  energy:       { name: 'US EIA RSS', tier: 'A1' },
  fred:         { name: 'FRED daily closes (crude, gas, dollar, US yields, VIX, US indices)', tier: 'A1' },
});

/**
 * The ten lanes.
 *
 * `minScore` follows the document: >=8 for a lane, >=8.5 for the commander.
 * Both are judgements, not measurements, and every alert says so.
 *
 * `require` is matched as WHOLE WORDS (fo-monitor.laneMatches). Until 2026-09-17 it
 * was a substring test, and measured over the 64-day archive's 5,674 events that
 * let in: 274 of lane 3's 357 events ("ban" inside IPO "price band" and "bank",
 * "ed " after every past-tense verb), 111 of lane 7's 147 ("war" inside Stalwart,
 * malware, Warren, Hexaware), 53 of lane 6's 211 ("pli" inside applications and
 * split, "rbi" inside Turbine). Inflections are therefore listed, not implied —
 * the first whole-word list lost five genuine "block deals" rows in lane 8 until
 * the plurals were added.
 */
const LANES = Object.freeze([
  {
    n: 1, id: 'reg30', name: 'Reg-30 / corporate catalyst',
    types: [T.MA, T.ORDER, T.CAPITAL],
    minScore: 8,
    status: 'LIVE',
    sources: ['nseFilings', 'media'],
    sees: 'NSE Reg-30 filings in the mapped categories (orders, allotments, record dates, issue of '
        + 'securities) and media headlines classified as M&A, order wins and capital actions',
    missing: 'BSE market-wide announcements (BSE answers only per scrip). The exchange-category worklist '
           + 'is down to two as of 2026-09-18 (Agreements, and Commencement of commercial production) — '
           + 'both counted, neither read. Separately, nine categories are now marked UNREADABLE: they may '
           + 'be material, but the direction is inside a PDF this pipeline does not open.',
  },
  {
    n: 2, id: 'earnings', name: 'Earnings / guidance / concall shock',
    types: [T.RESULTS],
    minScore: 8,
    /* PARTIAL by measurement, not modesty: NSE's results category has still not
       been observed in the filings feed (checked again 2026-09-18, mid-session,
       over 75 filings — results season had not started), so filing-events.js maps
       no RESULTS category and no filing reaches this lane. Calling it LIVE because
       the NSE feed works would be the exact over-claim this file exists to prevent.
       What DID turn up is the concall transcript and investor-presentation
       categories. Both are now marked UNREADABLE rather than invisible — the
       filing is seen, and the reason it produces no event is on the record. */
    status: 'PARTIAL',
    sources: ['media'],
    sees: 'media headlines classified as results, profit and guidance',
    missing: 'exchange-filed results — the NSE results category has not appeared in the feed yet, so '
           + 'there is nothing to map. Investor presentations (category "Investor Presentation") and concall '
           + 'transcripts (category "Analyst/Investor Meet Para A-XBRL") ARE filed and ARE seen; they read '
           + 'UNREADABLE because the guidance is inside the PDF and this pipeline does not open PDFs. '
           + 'A headline saying "profit jumps" cannot tell a beat from a beat with weak guidance, which is '
           + 'the distinction the document asks for.',
  },
  {
    n: 3, id: 'governance', name: 'Fraud / governance / regulatory / legal',
    types: [T.REG],
    /* The REGULATORY class is broad — it also carries approvals. A lane about
       enforcement must not fire on a product approval, so it narrows by keyword. */
    require: ['probe', 'probes', 'probed', 'raid', 'raids', 'show cause', 'show-cause', 'penalty', 'penalties',
              'ban', 'bans', 'banned', 'barred', 'bars', 'sebi', 'fraud', 'frauds', 'fraudulent', 'forensic',
              'nclt', 'nclat', 'insolvency', 'auditor', 'auditors', 'resign', 'resigns', 'resigned', 'resignation',
              /* Added 2026-09-18 with the exchange's own litigation category, which the lane had
                 no source for. Bare 'court' is deliberately NOT here: "Supreme Court" and "High
                 Court" appear in neutral market copy and would widen the lane without measuring
                 first. */
              'litigation', 'litigations', 'dispute', 'disputes', 'lawsuit', 'lawsuits',
              'tribunal', 'arbitration',
              'ed', 'enforcement directorate', 'cbi', 'sfio', 'whistleblower'],
    minScore: 8,
    status: 'LIVE',
    sources: ['sebi', 'media'],
    sees: 'SEBI orders as SEBI titles them (the stage is in the title), and enforcement words in media headlines',
    missing: 'court orders and exchange disciplinary notices. NCLT/NCLAT matters now reach the lane only '
           + 'when the company itself files them under the exchange litigation category. SEBI orders reach a stock '
           + 'only when a listed company is named whole in the title; orders against persons and private '
           + 'firms are counted, not attributed.',
  },
  {
    n: 4, id: 'brokerage', name: 'Tier-1 brokerage rating & target',
    types: [],
    /* Only events built for this lane by fo-rules.brokerageEvents reach it; with
       no `types` and no `require`, anything else would match. */
    hintOnly: true,
    minScore: 8,
    /* Was NO_SOURCE until 2026-09-17. Measured over the archive: "target price" in
       70 unique headlines, "upgrade" in 53, Jefferies 84, Nomura 70 — e.g. "Apollo
       Tyres ... after UBS upgrades stock to Buy from Neutral" states broker, old
       and new rating. The first automated count said 0; a direct search showed it
       wrong. Media only, so PARTIAL — the broker note itself is never read. */
    status: 'PARTIAL',
    sources: ['media'],
    sees: 'media headlines that name a broker and a rating or target action (credit rating agencies excluded)',
    missing: 'the broker research notes themselves, with the date and the old and new rating and target. '
           + 'No free feed carries them; headlines state the old value only sometimes.',
  },
  {
    n: 5, id: 'pharma', name: 'Pharma / USFDA / global regulator',
    types: [T.REG],
    require: ['usfda', 'fda', 'form 483', '483', 'warning letter', 'import alert', 'oai', 'vai', 'recall',
              'recalls', 'anda', 'crl', 'inspection', 'inspections', 'approval', 'approvals', 'eir', 'observations'],
    minScore: 8,
    status: 'LIVE',
    sources: ['fdaRecalls', 'media'],
    sees: 'openFDA recall records for Indian firms (classification stated by the FDA), and FDA-shaped words '
        + 'in media headlines',
    missing: 'FDA inspection classifications (the database answers HTTP 401 without an FDA account) and '
           + 'warning letters / import alerts as documents. A Form 483 reported by media is not a final '
           + 'determination, and the headline rarely says which stage it is.',
  },
  {
    n: 6, id: 'india-macro', name: 'India macro / RBI / SEBI / policy',
    types: [],
    /* Not company events — this is index/sector level, so it does not use the
       deal detector's symbol gate. */
    sectorLane: true,
    require: ['rbi', 'repo rate', 'crr', 'sebi', 'budget', 'gst', 'duty', 'duties', 'tariff', 'tariffs', 'pli',
              'cabinet', 'policy', 'policies', 'ministry', 'dgft'],
    minScore: 8,
    status: 'LIVE',
    sources: ['rbi', 'sebi', 'media'],
    sees: 'RBI directions and policy releases (market operations filtered out), SEBI press releases, and '
        + 'policy words in media headlines, mapped to sectors',
    missing: 'PIB and Finance Ministry releases (PIB\'s RSS answers in Hindi with no publication time, so a '
           + 'row cannot be placed in a window). This lane is about sectors, so the F&O symbol gate does not '
           + 'apply to it, and the design does not say what should replace it.',
  },
  {
    n: 7, id: 'global-macro', name: 'Global macro / oil / FX / geopolitics',
    types: [],
    sectorLane: true,
    require: ['fed', 'federal reserve', 'fomc', 'cpi', 'payroll', 'payrolls', 'treasury yield', 'treasury yields',
              'crude', 'brent', 'wti', 'opec', 'dollar index', 'rupee', 'sanction', 'sanctions', 'tariff', 'tariffs',
              'war', 'wars'],
    minScore: 8,
    status: 'LIVE',
    sources: ['centralBanks', 'energy', 'fred', 'media'],
    sees: 'Fed, ECB and Bank of England releases and EIA reports that name a transmission channel, the '
        + 'measured size of the driver from FRED daily closes, and global keywords in Indian media',
    missing: 'OPEC and IMF releases (both answer HTTP 403), live intraday world prices (FRED is daily and one '
           + 'or more days behind), and US CPI/payroll release documents. The channel map is fixed and written '
           + 'down in fo-rules; nothing here estimates HOW MUCH a channel moves an Indian stock.',
  },
  {
    n: 8, id: 'flows', name: 'Index / passive flow / ownership / block deals',
    types: [T.CAPITAL],
    require: ['block deal', 'block deals', 'bulk deal', 'bulk deals', 'stake sale', 'stake sales', 'ofs', 'qip',
              'qips', 'pledge', 'pledged', 'pledges invoked', 'msci', 'ftse', 'index inclusion', 'index exclusion',
              'lock-in', 'lock-ins', 'promoter', 'promoters'],
    minScore: 8,
    status: 'LIVE',
    sources: ['nseDeals', 'media'],
    sees: 'NSE bulk and block deal disclosures (symbol, side, quantity and price as the exchange states them — '
        + 'value is arithmetic), and flow words in media headlines',
    missing: 'MSCI, FTSE and NSE index change announcements as documents, and shareholding / pledge filings. '
           + 'Estimated passive flow for an index change — the number that makes this lane actionable — is not '
           + 'derivable from any source here.',
  },
  {
    n: 9, id: 'confirm', name: 'Live price + volume + derivatives confirmation',
    types: [],
    confirmLane: true,
    minScore: 0,
    status: 'LIVE',
    sources: [],
    sees: 'the live option chain, spot, OI, IV and volume for NIFTY/BANKNIFTY/SENSEX, AND the '
        + 'single-stock option chain for a candidate symbol (strikes, OI, volume, ATM IV)',
    /* CLOSED 2026-09-11, and it was never a purchase.
     *
     * This field used to read "per-STOCK derivatives... the largest gap in the
     * design as built". The cause was upstox-connector.js pinning the chain to a
     * three-entry IKEY table of INDEX keys, while the broker endpoint accepts any
     * instrument_key — and all 210 F&O stocks already carry theirs in
     * data/stock-universe.json. Verified live on RELIANCE (40 strikes), TCS (44),
     * ABCAPITAL (26) and 360ONE (21), on the existing subscription. */
    missing: 'DIRECTION. The lane can now see whether a stock\'s own options are active, but it '
           + 'still does not check whether they moved in the catalyst\'s direction — deliberately. '
           + 'The catalyst direction is a media-derived sentiment, and pairing two weak signals '
           + 'produces a confident-looking one. Also: single-stock chains are fetched only for '
           + 'candidates that reach this lane, capped per scan, so a symbol past the cap reads '
           + 'UNEVALUABLE rather than NOT_CONFIRMED.',
  },
  {
    n: 10, id: 'commander', name: 'Big-movement commander / top-2 ranking',
    types: [],
    commanderLane: true,
    minScore: 8.5,
    status: 'LIVE',
    sources: [],
    sees: 'whatever lanes 1-8 produced this run',
    missing: 'nothing of its own — but it can only rank what reached it. A confident top-2 drawn from a '
           + 'field in which some lanes are PARTIAL or NO_SOURCE is the most misleading output this system '
           + 'could produce, so its verdict carries the field it ranked over.',
  },
]);

/* ── the status, computed from source health ─────────────────────────────────── */

/**
 * @param {object} lane
 * @param {object|null} health  { [sourceKey]: { ok, reason, lastOkAt } } — null before any scan
 * @returns {{status, declared, evaluated, sources, missingNow, why}}
 */
function laneStatusNow(lane, health) {
  const declared = lane.status;
  if (lane.confirmLane || lane.commanderLane) {
    return { status: declared, declared, evaluated: true, sources: [], missingNow: lane.missing,
             why: lane.confirmLane ? 'measured from the broker chain per candidate — see lane 9 rows'
                                   : 'ranks lanes 1-8; its field is stated with every verdict' };
  }
  if (!health) {
    return { status: declared, declared, evaluated: false, sources: [], missingNow: lane.missing,
             why: 'NOT EVALUATED — no scan has reported source health in this process yet. The DECLARED status '
                + 'is shown, and it is a claim about the design, not about right now.' };
  }
  const rows = (lane.sources || []).map((key) => {
    const s = SOURCES[key] || { name: key, tier: 'B' };
    const h = health[key];
    return { key, name: s.name, tier: s.tier, ok: !!(h && h.ok),
             reason: h ? (h.ok ? null : (h.reason || 'failing')) : 'not reported by this scan',
             lastOkAt: h && h.lastOkAt ? h.lastOkAt : null };
  });
  const a1 = rows.filter((r) => r.tier === 'A1');
  const b = rows.filter((r) => r.tier !== 'A1');
  const status = a1.some((r) => r.ok) ? 'LIVE' : b.some((r) => r.ok) ? 'PARTIAL' : 'NO_SOURCE';
  const failing = rows.filter((r) => !r.ok);
  const missingNow = [
    ...failing.map((r) => `NOT READING NOW — ${r.name}: ${r.reason}`),
    lane.missing,
  ].join(' · ');
  const why = status === 'LIVE'
    ? `a primary source answered: ${a1.filter((r) => r.ok).map((r) => r.name).join('; ')}`
    : status === 'PARTIAL'
      ? (a1.length ? `its primary source is not answering (${a1.map((r) => `${r.name}: ${r.reason}`).join('; ')}) — media only`
                   : 'it has no primary source; media only')
      : 'nothing it reads answered';
  return { status, declared, evaluated: true, degraded: status !== declared && rank(status) < rank(declared),
           sources: rows, missingNow, why };
}
const rank = (s) => ({ NO_SOURCE: 0, PARTIAL: 1, LIVE: 2 }[s] ?? 0);

/* ── the honest summary, computed rather than written down ──────────────────── */

/**
 * @param {object} [statusById]  { laneId: status } from laneStatusNow; declared statuses when absent
 */
function laneSummary(statusById) {
  const by = { LIVE: [], PARTIAL: [], NO_SOURCE: [] };
  for (const l of LANES) {
    const st = (statusById && statusById[l.id]) || l.status;
    (by[st] || by.NO_SOURCE).push(`${l.n} ${l.id}`);
  }
  return {
    total: LANES.length,
    live: by.LIVE.length, partial: by.PARTIAL.length, noSource: by.NO_SOURCE.length,
    byStatus: by,
    computed: !!statusById,
    note: `${by.LIVE.length} of ${LANES.length} lanes have a primary source${statusById ? ' answering at the last scan' : ' (declared — not yet evaluated)'}. `
        + 'A quiet PARTIAL or NO_SOURCE lane means "I cannot look", never "nothing happened".',
  };
}

/**
 * Fail loudly if a lane references an event class the detector no longer has.
 * A renamed EVENT_TYPE would otherwise make a lane silently match nothing — a
 * monitor that goes quiet for a reason nobody can see.
 */
function assertLaneTypes(eventTypes) {
  const known = new Set((eventTypes || []).map((e) => e.type));
  const bad = [];
  for (const l of LANES) for (const t of (l.types || [])) if (!known.has(t)) bad.push(`${l.id} → "${t}"`);
  return { ok: bad.length === 0, unknown: bad, known: [...known] };
}

/** Every declared source key exists in SOURCES — a typo would read as a permanently failing source. */
function assertLaneSources() {
  const bad = [];
  for (const l of LANES) for (const k of (l.sources || [])) if (!SOURCES[k]) bad.push(`${l.id} → "${k}"`);
  return { ok: bad.length === 0, unknown: bad };
}

/** One lane by id or number. */
const lane = (key) => LANES.find((l) => l.id === key || l.n === Number(key)) || null;

module.exports = { LANES, T, SOURCES, lane, laneSummary, laneStatusNow, assertLaneTypes, assertLaneSources };
