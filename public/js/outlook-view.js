/* ═══════════════════════════════════════════════════════════════════════════
   outlook-view — the two T29 panels of /outlook.html (docs/239-OUTLOOK-ACCURACY-
   AND-WEEKEND-TIMELINE.md). Pure functions, no DOM, so test/ui-outlook.test.js
   checks them in node.   <script src="/js/outlook-view.js"></script> → window.OLView

   1. ACCURACY vs BASELINE (accuracySvg)
      points    = GET /api/outlook/accuracy → series[] (T35, docs/227 §12): ONE point per ISO
                  week {week, from, to, weekN, weekHits, n, hits, hitRate, ci95, cumulative,
                  baseline{spxSign{n,hits,hitRate}, alwaysUp{…}}}. series [] → no point and the
                  text "nothing graded yet". Only an older backend with no series[] at all falls
                  back to ONE "to date" point from overallOnePerSession.
      baselines = T51: taken from the SAME series — each point's baseline.spxSign / alwaysUp,
                  graded on exactly the sessions behind that point (same n). Drawn as a tick at
                  every point, joined only over n ≥ 30 runs, labelled with the last point's value.
                  Only when the series has no point are the /api/outlook/model test-year baselines
                  (editions[e].test.baselineSpxSign / baselineAlwaysUp) drawn as flat reference lines.
      Rules: a point with n < 30 (or no n) is drawn HOLLOW and labelled "n<30", and no
      trend line, baseline line or confidence band is ever drawn through it. The band is the
      backend's ci95, drawn only over runs of n ≥ 30 points. The page computes no rate.

   2. WEEKEND CYCLES Sat → Sun → Mon (cycles + timelineHtml)
      from GET /api/outlook/history rows (one per published outlook, each with the
      backend's `actual` or null). Per target session after a weekend:
        Sat = last outlook published on the Saturday before it (the Sat 10:00 job
              re-measures and publishes nothing, so live this is "—" today),
        Sun = last outlook published on the Sunday before it (20:00 evening run),
        Mon = last outlook published on the target day before 09:15 IST + the outcome.
      A lean that differs from the previous step's is highlighted (CHANGED).
      Outcome: "pending" until the backend sends actual.close (Monday's close);
      noSession → "no session"; every null field → "—". Nothing is graded here.
   Every string from the API is escaped. No trade-side word appears in this file.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OLView = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MIN_N = 30;
  var FIX_TITLE = 'Sample data from /js/fixtures/outlook-history.json (?fixture=1) — not live data.';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function dash(v) { return v === null || v === undefined || v === '' ? '—' : String(v); }
  /* +1e-9: the API rounds rates to 4 dp; without it 0.7035 prints 70.3 */
  function pct(p) { return isNum(p) ? (p * 100 + 1e-9).toFixed(1) + '%' : '—'; }
  function signed(v, d) { if (!isNum(v)) return '—'; var s = Number(v).toFixed(d == null ? 2 : d); return (v > 0 ? '+' : '') + s.replace('-', '−'); }
  function small(pt) { return !pt || !isNum(pt.n) || pt.n < MIN_N; }
  function fixtureBadge() { return '<span class="tag warn fixbadge" title="' + esc(FIX_TITLE) + '">FIXTURE</span>'; }

  /* ── 1. accuracy chart ─────────────────────────────────────────────────── */

  /** the points the backend reports: series[] if present, else one "to date" point (n 0 → none) */
  function pointsOf(acc) {
    if (!acc || typeof acc !== 'object') return { points: [], source: 'none' };
    if (Array.isArray(acc.series)) {
      return { source: 'series', points: acc.series.filter(function (p) { return p && typeof p === 'object'; }).map(function (p) {
        return { label: p.label || p.week || p.to || '—', n: isNum(p.n) ? p.n : null, hits: isNum(p.hits) ? p.hits : null, hitRate: isNum(p.hitRate) ? p.hitRate : null,
                 ci95: Array.isArray(p.ci95) ? p.ci95 : null, weekN: isNum(p.weekN) ? p.weekN : null, weekHits: isNum(p.weekHits) ? p.weekHits : null, from: p.from || null, to: p.to || null,
                 baseline: p.baseline && typeof p.baseline === 'object' ? p.baseline : null };
      }) };
    }
    var o = acc.overallOnePerSession;
    if (o && isNum(o.n) && o.n > 0) return { source: 'overall', points: [{ label: 'to date', n: o.n, hits: o.hits, hitRate: isNum(o.hitRate) ? o.hitRate : null, ci95: Array.isArray(o.ci95) ? o.ci95 : null }] };
    return { source: 'overall', points: [] };
  }

  /** the backend's baselines for one edition of /api/outlook/model */
  function baselinesOf(model, edition) {
    var E = model && model.editions && model.editions[edition];
    var t = E && E.test;
    if (!t) return [];
    var out = [];
    if (t.baselineSpxSign && isNum(t.baselineSpxSign.hitRate)) out.push({ key: 'spx', label: 'S&P-sign', p: t.baselineSpxSign.hitRate, n: t.baselineSpxSign.n, title: 'S&P-sign baseline (' + edition + ', test years): ' + pct(t.baselineSpxSign.hitRate) + ' of ' + dash(t.baselineSpxSign.n) });
    if (t.baselineAlwaysUp && isNum(t.baselineAlwaysUp.hitRate)) out.push({ key: 'up', label: 'always-up', p: t.baselineAlwaysUp.hitRate, n: t.baselineAlwaysUp.n, title: 'always-up baseline (' + edition + ', test years): ' + pct(t.baselineAlwaysUp.hitRate) + ' of ' + dash(t.baselineAlwaysUp.n) });
    return out;
  }

  var BASE_KEYS = [
    { key: 'spx', field: 'spxSign', label: 'S&P-sign', cls: 'ref2' },
    { key: 'up', field: 'alwaysUp', label: 'always-up', cls: 'ref' }
  ];
  /** T51: the two baselines read from the SAME series points (graded on the same sessions, same n) — [] if none */
  function seriesBaselines(points) {
    points = Array.isArray(points) ? points : [];
    var out = [];
    BASE_KEYS.forEach(function (k) {
      var vals = points.map(function (p) { var b = p && p.baseline && p.baseline[k.field]; return b && isNum(b.hitRate) ? { p: b.hitRate, n: isNum(b.n) ? b.n : null, hits: isNum(b.hits) ? b.hits : null } : null; });
      var last = -1;
      vals.forEach(function (v, i) { if (v) last = i; });
      if (last < 0) return;
      var lp = points[last], lv = vals[last];
      out.push({ key: k.key, label: k.label, cls: k.cls, src: 'series', vals: vals, last: last, p: lv.p, n: lv.n,
                 title: k.label + ' baseline on the same ' + dash(lv.n) + ' sessions (cumulative to ' + dash(lp.label) + '): ' + pct(lv.p) + (isNum(lv.hits) ? ' (' + lv.hits + ' of ' + dash(lv.n) + ')' : '') });
    });
    return out;
  }

  /** inline SVG: hit rate per point (0–100%), n per point, hollow if n<30; baselines from the series
      itself (tick per point, line only over n ≥ 30 runs) — or, with no point, the flat `baselines` given */
  function accuracySvg(points, baselines, opt) {
    opt = opt || {};
    points = Array.isArray(points) ? points : [];
    baselines = Array.isArray(baselines) ? baselines : [];
    var W = 430, H = 190, L = 34, R = 78, T = 12, B = 40, PW = W - L - R, PH = H - T - B;
    var y = function (p) { return T + (1 - Math.max(0, Math.min(1, p))) * PH; };
    var n = points.length;
    var x = function (i) { return n <= 1 ? L + PW / 2 : L + 10 + i * (PW - 20) / (n - 1); };
    var f = function (v) { return v.toFixed(1); };
    var s = '<svg class="ch acc-ch" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(opt.aria || 'Forward hit rate per point against the baselines') + '">';
    [0, 0.25, 0.5, 0.75, 1].forEach(function (g) {
      s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + f(y(g)) + '" y2="' + f(y(g)) + '"/><text x="' + (L - 4) + '" y="' + f(y(g) + 4) + '" text-anchor="end">' + (g * 100) + '%</text>';
    });
    /* runs of consecutive n ≥ 30 points with a rate — the only places a line or band may go */
    var runs = [], cur = [];
    points.forEach(function (p, i) {
      if (!small(p) && isNum(p.hitRate)) cur.push(i); else { if (cur.length) runs.push(cur); cur = []; }
    });
    if (cur.length) runs.push(cur);
    /* baselines: from the series when it has any (same sessions), else the flat ones given (model, test years) */
    var sb = seriesBaselines(points);
    var labY = [];
    var label = function (b, yy) {
      var ly = yy + 4;
      labY.forEach(function (u) { if (Math.abs(ly - u) < 12) ly = u + 12; });
      labY.push(ly);
      return '<text x="' + (W - R + 4) + '" y="' + f(ly) + '">' + esc(b.label) + ' ' + esc(pct(b.p)) + '</text>';
    };
    if (sb.length) {
      sb.forEach(function (b) {
        s += '<g class="base base-' + esc(b.key) + '" data-src="series" data-p="' + esc(b.p) + '"><title>' + esc(b.title) + '</title>';
        runs.forEach(function (r) {
          var rr = r.filter(function (i) { return b.vals[i]; });
          if (rr.length >= 2 && rr.length === r.length) s += '<polyline class="' + b.cls + ' bline" points="' + rr.map(function (i) { return f(x(i)) + ',' + f(y(b.vals[i].p)); }).join(' ') + '"/>';
        });
        b.vals.forEach(function (v, i) {
          if (!v) return;
          s += '<line class="' + b.cls + ' btick" data-i="' + i + '" data-p="' + esc(v.p) + '" x1="' + f(x(i) - 7) + '" x2="' + f(x(i) + 7) + '" y1="' + f(y(v.p)) + '" y2="' + f(y(v.p)) + '"/>';
        });
        s += label(b, y(b.p)) + '</g>';
      });
    } else {
      baselines.forEach(function (b) {
        if (!b || !isNum(b.p)) return;
        var yy = y(b.p);
        s += '<g class="base base-' + esc(b.key || 'x') + '" data-src="model" data-p="' + esc(b.p) + '"><title>' + esc(b.title || b.label) + '</title>'
          + '<line class="ref' + (b.key === 'spx' ? '2' : '') + '" x1="' + L + '" x2="' + (W - R) + '" y1="' + f(yy) + '" y2="' + f(yy) + '"/>'
          + label(b, yy) + '</g>';
      });
    }
    if (!n) {
      s += '<text class="empty" x="' + f(L + PW / 2) + '" y="' + f(y(0.4)) + '" text-anchor="middle">' + esc(opt.empty || 'nothing graded yet') + '</text>';
      return s + '</svg>';
    }
    /* confidence band + trend: only over the n ≥ 30 runs */
    runs.forEach(function (r) {
      var withCi = r.filter(function (i) { var c = points[i].ci95; return c && isNum(c[0]) && isNum(c[1]); });
      if (r.length >= 2 && withCi.length === r.length) {
        var up = r.map(function (i) { return f(x(i)) + ',' + f(y(points[i].ci95[1])); });
        var dn = r.slice().reverse().map(function (i) { return f(x(i)) + ',' + f(y(points[i].ci95[0])); });
        s += '<polygon class="band" points="' + up.concat(dn).join(' ') + '"><title>95% CI (Wilson, as sent by the backend)</title></polygon>';
      }
      if (r.length >= 2) s += '<polyline class="trend" points="' + r.map(function (i) { return f(x(i)) + ',' + f(y(points[i].hitRate)); }).join(' ') + '"/>';
    });
    /* points + whiskers + n labels */
    var every = n > 8 ? Math.ceil(n / 8) : 1;
    points.forEach(function (p, i) {
      var cx = x(i), sm = small(p);
      var bs = p.baseline || {};
      var tip = dash(p.label) + (p.from && p.to ? ' (' + p.from + ' – ' + p.to + ')' : '') + ': ' + pct(p.hitRate) + (isNum(p.hits) && isNum(p.n) ? ' (' + p.hits + ' of ' + p.n + ', cumulative)' : '')
        + (p.ci95 && isNum(p.ci95[0]) ? ' · 95% CI ' + pct(p.ci95[0]) + '–' + pct(p.ci95[1]) : '')
        + (isNum(p.weekN) ? ' · this week ' + (isNum(p.weekHits) ? p.weekHits + ' of ' : 'n ') + p.weekN : '')
        + (bs.spxSign && isNum(bs.spxSign.hitRate) ? ' · S&P-sign ' + pct(bs.spxSign.hitRate) : '')
        + (bs.alwaysUp && isNum(bs.alwaysUp.hitRate) ? ' · always-up ' + pct(bs.alwaysUp.hitRate) : '')
        + (sm ? ' · n<30: too few to read, no line drawn' : '');
      s += '<g class="pt-g"><title>' + esc(tip) + '</title>';
      if (isNum(p.hitRate)) {
        if (p.ci95 && isNum(p.ci95[0]) && isNum(p.ci95[1])) s += '<line class="ci' + (sm ? ' ci-small' : '') + '" x1="' + f(cx) + '" x2="' + f(cx) + '" y1="' + f(y(p.ci95[0])) + '" y2="' + f(y(p.ci95[1])) + '"/>';
        s += '<circle class="pt ' + (sm ? 'hollow' : 'solid') + '" data-n="' + esc(dash(p.n)) + '"' + (sm ? ' data-small="1"' : '') + ' cx="' + f(cx) + '" cy="' + f(y(p.hitRate)) + '" r="4"/>';
      } else {
        s += '<text x="' + f(cx) + '" y="' + f(T + PH / 2) + '" text-anchor="middle">—</text>';
      }
      s += '<text class="nlab' + (sm ? ' small' : '') + '" x="' + f(cx) + '" y="' + (H - B + 13) + '" text-anchor="middle">' + (sm ? 'n&lt;30' : 'n ' + esc(p.n)) + '</text>';
      if (i % every === 0 || i === n - 1) s += '<text x="' + f(cx) + '" y="' + (H - B + 26) + '" text-anchor="middle">' + esc(String(dash(p.label)).replace(/^\d{4}-/, '')) + '</text>';
      s += '</g>';
    });
    return s + '</svg>';
  }

  /* ── 2. weekend cycles ─────────────────────────────────────────────────── */

  function istParts(iso) {
    var ms = Date.parse(iso);
    if (!isFinite(ms)) return null;
    var d = new Date(ms + 330 * 60e3);
    return { day: d.toISOString().slice(0, 10), wd: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes(), hm: d.toISOString().slice(11, 16) };
  }
  function wdOf(day) { var d = new Date(day + 'T00:00:00Z'); return isFinite(d.getTime()) ? d.getUTCDay() : null; }
  function lastOf(rows) { return rows.length ? rows[rows.length - 1] : null; }

  /** history rows → weekend cycles (newest first): {target, steps:[sat,sun,mon], outcome} */
  function cycles(rows, opt) {
    opt = opt || {};
    var by = {};
    (Array.isArray(rows) ? rows : []).forEach(function (r) {
      if (!r || typeof r !== 'object' || typeof r.target !== 'string' || !r.publishedAt) return;
      var ip = istParts(r.publishedAt); if (!ip) return;
      (by[r.target] = by[r.target] || []).push({ r: r, ip: ip });
    });
    var out = [];
    Object.keys(by).sort().reverse().forEach(function (target) {
      var list = by[target].sort(function (a, b) { return String(a.r.publishedAt).localeCompare(String(b.r.publishedAt)); });
      var before = list.filter(function (x) { return x.ip.day < target; });
      var sat = lastOf(before.filter(function (x) { return x.ip.wd === 6; }));
      var sun = lastOf(before.filter(function (x) { return x.ip.wd === 0; }));
      var mon = lastOf(list.filter(function (x) { return x.ip.day === target && x.ip.min < 9 * 60 + 15; }));
      var weekend = wdOf(target) === 1 || sat || sun;
      if (!weekend) return;
      var prevLean = null;
      var steps = [['Sat', sat], ['Sun', sun], ['Mon', mon]].map(function (pair) {
        var x = pair[1];
        if (!x) return { day: pair[0], present: false };
        var st = { day: pair[0], present: true, id: x.r.id, lean: x.r.lean || null, score: isNum(x.r.score) ? x.r.score : null, edition: x.r.edition || null,
                   publishedAt: x.r.publishedAt, hm: x.ip.hm, date: x.ip.day, edge: x.r.edge, changed: false, from: null };
        if (prevLean !== null && st.lean !== prevLean) { st.changed = true; st.from = prevLean; }
        prevLean = st.lean;
        return st;
      });
      var finalStep = lastOf(steps.filter(function (s) { return s.present; }));
      var finalRow = finalStep ? list.filter(function (x) { return x.r.id === finalStep.id; })[0].r : null;
      /* the outcome is the backend's `actual` (same session for every row); hit is graded per row by the backend */
      var withActual = list.filter(function (x) { return x.r.actual && typeof x.r.actual === 'object'; });
      var a = finalRow && finalRow.actual && typeof finalRow.actual === 'object' ? finalRow.actual : withActual.length ? lastOf(withActual).r.actual : null;
      var state = !a ? 'pending' : a.noSession ? 'nosession' : !isNum(a.close) ? 'pending' : 'outcome';
      out.push({ target: target, steps: steps, outcome: {
        state: state, gapPct: a && isNum(a.gapPct) ? a.gapPct : null, gapDir: a && a.gapDir ? a.gapDir : null,
        closeChgPct: a && isNum(a.closeChgPct) ? a.closeChgPct : null,
        hit: finalRow && finalRow.actual && typeof finalRow.actual.hit === 'boolean' ? finalRow.actual.hit : null,
        why: a && a.why ? a.why : null, finalId: finalStep ? finalStep.id : null } });
    });
    return opt.limit ? out.slice(0, opt.limit) : out;
  }

  function leanCls(l) { return l === 'UP' ? 'up' : l === 'DOWN' ? 'dn' : 'flat'; }
  function stepHtml(s) {
    if (!s.present) {
      var why = s.day === 'Sat' ? 'No outlook published on the Saturday (the Sat 10:00 job re-measures and publishes nothing).'
        : s.day === 'Sun' ? 'No outlook published on the Sunday.' : 'No outlook published on the target day before 09:15 IST.';
      return '<div class="tl-step empty" data-state="none" title="' + esc(why) + '"><span class="tl-day">' + esc(s.day) + '</span><span class="tl-v">—</span></div>';
    }
    return '<div class="tl-step' + (s.changed ? ' changed' : '') + '" data-state="' + (s.changed ? 'changed' : 'same') + '" title="' + esc(dash(s.id) + ' · ' + dash(s.edition) + ' edition · published ' + dash(s.date) + ' ' + dash(s.hm) + ' IST' + (s.changed ? ' · lean changed from ' + dash(s.from) : '')) + '">'
      + '<span class="tl-day">' + esc(s.day) + ' <span class="num">' + esc(dash(s.hm)) + '</span></span>'
      + '<span class="tl-v"><b class="' + leanCls(s.lean) + '">' + esc(dash(s.lean)) + '</b> <span class="num">' + esc(signed(s.score, 3)) + '</span></span>'
      + (s.changed ? '<span class="tl-chg">CHANGED from ' + esc(dash(s.from)) + '</span>' : '') + '</div>';
  }
  function outcomeHtml(o) {
    var body, title;
    if (o.state === 'nosession') { body = '<b>no session</b>'; title = o.why || 'the target day was not a trading day'; }
    else if (o.state === 'pending') {
      body = '<b class="pending">pending</b>' + (isNum(o.gapPct) ? ' <span class="num">gap ' + esc(signed(o.gapPct, 2)) + '%</span>' : '');
      title = isNum(o.gapPct) ? 'Open known, close not yet — the backend fills the close after 15:35 IST.' : 'Waiting for Monday\'s close — the backend fills the outcome from disk.';
    } else {
      body = '<span class="num ' + leanCls(o.gapDir) + '">gap ' + esc(signed(o.gapPct, 2)) + '%</span> <span class="num">close ' + esc(signed(o.closeChgPct, 2)) + '%</span>'
        + ' · hit <b>' + (o.hit === true ? 'yes' : o.hit === false ? 'no' : '—') + '</b>';
      title = 'Outcome as graded by the backend (gap direction ' + dash(o.gapDir) + '; hit = the final step\'s lean vs the gap; — = flat gap or no lean).';
    }
    return '<div class="tl-step tl-out" data-state="' + esc(o.state) + '" title="' + esc(title) + '"><span class="tl-day">Mon outcome</span><span class="tl-v">' + body + '</span></div>';
  }
  /** one horizontal 3-step timeline per weekend cycle */
  function timelineHtml(cs) {
    if (!cs || !cs.length) return '<div class="note">No weekend cycle in this history window.</div>';
    return '<ol class="tl" aria-label="Weekend cycles, newest first">' + cs.map(function (c) {
      return '<li class="tl-row" data-target="' + esc(c.target) + '"><span class="tl-t num">' + esc(c.target) + '</span>'
        + '<div class="tl-steps">' + c.steps.map(stepHtml).join('<span class="tl-arrow" aria-hidden="true">→</span>')
        + '<span class="tl-arrow" aria-hidden="true">⇒</span>' + outcomeHtml(c.outcome) + '</div></li>';
    }).join('') + '</ol>';
  }

  /** T184 — S1 T164 missed-grade check from GET /api/outlook/accuracy, shown as sent:
      missedGradesCheckedAt null → "not checked in this server process yet" (never "0 missed");
      [] + a time → "none missed"; rows → red list (target, id, why as sent); fields absent → "not reported". */
  function istText(iso) {
    var t = typeof iso === 'string' ? Date.parse(iso) : NaN;
    if (!isFinite(t)) return dash(iso);
    return new Date(t + 330 * 60000).toISOString().slice(0, 19).replace('T', ' ') + ' IST';
  }
  function missedGradesHtml(acc) {
    acc = acc || {};
    var has = Object.prototype.hasOwnProperty;
    if (!has.call(acc, 'missedGrades') && !has.call(acc, 'missedGradesCheckedAt')) return '<div class="note mg" data-k="mg-absent">Missed-grade check: not reported by this server.</div>';
    var at = acc.missedGradesCheckedAt;
    if (at == null) return '<div class="note mg" data-k="mg-unchecked">Missed-grade check: not checked in this server process yet (unknown, not 0).</div>';
    var list = Array.isArray(acc.missedGrades) ? acc.missedGrades : null;
    var when = '<span title="' + esc(at) + '">' + esc(istText(at)) + '</span>';
    if (!list) return '<div class="note mg" data-k="mg-bad">Missed-grade check at ' + when + ': the list was not sent (—).</div>';
    if (!list.length) return '<div class="note mg" data-k="mg-none">Missed-grade check: none missed (checked ' + when + ').</div>';
    return '<div class="errbox mg" data-k="mg-list"><b>' + list.length + ' outlook' + (list.length === 1 ? '' : 's') + ' not graded</b> (server check ' + when + ')<ul>'
      + list.map(function (m) {
        m = m || {};
        return '<li><span class="num">' + esc(dash(m.target)) + '</span> · ' + esc(dash(m.id)) + ' — ' + esc(dash(m.why)) + '</li>';
      }).join('') + '</ul></div>';
  }

  return {
    MIN_N: MIN_N, esc: esc, dash: dash, pct: pct, small: small, fixtureBadge: fixtureBadge,
    pointsOf: pointsOf, baselinesOf: baselinesOf, seriesBaselines: seriesBaselines, accuracySvg: accuracySvg,
    istParts: istParts, cycles: cycles, timelineHtml: timelineHtml, istText: istText, missedGradesHtml: missedGradesHtml
  };
});
