/* ═══════════════════════════════════════════════════════════════════════════
   learning-panel — T107 Paper vs backtest + learning progress (read-only, PAPER / research)
   on /iv-oi-ema.html, tab LEARNING. docs/233-UI-FOLLOWUPS.md "T107 Paper vs backtest + learning".
   Spec: PROMPT-OPTION-SYSTEM.md Phase 5 (paper vs backtest gap: fill, slippage, win %; gap > 20 % → investigate),
         Phase 8 (after 200 outcomes: per factor / score bucket / family; propose weight or gate changes with
         evidence; never auto-apply; owner approves), §6 Learning log.

   Backend: LIVE since S1's 16:18 restart 2026-10-12 (S1 T73). T116 checked the real payload: it adds
   learningLog{known, proposalsUnlocked} (a global gate — honoured), per-side text / winDef / fillWhy (tooltip),
   proposals[].applied / approval, notes[]. Sample: test/fixtures/ui-live-2026-10-12/iv-oi-ema-learning.json.
   Original request (MAILBOX 2026-10-12, T107):
     GET /api/iv-oi-ema/learning → {
       ok, asOf, gapLimitPct (20), minN (30), minOutcomes (200),
       families: [{ id, label,
         paper:    { n, fillPct, slipPct, winPct, src },
         backtest: { n, fillPct, slipPct, winPct, src },
         gapPct:   { fill, slip, win },          ← computed by the BACKEND (relative %, signed)
         investigate,                            ← optional backend boolean
         outcomes: { n, src },                   ← learning-log outcomes for this family
         proposals: [{ what, from, to, evidence, n }] }] }
   A 404 / non-JSON answer → "unavailable" and nothing else is drawn.
   ?fixture=1 → /js/fixtures/learning.json (made by hand, NOT live) with a FIXTURE badge.

   RULES (the page computes no rate and no gap):
     · a side with n < minN (30) shows "—"; the gap of that metric shows "—" too.
     · gap = the backend's gapPct[metric]; not a number → "—". Red "investigate" when |gap| > gapLimitPct.
     · learning: outcomes n / minOutcomes as a bar; below minOutcomes the proposals are NOT drawn, even if
       sent — the text is "no weight proposal until 200 outcomes". At ≥ minOutcomes the backend's proposals
       are listed, each labelled "proposal — owner approves, never auto-applied".
   No POST, no form, no apply / approve / enable control anywhere in this file. Every API string is escaped.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LearningPanel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var URL_LIVE = '/api/iv-oi-ema/learning';
  var URL_FIXTURE = '/js/fixtures/learning.json';
  var DEF = { gapLimitPct: 20, minN: 30, minOutcomes: 200 };
  var METRICS = [['fill', 'fillPct', 'Fill'], ['slip', 'slipPct', 'Slippage'], ['win', 'winPct', 'Win %']];
  var REQUEST = 'GET ' + URL_LIVE + ' → families[]{id, label, paper{n, fillPct, slipPct, winPct}, backtest{n, fillPct, slipPct, winPct}, gapPct{fill, slip, win}, outcomes{n}, proposals[]{what, from, to, evidence, n}}';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function pct(v) { return isNum(v) ? (Math.round(v * 10) / 10).toFixed(1) + '%' : '—'; }
  function signed(v) { return isNum(v) ? (v > 0 ? '+' : v < 0 ? '−' : '') + (Math.round(Math.abs(v) * 10) / 10).toFixed(1) + '%' : '—'; }
  function num(v, d) { return isNum(v) ? v : d; }
  function enough(side, minN) { return !!side && isNum(side.n) && side.n >= minN; }

  /* one metric of one family → {paper, backtest, gap, flag, why} — values only from the backend */
  function metricView(fam, m, limits) {
    var key = m[0], field = m[1];
    var p = fam.paper || null, b = fam.backtest || null;
    var pOk = enough(p, limits.minN), bOk = enough(b, limits.minN);
    var g = fam.gapPct && isNum(fam.gapPct[key]) ? fam.gapPct[key] : null;
    var why = [];
    if (!pOk) why.push('paper n=' + (p && isNum(p.n) ? p.n : '—') + ' < ' + limits.minN);
    if (!bOk) why.push('backtest n=' + (b && isNum(b.n) ? b.n : '—') + ' < ' + limits.minN);
    if (pOk && bOk && g == null) why.push('backend sent no gap');
    var showGap = pOk && bOk && g != null;
    return {
      key: key,
      paper: pOk ? pct(p[field]) : '—',
      backtest: bOk ? pct(b[field]) : '—',
      gap: showGap ? signed(g) : '—',
      flag: showGap && Math.abs(g) > limits.gapLimitPct,
      why: why.join(' · ')
    };
  }

  function limitsOf(d) {
    d = d || {};
    return { gapLimitPct: num(d.gapLimitPct, DEF.gapLimitPct), minN: num(d.minN, DEF.minN), minOutcomes: num(d.minOutcomes, DEF.minOutcomes) };
  }

  /* learning progress of one family */
  /* T116: the live backend gates proposals on the WHOLE learning log (learningLog.proposalsUnlocked = known
     outcomes ≥ minOutcomes), not per family. When it sends that boolean, it decides; otherwise per-family n. */
  function learnView(fam, limits, unlocked) {
    var n = fam.outcomes && isNum(fam.outcomes.n) ? fam.outcomes.n : null;
    var reached = typeof unlocked === 'boolean' ? unlocked : n != null && n >= limits.minOutcomes;
    var props = Array.isArray(fam.proposals) ? fam.proposals : [];
    return { n: n, of: limits.minOutcomes, pct: n == null ? 0 : Math.min(1, n / limits.minOutcomes), reached: reached, proposals: reached ? props : [], hidden: reached ? 0 : props.length, global: typeof unlocked === 'boolean' };
  }
  /* the backend's own words for a side (text "Not enough data (n=7)", winDef, fillWhy) → tooltip lines */
  function sideWords(name, s) {
    if (!s) return '';
    return [s.text ? name + ': ' + s.text : '', s.winDef ? name + ' win = ' + s.winDef : '', s.fillWhy ? name + ' fill/slip: ' + s.fillWhy : ''].filter(Boolean).join('\n');
  }
  function unlockedOf(d) { var g = d && d.learningLog; return g && typeof g.proposalsUnlocked === 'boolean' ? g.proposalsUnlocked : undefined; }

  function gapTable(fams, limits) {
    /* the flag sits next to the family name, so it stays visible when the table scrolls sideways */
    var head = '<tr><th class="l">Signal family</th><th class="l">Flag</th><th>n paper / backtest</th>' + METRICS.map(function (m) {
      return '<th>' + esc(m[2]) + ' paper / backtest</th><th>' + esc(m[2]) + ' gap</th>';
    }).join('') + '</tr>';
    var rows = fams.map(function (f) {
      var vs = METRICS.map(function (m) { return metricView(f, m, limits); });
      var any = vs.some(function (v) { return v.flag; }) || f.investigate === true;
      var nP = f.paper && isNum(f.paper.n) ? f.paper.n : '—', nB = f.backtest && isNum(f.backtest.n) ? f.backtest.n : '—';
      var src = 'paper: ' + ((f.paper && f.paper.src) || '—') + '\nbacktest: ' + ((f.backtest && f.backtest.src) || '—');
      var words = [sideWords('paper', f.paper), sideWords('backtest', f.backtest)].filter(Boolean).join('\n');
      if (words) src += '\n' + words;
      return '<tr data-fam="' + esc(f.id) + '"><td class="l" title="' + esc(src) + '"><b>' + esc(f.label || f.id || '—') + '</b></td>' +
        '<td class="l">' + (any ? '<span class="ln-inv" title="gap over ' + esc(limits.gapLimitPct) + '% (or the backend flagged it) — Phase 5: investigate before trusting this family">investigate</span>' : '<span class="mut">—</span>') + '</td>' +
        '<td>' + esc(nP) + ' / ' + esc(nB) + '</td>' +
        vs.map(function (v) {
          var t = v.why ? ' title="' + esc(v.why) + '"' : '';
          return '<td' + t + '>' + esc(v.paper) + ' / ' + esc(v.backtest) + '</td><td' + t + (v.flag ? ' class="ln-red"' : '') + '>' + esc(v.gap) + '</td>';
        }).join('') + '</tr>';
    }).join('');
    return '<div class="ln-tw"><table class="ln-t"><thead>' + head + '</thead><tbody>' + (rows || '<tr><td class="l mut" colspan="9">the backend sent no family</td></tr>') + '</tbody></table></div>';
  }

  function learnList(fams, limits, unlocked) {
    return fams.map(function (f) {
      var l = learnView(f, limits, unlocked);
      var w = Math.round(l.pct * 100);
      var body;
      if (!l.reached) {
        body = '<div class="ln-gate">no weight proposal until ' + esc(l.of) + ' outcomes' + (l.hidden ? ' <span class="mut">(' + esc(l.hidden) + ' sent, not shown before ' + esc(l.of) + ')</span>' : '') + '</div>';
      } else if (!l.proposals.length) {
        body = '<div class="mut">' + (l.global ? 'learning log past ' + esc(l.of) + ' outcomes' : esc(l.of) + '+ outcomes') + ' — the backend sent no proposal for this family</div>';
      } else {
        body = '<ul class="ln-props">' + l.proposals.map(function (p) {
          p = p || {};
          return '<li><span class="ln-plabel">proposal — owner approves, never auto-applied</span> <b>' + esc(p.what || '—') + '</b>' +
            (p.from !== undefined || p.to !== undefined ? ' <span class="num">' + esc(p.from == null ? '—' : p.from) + ' → ' + esc(p.to == null ? '—' : p.to) + '</span>' : '') +
            (p.evidence ? '<div class="mut">' + esc(p.evidence) + (isNum(p.n) ? ' (n=' + esc(p.n) + ')' : '') + '</div>' : '') +
            (p.applied === true ? '<div class="ln-red">backend says applied — check APPROVALS.md</div>' : p.approval ? '<div class="mut">' + esc(p.approval) + '</div>' : '') + '</li>';
        }).join('') + '</ul>';
      }
      return '<div class="ln-card" data-fam="' + esc(f.id) + '"><div class="ln-ch"><b>' + esc(f.label || f.id || '—') + '</b><span class="num">' + esc(l.n == null ? '—' : l.n) + ' / ' + esc(l.of) + '</span></div>' +
        '<div class="ln-bar" role="progressbar" aria-valuemin="0" aria-valuemax="' + esc(l.of) + '" aria-valuenow="' + esc(l.n == null ? 0 : l.n) + '"><i class="' + (l.reached ? 'done' : '') + '" style="width:' + w + '%"></i></div>' + body + '</div>';
    }).join('');
  }

  function unavailableHtml(why) {
    return '<div class="ln-sec"><h4>1 · Paper vs backtest</h4><div class="ln-unavail">unavailable</div></div>' +
      '<div class="ln-sec"><h4>2 · Learning progress</h4><div class="ln-unavail">unavailable</div></div>' +
      '<div class="mut ln-why">' + esc(why || (URL_LIVE + ' is not on this server')) + ' — asked from S1 (MAILBOX 2026-10-12, T107): ' + esc(REQUEST) +
      '. The learning log exists on disk (data/alerts-engine/learning.jsonl) but no endpoint aggregates it. Nothing here is guessed.</div>';
  }

  /* the whole view from one answer; opt.fixture → FIXTURE badge */
  function viewHtml(d, opt) {
    opt = opt || {};
    var badge = opt.fixture ? '<span class="ln-fix" title="Hand-made sample from ' + esc(URL_FIXTURE) + ' (?fixture=1) — not live data.">FIXTURE</span> ' : '';
    var hdr = '<div class="ln-hd">' + badge + '<b>Paper vs backtest · learning</b> <span class="chip warn">read only · paper / research</span> <span class="mut">Phase 5 + 8 · no weight is changed here</span></div>';
    if (!d || d.missing) return hdr + unavailableHtml(d && d.status ? 'HTTP ' + d.status + ' from ' + URL_LIVE : null);
    if (d.ok === false) return hdr + unavailableHtml('backend error: ' + (d.error || 'unknown'));
    var fams = Array.isArray(d.families) ? d.families : [];
    var L = limitsOf(d), U = unlockedOf(d), g = d.learningLog || null;
    var gateTxt = typeof U === 'boolean'
      ? 'learning log ' + esc(g && isNum(g.known) ? g.known : '—') + ' known outcomes · proposals ' + (U ? 'unlocked' : 'locked') + ' at ' + esc(L.minOutcomes) + ' (backend) · owner approves, never auto-applied'
      : 'outcomes n / ' + esc(L.minOutcomes) + ' per family · proposals only at ' + esc(L.minOutcomes) + '+ · owner approves, never auto-applied';
    var notes = Array.isArray(d.notes) && d.notes.length ? '<ul class="mut ln-notes">' + d.notes.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '';
    return hdr +
      '<div class="ln-sec"><h4>1 · Paper vs backtest per signal family <span class="mut">gap from the backend · red "investigate" when |gap| &gt; ' + esc(L.gapLimitPct) + '% · n &lt; ' + esc(L.minN) + ' → —</span></h4>' + gapTable(fams, L) + '</div>' +
      '<div class="ln-sec"><h4>2 · Learning progress <span class="mut">' + gateTxt + '</span></h4><div class="ln-cards">' + (learnList(fams, L, U) || '<div class="mut">no family</div>') + '</div></div>' +
      notes + '<div class="mut ln-why">as of ' + esc(d.asOf || '—') + ' · source ' + esc(opt.fixture ? URL_FIXTURE : URL_LIVE) + (g && g.why ? ' · ' + esc(g.why) : '') + '</div>';
  }

  /* ── browser half ── */
  function load(win) {
    var fixture = /[?&]fixture=1\b/.test(String(win.location && win.location.search || ''));
    var url = fixture ? URL_FIXTURE : URL_LIVE;
    return win.fetch(url, { cache: 'no-store' }).then(function (r) {
      var ct = (r.headers && r.headers.get && r.headers.get('content-type')) || '';
      if (!r.ok || ct.indexOf('json') < 0) return { data: { missing: true, status: r.status }, fixture: fixture };
      return r.json().then(function (j) { return { data: j, fixture: fixture }; });
    }, function (e) {
      (win.agCatch || function (t, x) { console.warn('[' + t + ']', x); })('learning-panel.load', e);
      return { data: { missing: true, status: 'network' }, fixture: fixture };
    });
  }

  return { esc: esc, pct: pct, signed: signed, metricView: metricView, learnView: learnView, limitsOf: limitsOf, viewHtml: viewHtml, load: load, URL_LIVE: URL_LIVE, URL_FIXTURE: URL_FIXTURE, REQUEST: REQUEST };
});
