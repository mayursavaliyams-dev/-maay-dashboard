'use strict';
/**
 * filing-events — turn exchange Reg-30 filings into the event shape the F&O
 * lanes already consume, WITHOUT guessing.
 *
 * WHY THIS IS NOT A DETECTOR
 *
 * `detectDealEvents` in agents-engine.js reads media headlines and infers an
 * event class from keywords: "bags order", "stake sale", "buyback". That is the
 * right tool for a headline, and it is the wrong tool here, because a filing
 * does not need inferring — **the exchange states the category itself**, and it
 * states which company filed it.
 *
 * That removes the two largest sources of error in the media path at once:
 *
 *   - classification    the exchange's own `desc`, not our keyword guess
 *   - attribution       the filer's symbol, not a company name matched out of prose
 *
 * WHAT IT REFUSES TO DO
 *
 * The endpoint returns only the most recent ~20 filings, so the full list of
 * exchange categories is [UNKNOWN] and cannot be enumerated from here. Two
 * snapshots on 2026-09-11 produced nine distinct categories between them.
 *
 * So the map below contains ONLY categories that were actually observed, and
 * anything else becomes `UNMAPPED` — kept, counted, and surfaced, never silently
 * dropped and never bent into the nearest-looking class. A wrong event class on a
 * Tier-A1 filing is worse than no event at all: it would carry the exchange's
 * authority into a claim the exchange did not make.
 *
 * `unmapped()` is therefore a WORKLIST, not an error. Whatever accumulates there
 * over a few sessions is exactly the set of categories still to be decided on.
 */

/* The lane event classes, from agents-engine.js EVENT_TYPES. Kept as literals
   because a typo here fails closed — `assertLaneTypes` already checks that every
   lane's class exists, and an unknown class simply never matches a lane. */
const T = {
  MA: 'M&A / STAKE',
  ORDER: 'ORDER / DEAL',
  REG: 'REGULATORY',
  CAPITAL: 'CAPITAL',
  RESULTS: 'RESULTS',
};

/**
 * OBSERVED categories only. `w` mirrors the weight agents-engine gives the same
 * class, so a filing and a headline about the same event do not score
 * differently for reasons unrelated to the event.
 */
const MAP = {
  'Bagging/Receiving of orders/contracts': { type: T.ORDER, w: 0.9 },
  'Options to purchase securities': { type: T.CAPITAL, w: 0.75 },
  'Record Date': { type: T.CAPITAL, w: 0.75 },
  /* Observed 2026-09-14 evening (docs/148). Only the unambiguous ones. */
  'Allotment of Securities': { type: T.CAPITAL, w: 0.75 },
  'Issue of Securities': { type: T.CAPITAL, w: 0.75 },
  'Action(s) taken or orders passed': { type: T.REG, w: 0.85 },
  /* Observed 2026-09-18 in the live worklist (17 undecided categories over 75
     filings). Only the four whose class the category NAMES on its own:
       Acquisition                      the word is the class
       Awarding of order(s)/contract(s) the twin of Bagging/Receiving above
       Alteration Of Capital ...-XBRL   the XBRL twin of Allotment/Issue of Securities
       Arrangements for ... tie up      'tie-up', 'partnership' and 'joint venture'
                                        are already ORDER/DEAL keywords in
                                        agents-engine, so a filing and a headline
                                        about the same tie-up now score alike.
     Weights mirror agents-engine EVENT_TYPES exactly (M&A 1.00, ORDER 0.90,
     CAPITAL 0.75) so the filing path and the media path cannot disagree about
     the same event for reasons unrelated to the event. */
  'Acquisition': { type: T.MA, w: 1.00 },
  'Awarding of order(s)/contract(s)': { type: T.ORDER, w: 0.9 },
  'Alteration Of Capital and Fund Raising-XBRL': { type: T.CAPITAL, w: 0.75 },
  'Arrangements for strategic, technical, manufacturing, or marketing tie up': { type: T.ORDER, w: 0.9 },
  /* Surfaced by the worklist on the very next scan, 2026-09-18 — which is what the
     worklist is for. The category names the class outright: a pending litigation or
     dispute the company itself says is material. Lane 3 asked for court matters and
     had no exchange source for them; this is one. */
  'Pendency of Litigation(s)/dispute(s) or the outcome impacting the Company': { type: T.REG, w: 0.85 },
  /* Observed 2026-09-18 PM. The feed emits 'Record Date' and 'Record Date Updates'
     for the same thing; the second spelling was landing in the worklist while the
     first produced events. Same class, same weight — a category that differs only
     by a word is not a new decision. */
  'Record Date Updates': { type: T.CAPITAL, w: 0.75 },
};

/**
 * Observed AND deliberately not events. Listing them separately is the point:
 * "we decided this is not a catalyst" and "we have never seen this" are
 * different states, and collapsing them would hide the second.
 */
const NOT_A_CATALYST = {
  'Copy of Newspaper Publication': 'a reprint of something already public',
  'Shareholders meeting': 'a meeting notice, not an outcome',
  'General Updates': 'the exchange\'s own catch-all — it carries no class to inherit',
  'Analysts/Institutional Investor Meet/Con. Call Updates':
    'a meeting intimation. The CONTENT of a concall can move a stock; the notice that one will '
    + 'happen does not, and this filing is the notice',
  'ESOP/ESOS/ESPS': 'employee option allotment — routine, and dilutive only at a scale this '
    + 'filing does not state',
  'Spurt in Volume': 'the EXCHANGE asking the company to explain a move that has ALREADY '
    + 'happened. Treating it as a catalyst would be trading the echo',
  /* Observed 2026-09-14 evening. */
  'Updates': 'a second catch-all beside General Updates — no class to inherit',
  'Press Release': 'the exchange mirror of a press release; the event it describes is filed under '
    + 'its own category, and that filing is the one to read',
  'Copy of Newspaper Publication ': 'a reprint of something already public (trailing-space variant seen in the feed)',
  /* Observed 2026-09-18. */
  'Trading Window': 'the insider-trading window closing under SEBI PIT. It is calendar-driven and '
    + 'filed by every company every quarter, so it carries no information about this one',
  'Disclosure Under Regulation 51': 'an LODR obligation that attaches to LISTED DEBT, not to the '
    + 'equity. It is filed on a schedule and states no equity event',
  /* Observed 2026-09-18 PM. */
  'Confirmation of Redemption/Payment of Interest and Principal': 'the company confirming it PAID a '
    + 'coupon or redeemed a bond on the due date. That is the debt calendar working as written; the '
    + 'equity event would be a MISSED payment, and a missed payment is not filed under this category',
};

/**
 * OBSERVED, AGREED TO BE POSSIBLY MATERIAL, AND STILL UNREADABLE HERE.
 *
 * A third state, added 2026-09-18, because two of them were being forced into
 * one. "Outcome of Board Meeting", "News Verification" and "Credit Rating" are
 * not non-events - a board outcome can be a results filing, a news verification
 * is the company confirming or denying a market rumour, a rating action moves a
 * stock. But the exchange's CATEGORY does not say which way, and the answer is
 * inside a PDF this pipeline does not open.
 *
 * Calling them NOT_A_CATALYST would be a lie about the market. Leaving them
 * UNMAPPED would be a lie about this file - they HAVE been looked at and decided
 * on. So they get their own verdict, they produce no event, and they are counted
 * where a reader can see them. That is the same refusal the rest of this file
 * makes, applied one level deeper: we will not state a class we cannot read.
 */
const NOT_READABLE_HERE = {
  'Outcome of Board Meeting': 'the catch-all every board decision lands in - results, dividend, '
    + 'fund raising, an appointment. Which one it is, is in the attachment',
  'News Verification': 'the exchange asking the company to confirm or deny a news item. The '
    + 'ANSWER is the event and it is in the attached reply, not in the category',
  'Credit Rating': 'a rating was disclosed; whether it went up or down is in the attachment. '
    + 'A credit action is also a debt event, which the equity lanes do not claim to cover',
  'Change in Auditors': 'an auditor RESIGNING mid-term is one of the loudest governance signals there '
    + 'is; a scheduled rotation under the Companies Act is routine and is filed under the same words. '
    + 'The category cannot tell them apart and the answer is in the attachment',
  'Credit Rating- Others': 'a second rating-agency variant the feed emits - same reason as Credit Rating',
  'Investor Presentation': 'the deck itself, filed as a PDF. Guidance often lives in it and this '
    + 'pipeline does not read PDFs, so the filing states only that a deck exists',
  'Analyst/Investor Meet Para A-XBRL': 'carries concall TRANSCRIPTS. The content of a concall moves '
    + 'stocks; the transcript is a PDF this pipeline does not read',
  'Appointment': 'a routine board appointment and a CEO or CFO change are filed under the same '
    + 'word. Which one it is, is in the attachment',
  'Change in Directors/KMP/SMP/Auditor/RTA': 'an AUDITOR RESIGNATION and a routine registrar change '
    + 'share this category. The first is a governance red flag lane 3 wants; the second is nothing. '
    + 'The category cannot tell them apart',
  'Change in Director(s)': 'the shorter variant the feed also emits - same reason',
};

/* STILL UNDECIDED ON PURPOSE, 2026-09-18 - the two the worklist kept:
 *   'Agreements'  a bare catch-all; the one observed example was "Agreement with
 *                 Media Company". It ranges from trivial to material and the
 *                 category says nothing.
 *   'Commencement of commercial production/operations'  material (new capacity
 *                 going live), but none of the five event classes describes it,
 *                 and bending it into the nearest one is what this file exists
 *                 to refuse. It needs a class before it can have a mapping. */

const TIER = 'A1';
const TIER_NOTE = 'exchange filing (Reg-30), not a media report. The company stated this to the '
  + 'exchange under a disclosure obligation, which is the top of the design\'s source hierarchy.';

/**
 * What the exchange's own category means, as ONE answer with FOUR states that
 * are never collapsed into each other:
 *
 *   NO_CATEGORY     the feed carried no `|SUBJECT:` marker. The class is not
 *                   guessed from the prose - a wrong class on a Reg-30 filing
 *                   would carry the exchange's authority into a claim it did
 *                   not make.
 *   NOT_A_CATALYST  observed, and DECIDED not to be an event, with the reason.
 *   UNREADABLE      observed, possibly material, and the category does not say
 *                   which way - the answer is in an attachment this pipeline
 *                   does not open. Produces no event, and is NOT the same claim
 *                   as "not a catalyst".
 *   MAPPED          observed and decided to be an event, with its class.
 *   UNMAPPED        never decided on. A worklist entry, not an error, and not
 *                   the same as "not a catalyst".
 *
 * Category strings are trimmed before lookup, exactly as toEvents() trims them,
 * so the two can never disagree about the same filing.
 */
/* Lookup is case-insensitive.
 *
 * The feed emits the same category with different capitalisation - 'Credit Rating'
 * and 'Credit rating' arrived within an hour of each other on 2026-09-18, and the
 * second one sat in the worklist as though it were a category nobody had ever
 * decided on. A decision about a category is a decision about the category, not
 * about how the exchange's CMS happened to capitalise it that minute.
 *
 * Nothing else is normalised. 'Record Date' and 'Record Date Updates' still need
 * their own entries, because those are different words and might one day mean
 * different things - collapsing them would be the guess this file refuses. */
const _ci = (m) => {
  const out = new Map();
  for (const k of Object.keys(m)) out.set(k.trim().toLowerCase(), k);
  return out;
};
const MAP_CI = _ci(MAP);
const NOT_A_CATALYST_CI = _ci(NOT_A_CATALYST);
const NOT_READABLE_CI = _ci(NOT_READABLE_HERE);
const lookup = (ci, src, cat) => { const k = ci.get(cat.toLowerCase()); return k === undefined ? undefined : src[k]; };

function classify(category) {
  const cat = String(category === null || category === undefined ? '' : category).trim();
  if (!cat) {
    return { category: null, verdict: 'NO_CATEGORY', type: null, weight: null, tier: null,
             why: 'the filing carried no category marker; its class is UNKNOWN and is not inferred from the text' };
  }
  const nac = lookup(NOT_A_CATALYST_CI, NOT_A_CATALYST, cat);
  if (nac) {
    return { category: cat, verdict: 'NOT_A_CATALYST', type: null, weight: null, tier: null, why: nac };
  }
  const nrh = lookup(NOT_READABLE_CI, NOT_READABLE_HERE, cat);
  if (nrh) {
    return { category: cat, verdict: 'UNREADABLE', type: null, weight: null, tier: null, why: nrh };
  }
  const hit = lookup(MAP_CI, MAP, cat);
  if (hit) {
    return { category: cat, verdict: 'MAPPED', type: hit.type, weight: hit.w, tier: TIER, why: TIER_NOTE };
  }
  return { category: cat, verdict: 'UNMAPPED', type: null, weight: null, tier: null,
           why: 'this category has never been decided on. It is kept and counted so the decision can be made; '
              + 'it is NOT the same as having decided it is not a catalyst' };
}

class FilingEvents {
  constructor() {
    this._unmapped = new Map();     // category -> { count, lastSymbol, lastAt }
    this._stats = { seen: 0, mapped: 0, notCatalyst: 0, unreadable: 0, unmapped: 0, noTime: 0 };
  }

  /**
   * @param {Array} filings rows from nse-announcements.js
   * @param {object} [opts] { now, maxAgeH } — maxAgeH mirrors detectDealEvents' 24h
   * @returns {Array} events in the shape fo-monitor.scan() consumes
   */
  toEvents(filings, opts = {}) {
    const now = opts.now || Date.now();
    const maxAgeH = opts.maxAgeH || 24;
    const cut = now - maxAgeH * 3600000;
    const out = [];

    for (const f of filings || []) {
      if (!f || !f.symbol) continue;
      this._stats.seen++;

      /* A filing with no readable time is NOT dropped and NOT dated. It is
         counted and skipped for the age window only, because "how fresh" is the
         whole question a catalyst feed answers and a guessed answer is worse
         than an absent one. */
      if (f.at === null) { this._stats.noTime++; continue; }
      if (f.at < cut) continue;

      const cat = String(f.category || '').trim();

      if (lookup(NOT_A_CATALYST_CI, NOT_A_CATALYST, cat)) { this._stats.notCatalyst++; continue; }
      if (lookup(NOT_READABLE_CI, NOT_READABLE_HERE, cat)) { this._stats.unreadable++; continue; }

      const hit = lookup(MAP_CI, MAP, cat);
      if (!hit) {
        this._stats.unmapped++;
        const prev = this._unmapped.get(cat) || { count: 0 };
        this._unmapped.set(cat, {
          count: prev.count + 1, lastSymbol: f.symbol, lastAt: f.at, example: f.text || null,
        });
        continue;
      }

      this._stats.mapped++;
      out.push({
        /* Stable, and carrying nothing mutable — the same rule fo-monitor's own
           id follows. The exchange's seq_id is its identity. */
        id: `nsefiling:${f.seq || `${f.symbol}:${f.at}`}`,
        title: `${f.symbol} — ${cat}${f.text ? ': ' + String(f.text).slice(0, 140) : ''}`,
        url: f.attachment || null,
        source: 'NSE corporate announcements',
        ts: f.at,
        eventType: hit.type,
        eventWeight: hit.w,
        /* THE SYMBOL IS THE FILER. No name-matching, no NER, no ambiguity
           between "Reliance Industries" and "Reliance Power" — the exchange says
           who filed. This is the single biggest quality difference from the
           media path. */
        stocks: [f.symbol],
        sectors: f.industry ? [f.industry] : [],
        /* NOT scored. A filing states a fact; it does not state a direction, and
           inventing one here would put a sentiment on an exchange document. The
           neutral default matches what agents-engine uses for an unscored item. */
        sentiment: { score: 0, label: 'NEUTRAL', confidence: 35 },
        impactScore: 0,
        sourceWeight: 1,
        tier: TIER,
        tierNote: TIER_NOTE,
        filingCategory: cat,
      });
    }

    out.sort((a, b) => b.ts - a.ts);
    return out;
  }

  /** The worklist: categories seen but not yet decided on. */
  unmapped() {
    return [...this._unmapped.entries()]
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.count - a.count);
  }

  status() {
    const u = this.unmapped();
    return {
      stats: { ...this._stats },
      mappedCategories: Object.keys(MAP).length,
      notCatalystCategories: Object.keys(NOT_A_CATALYST).length,
      unreadableCategories: Object.keys(NOT_READABLE_HERE).length,
      unreadableNote: 'categories that ARE possibly material but whose direction lives in an '
        + 'attachment this pipeline does not read. They produce no event, and their silence is '
        + 'not evidence that nothing happened.',
      unmappedCategories: u.length,
      unmapped: u.slice(0, 20),
      note: u.length
        ? `${u.length} exchange category(ies) have no decision yet. They produced NO events — this `
          + 'is a worklist, not a failure, and it is the honest cost of refusing to guess.'
        : null,
      coverageNote: 'the endpoint returns only the latest ~20 filings, so the full category list '
        + 'cannot be enumerated from here. The map grows from what is actually observed.',
    };
  }
}

module.exports = { FilingEvents, MAP, NOT_A_CATALYST, NOT_READABLE_HERE, TIER, TIER_NOTE, T, classify };
