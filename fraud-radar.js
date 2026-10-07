'use strict';
/**
 * fraud-radar — the earliest PUBLIC sign that something is wrong inside a company,
 * and a ledger that writes each sign down so it can be judged later.
 *
 * ── WHAT THIS DOES NOT DO, AND WILL NOT ────────────────────────────────────────
 *
 *   It cannot find a fraud the company has not disclosed. Anything a manager, a CEO
 *   or an internal team is still hiding is, by definition, unpublished price-sensitive
 *   information. Obtaining it and trading on it is insider trading under the SEBI
 *   (Prohibition of Insider Trading) Regulations, 2015 — for the person who passes it
 *   and for the person who trades on it. No feature here tries to reach it, and none
 *   should be added.
 *
 *   What CAN be caught is the moment the thing becomes public — and in India that is
 *   often early, because SEBI LODR Regulation 30 forces a listed company to tell the
 *   exchange about a fraud by an employee or a promoter, a default, a search by a tax
 *   or enforcement agency, an auditor resigning, a forensic audit, or an order against
 *   it. That filing usually lands hours before the story is written. This module reads
 *   those channels and marks them, so the operator sees the filing and not the echo.
 *
 * ── WHAT IT REFUSES TO SAY ─────────────────────────────────────────────────────
 *
 *   It never says the share will fall, and never suggests a put. Two measurements in
 *   this repository forbid it: docs/160 found that of 187 moves of 5% or more, only 3
 *   had a genuine earlier news cause, and docs/164 found that direction from an event
 *   class is unsupported (59.4% against a 53.1% null on 32 rows). A red flag here is a
 *   FACT THAT WAS PUBLISHED, with its time and its source. Whether it is worth trading
 *   is exactly what the ledger below is for: every signal is written down with the
 *   price at the time, so the question can be ANSWERED later instead of assumed now.
 */
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./data-paths');
const enforcement = require('./enforcement-news');

const IST_MS = 330 * 60e3;
const istDate = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

/**
 * The classes, in the order they are tested. Each one names the channel it comes from,
 * so a reader can see whether the company said it or an outlet did.
 */
const CLASSES = [
  { id: 'FRAUD_DISCLOSED', name: 'fraud disclosed by the company',
    re: /\b(?:fraud|defalcation|misappropriat(?:ion|ed)|embezzl(?:ement|ed)|siphon(?:ing|ed)|forgery|falsification|misstatement)\b/i,
    why: 'LODR Regulation 30 requires a listed company to disclose a fraud by an employee, a promoter or a key person' },
  { id: 'FORENSIC_AUDIT', name: 'forensic audit',
    re: /\bforensic audit\b|\bspecial audit ordered\b/i,
    why: 'a forensic audit is ordered when the ordinary audit is not trusted' },
  { id: 'AUDITOR_EXIT', name: 'auditor resigned',
    re: /\b(?:statutory |joint |internal )?auditors?\b[^.]{0,40}\b(?:resign(?:s|ed|ation)?|quits?|steps? down|withdraw(?:s|n)?)\b|\bresignation of (?:the )?(?:statutory |joint )?auditors?\b/i,
    why: 'an auditor leaving mid-term is the single most-watched governance signal' },
  { id: 'SEARCH_SEIZURE', name: 'search or seizure by an agency',
    re: /\b(?:search (?:and |or )?seizure|search operation|raids?|survey under section|summons?)\b/i,
    why: 'a search by a tax or enforcement agency is disclosable under Regulation 30' },
  { id: 'KEY_PERSON_EXIT', name: 'a key person resigned',
    re: /\b(?:ceo|cfo|managing director|whole[- ]time director|independent director|company secretary|chief financial officer|chief executive)\b[^.]{0,40}\b(?:resign(?:s|ed|ation)?|quits?|steps? down)\b|\bresignation of\b[^.]{0,40}\b(?:ceo|cfo|managing director|whole[- ]time director|independent director|company secretary)\b/i,
    why: 'a sudden exit of a key person can precede a disclosure; on its own it is not an accusation of anything' },
  { id: 'DEFAULT', name: 'payment default',
    /* Headlines write this both ways round: "defaults in payment of interest" and
       "payment default on NCDs". Both count; the second used to be missed. */
    re: /\bdefault(?:s|ed)? (?:in|on|of) (?:payment|repayment|interest|principal|ncds?|debentures?|loans?|bonds?|dues)\b|\b(?:payment|interest|principal|debt|loan|repayment) default\b|\bwilful defaulter\b|\bdelay in (?:payment|repayment)\b/i,
    why: 'a default on debt is disclosable, and is a fact about cash, not an opinion' },
  { id: 'INSOLVENCY', name: 'insolvency or NCLT',
    re: /\b(?:insolvency|nclt|cirp|corporate insolvency resolution|liquidation|moratorium under section)\b/i,
    why: 'admission to insolvency changes who controls the company' },
  { id: 'REGULATOR_ACTION', name: 'regulator or agency action',
    re: /\b(?:sebi|rbi|enforcement directorate|cbi|sfio|income tax department|dggi|cci|irdai)\b[^.]{0,60}\b(?:order|orders|penalty|penalt|bars?|debars?|show cause|notice|probe|investigat|attach|impound|freeze)\w*/i,
    why: 'an action by a regulator, stated by the regulator or by the company' },
  { id: 'RATING_GOVERNANCE', name: 'rating cut citing governance or liquidity',
    re: /\b(?:crisil|icra|care ratings|india ratings|fitch|brickwork|acuite)\b[^.]{0,60}\b(?:downgrade|downgrades|downgraded)\b[^.]{0,80}\b(?:governance|liquidity|delay|default|disclosure|management)\b/i,
    why: 'a rating agency naming governance or liquidity is reading the same books the auditor reads' },
  { id: 'WHISTLEBLOWER', name: 'whistleblower complaint',
    re: /\bwhistle ?blower\b|\banonymous complaint\b/i,
    why: 'a complaint is an allegation by one person; nothing is established by it' },
  { id: 'SHORT_SELLER', name: 'short-seller report',
    re: /\bshort[- ]seller\b|\bhindenburg\b|\bviceroy research\b|\bmuddy waters\b/i,
    why: 'a short seller profits if the price falls, which is a stated interest, not a neutral report' },
  { id: 'DELAYED_RESULTS', name: 'results delayed or not filed',
    re: /\b(?:delay(?:s|ed|ing)?|deferment|defers?|postpone\w*|non[- ]submission)\b[^.]{0,40}\b(?:financial results|annual report|audited results|quarterly results)\b/i,
    why: 'accounts that cannot be filed on time are a fact about the accounts' },
  { id: 'SURVEILLANCE', name: 'exchange surveillance list',
    /* "ASM Technologies share price hits record high" is a COMPANY called ASM, and the
       bare abbreviation caught it (archive, 2026). The abbreviation now needs the
       framework named beside it. */
    re: /\badditional surveillance measure\b|\bgraded surveillance measure\b|\bunder (?:the )?(?:asm|gsm)(?: framework| list)?\b|\b(?:asm|gsm) (?:framework|list|stage \d)\b|\bsurveillance measure\b/i,
    why: 'the exchange itself has put the stock under extra surveillance' },
];

/* Wording that carries a red-flag word while being about something else entirely. */
const NOT_A_FLAG = [
  { re: /\bfraud (?:management|detection|prevention|analytics|solutions?|platform|protection|monitoring)\b|\banti-fraud\b/i, why: 'a fraud-prevention product, not a fraud' },
  { re: /\b(?:appoints?|appointment of|re-?appoint\w*)\b[^.]{0,30}\b(?:auditors?|ceo|cfo|managing director)\b/i, why: 'an appointment, not an exit' },
  { re: /\b(?:retirement|retires|superannuation|completion of (?:his|her|the) (?:term|tenure))\b/i, why: 'a term ending, not a sudden exit' },
  { re: /\bsees? no (?:fraud|wrongdoing|irregularit)/i, why: 'the authority said it found nothing' },
  { re: /\b(?:proposes?|mulls?|plans to|consultation paper|draft (?:rules|norms))\b/i, why: 'rule-making, not an action against a company' },
  /* "ITC fraud worth Rs 74,782 crore detected in FY26" is INPUT TAX CREDIT fraud across
     the GST system, and the headline was filed under ITC the cigarette company by the
     name matcher. The tax term is excluded by name. */
  { re: /\binput tax credit\b|\bitc (?:fraud|claims?|availment|refund)\b|\bfake itc\b/i, why: 'input tax credit under GST, not the company named ITC' },
  /* A whole sector or the market as a whole, not one company. */
  { re: /\b(?:banking system|across the sector|industry[- ]wide|nationwide|countrywide|in the country)\b[^.]{0,30}\bfraud\b/i, why: 'a sector-wide figure, not one company' },
];

const OFFICIAL = new Set(['A1']);

/**
 * Is this item a red flag? Returns null when it is not.
 * @param {object} item  a stock-news item (media or filing), already enforcement-tagged
 */
function classify(item) {
  if (!item || !item.title) return null;
  const text = norm(`${item.title}${item.category ? ' — ' + item.category : ''}${item.summary && item.tier === 'A1' ? ' — ' + item.summary : ''}`);
  for (const n of NOT_A_FLAG) if (n.re.test(text)) return null;
  const hit = CLASSES.find((c) => c.re.test(text));
  if (!hit) return null;

  const official = OFFICIAL.has(item.tier) || item.kind === 'FILING';
  const enf = item.enforcement || enforcement.tag(item);
  /* Severity is about HOW SURE the fact is, never about how big a move might be.
     Official + a decided stage is the top; an outlet's report of an allegation is not. */
  /* A CLOSURE IS NOT A RED FLAG. "Sebi drops fraud, disclosure charges in the Max-Axis
     case" carries every fraud word and means the opposite. It is kept — the operator
     should see that a case ended — but it is marked closed, dropped to the lowest
     severity, and never alerted. */
  const closed = !!(enf && enf.status === 'CLOSED');
  const decided = enf && (enf.status === 'ORDERED');
  const severity = closed ? 'CLOSED'
    : official && (decided || hit.id === 'FRAUD_DISCLOSED' || hit.id === 'DEFAULT' || hit.id === 'FORENSIC_AUDIT' || hit.id === 'AUDITOR_EXIT') ? 'HIGH'
      : official || decided ? 'MEDIUM' : 'LOW';
  return {
    class: hit.id, name: closed ? `${hit.name} — the matter was CLOSED` : hit.name, why: hit.why, severity, closed,
    channel: official ? 'the company\'s own filing to the exchange' : `a media report (${item.sourceName || item.source || 'outlet'})`,
    stage: enf ? enf.stage : null, status: enf ? enf.status : null,
    authorities: enf ? enf.authorityNames : [],
    affectsCode: enf ? enf.affectsCode : null, penalty: enf ? enf.penalty : null,
    claimNote: enf && enf.status === 'CLAIMED' ? 'claimed, not decided' : null,
    limit: 'a published fact with its time and source. It says nothing about what the share price will do, '
         + 'and nothing here is a suggestion to buy a put or anything else.',
  };
}

/** Every red flag in a list of news items, newest first. */
function scan(items, { now = Date.now(), hours = 48 } = {}) {
  const cut = now - hours * 3600000;
  const out = [];
  for (const it of items || []) {
    const t = Date.parse(it.publishedAt || it.capturedAt || 0);
    if (!Number.isFinite(t) || t < cut) continue;
    const f = classify(it);
    if (!f) continue;
    out.push({ at: new Date(t).toISOString(), id: it.id, symbols: it.symbols || [], title: it.title, url: it.url || null,
               source: it.sourceName || it.source || null, tier: it.tier, flag: f });
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/* ── the ledger: the one part of this file that touches disk ───────────────── */

/**
 * Every red flag written down when it was seen, with the stock's price at that
 * moment, so that "was this worth trading?" can be MEASURED later instead of argued.
 * Append-only; a correction is a new row.
 */
class FraudLedger {
  constructor(opts = {}) {
    this.dir = opts.dir || dataDir('fraud-signals', 'FRAUD_SIGNALS_DIR');
    this._now = opts.now || (() => Date.now());
    this._day = null; this._seen = new Set();
    this.stats = { written: 0, skippedSeen: 0, writeErrors: 0, lastWriteError: null, lastWriteAt: null, bySeverity: {} };
  }
  file(day = istDate(this._now())) { return path.join(this.dir, `${day}.jsonl`); }
  _rollDay(day) {
    if (this._day === day) return;
    this._day = day; this._seen = new Set();
    const f = this.file(day);
    if (!fs.existsSync(f)) return;
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      if (!line) continue;
      try { const o = JSON.parse(line); if (o && o.key) this._seen.add(o.key); } catch (parseErr) { /* counted on read */ }
    }
  }
  /**
   * @param {object[]} signals  scan() output
   * @param {Map} [context]     symbol → { spot, atmStrike, ce, pe, at } at the time
   */
  record(signals, context = null, now = this._now()) {
    const day = istDate(now);
    this._rollDay(day);
    const lines = [];
    for (const s of signals || []) {
      for (const sym of s.symbols.length ? s.symbols : ['(no F&O stock)']) {
        const key = `${s.id}|${sym}`;
        if (this._seen.has(key)) { this.stats.skippedSeen++; continue; }
        const ctx = context && context.get ? context.get(sym) || null : null;
        lines.push(JSON.stringify({ v: 1, key, day, writtenAt: new Date(now).toISOString(), at: s.at,
          symbol: sym, id: s.id, title: s.title, url: s.url, source: s.source, tier: s.tier,
          class: s.flag.class, severity: s.flag.severity, stage: s.flag.stage, status: s.flag.status,
          channel: s.flag.channel, authorities: s.flag.authorities, penalty: s.flag.penalty,
          /* the price AT THE MOMENT the flag was seen — null when the stock was not swept */
          price: ctx ? { spot: ctx.spot ?? null, atmStrike: ctx.atmStrike ?? null, ce: ctx.ce ?? null, pe: ctx.pe ?? null, readAt: ctx.at ?? null } : null,
          priceWhy: ctx ? null : 'the stock had not been swept when this flag was seen, so no price is recorded — none is invented',
          resolution: null,
          resolutionNote: 'filled later by a resolve pass: what the share and the option premium did afterwards. Until then this row is a question, not an answer.' }));
        this._seen.add(key);
        this.stats.written++;
        this.stats.bySeverity[s.flag.severity] = (this.stats.bySeverity[s.flag.severity] || 0) + 1;
      }
    }
    if (!lines.length) return { written: 0, day, error: null };
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.appendFileSync(this.file(day), lines.join('\n') + '\n');
      this.stats.lastWriteAt = new Date(now).toISOString(); this.stats.lastWriteError = null;
      return { written: lines.length, day, error: null };
    } catch (e) {
      this.stats.written -= lines.length; this.stats.writeErrors++; this.stats.lastWriteError = e.message;
      for (const l of lines) { try { this._seen.delete(JSON.parse(l).key); } catch (_) { /* the line we just built */ } }
      return { written: 0, day, error: e.message };
    }
  }
  read(day = istDate(this._now())) {
    const f = this.file(day);
    if (!fs.existsSync(f)) return { day, rows: [], badLines: 0, exists: false };
    const rows = []; let bad = 0;
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      if (!line) continue;
      try { rows.push(JSON.parse(line)); } catch (parseErr) { bad++; }
    }
    return { day, rows, badLines: bad, exists: true };
  }
  days() {
    if (!fs.existsSync(this.dir)) return [];
    return fs.readdirSync(this.dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map((f) => f.slice(0, 10)).sort();
  }
  history(symbol, { days = 60, now = this._now() } = {}) {
    const sym = String(symbol || '').toUpperCase();
    const rows = []; const missing = [];
    for (let i = 0; i < days; i++) {
      const d = istDate(now - i * 86400000);
      const r = this.read(d);
      if (!r.exists) { missing.push(d); continue; }
      for (const x of r.rows) if (x.symbol === sym) rows.push(x);
    }
    rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    return { symbol: sym, days, rows, missingDays: missing.length,
             note: rows.length ? null : 'no red flag recorded for this stock in the window — that is "nothing was published and seen", not "nothing is wrong"' };
  }
  status() {
    const all = this.days();
    const today = this.read(istDate(this._now()));
    const unresolved = today.rows.filter((r) => !r.resolution).length;
    return { dir: this.dir, days: all.length, firstDay: all[0] || null, lastDay: all[all.length - 1] || null,
             todayRows: today.rows.length, todayUnresolved: unresolved, ...this.stats,
             rule: 'one row per flag per stock, written when it was seen, with the price at that moment. '
                 + 'Append-only, and never a claim about what the price will do.' };
  }
}

module.exports = { classify, scan, FraudLedger, CLASSES, NOT_A_FLAG, istDate };
