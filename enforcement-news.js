'use strict';
/**
 * enforcement-news — which news items are a GOVERNMENT / REGULATOR action or a
 * FRAUD allegation, and which stage they are at. Pure: no I/O, no clock.
 *
 * WHY IT IS NOT A NEW VOCABULARY
 *
 *   fo-rules.js already reads the enforcement STAGE from a headline, and every
 *   phrase in it was checked against 64 days of the news archive and the live
 *   primary feeds (its own header lists the traps: "Sebi drops probe" is a
 *   closure, "SAT sets aside" is an outcome, "Crisil Ratings upgrades" is not a
 *   regulator). This module adds only two things fo-rules does not answer:
 *
 *     WHO is acting  — SEBI, RBI, ED, CBI, SFIO, the tax department, GST/DGGI,
 *                      CCI, NCLT/NCLAT, SAT, a court, MCA/RoC, the police, the
 *                      exchange itself. Named, not guessed.
 *     WHAT KIND      — fraud, tax, default/insolvency, disclosure lapse, or other
 *                      legal. The kind is read from the words used, and is UNCLEAR
 *                      when none appear.
 *
 * WHAT IT REFUSES
 *
 *   · An ALLEGATION is never shown as a finding. The stage decides the wording:
 *     a probe, a complaint or a show-cause notice is "claimed, not decided"; only
 *     an order is "decided", and a closure says the matter was dropped.
 *   · It never says what a stock will do. docs/164 measured that direction from
 *     an event class is unsupported (59.4% against a 53.1% null on 32 rows).
 *   · "ED" as two letters is not the Enforcement Directorate. Only the full name,
 *     or E.D. / ED as its own capitalised word next to an action, counts.
 *   · The exchange's own F&O ban list contains the word "ban" and is not an
 *     enforcement action against the company. It is excluded by name.
 *   · A rating agency is not a regulator ("Crisil Ratings downgrades" is not an
 *     order), and an IPO approval is not enforcement (fo-rules drops those).
 */

const foRules = require('./fo-rules');

const norm = (s) => String(s == null ? '' : s).replace(/[‘’′]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
const low = (s) => norm(s).toLowerCase();
const w = (words) => new RegExp(`\\b(?:${words.join('|')})\\b`, 'i');

/** Who is acting. Each entry: the label, and how its name may appear. */
const AUTHORITIES = [
  { id: 'SEBI', name: 'SEBI (market regulator)', re: w(['sebi', 'securities and exchange board']) },
  { id: 'RBI', name: 'RBI (central bank)', re: w(['rbi', 'reserve bank of india']) },
  /* "ED" alone is a word in ordinary prose; the full name, or the abbreviation as
     its own capitalised token beside an enforcement word, is required. */
  { id: 'ED', name: 'Enforcement Directorate', re: /\benforcement directorate\b/i,
    reRaw: /\bED\b(?=[^.]{0,60}\b(?:probe|probes|raid|raids|search|searches|summons|attaches|attached|attachment|chargesheet|charge sheet|case|arrest|arrests|questioning|notice)\b)/ },
  { id: 'CBI', name: 'CBI', re: w(['cbi', 'central bureau of investigation']) },
  { id: 'SFIO', name: 'SFIO (serious fraud office)', re: w(['sfio', 'serious fraud investigation office']) },
  { id: 'TAX', name: 'Income Tax department', re: w(['income tax department', 'i-t department', 'it department', 'income-tax department', 'cbdt']) },
  { id: 'GST', name: 'GST / DGGI', re: w(['dggi', 'gst authorities', 'gst department', 'gst intelligence']) },
  { id: 'CUSTOMS', name: 'Customs / DRI', re: w(['dri', 'directorate of revenue intelligence', 'customs department']) },
  { id: 'CCI', name: 'CCI (competition)', re: w(['cci', 'competition commission']) },
  { id: 'NCLT', name: 'NCLT / NCLAT', re: w(['nclt', 'nclat']) },
  { id: 'SAT', name: 'SAT (appeals tribunal)', re: w(['sat', 'securities appellate tribunal']) },
  { id: 'COURT', name: 'a court', re: w(['supreme court', 'high court', 'district court', 'sessions court', 'tribunal']) },
  { id: 'MCA', name: 'MCA / Registrar of Companies', re: w(['ministry of corporate affairs', 'registrar of companies', 'roc']) },
  { id: 'POLICE', name: 'police / FIR', re: w(['fir', 'police', 'eow', 'economic offences wing', 'lookout circular']) },
  { id: 'EXCHANGE', name: 'the exchange (NSE / BSE)', re: w(['nse', 'bse']) },
  { id: 'IRDAI', name: 'IRDAI (insurance)', re: w(['irdai']) },
  { id: 'CAG', name: 'CAG (auditor general)', re: w(['cag', 'comptroller and auditor general']) },
];

/** What kind of matter. First match wins, so the gravest wording is kept. */
const KINDS = [
  { id: 'FRAUD', name: 'fraud allegation', re: w(['fraud', 'frauds', 'fraudulent', 'scam', 'ponzi', 'siphoning', 'siphoned',
    'misappropriation', 'misappropriated', 'embezzlement', 'embezzled', 'forgery', 'forged', 'fake invoices', 'bogus',
    'round-tripping', 'round tripping', 'diversion of funds', 'fund diversion', 'insider trading', 'front-running',
    'front running', 'price manipulation', 'market manipulation', 'manipulation', 'cheating', 'money laundering',
    'pmla', 'wilful defaulter', 'wilful default']) },
  { id: 'TAX', name: 'tax matter', re: w(['tax evasion', 'tax demand', 'tax notice', 'gst demand', 'gst notice',
    'assessment order', 'tax dispute', 'tax liability', 'show cause notice', 'undisclosed income']) },
  { id: 'INSOLVENCY', name: 'default / insolvency', re: w(['insolvency', 'ibc', 'bankruptcy', 'liquidation', 'moratorium',
    'defaults', 'default', 'defaulted', 'npa', 'non-performing', 'resolution plan', 'corporate insolvency']) },
  { id: 'DISCLOSURE', name: 'disclosure or compliance lapse', re: w(['non-compliance', 'noncompliance', 'disclosure lapse',
    'lodr', 'listing obligations', 'late filing', 'delayed disclosure', 'regulatory lapse', 'violation', 'violations',
    'contravention', 'breach of regulations']) },
  { id: 'AUDIT', name: 'auditor / accounts', re: w(['forensic audit', 'auditor resigns', 'auditor resignation',
    'qualified opinion', 'adverse opinion', 'restatement', 'accounting irregularities', 'whistleblower']) },
];

/* An enforcement word in its own right: enough to look at the item even when no
   authority is named ("forensic audit ordered", "whistleblower complaint"). */
const ACTION = w(['probe', 'probes', 'probed', 'investigation', 'investigates', 'investigating', 'raid', 'raids',
  'searches', 'summons', 'show cause', 'show-cause', 'scn', 'penalty', 'penalties', 'fined', 'fines', 'debars',
  'debarred', 'barred', 'bars', 'banned', 'restrains', 'impounds', 'freezes', 'attaches', 'attachment',
  'chargesheet', 'charge sheet', 'fir', 'arrest', 'arrested', 'convicted', 'conviction', 'order', 'orders',
  'notice', 'notices', 'allegation', 'allegations', 'alleged', 'alleges', 'accuses', 'accused', 'complaint',
  'forensic audit', 'whistleblower', 'quashes', 'sets aside', 'exonerates', 'insolvency', 'fraud']);

/* Phrases that carry an enforcement word but are not an action against the company. */
const NOT_ENFORCEMENT = [
  /* the exchange's own derivatives ban list — our own product shows it as BAN */
  { re: /\b(?:f&o|fno|futures and options|derivatives?) ban\b|\bban (?:list|period)\b|\bban on trading in\b/i, why: 'the exchange F&O ban list, not an action against the company' },
  { re: /\bban(?:s|ned)? (?:on )?(?:exports?|imports?|sugar|wheat|rice|onion|crypto|firecrackers?|single-use plastic)\b/i, why: 'a policy ban on a product, not an action against the company' },
  { re: /\b(?:crisil|icra|care ratings|india ratings|fitch|moody|s&p|brickwork)\b[^.]{0,40}\b(?:upgrades?|downgrades?|affirms?|assigns?|reaffirms?|revises?)\b/i, why: 'a credit rating action, not a regulator' },
  { re: /\b(?:price band|drhp|ipo papers|files ipo|sebi nod|sebi approval|gets approval for)\b/i, why: 'an approval or an offer document, not enforcement' },
  { re: /\border book\b|\border (?:win|wins|inflow|inflows)\b|\bbags? (?:an )?order\b|\breceives? order (?:worth|of|for)\b|\border worth\b/i, why: 'a business order won, not a regulator\'s order' },
  { re: /\bpenalty (?:shootout|corner|kick)\b/i, why: 'sport, not a fine' },
  /* RULE-MAKING IS NOT ENFORCEMENT. A regulator writing rules uses the same nouns as a
     regulator punishing someone, and all of these are in the archive. */
  { re: /\b(?:proposes?|proposal|mulls?|plans to|pitches?|notifies|revises?|revamps?|relaxes|eases|tightens|widens|seeks (?:views|comments|public|feedback)|consultation paper|discussion paper|draft (?:rules|norms|framework)|may allow|framework for|guidelines for|norms for)\b/i,
    why: 'rule-making or a proposal, not an action against a company' },
  /* THE AUTHORITY SAYING THERE IS NOTHING: "Sebi sees no manipulation in closing auction". */
  { re: /\b(?:sees|finds|found|foresees) no\b|\bno (?:manipulation|fraud|wrongdoing|irregularit(?:y|ies)|adverse findings?)\b/i,
    why: 'the authority said it found nothing — not an action' },
  /* POLITICS AND PROTEST. "Lok Sabha adjourned amid uproar over alleged police action during
     NEET protest" is an allegation, and nothing to do with a listed company. */
  { re: /\b(?:lok sabha|rajya sabha|parliament|parliamentary|assembly election|opposition|protest|protests|adjourned|mp |mla |minister|opposition uproar)\b/i,
    why: 'politics or a protest, not an action against a company' },
  /* A COUNT OF CASES IS NOT A CASE: "Sebi takes up 402 investigation cases in FY26". */
  { re: /\b(?:takes up|took up|completed?|disposed of|settled|received|pending)\s+[\d,]{2,}\s+(?:investigation\s+)?(?:cases|complaints|matters|applications)\b|\b[\d,]{2,} (?:cases|complaints) in fy\b/i,
    why: 'a count of cases, not one case against a company' },
  /* AN OFFICIAL SPEAKING IS NOT AN ACTION: "RBI deputy guv asks ombudsmen to…". */
  { re: /\b(?:deputy governor|deputy guv|governor|chairman|chairperson|whole-time member|secretary|official|officials)\b[^.]{0,40}\b(?:says|said|asks|urges|calls for|tells|wants|flags|warns of|to speak)\b/i,
    why: 'an official speaking, not an order or a case' },
  /* A REGULATOR TALKING ABOUT ITS OWN PROCESS: "CCI avoiding suo motu probes to prevent
     conflict of interest" is about how the regulator works, not about a company. */
  { re: /\bavoid(?:s|ing)?\b[^.]{0,30}\bprobes\b|\bsuo motu probes\b/i, why: 'the regulator describing its own process, not a case' },
  /* RTI / information-commission matters are not market enforcement. */
  { re: /\b(?:cic|central information commission|rti|right to information)\b/i, why: 'an RTI matter, not market enforcement' },
  /* "fraud" as the name of a product or a business line. */
  { re: /\bfraud (?:management|detection|prevention|analytics|solutions?|platform|protection|risk|monitoring)\b|\banti-fraud\b/i,
    why: 'a fraud-prevention product or service, not an allegation' },
];

const STAGE_MEANING = {
  ALLEGATION: { claim: 'CLAIMED', say: 'someone has alleged this; nothing is decided' },
  INVESTIGATION: { claim: 'CLAIMED', say: 'an investigation is going on; nothing is decided' },
  SHOW_CAUSE: { claim: 'CLAIMED', say: 'the authority has asked the company to explain; nothing is decided' },
  INTERIM_ORDER: { claim: 'ORDERED', say: 'an interim order is in force; the final decision is still to come' },
  FINAL_ORDER: { claim: 'ORDERED', say: 'the authority has passed an order' },
  CLOSED: { claim: 'CLOSED', say: 'the matter was dropped, set aside or closed' },
  APPEAL: { claim: 'APPEAL', say: 'the matter has been taken to an appeal' },
  UNCLEAR: { claim: 'UNCLEAR', say: 'the headline does not say which stage this is at' },
};

/**
 * @param {{title:string, summary?:string, kind?:string, source?:string, tier?:string}} item
 * @returns {object|null} null when this is not an enforcement or fraud item
 */
function tag(item) {
  if (!item || !item.title) return null;
  /* THE HEADLINE ONLY. fo-rules reads the title by contract, and the archive shows why:
     with the article's description added, "Balu Forge acquires a ring rolling production
     line", "14 penny stocks plunge 85%" and a "fraud management solutions" pact all
     matched on words buried in the body. Measured 2026-09-18 over 65 archive days:
     title-plus-description tagged 154 items, most of them wrong. */
  const raw = norm(item.title);
  const t = low(raw);

  for (const n of NOT_ENFORCEMENT) if (n.re.test(raw)) return null;

  const authorities = AUTHORITIES.filter((a) => a.re.test(t) || (a.reRaw && a.reRaw.test(raw)))
    .map((a) => ({ id: a.id, name: a.name }));
  /* The exchange alone is too weak a signal — every market headline names NSE or BSE. */
  const realAuthority = authorities.some((a) => a.id !== 'EXCHANGE');
  const kindHit = KINDS.find((k) => k.re.test(t)) || null;
  const actionHit = ACTION.test(t);
  if (!((realAuthority && actionHit) || (kindHit && kindHit.id === 'FRAUD') || (kindHit && actionHit))) return null;

  /* the stage, and the phrase that decided it, from the rules that were measured */
  const g = foRules.read('governance', { title: raw });
  const stage = g && g.answer ? g.answer : 'UNCLEAR';
  if (stage === 'NOT_ENFORCEMENT' || stage === 'APPROVAL_OR_FILING_NOT_ENFORCEMENT') return null;
  /* A DEFINITE STAGE IS REQUIRED. Without one the headline is about the subject, not about
     an action: "Sebi proposes changes to derivatives settlement", "Sebi pitches greater role
     for clearing corporations", "Sebi widens its AI-powered surveillance net". Measured over
     the archive, UNCLEAR was 87 of 154 tags and carried almost every wrong one. An unclear
     headline is dropped rather than shown as a claim. */
  if (stage === 'UNCLEAR') return null;
  const meaning = STAGE_MEANING[stage] || STAGE_MEANING.UNCLEAR;

  return {
    authorities, authorityNames: authorities.map((a) => a.name),
    kind: kindHit ? kindHit.id : 'OTHER_LEGAL', kindName: kindHit ? kindHit.name : 'other legal or regulatory matter',
    stage, status: meaning.claim, meaning: meaning.say,
    matched: g && g.matched ? g.matched : null,
    affects: g && g.facts ? g.facts.affects : null,
    /* a code, so the page can say this in its own language rather than print English */
    affectsCode: g && g.facts && g.facts.affects ? (/PERSONS NAMED/.test(g.facts.affects) ? 'PERSONS' : 'PRIVATE_COMPANY') : null,
    penalty: g && g.facts && g.facts.penalty ? g.facts.penalty.text : null,
    penaltyCrore: g && g.facts && g.facts.penalty ? g.facts.penalty.crore ?? null : null,
    /* who is making the claim — the company's own filing, or an outlet */
    claimedBy: item.tier === 'A1' || item.kind === 'FILING' ? 'the company\'s own exchange filing'
      : `a media report (${item.sourceName || item.source || 'outlet'})`,
    rule: 'stage read by fo-rules from the headline\'s own words; authority and kind by name. '
        + 'A claim is not a finding, and nothing here says what the share price will do.',
  };
}

/** Add the tag to a list of stock-news items (keeps everything, tags what fits). */
function tagAll(items) { return (items || []).map((it) => ({ ...it, enforcement: tag(it) })); }

module.exports = { tag, tagAll, AUTHORITIES, KINDS, NOT_ENFORCEMENT, STAGE_MEANING };
