'use strict';
// Keyword-lane scoring (estimate, INFO_ONLY). No AI calls.
// Each lane: weight 1-10, direction +1 / -1 / 0 (0 = depends on text, decided by tone words)
const LANES = [
  { lane: 'fraud_governance', w: 9, dir: -1, kw: ['fraud', 'raid', 'searches at', 'ed raid', 'income tax raid', 'forensic audit', 'auditor resign', 'accounting irregular', 'money laundering', 'arrested', 'default', 'insolvency', 'nclt'] },
  { lane: 'regulator_action', w: 8, dir: -1, kw: ['sebi order', 'sebi bars', 'sebi bans', 'sebi penalty', 'rbi penalty', 'rbi bars', 'rbi restricts', 'show cause', 'show-cause', 'licence cancel', 'license cancel', 'penalty of', 'fined'] },
  { lane: 'usfda_negative', w: 8, dir: -1, kw: ['warning letter', 'import alert', 'form 483', 'oai status', 'observations from usfda', 'usfda observations', 'recall'] },
  { lane: 'usfda_positive', w: 7, dir: +1, kw: ['usfda approval', 'fda approval', 'receives usfda', 'eir from usfda', 'establishment inspection report', 'final approval'] },
  { lane: 'order_win', w: 7, dir: +1, kw: ['bags order', 'wins order', 'order win', 'secures order', 'bags contract', 'wins contract', 'order worth', 'order inflow', 'letter of award', 'l1 bidder', 'lowest bidder', 'secures contract', 'secures rs', 'bags rs', 'wins rs', 'gets rs', 'contract worth', 'contract from', 'defence order', 'defence contract', 'secures ₹', 'bags ₹', 'wins ₹'] },
  { lane: 'price_move', w: 5, dir: 0, re: /shares? (jump|surge|soar|rall|zoom|climb|spurt|fall|drop|slump|plunge|tank|crash|sink|slide|tumble)[a-z]* (over |nearly |up to |as much as )?\d+(\.\d+)?\s?%/ },
  { lane: 'mna', w: 8, dir: 0, kw: ['acquire', 'acquisition', 'merger', 'demerger', 'stake sale', 'buys stake', 'open offer', 'delisting', 'takeover'] },
  { lane: 'block_deal', w: 6, dir: 0, kw: ['block deal', 'bulk deal', 'offloads', 'sells stake', 'promoter sells', 'stake via block', 'ofs '] },
  { lane: 'pledge', w: 6, dir: -1, kw: ['pledge', 'pledged shares', 'invokes pledge'] },
  { lane: 'results', w: 7, dir: 0, kw: ['q1 results', 'q2 results', 'q3 results', 'q4 results', 'net profit', 'quarterly results', 'earnings', 'revenue rises', 'revenue falls', 'ebitda', 'margin'] },
  { lane: 'guidance', w: 7, dir: 0, kw: ['guidance', 'outlook cut', 'raises outlook', 'cuts forecast', 'raises forecast'] },
  { lane: 'rating', w: 6, dir: 0, kw: ['upgrade', 'downgrade', 'target price', 'raises target', 'cuts target', 'initiates coverage', 'overweight', 'underweight', 'outperform', 'underperform'] },
  { lane: 'mgmt_exit', w: 6, dir: -1, kw: ['resigns', 'resignation', 'steps down', 'quits'] },
  { lane: 'buyback_dividend', w: 5, dir: +1, kw: ['buyback', 'buy-back', 'special dividend', 'bonus issue', 'stock split'] },
  { lane: 'fundraise', w: 4, dir: 0, kw: ['qip', 'rights issue', 'raises rs', 'fund raise', 'fundraise', 'ncd'] },
];

const POS = ['jump', 'surge', 'soar', 'rall', 'zoom', 'gain', 'rise', 'beat', 'climb', 'spurt', 'hits 52-week high', 'upgrade', 'raises target', 'outperform', 'overweight', 'record high', 'upper circuit', 'buy rating', 'strong', 'profit up', 'higher', 'approval', 'wins', 'acquire'];
const NEG = ['fall', 'drop', 'slump', 'plunge', 'tank', 'crash', 'sink', 'slide', 'miss', 'tumble', 'hits 52-week low', 'lower circuit', 'downgrade', 'cuts target', 'underperform', 'underweight', 'sell rating', 'weak', 'loss', 'lower', 'decline', 'offloads', 'sells stake', 'penalty', 'probe'];

function countHits(text, words) { let n = 0; for (const w of words) if (text.includes(w)) n++; return n; }

function scoreItem(item, now = Date.now()) {
  const text = ((item.title || '') + ' ' + (item.description || '')).toLowerCase();
  const hits = [];
  let best = null;
  for (const L of LANES) {
    const k = L.re ? ((text.match(L.re) || [])[0] ? [text.match(L.re)[0]] : []) : L.kw.filter((w) => text.includes(w));
    if (k.length) { hits.push(...k); if (!best || L.w > best.w) best = { ...L, k }; }
  }
  const pos = countHits(text, POS);
  const neg = countHits(text, NEG);
  let dir = 0;
  if (best && best.dir !== 0) dir = best.dir;
  else if (pos > neg) dir = +1;
  else if (neg > pos) dir = -1;

  let score = best ? best.w : 2;
  // Headline price-move words beat the lane's default direction (e.g. "shares jump 14%" in a "default" story)
  const title = (item.title || '').toLowerCase();
  const tPos = countHits(title, POS), tNeg = countHits(title, NEG);
  let conflict = false;
  // A stated price move in title OR description ("shares surged 20%") is the market reaction; it also beats the lane default
  const pm = text.match(LANES.find((L) => L.lane === 'price_move').re);
  const pmDir = pm ? (/(fall|drop|slump|plunge|tank|crash|sink|slide|tumble)/.test(pm[0]) ? -1 : +1) : 0;
  const moveDir = tPos > tNeg ? +1 : tNeg > tPos ? -1 : pmDir;
  if (best && best.dir !== 0 && moveDir !== 0 && moveDir !== best.dir) {
    dir = moveDir; score -= 2; conflict = true;
  }
  if (hits.length >= 3) score += 1;
  if (dir === 0 && best) score -= 2;                       // tone unclear
  const pub = item.publishedAt ? Date.parse(item.publishedAt) : null;
  const firstSeen = item.firstSeenAt ? Date.parse(item.firstSeenAt) : now;
  const ageAtSeenH = pub ? (firstSeen - pub) / 3.6e6 : null;
  if (ageAtSeenH !== null && ageAtSeenH > 18) score = Math.min(score, 3); // old news
  score = Math.max(1, Math.min(10, score));

  const side = score >= 6 && dir === +1 ? 'CALL' : score >= 6 && dir === -1 ? 'PUT' : 'WAIT';
  return {
    score,
    direction: dir === +1 ? '+' : dir === -1 ? '-' : null,
    side,
    lane: best ? best.lane : null,
    matchedKeywords: [...new Set(hits)],
    toneConflict: conflict,
    freshnessMin: pub ? Math.round((now - pub) / 60000) : null,
    label: 'estimate, INFO_ONLY',
  };
}

module.exports = { scoreItem, LANES };
