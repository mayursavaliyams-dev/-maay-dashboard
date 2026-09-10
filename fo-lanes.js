/* fo-lanes.js — the ten tasks of the monitoring design, defined honestly.
 *
 * `docs/116` researched the "INDIAN F&O BIG MOVEMENT" document and found the
 * uncomfortable half of the answer: **five of its ten tasks have no source in this
 * repository at all**, and the five that do have one read Tier B media, which that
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
 *   LIVE        a real source reaches it today. It can fire.
 *   PARTIAL     it fires on media keywords only. The document requires a Tier A1
 *               filing for this class and there is none, so a quiet lane here
 *               means nothing.
 *   NO_SOURCE   nothing reaches it. It is defined so the gap is visible and
 *               countable, and it never returns a candidate.
 *
 * `missing` names the Tier A1 source each lane would need. That list is the build
 * order for whoever adds sources next, and it is the honest answer to "why is this
 * lane quiet?".
 *
 * WHAT IS DELIBERATELY NOT HERE
 *
 * No lane invents a detector. Classification is `agents-engine.detectDealEvents`
 * and its `EVENT_TYPES`; scoring is `fo-monitor.materiality`; the F&O gate is
 * `fo-monitor.gate`. A lane is a filter over those plus a threshold plus an honest
 * label. Ten new detectors would be ten new things to be wrong about.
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
 * The ten lanes.
 *
 * `minScore` follows the document: >=8 for a lane, >=8.5 for the commander.
 * Both are judgements, not measurements, and every alert says so.
 */
const LANES = Object.freeze([
  {
    n: 1, id: 'reg30', name: 'Reg-30 / corporate catalyst',
    types: [T.MA, T.ORDER, T.CAPITAL],
    minScore: 8,
    status: 'LIVE',
    sees: 'media headlines classified as M&A, order wins and capital actions',
    missing: 'NSE/BSE corporate announcements (Reg-30 filings). Without them this is discovery, '
           + 'not confirmation, and a large order reported nowhere in the media is invisible.',
  },
  {
    n: 2, id: 'earnings', name: 'Earnings / guidance / concall shock',
    types: [T.RESULTS],
    minScore: 8,
    status: 'LIVE',
    sees: 'media headlines classified as results, profit and guidance',
    missing: 'exchange-filed results, investor presentations and concall transcripts. A headline '
           + 'saying "profit jumps" cannot tell a beat from a beat with weak guidance, which is '
           + 'the distinction the document asks for.',
  },
  {
    n: 3, id: 'governance', name: 'Fraud / governance / regulatory / legal',
    types: [T.REG],
    /* The REGULATORY class is broad — it also carries approvals. A lane about
       enforcement must not fire on a product approval, so it narrows by keyword. */
    require: ['probe', 'raid', 'show cause', 'penalty', 'ban', 'sebi', 'fraud', 'forensic',
              'nclt', 'insolvency', 'auditor', 'resign', 'ed ', 'cbi', 'sfio', 'whistleblower'],
    minScore: 8,
    status: 'PARTIAL',
    sees: 'enforcement-shaped words inside media headlines',
    missing: 'SEBI orders and circulars, NCLT/NCLAT filings, court orders, exchange notices. '
           + 'The document requires allegation, investigation, show-cause, interim order and '
           + 'final finding to be told apart — a headline usually cannot, and this lane does not.',
  },
  {
    n: 4, id: 'brokerage', name: 'Tier-1 brokerage rating & target',
    types: [],
    minScore: 8,
    status: 'NO_SOURCE',
    sees: 'nothing',
    missing: 'broker research notes, or a wire that reports them with old/new rating and old/new '
           + 'target. No feed here carries them. This lane is defined so the gap is countable; '
           + 'it never returns a candidate.',
  },
  {
    n: 5, id: 'pharma', name: 'Pharma / USFDA / global regulator',
    types: [T.REG],
    require: ['usfda', 'fda', 'form 483', '483', 'warning letter', 'import alert', 'oai', 'vai',
              'recall', 'anda', 'crl', 'inspection', 'approval'],
    minScore: 8,
    status: 'PARTIAL',
    sees: 'FDA-shaped words inside media headlines',
    missing: 'the FDA inspection-classification and warning-letter databases. The document is '
           + 'explicit that a Form 483 is not a final determination; a headline rarely says which '
           + 'stage it is, and this lane cannot supply it.',
  },
  {
    n: 6, id: 'india-macro', name: 'India macro / RBI / SEBI / policy',
    types: [],
    /* Not company events — this is index/sector level, so it does not use the
       deal detector at all. It reads sector-tagged news. */
    sectorLane: true,
    require: ['rbi', 'repo rate', 'crr', 'sebi', 'budget', 'gst', 'duty', 'tariff', 'pli',
              'cabinet', 'policy', 'ministry', 'dgft'],
    minScore: 8,
    status: 'PARTIAL',
    sees: 'policy words in media headlines, mapped to sectors rather than to F&O symbols',
    missing: 'RBI press releases, SEBI circulars, PIB and the Finance Ministry. Also: this lane '
           + 'is about indices and sectors, so the F&O symbol gate does not apply to it the way '
           + 'it does to lanes 1-5, and the design does not say what should replace it.',
  },
  {
    n: 7, id: 'global-macro', name: 'Global macro / oil / FX / geopolitics',
    types: [],
    sectorLane: true,
    require: ['fed', 'fomc', 'cpi', 'payroll', 'treasury yield', 'crude', 'brent', 'wti', 'opec',
              'dollar index', 'rupee', 'sanction', 'tariff', 'war'],
    minScore: 8,
    status: 'PARTIAL',
    sees: 'global keywords in Indian media headlines',
    missing: 'Federal Reserve releases, EIA/OPEC reports, and a transmission model. The document '
           + 'requires "a credible transmission channel to Indian equities" to be explained; '
           + 'nothing here can explain one, so this lane can flag but never argue.',
  },
  {
    n: 8, id: 'flows', name: 'Index / passive flow / ownership / block deals',
    types: [T.CAPITAL],
    require: ['block deal', 'bulk deal', 'stake sale', 'ofs', 'qip', 'pledge', 'msci', 'ftse',
              'index inclusion', 'index exclusion', 'lock-in', 'promoter'],
    minScore: 8,
    status: 'PARTIAL',
    sees: 'flow-shaped words in media headlines',
    missing: 'MSCI and NSE index announcements, exchange block/bulk-deal disclosures, and '
           + 'shareholding filings. Estimated passive flow — the number that makes this lane '
           + 'actionable — is not derivable from any source here.',
  },
  {
    n: 9, id: 'confirm', name: 'Live price + volume + derivatives confirmation',
    types: [],
    confirmLane: true,
    minScore: 0,
    status: 'LIVE',
    sees: 'the live option chain, spot, OI, IV and volume for NIFTY/BANKNIFTY/SENSEX',
    missing: 'per-STOCK derivatives. The chain here is index-only, so a single-stock catalyst '
           + 'from lanes 1-8 cannot be confirmed on its own futures/options — which is the '
           + 'confirmation the document actually asks for. This is the largest gap in the design '
           + 'as built, and it is in the one lane this repository is otherwise strongest at.',
  },
  {
    n: 10, id: 'commander', name: 'Big-movement commander / top-2 ranking',
    types: [],
    commanderLane: true,
    minScore: 8.5,
    status: 'LIVE',
    sees: 'whatever lanes 1-8 produced this run',
    missing: 'nothing of its own — but it can only rank what reached it, and five of the eight '
           + 'lanes feeding it are PARTIAL or NO_SOURCE. A confident top-2 drawn from a blind '
           + 'field is the most misleading output this system could produce, so its verdict '
           + 'carries the field it ranked over.',
  },
]);

/* ── the honest summary, computed rather than written down ──────────────────── */

function laneSummary() {
  const by = { LIVE: [], PARTIAL: [], NO_SOURCE: [] };
  for (const l of LANES) by[l.status].push(`${l.n} ${l.id}`);
  return {
    total: LANES.length,
    live: by.LIVE.length, partial: by.PARTIAL.length, noSource: by.NO_SOURCE.length,
    byStatus: by,
    note: `${by.LIVE.length} of ${LANES.length} lanes have a real source. A quiet PARTIAL or `
        + 'NO_SOURCE lane means "I cannot look", never "nothing happened".',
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

/** One lane by id or number. */
const lane = (key) => LANES.find((l) => l.id === key || l.n === Number(key)) || null;

module.exports = { LANES, T, lane, laneSummary, assertLaneTypes };
