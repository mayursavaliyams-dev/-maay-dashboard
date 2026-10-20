/* Stock Paper + cited Gujarati report. Mutations only follow explicit user actions.
 * Pure render helpers are exported for offline tests; no credential is stored or placed in a URL.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.StockPaperUI = api; api.start(root); }
})(typeof window === 'undefined' ? this : window, function () {
  'use strict';
  var finite = function (v) { return typeof v === 'number' && Number.isFinite(v); };
  var esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var num = function (v, digits) { return finite(v) ? v.toLocaleString('en-IN', { minimumFractionDigits: digits == null ? 2 : digits, maximumFractionDigits: digits == null ? 2 : digits }) : '—'; };
  var money = function (v) { return finite(v) ? '₹' + num(v) : '—'; };
  var pct = function (v) { return finite(v) ? (v > 0 ? '+' : '') + num(v) + '%' : '—'; };
  var stamp = function (v) { var t = typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + ' IST' : 'ડેટા મળ્યો નથી'; };
  var arr = function (v) { return Array.isArray(v) ? v : []; };
  var textOf = function (v) { return typeof v === 'string' ? v : v && typeof v.text === 'string' ? v.text : v && typeof v.reason === 'string' ? v.reason : v && typeof v.why === 'string' ? v.why : ''; };
  function safeUrl(v) { return typeof v === 'string' && /^https?:\/\/[^\s<>"\\]+$/i.test(v) && !/^https?:\/\/[^/]*@/i.test(v) ? v : null; }
  function charts(c) {
    if (!c || typeof c.symbol !== 'string') return { stock: null, option: null };
    var base = '/chart-any.html?symbol=' + encodeURIComponent(c.symbol) + '&tf=3';
    return { stock: base, option: c.expiry && ['CE', 'PE'].indexOf(c.type) >= 0 && finite(c.strike) ? base + '&type=' + c.type + '&strike=' + encodeURIComponent(c.strike) + '&expiry=' + encodeURIComponent(c.expiry) : null };
  }
  function citations(ids, sources) {
    return arr(ids).map(function (id) {
      var source = arr(sources).find(function (s) { return s.id === id; }), href = source && safeUrl(source.url);
      return href ? '<a class="sp-cite" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer" title="' + esc(source.title || source.source || id) + '">[' + esc(id) + ' ↗]</a>' : '<span class="sp-cite">[' + esc(id) + ' · સ્રોત મળ્યો નથી]</span>';
    }).join('');
  }
  function table(headers, rows) {
    if (!rows.length) return '<div class="sp-empty">ડેટા મળ્યો નથી.</div>';
    return '<div class="sp-table-scroll" tabindex="0" role="region" aria-label="' + esc(headers.join(' · ')) + '"><table class="sp-table"><thead><tr>' + headers.map(function (h) { return '<th scope="col">' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.map(function (r) { return '<tr>' + r.map(function (v, i) { return '<td' + (i === 0 ? ' class="sp-text-cell"' : '') + '>' + v + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  function missing(values) {
    var xs = arr(values).map(textOf).filter(Boolean);
    return xs.length ? '<ul class="sp-missing sp-note">' + xs.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '';
  }
  function narrative(v, sources) { return '<p>' + esc(textOf(v)) + citations(v && v.sourceIds, sources) + '</p>'; }
  function narrativeList(values, sources) { return '<ul>' + arr(values).map(function (v) { return '<li>' + esc(textOf(v)) + citations(v && v.sourceIds, sources) + '</li>'; }).join('') + '</ul>'; }
  function section(title, body) { return '<section class="sp-report-section"><h3>' + esc(title) + '</h3>' + body + '</section>'; }
  function rowSource(r, sources) { return citations([r.sourceId, r.baselineSourceId].filter(Boolean), sources) + (r.priceAt || r.oiAt ? '<br><span class="sp-muted">ભાવ ' + esc(stamp(r.priceAt)) + '<br>OI ' + esc(stamp(r.oiAt)) + '</span>' : ''); }
  function futuresTable(rows, sources) {
    return table(['સત્ર / Expiry', 'ભાવ ₹', 'ભાવ ફેરફાર', 'OI', 'OI ફેરફાર', 'OI %', 'Build-up'], arr(rows).map(function (r) {
      return [esc(r.day || '—') + '<br><span class="sp-muted">' + esc(r.expiry || '—') + '</span>' + rowSource(r, sources), num(r.price), pct(r.priceChangePct), num(r.oi, 0), num(r.oiChange, 0), pct(r.oiChangePct), esc(r.buildUp || 'ડેટા મળ્યો નથી')];
    }));
  }
  function optionTable(rows, sources) {
    return table(['સત્ર', 'Strike', 'CE / PE', 'Premium ₹', 'Premium %', 'OI', 'OI ફેરફાર', 'OI %'], arr(rows).map(function (r) {
      return [esc(r.day || 'આજનું') + rowSource(r, sources), num(r.strike), esc(r.type || '—'), num(r.premium !== undefined ? r.premium : r.price), pct(r.premiumChangePct !== undefined ? r.premiumChangePct : r.priceChangePct), num(r.oi, 0), num(r.oiChange, 0), pct(r.oiChangePct)];
    }));
  }
  function rowsOf(v) { return Array.isArray(v) ? v : v && Array.isArray(v.rows) ? v.rows : []; }
  function reportHtml(r) {
    if (!r) return '<div class="sp-empty">રિપોર્ટ મળ્યો નથી.</div>';
    var sources = arr(r.sources), ai = r.ai || {}, fut = r.futures || {}, opt = r.options || {}, intr = r.intraday || {};
    var html = '<div class="sp-report-meta"><b>' + esc(r.symbol || '—') + ' · ' + esc(r.expiry || '—') + '</b><span>માહિતી: ' + esc(stamp(r.asOf)) + '</span><span>બનાવ્યો: ' + esc(stamp(r.generatedAt)) + '</span><span>સત્ર: ' + esc(arr(r.sessions).join(' / ') || '—') + ' · સરખામણી આધાર: ' + esc(r.baselineDay || '—') + '</span></div>';
    if (r.status === 'GENERATING') html += '<div class="sp-progress" aria-hidden="true"></div><p class="sp-note" role="status">સમાચાર અને બજારની માહિતી તપાસાય છે… તૈયાર થતા અહીં દેખાશે.</p>';
    if (r.status === 'FAILED') html += '<div class="sp-message">રિપોર્ટ પૂર્ણ થયો નથી. ' + esc(textOf(r) || ai.reason || 'થોડી વાર પછી ફરી પ્રયાસ કરો.') + '</div>';
    if (ai.status === 'READY') {
      html += '<div class="sp-summary"><span class="sp-chip">AI · ગુજરાતી સારાંશ</span>' + narrative(ai.summary, sources) + '</div>';
      var groups = [['મહત્વની ઘટનાઓ', ai.events], ['OIનો અર્થ', ai.oiExplanation], ['હકારાત્મક બાબતો', ai.positives], ['નકારાત્મક બાબતો', ai.negatives], ['અનિશ્ચિત બાબતો', ai.uncertainties]];
      html += '<div class="sp-ai-grid">' + groups.filter(function (g) { return arr(g[1]).length; }).map(function (g) { return '<div><h4>' + g[0] + '</h4>' + narrativeList(g[1], sources) + '</div>'; }).join('') + '</div>';
    } else html += '<div class="sp-summary"><b>' + (ai.status === 'PENDING' ? 'AI સારાંશ તૈયાર થાય છે…' : 'AI સારાંશ ઉપલબ્ધ નથી') + '</b><p class="sp-note">' + esc(ai.reason || 'નીચે મળેલી મૂળ માહિતી અને સ્રોત જુઓ.') + '</p></div>';
    var news = arr(r.news).map(function (x) {
      var details = textOf(x.details) || arr(x.details).map(textOf).filter(Boolean).join('\n');
      return '<article class="sp-news-item"><h4>' + esc(x.title || 'સમાચાર') + citations(x.sourceId ? [x.sourceId] : x.sourceIds, sources) + '</h4><div class="sp-news-meta">પ્રકાશિત: ' + esc(stamp(x.publishedAt)) + ' · પ્રથમ મળ્યું: ' + esc(stamp(x.firstSeenAt)) + (x.partial ? ' · અંશતઃ માહિતી' : '') + (x.correction ? ' · સુધારેલી માહિતી' : '') + '</div><p>' + esc(x.summary || '') + '</p>' + (details ? '<details><summary class="sp-link-button">વિગત વાંચો</summary><p>' + esc(details).replace(/\n/g, '<br>') + '</p></details>' : '') + '</article>';
    }).join('');
    html += section('સમાચાર · છેલ્લા 7 દિવસ', news || '<div class="sp-empty">આ સમયગાળાના સમાચાર મળ્યા નથી.</div>');
    html += section('Futures · છેલ્લાં 2 પૂર્ણ સત્ર', '<p class="sp-note">એક જ expiryના ભાવ અને OIની સરખામણી. OIનું એકમ: ' + esc(fut.oiUnit || 'સ્રોત મુજબ; ડેટા મળ્યો નથી') + '.</p>' + futuresTable(fut.rows, sources) + missing(fut.missing));
    if (arr(fut.aggregate).length) html += section('Futures · તમામ expiryનો કુલ OI', table(['સત્ર', 'કુલ OI', 'OI ફેરફાર', 'OI %'], fut.aggregate.map(function (x) { return [esc(x.day || '—'), num(x.oi, 0), num(x.oiChange, 0), pct(x.oiChangePct)]; })) + '<p class="sp-note">અલગ expiryનો કુલ OI અને નજીકના contractના ભાવને જોડીને Build-up નક્કી કરાયો નથી.</p>');
    html += section('Options · CE / PEની તુલના', '<p class="sp-note">Expiry ' + esc(opt.expiry || r.expiry || '—') + ' · Option OI એકલું buying કે writingનો પુરાવો નથી.</p>' + table(['સત્ર', 'CE OI', 'PE OI', 'PCR'], arr(opt.daily).map(function (x) { return [esc(x.day || '—') + rowSource(x, sources), num(x.ceOi, 0), num(x.peOi, 0), num(x.pcr)]; })) + optionTable(opt.rows, sources) + missing(opt.missing));
    html += section('આજનું Intraday · ઉપલબ્ધ snapshot', '<p class="sp-note">સમય: ' + esc(stamp(intr.asOf)) + ' · ' + esc(typeof intr.coverage === 'string' ? intr.coverage : 'અલગ સમયના OI અને ભાવથી દિશા નક્કી કરવી નહીં.') + '</p>' + futuresTable(rowsOf(intr.futures), sources) + optionTable(rowsOf(intr.options), sources) + missing(intr.missing));
    if (arr(r.upcoming).length) html += section('આગામી ઘટનાઓ', table(['તારીખ / સમય', 'ઘટના'], r.upcoming.map(function (x) { return [esc(x.day || x.date || '—'), esc(x.title || textOf(x)) + citations(x.sourceIds || (x.sourceId ? [x.sourceId] : []), sources)]; })));
    if (arr(r.missing).length) html += section('જે માહિતી મળી નથી', missing(r.missing));
    html += section('સ્રોત અને તારીખ', '<ol class="sp-sources">' + sources.map(function (s) { var href = safeUrl(s.url); return '<li><b>[' + esc(s.id || '—') + ']</b> ' + (href ? '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(s.title || s.source || 'સ્રોત') + ' ↗</a>' : esc(s.title || s.source || 'લિંક ઉપલબ્ધ નથી')) + '<br><span class="sp-muted">' + esc(s.source || '') + ' · ' + esc(stamp(s.publishedAt || s.firstSeenAt)) + '</span></li>'; }).join('') + '</ol>');
    return html;
  }
  function value(row, keys) { for (var i = 0; i < keys.length; i++) if (row[keys[i]] != null) return row[keys[i]]; return null; }
  function contractText(c) { return c ? [c.symbol || '—', c.expiry || '—', c.type || '—', finite(c.strike) ? num(c.strike) : '—'].join(' ') : 'ચોક્કસ contract મળ્યો નથી'; }
  function contractHtml(c, window) { return window.agContract ? window.agContract.html(c) : esc(contractText(c)); }
  function movementView(r, now, receivedAt) {
    r = r || {}; now = finite(now) ? now : Date.now();
    var ms = function (v) { return finite(v) ? v : typeof v === 'string' ? Date.parse(v) : NaN; };
    var asOf = ms(r.asOf), close = ms(r.lastClosedAt), received = ms(receivedAt), reasons = (arr(r.reasonsGu).length ? r.reasonsGu : arr(r.reasons)).slice();
    var valid = r.ok === true && r.info === 'INFO_ONLY' && r.tfMin === 3 && ['DETECTED', 'WAIT', 'UNAVAILABLE'].indexOf(r.status) >= 0;
    if (r.instrumentKind === 'INDEX') valid = valid && r.version === 'one-side-index-v1' && r.volumeApplicable === false && r.basis === 'INDEX_PRICE_ONLY';
    else if (r.instrumentKind != null) valid = valid && r.instrumentKind === 'STOCK' && r.volumeApplicable === true && r.basis === 'STOCK_PRICE_VOLUME';
    var status = valid ? r.status : 'UNAVAILABLE', direction = null;
    if (status === 'DETECTED') {
      var ist = new Date(now + 19800000), minute = ist.getUTCHours() * 60 + ist.getUTCMinutes();
      var currentDay = finite(close) && new Date(close + 19800000).toISOString().slice(0, 10) === ist.toISOString().slice(0, 10);
      if (ist.getUTCDay() === 0 || ist.getUTCDay() === 6 || minute < 555 || minute >= 930) {
        status = 'WAIT'; reasons.unshift('બજારનું સત્ર બંધ છે. આગામી સત્રના તાજા ડેટાની રાહ જુઓ.');
      } else if (!finite(asOf) || !finite(close) || !finite(received) || asOf > now || close > asOf || received > now || now - asOf > 75000 || now - received > 75000 || now - close > 255000 || !currentDay) {
        status = 'WAIT'; reasons.unshift('માહિતી જૂની છે અથવા candleનો સમય ચકાસી શકાયો નથી. ચાલ ફરી તપાસો.');
      } else if (r.direction === 'UP' || r.direction === 'DOWN') direction = r.direction;
      else { status = 'WAIT'; reasons.unshift('ચકાસેલી દિશા મળી નથી.'); }
    }
    return { status: status, direction: direction, studySide: direction === 'UP' && r.studySide === 'CALL' ? 'CALL' : direction === 'DOWN' && r.studySide === 'PUT' ? 'PUT' : 'WAIT', reasons: reasons };
  }
  function matchAlertsHtml(result) {
    if (!result || !result.ok) return '<p class="sp-note">Alert service / ડેટા મળ્યો નથી. Server update અથવા તપાસની રાહ છે.</p>';
    var status = result.error ? 'તપાસમાં ખામી: ' + result.error : result.running ? (result.marketOpen === false ? 'સત્ર બંધ / પૂર્ણ candlesની રાહ છે.' : 'Alert તપાસ ચાલુ છે.') : 'Alert service ચાલુ નથી.';
    return '<p class="sp-note">' + esc(status) + ' પૂર્ણ ડેટા: ' + esc(result.ready || 0) + ' / ' + esc(result.universe || 0) + ' · છેલ્લી તપાસ: ' + esc(stamp(result.lastScanAt)) + '</p>' +
      (arr(result.rows).length ? arr(result.rows).map(function (r) { return '<details><summary>' + esc(stamp(r.at)) + ' · ' + esc(r.title) + '</summary><p class="sp-note">' + esc(r.body) + '</p></details>'; }).join('') : '<p class="sp-note">હજુ કોઈ saved match alert નથી. ડેટા અધૂરો હોય તો alert નહીં આવે.</p>');
  }
  function supertrendHtml(r, now, receivedAt) {
    r = r || {}; var s = r.supertrendEma, missing = !s || s.version !== 'supertrend-ema-v1' || s.length !== 10 || s.factor !== 2 || s.emaFast !== 9 || s.emaSlow !== 21;
    // Reuse the existing session + freshness checks even when one-side itself is WAIT.
    var proxy = Object.assign({}, r, { status: 'DETECTED', direction: 'UP', studySide: 'CALL' });
    var fresh = !missing && r.status !== 'UNAVAILABLE' && movementView(proxy, now, receivedAt).status === 'DETECTED';
    var aligned = fresh && ['SIGNAL', 'ALIGNED'].indexOf(s.status) >= 0 && ['UP', 'DOWN'].indexOf(s.direction) >= 0;
    var side = aligned && s.status === 'SIGNAL' && typeof s.signalId === 'string' && s.signalId.length && finite(s.cancelLevel) && s.studySide === (s.direction === 'UP' ? 'CALL' : 'PUT') ? s.studySide : 'WAIT';
    var sign = aligned ? (s.direction === 'UP' ? '+' : '−') : '±';
    var score = fresh && finite(s.score) && s.score >= 1 && s.score <= 10 ? num(s.score, 0) + ' / 10' : 'ડેટા મળ્યો નથી';
    var reason = missing ? 'SuperTrend માટે server update / પૂર્ણ candle ડેટાની રાહ છે.' : !fresh ? 'માહિતી જૂની છે અથવા સત્ર બંધ છે; હાલ WAIT.' : s.reasonGu;
    var cells = [['Prediction score · નિયમોનો મેળ', score], ['દિશા / અભ્યાસ signal', sign + ' · ' + side], ['SuperTrend (10, 2)', fresh ? num(s.line) : '—'], ['EMA 9 / 21', fresh ? num(s.ema9) + ' / ' + num(s.ema21) : '—'], ['રદ-સ્તર · બંધ ભાવ', aligned ? num(s.cancelLevel) : '—']];
    return '<section class="sp-st" aria-label="SuperTrend સાથે EMA"><h3>SuperTrend (10, 2) + EMA 9 / 21 <span class="sp-chip">3 મિનિટ</span></h3>' +
      '<div class="sp-movement-metrics" data-supertrend-side="' + side + '">' + cells.map(function (x) { return '<div><span>' + esc(x[0]) + '</span><b>' + esc(x[1]) + '</b></div>'; }).join('') + '</div>' +
      '<p class="sp-note">' + esc(reason || 'ડેટા મળ્યો નથી') + '</p>' +
      '<div class="sp-st-flow"><div><b>+ ઉપર</b><p>ST ઉપર + EMA9 &gt; EMA21 + ભાવ EMA9 ઉપર બંધ + બંને EMA ચઢે → નવી પુષ્ટિ પર CALL અભ્યાસ.</p><small>બંધ ભાવ રદ-સ્તર સુધી / નીચે આવે → signal રદ.</small></div>' +
      '<div><b>− નીચે</b><p>ST નીચે + EMA9 &lt; EMA21 + ભાવ EMA9 નીચે બંધ + બંને EMA ઊતરે → નવી પુષ્ટિ પર PUT અભ્યાસ.</p><small>બંધ ભાવ રદ-સ્તર સુધી / ઉપર આવે → signal રદ.</small></div>' +
      '<div><b>± WAIT</b><p>મતભેદ / અધૂરો ડેટા / ચાલુ trend → નવી entryની રાહ.</p><small>EMA9થી &gt;2 ATR અથવા session openથી &gt;4% → પાછળ ન દોડો.</small></div></div>' +
      '<p class="sp-note">Score = 5 નિયમોમાં મેળ (1–10), સફળતાની probability નથી. Signal underlying ભાવ પર છે; option premium / IVની પુષ્ટિ અલગ જરૂરી છે. આગળનું પગલું: આગામી પૂર્ણ candle તપાસો.</p></section>';
  }
  function movementHtml(r, now, receivedAt) {
    if (!r) return '<p class="sp-note">પસંદ કરેલા શેર / Indexની ચાલ તપાસાય છે…</p>';
    var v = movementView(r, now, receivedAt), m = r.metrics || {}, index = r.instrumentKind === 'INDEX', ratio = function (x) { return finite(x) ? num(x * 100, 0) + '%' : '—'; };
    var heading = v.direction === 'UP' ? '↑ ઉપરની એકતરફી ચાલ' : v.direction === 'DOWN' ? '↓ નીચેની એકતરફી ચાલ' : v.status === 'WAIT' ? 'WAIT · સ્પષ્ટ એકતરફી ચાલની રાહ' : 'ડેટા મળ્યો નથી';
    var color = v.direction === 'UP' ? 'sp-positive' : v.direction === 'DOWN' ? 'sp-negative' : 'sp-muted';
    var cells = [['છેલ્લાં 18 મિનિટની ચાલ', pct(m.movePct)], ['EMA 9 / 21', num(m.ema9) + ' / ' + num(m.ema21)], ['VWAP · volume આધારિત ભાવ', index ? 'લાગુ પડતું નથી' : num(m.vwap)], ['સીધી ચાલનું પ્રમાણ', ratio(m.efficiency)], ['દિશામાં candles', ratio(m.directionalFraction)], ['દિશાનું માળખું', ratio(m.structureFraction)], ['પાછળ ખેંચાણ', finite(m.pullbackPct) ? num(m.pullbackPct) + '%' : '—'], ['ATR · સામાન્ય candle-rangeના ગુણાંક', finite(m.extensionAtr) ? num(m.extensionAtr) + '×' : '—'], ['સાપેક્ષ volume', index ? 'લાગુ પડતું નથી' : finite(m.relativeVolume) ? num(m.relativeVolume) + '×' : '—']];
    return '<div class="sp-movement-lead"><div><strong class="' + color + '" data-movement-status="' + v.status + '">' + heading + '</strong><span>' + esc(r.symbol || '—') + ' · અભ્યાસ: <b>' + v.studySide + '</b></span></div><span class="sp-muted">Indicator માટે પૂર્ણ candles: ' + num(r.closedBars, 0) + '</span></div>' +
      '<div class="sp-movement-meta">તપાસ: ' + esc(stamp(r.asOf)) + ' · છેલ્લી પૂર્ણ candle: ' + esc(stamp(r.lastClosedAt)) + ' · સ્રોત: ' + esc(r.source || 'ડેટા મળ્યો નથી') + '</div>' +
      (index ? '<p class="sp-note sp-movement-basis">Index · ભાવ આધારિત તપાસ; VWAP / volume લાગુ પડતું નથી.</p>' : '') +
      '<div class="sp-movement-metrics">' + cells.map(function (x) { return '<div><span>' + esc(x[0]) + '</span><b>' + esc(x[1]) + '</b></div>'; }).join('') + '</div>' +
      '<ul class="sp-movement-reasons">' + v.reasons.concat(arr(r.missing)).map(function (x) { return '<li>' + esc(textOf(x)) + '</li>'; }).join('') + '</ul>' + supertrendHtml(r, now, receivedAt);
  }
  function bookHtml(kind, rows) {
    rows = arr(rows);
    if (!rows.length) return '<div class="sp-empty">' + (kind === 'Open' ? 'કોઈ ખુલ્લો Paper સોદો નથી.' : kind === 'Orders' ? 'કોઈ આદેશ રાહમાં નથી.' : 'હજુ પૂર્ણ થયેલા સોદા નથી.') + '</div>';
    var order = kind === 'Orders' || kind === 'OrderHistory';
    var headers = order ? ['Contract', 'Lots', 'Limit ₹', 'સ્થિતિ / કારણ', 'સમય', 'ક્રિયા'] : ['Contract', 'Lots / જથ્થો', 'Entry ₹', kind === 'Open' ? 'Bid / Mark ₹' : 'Exit ₹', 'Gross P&L ₹', 'સ્થિતિ / કારણ', 'ક્રિયા'];
    return table(headers, rows.map(function (r) {
      var c = r.contract || {}, name = esc(contractText(c)), detail = esc(r.reason || r.exitReason || r.status || '—');
      if (kind === 'Open') detail += '<br><span class="sp-muted">SL ' + num(r.stopPrice) + ' · Target ' + num(r.targetPrice) + (r.recoveryGap ? ' · Restart પછી gap' : '') + '</span>';
      if (order) return [name, num(r.lots, 0), num(r.limitPrice), detail, esc(stamp(r.createdAt || r.at)), kind === 'Orders' ? '<button class="sp-button" data-action="cancel" data-id="' + esc(r.id) + '">રદ કરો</button>' : '—'];
      return [name, num(r.lots, 0) + ' / ' + num(value(r, ['quantity', 'qty']), 0), num(value(r, ['entryPrice', 'entry'])), num(value(r, kind === 'Open' ? ['markPrice', 'mark', 'bid'] : ['exitPrice', 'exit'])), num(value(r, ['pnl', 'pnlRs', 'unrealized', 'unrealizedRs'])), detail,
        kind === 'Open' ? '<button class="sp-button" data-action="close" data-id="' + esc(r.id) + '">Paper Close</button>' : esc(stamp(r.closedAt || r.exitAt))];
    }));
  }
  function start(win) {
    var doc = win.document, $ = function (id) { return doc.getElementById(id); };
    if (!$('spOrderForm')) return;
    var state = { contracts: [], contract: null, quote: null, book: null, report: null, reportId: null, generation: 0, contractSeq: 0, quoteSeq: 0, movement: null, movementSeq: 0, movementAt: null, movementFlight: null, movementQueued: false, movementIndices: [], busy: false, actionBusy: false, reportBusy: false, pending: new Map(), stopped: false };
    var apiRoot = '/api/stock-paper';
    function inform(msg, bad) { $('spMessage').textContent = msg; $('spMessage').hidden = !msg; $('spMessage').className = 'sp-message' + (bad ? ' sp-bad' : ''); }
    function fail(e) { var s = String(e && e.message || e), token = $('spControlToken').value; if (token) s = s.split(token).join('[છુપાવ્યું]'); inform(s, true); }
    async function request(url, body, action, retainFailure) {
      var post = body !== undefined, headers = { Accept: 'application/json' }, controller = new AbortController();
      var timeout = win.setTimeout(function () { controller.abort(); }, 15000), fingerprint, requestId;
      if (post) {
        headers['content-type'] = 'application/json';
        if ($('spControlToken').value) headers['x-control-token'] = $('spControlToken').value;
        fingerprint = action + '|' + JSON.stringify(body);
        requestId = state.pending.get(fingerprint) || (win.crypto && win.crypto.randomUUID ? win.crypto.randomUUID() : 'sp-' + Date.now() + '-' + Math.random().toString(36).slice(2));
        state.pending.set(fingerprint, requestId); body = Object.assign({}, body, { requestId: requestId });
      }
      try {
        var res = await win.fetch(url, { method: post ? 'POST' : 'GET', headers: headers, credentials: 'same-origin', cache: 'no-store', signal: controller.signal, body: post ? JSON.stringify(body) : undefined });
        var j; try { j = await res.json(); } catch (parseError) { parseError.status = res.status; throw parseError; }
        if (post) state.pending.delete(fingerprint);
        if (!res.ok || (j.ok === false && !retainFailure)) { var error = new Error((res.status === 401 || res.status === 403 ? 'પ્રવેશ મળ્યો નથી. Admin session અથવા Control token તપાસો. ' : '') + (j.reason || j.error || j.code || 'HTTP ' + res.status)); error.status = res.status; throw error; }
        return j;
      } catch (e) {
        if (e.name === 'AbortError' || e instanceof TypeError) throw new Error(post ? 'પ્રતિસાદ મળ્યો નથી. નોંધપોથી તપાસો; એ જ વિનંતી ફરી મોકલો તો તેનો requestId બદલાશે નહીં.' : 'માહિતી મેળવવામાં સમય લાગ્યો. ફરી પ્રયાસ કરો.');
        throw e;
      } finally { win.clearTimeout(timeout); }
    }
    function mode() { return doc.querySelector('input[name="spMode"]:checked').value; }
    function movementSymbol() { var selected = $('spMovementSymbol').value; return selected === '__STOCK__' ? $('spSymbol').value : state.movementIndices.indexOf(selected) >= 0 ? selected : ''; }
    var matchSeen = new Set(), matchLoaded = false, matchFlight = false;
    async function refreshMatchAlerts() {
      if (state.stopped || matchFlight || !$('spMatchAlerts')) return;
      matchFlight = true;
      try {
        var result = await request(apiRoot + '/movement/alerts');
        if (state.stopped) return;
        $('spMatchAlerts').innerHTML = matchAlertsHtml(result);
        arr(result.rows).forEach(function (row) {
          var age = Date.now() - Date.parse(row.at);
          if (matchLoaded && !matchSeen.has(row.id) && age >= 0 && age <= 60000 && win.UIKit && typeof win.UIKit.toast === 'function') win.UIKit.toast({ title: row.title, body: row.body, priority: 'P4' });
        });
        matchSeen = new Set(arr(result.rows).map(function (row) { return row.id; })); matchLoaded = true;
      } catch (_) { if (!state.stopped) $('spMatchAlerts').innerHTML = matchAlertsHtml(null); }
      finally { matchFlight = false; }
    }
    async function loadMovementUniverse() {
      try {
        var result = await request(apiRoot + '/movement/universe');
        if (state.stopped) return;
        if (!Array.isArray(result.indices)) throw new Error('Movement universe unavailable');
        state.movementIndices = Array.from(new Set(result.indices.filter(function (s) { return ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'].indexOf(s) >= 0; })));
        $('spMovementSymbol').innerHTML = '<option value="__STOCK__">પસંદ કરેલો F&O શેર</option>' + state.movementIndices.map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + ' · Index</option>'; }).join('');
        $('spMovementSymbol').disabled = !state.movementIndices.length;
        $('spMovementUniverseStatus').textContent = state.movementIndices.length ? 'આ પસંદગી ફક્ત ચાલની તપાસ માટે છે. Paper સોદા અને news report પસંદ કરેલા F&O શેર માટે જ છે.' : 'હાલ કોઈ Indexની તપાસ ઉપલબ્ધ નથી; પસંદ કરેલા શેરની તપાસ ચાલુ છે.';
      } catch (err) {
        if (state.stopped) return;
        $('spMovementUniverseStatus').textContent = err.status === 404 ? 'Index પસંદગી માટે server update બાકી છે. પસંદ કરેલા શેરની તપાસ ચાલુ છે.' : 'Indexની યાદી મળી નથી. પસંદ કરેલા શેરની તપાસ ચાલુ છે.';
      } finally { if (!state.stopped) renderMovement(); }
    }
    function renderMovement() {
      $('spMovementSymbol').options[0].textContent = 'પસંદ કરેલો F&O શેર' + ($('spSymbol').value ? ' · ' + $('spSymbol').value : '');
      var html = movementHtml(state.movement, Date.now(), state.movementAt);
      if ($('spMovementBody').innerHTML !== html) $('spMovementBody').innerHTML = html;
      $('spMovementRefresh').disabled = !movementSymbol() || !!state.movementFlight;
      $('spMovementRefresh').textContent = state.movementFlight ? 'ચાલ તપાસાય છે…' : '↻ ચાલ ફરી તપાસો';
    }
    function refreshMovement() {
      var symbol = movementSymbol(), seq = state.movementSeq, index = $('spMovementSymbol').value !== '__STOCK__';
      if (!symbol || state.stopped) return Promise.resolve();
      if (state.movementFlight) return state.movementFlight;
      state.movementFlight = (async function () {
        try {
          var result = await request(apiRoot + '/movement?symbol=' + encodeURIComponent(symbol));
          if (seq !== state.movementSeq || symbol !== movementSymbol() || state.stopped) return;
          if (result.symbol !== symbol || result.info !== 'INFO_ONLY' || result.tfMin !== 3 || ['DETECTED', 'WAIT', 'UNAVAILABLE'].indexOf(result.status) < 0) throw new Error('Movement response mismatch');
          if (index ? result.instrumentKind !== 'INDEX' || result.volumeApplicable !== false || result.basis !== 'INDEX_PRICE_ONLY' || result.version !== 'one-side-index-v1' : result.instrumentKind != null && result.instrumentKind !== 'STOCK') throw new Error('Movement instrument mismatch');
          state.movement = result; state.movementAt = Date.now();
        } catch (err) {
          if (seq !== state.movementSeq || symbol !== movementSymbol() || state.stopped) return;
          state.movement = { symbol: symbol, instrumentKind: index ? 'INDEX' : 'STOCK', volumeApplicable: !index, basis: index ? 'INDEX_PRICE_ONLY' : 'STOCK_PRICE_VOLUME', status: 'UNAVAILABLE', reasons: [err.status === 404 ? 'Detection માટે server update બાકી છે' : 'ચાલની માહિતી મળી નથી. ફરી તપાસો.'], metrics: {} }; state.movementAt = null;
        } finally {
          state.movementFlight = null;
          if (!state.stopped) { renderMovement(); if (state.movementQueued) { state.movementQueued = false; refreshMovement(); } }
        }
      })();
      renderMovement(); return state.movementFlight;
    }
    function selectMovement() {
      state.movementSeq++; state.movement = null; state.movementAt = null;
      state.movementQueued = !!state.movementFlight; renderMovement(); return refreshMovement();
    }
    function selectedKey() { return state.contract && [state.contract.symbol, state.contract.expiry, state.contract.strike, state.contract.type, state.contract.securityId].join('|'); }
    function quoteAge() { var q = state.quote && state.quote.quote, t = q && (typeof q.depthAt === 'number' ? q.depthAt : Date.parse(q.depthAt)); return finite(t) && t <= Date.now() ? Date.now() - t : null; }
    function renderBuy() {
      var c = state.contract, q = state.quote, lots = Number($('spLots').value), limit = Number($('spLimit').value), live = mode() === 'LIVE', age = quoteAge();
      var goodLots = Number.isInteger(lots) && lots > 0, fresh = age !== null && age <= 5000;
      var goodLimit = c && finite(limit) && limit > 0 && finite(c.tick) && c.tick > 0 && Math.abs(limit / c.tick - Math.round(limit / c.tick)) < 1e-7;
      var good = !!c && goodLots && (live ? q && q.canBuy === true && q.quote && finite(q.quote.ask) && q.quote.ask > 0 && fresh : goodLimit);
      $('spBuy').disabled = !good || state.busy;
      $('spBuy').textContent = state.busy ? 'નોંધાય છે…' : live ? 'Live ભાવ પર Paper Buy' : 'Limit Paper Buy';
      $('spLimitField').hidden = live;
      $('spModeNote').textContent = live ? 'હાલના Ask પર Paper ખરીદી. ભાવ વધે તો આદેશ સ્વીકારાશે નહીં.' : 'Ask તમારા Limit સુધી આવે ત્યારે જ Paper fill. આદેશ પોતે ભાવ વધારતો નથી.';
      $('spBuyReason').textContent = !c ? 'ચોક્કસ contract પસંદ કરો.' : !goodLots ? 'Lots પૂર્ણ અને હકારાત્મક સંખ્યા હોવી જોઈએ.' : !live ? goodLimit ? 'રાહ જોતા આદેશ માટે fill સમયે જ risk અને તાજા ભાવની ચકાસણી થશે.' : 'Limit ભાવ આ contractના ' + money(c.tick) + 'ના પગથિયે હોવો જોઈએ.' : !fresh ? 'ખરીદી માટે 5 સેકન્ડની અંદરનો Bid / Ask જરૂરી છે. Watch કરીને તાજા ભાવની રાહ જુઓ.' : q && q.reason ? q.reason : q && q.canBuy ? 'Paper ખરીદી માટે ઉપલબ્ધ; આખરી ભાવ અને risk ફરી ચકાસાશે.' : 'હજુ ખરીદીની શરતો પૂર્ણ નથી.';
      var qty = c && finite(c.lot) && goodLots ? c.lot * lots : null, price = live ? q && q.quote && q.quote.ask : limit;
      $('spQuantity').textContent = c ? num(c.lot, 0) + ' / ' + num(qty, 0) : '—';
      $('spEstimate').textContent = finite(price) && finite(qty) && price > 0 ? money(price * qty) : '—';
    }
    function renderQuote() {
      var q = state.quote && state.quote.quote || {}, age = quoteAge();
      $('spBid').textContent = money(q.bid); $('spAsk').textContent = money(q.ask); $('spLtp').textContent = money(q.ltp);
      $('spBidQty').textContent = 'જથ્થો ' + num(q.bidQty, 0); $('spAskQty').textContent = 'જથ્થો ' + num(q.askQty, 0);
      $('spQuoteAge').textContent = age === null ? 'Depth સમય મળ્યો નથી' : 'Depth ' + (age / 1000).toFixed(1) + 's પહેલાં';
      $('spQuoteBadge').textContent = age === null ? 'ભાવ મળ્યો નથી' : age <= 5000 ? 'તાજા Bid / Ask' : 'જૂના Bid / Ask';
      $('spQuoteBadge').className = 'sp-chip ' + (age !== null && age <= 5000 ? 'sp-ok' : 'sp-warn');
      var labels = { entry: 'સત્ર / F&O / ban', master: 'આજના contractની ઓળખ', freshDepth: 'Bid / Askનો સમય', tick: 'ભાવનું યોગ્ય પગથિયું', capital: 'મૂડી મર્યાદા', depth: 'ઉપલબ્ધ જથ્થો', premium: 'Premium મર્યાદા' };
      $('spChecks').innerHTML = arr(state.quote && state.quote.checks).map(function (x) { return '<div title="' + esc(x.detail || '') + '"><span class="' + (x.pass === true ? 'sp-positive' : 'sp-negative') + '">' + (x.pass === true ? '✓ ' : '! ') + esc(labels[x.name] || x.name || 'ચકાસણી') + '</span>' + (x.pass !== true && x.detail ? ' · ' + esc(x.detail) : '') + '</div>'; }).join('');
      renderBuy();
    }
    function setLink(id, href) { var a = $(id); if (href) { a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.setAttribute('aria-disabled', 'false'); } else { a.removeAttribute('href'); a.setAttribute('aria-disabled', 'true'); } }
    function chooseContract() {
      state.quoteSeq++; state.quote = null;
      state.contract = state.contracts.find(function (c) { return c.symbol === $('spSymbol').value && c.expiry === $('spExpiry').value && c.type === $('spType').value && String(c.strike) === $('spStrike').value; }) || null;
      var c = state.contract, urls = charts(c || { symbol: $('spSymbol').value });
      $('spContract').innerHTML = c ? contractHtml(c, win) : esc('આ પસંદગી માટે ચોક્કસ contract મળ્યો નથી.');
      $('spWatch').disabled = !c; $('spGenerate').disabled = !$('spSymbol').value || !$('spExpiry').value || state.reportBusy;
      if (c && finite(c.tick)) { $('spLimit').step = String(c.tick); $('spLimit').min = String(c.tick); }
      setLink('spStockChart', urls.stock); setLink('spOptionChart', urls.option);
      $('spReportSelection').textContent = $('spSymbol').value + ' · ' + ($('spExpiry').value || 'Expiry —');
      renderQuote(); if (c) refreshQuote().catch(fail);
    }
    function strikes(spot, keep) {
      var xs = Array.from(new Set(state.contracts.filter(function (c) { return c.expiry === $('spExpiry').value && c.type === $('spType').value; }).map(function (c) { return c.strike; }).filter(finite))).sort(function (a, b) { return a - b; });
      var pick = keep && xs.indexOf(Number(keep)) >= 0 ? Number(keep) : finite(spot) && xs.length ? xs.reduce(function (a, b) { return Math.abs(b - spot) < Math.abs(a - spot) ? b : a; }) : xs[0];
      $('spStrike').innerHTML = xs.map(function (x) { return '<option value="' + x + '">' + num(x) + (finite(spot) && x === pick && !keep ? ' · ATM' : '') + '</option>'; }).join('');
      $('spStrike').disabled = !xs.length; if (pick != null) $('spStrike').value = String(pick); chooseContract();
    }
    async function contracts(keepExpiry) {
      var seq = ++state.contractSeq, symbol = $('spSymbol').value;
      state.contract = null; state.contracts = []; state.quote = null; $('spExpiry').disabled = true; $('spStrike').disabled = true; renderQuote();
      var j = await request(apiRoot + '/contracts?symbol=' + encodeURIComponent(symbol) + (keepExpiry ? '&expiry=' + encodeURIComponent(keepExpiry) : ''));
      if (seq !== state.contractSeq || symbol !== $('spSymbol').value) return;
      state.contracts = arr(j.contracts); state.spot = j.spot;
      var expiries = arr(j.expiries).slice().sort(), today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
      var pick = keepExpiry && expiries.indexOf(keepExpiry) >= 0 ? keepExpiry : expiries.find(function (d) { return d > today; }) || j.expiry || expiries[0];
      $('spExpiry').innerHTML = expiries.map(function (e) { return '<option value="' + esc(e) + '">' + esc(e) + '</option>'; }).join('');
      $('spExpiry').disabled = !expiries.length; if (pick) $('spExpiry').value = pick;
      // The server may return only its default expiry; explicitly request the selected future series.
      if (pick && j.expiry && pick !== j.expiry && !keepExpiry) return contracts(pick);
      strikes(j.spot);
      await loadLatestReport();
    }
    async function refreshQuote() {
      var c = state.contract; if (!c) return;
      var lots = Number($('spLots').value); if (!Number.isInteger(lots) || lots < 1) return;
      var key = selectedKey(), seq = ++state.quoteSeq, query = new URLSearchParams({ symbol: c.symbol, expiry: c.expiry, strike: String(c.strike), type: c.type, securityId: String(c.securityId), lots: String(lots) });
      var q = await request(apiRoot + '/quote?' + query);
      if (key !== selectedKey() || seq !== state.quoteSeq || lots !== Number($('spLots').value)) return;
      if (q.contract && (String(q.contract.securityId) !== String(c.securityId) || q.contract.expiry !== c.expiry)) throw new Error('ચોક્કસ contract સાથે ભાવ મળતા નથી. ફરી પસંદ કરો.');
      state.quote = q; renderQuote();
    }
    function renderBook(j) {
      state.book = j; var positions = arr(j.positions), orders = arr(j.orders).filter(function (o) { return !o.status || ['PENDING', 'FILLING', 'OPEN', 'WAITING'].indexOf(o.status) >= 0; }), closed = arr(j.closed);
      $('spOpenCount').textContent = num(positions.length, 0); $('spPendingCount').textContent = num(orders.length, 0);
      var session = j.session || {}; $('spSession').textContent = typeof session === 'string' ? session : session.reason || session.status || (session.open === true ? 'ખુલ્લું' : session.open === false ? 'બંધ' : 'ડેટા મળ્યો નથી');
      var ai = j.aiStatus; $('spAiStatus').textContent = typeof ai === 'string' ? ai : ai && (ai.busy || ai.generating) ? 'રિપોર્ટ તૈયાર થાય છે…' : ai && ai.available === true ? 'તૈયાર · ' + (ai.model || 'AI') : ai && ai.available === false ? 'ઉપલબ્ધ નથી' : ai && (ai.status || ai.reason) || 'ડેટા મળ્યો નથી';
      $('spAiStatus').title = ai && typeof ai === 'object' ? [ai.model, ai.processing, ai.reason].filter(Boolean).join(' · ') : '';
      $('spUpdated').textContent = 'અપડેટ ' + stamp(j.now);
      [['Open', positions], ['Orders', orders], ['History', closed]].forEach(function (g) { $('spBook' + g[0]).innerHTML = bookHtml(g[0], g[1]); $('spTab' + g[0] + 'Count').textContent = num(g[1].length, 0); });
      var endedOrders = arr(j.orders).filter(function (o) { return ['CANCELLED', 'REJECTED', 'EXPIRED'].indexOf(o.status) >= 0; });
      if (endedOrders.length) { $('spBookHistory').innerHTML += '<h3 class="sp-note">રદ / અસ્વીકારાયેલા આદેશ</h3>' + bookHtml('OrderHistory', endedOrders); $('spTabHistoryCount').textContent = num(closed.length + endedOrders.length, 0); }
      var limits = j.limits || {}, fields = [['capital', 'Paper મૂડી'], ['capitalPerTrade', 'દર સોદાની મૂડી'], ['maxOpen', 'મહત્તમ ખુલ્લા સોદા'], ['maxTradesPerDay', 'દિવસના મહત્તમ સોદા'], ['maxPositions', 'મહત્તમ positions'], ['max_open_trades', 'મહત્તમ ખુલ્લા સોદા'], ['max_trades_per_day', 'દિવસના મહત્તમ સોદા'], ['max_daily_loss_rs', 'દિવસની નુકસાન મર્યાદા ₹'], ['slPct', 'SL %'], ['targetPct', 'Target %']];
      var lines = fields.filter(function (p) { return finite(limits[p[0]]); }).map(function (p) { return esc(p[1]) + ': <b>' + num(limits[p[0]], 0) + '</b>'; });
      $('spLimits').innerHTML = lines.join('<br>') || esc(limits.reason || 'Shared risk gate અને આ Paper engineની server મર્યાદા દરેક fill સમયે લાગુ પડે છે.');
    }
    async function refreshState() { var j = await request(apiRoot + '/state', undefined, undefined, true); if (!Array.isArray(j.positions) || !Array.isArray(j.orders) || !Array.isArray(j.closed)) throw new Error('Paper નોંધપોથીની માહિતી મળી નથી. જૂના આંકડા ફરી તપાસો.'); renderBook(j); if (j.ok === false || j.error) inform('Paper નોંધપોથી: ' + (j.error || j.reason || 'માહિતી અંશતઃ ઉપલબ્ધ છે.'), true); }
    function resetReport() { state.generation++; state.reportId = null; state.reportBusy = false; state.report = null; $('spReportStatus').textContent = 'હજુ બનાવ્યો નથી'; $('spReportBody').innerHTML = '<div class="sp-empty sp-report-empty"><span class="sp-empty-icon" aria-hidden="true">▤</span><h3>આ શેરનો રિપોર્ટ બનાવો</h3><p>સમાચાર, Futures અને CE / PE OI સ્રોત સાથે.</p></div>'; $('spDownload').hidden = true; $('spPrint').hidden = true; $('spGenerate').hidden = false; $('spGenerate').textContent = 'રિપોર્ટ બનાવો'; $('spReportRefresh').hidden = true; }
    function showReport(r) { state.report = r; $('spReportBody').innerHTML = reportHtml(r); $('spReportStatus').textContent = { GENERATING: 'તૈયાર થાય છે…', COMPLETE: 'તૈયાર', PARTIAL: 'અંશતઃ માહિતી', FAILED: 'પૂર્ણ થયો નથી' }[r.status] || r.status || '—'; $('spReportStatus').className = 'sp-chip ' + (r.status === 'COMPLETE' ? 'sp-ok' : 'sp-warn'); var done = ['COMPLETE', 'PARTIAL', 'FAILED'].indexOf(r.status) >= 0; $('spDownload').hidden = !done; $('spPrint').hidden = !done; if (done) { $('spDownload').href = apiRoot + '/reports/' + encodeURIComponent(state.reportId) + '/markdown'; state.reportBusy = false; $('spGenerate').disabled = !$('spSymbol').value || !$('spExpiry').value; $('spGenerate').hidden = true; $('spReportRefresh').hidden = false; $('spReportRefresh').disabled = false; $('spReportRefresh').textContent = '↻ રિપોર્ટ Refresh'; } else { state.reportBusy = true; $('spGenerate').hidden = false; $('spGenerate').disabled = true; $('spGenerate').textContent = 'રિપોર્ટ તૈયાર થાય છે…'; $('spReportRefresh').hidden = true; } }
    async function loadLatestReport() {
      var gen = state.generation, symbol = $('spSymbol').value, expiry = $('spExpiry').value;
      if (!symbol || !expiry || state.stopped) return;
      try {
        var j = await request(apiRoot + '/reports/latest?symbol=' + encodeURIComponent(symbol) + '&expiry=' + encodeURIComponent(expiry));
        if (gen !== state.generation || symbol !== $('spSymbol').value || expiry !== $('spExpiry').value || state.stopped || !j.report) return;
        if (j.report.symbol !== symbol || j.report.expiry !== expiry || typeof j.report.id !== 'string') throw new Error('Saved report response mismatch');
        state.reportId = j.report.id; state.reportBusy = j.report.status === 'GENERATING'; showReport(j.report);
        if (state.reportBusy) await pollReport();
      } catch (err) { if (err.status !== 404) throw err; }
    }
    async function pollReport() { var id = state.reportId, gen = state.generation; if (!id || !state.reportBusy) return; var j = await request(apiRoot + '/reports/' + encodeURIComponent(id)); if (gen === state.generation && id === state.reportId) showReport(j.report); }
    $('spSymbol').addEventListener('change', function () { resetReport(); if ($('spMovementSymbol').value === '__STOCK__') selectMovement(); else renderMovement(); contracts().catch(fail); });
    $('spMovementSymbol').addEventListener('change', selectMovement);
    $('spExpiry').addEventListener('change', function () { resetReport(); contracts($('spExpiry').value).catch(fail); });
    $('spType').addEventListener('change', function () { strikes(state.spot, $('spStrike').value); });
    $('spStrike').addEventListener('change', chooseContract);
    $('spLimit').addEventListener('input', renderBuy);
    $('spLots').addEventListener('input', function () { state.quote = null; state.quoteSeq++; renderQuote(); refreshQuote().catch(fail); });
    doc.querySelectorAll('input[name="spMode"]').forEach(function (el) { el.addEventListener('change', renderBuy); });
    $('spRefresh').addEventListener('click', function () { Promise.all([refreshState(), refreshQuote(), refreshMovement()]).then(function () { inform('માહિતી ફરી મેળવી.'); }).catch(fail); });
    $('spMovementRefresh').addEventListener('click', refreshMovement);
    $('spWatch').addEventListener('click', async function () { if (!state.contract) return; this.disabled = true; try { var j = await request(apiRoot + '/watch', { contract: state.contract }, 'watch'); inform(j.reason || 'Contract પર નજર રાખવામાં આવે છે; તાજા ભાવની રાહ જુઓ.'); await refreshQuote(); } catch (e) { fail(e); } finally { this.disabled = !state.contract; } });
    $('spOrderForm').addEventListener('submit', async function (e) { e.preventDefault(); renderBuy(); if ($('spBuy').disabled || !state.contract) return; var payload = { contract: state.contract, lots: Number($('spLots').value), mode: mode() }; if (payload.mode === 'LIVE') payload.maxAsk = state.quote.quote.ask; else payload.limitPrice = Number($('spLimit').value); state.busy = true; renderBuy(); try { var j = await request(apiRoot + '/orders', payload, 'buy'); inform(j.reason || (j.position ? 'Paper ખરીદી નોંધાઈ.' : 'Paper Limit આદેશ નોંધાયો.')); } catch (err) { fail(err); } finally { state.busy = false; renderBuy(); refreshState().catch(fail); } });
    $('spGenerate').addEventListener('click', async function () { if (state.reportBusy) return; state.reportBusy = true; this.disabled = true; this.textContent = 'રિપોર્ટ તૈયાર થાય છે…'; $('spReportRefresh').disabled = true; $('spReportRefresh').textContent = 'રિપોર્ટ તૈયાર થાય છે…'; var gen = ++state.generation, symbol = $('spSymbol').value, expiry = $('spExpiry').value; $('spReportStatus').textContent = 'તૈયાર થાય છે…'; try { var j = await request(apiRoot + '/reports', { symbol: symbol, expiry: expiry, newsDays: 7 }, 'report'); if (gen !== state.generation) return; state.reportId = j.id; showReport({ symbol: symbol, expiry: expiry, status: j.status || 'GENERATING', ai: { status: 'PENDING' } }); state.reportBusy = true; await pollReport(); } catch (err) { if (gen === state.generation) { state.reportBusy = false; $('spGenerate').disabled = false; $('spGenerate').textContent = 'ફરી રિપોર્ટ બનાવો'; $('spReportRefresh').disabled = false; $('spReportRefresh').textContent = '↻ રિપોર્ટ Refresh'; $('spReportStatus').textContent = 'પૂર્ણ થયો નથી'; } fail(err); } });
    $('spReportRefresh').addEventListener('click', function () { $('spGenerate').click(); });
    $('spPrint').addEventListener('click', function () { win.print(); });
    doc.querySelectorAll('[data-book]').forEach(function (b) { b.addEventListener('click', function () { var name = b.dataset.book; doc.querySelectorAll('[data-book]').forEach(function (tab) { var on = tab === b; tab.setAttribute('aria-selected', String(on)); $('spBook' + tab.dataset.book).hidden = !on; }); }); });
    doc.querySelector('.sp-ledger').addEventListener('click', async function (e) { var button = e.target.closest('[data-action]'); if (!button || state.actionBusy) return; var action = button.dataset.action, id = button.dataset.id; state.actionBusy = true; button.disabled = true; try { var j = await request(apiRoot + (action === 'cancel' ? '/orders/' : '/positions/') + encodeURIComponent(id) + '/' + action, {}, action + ':' + id); inform(j.reason || (action === 'cancel' ? 'Paper આદેશ રદ થયો.' : 'Paper સોદો બંધ કરવાની વિનંતી નોંધાઈ.')); } catch (err) { fail(err); } finally { state.actionBusy = false; refreshState().catch(fail); } });
    var quoteTimer = win.setInterval(function () { if (!doc.hidden && !state.stopped) refreshQuote().catch(fail); }, 3000);
    var stateTimer = win.setInterval(function () { if (!doc.hidden && !state.stopped) refreshState().catch(fail); }, 5000);
    var reportTimer = win.setInterval(function () { if (!doc.hidden && !state.stopped) pollReport().catch(fail); }, 2000);
    var movementTimer = win.setInterval(function () { if (!doc.hidden && !state.stopped) refreshMovement(); }, 30000);
    var ageTimer = win.setInterval(function () { if (!doc.hidden && !state.stopped) { renderQuote(); renderMovement(); } }, 1000);
    doc.addEventListener('visibilitychange', function () { if (!doc.hidden && !state.stopped) { renderMovement(); refreshMovement(); } });
    var matchTimer = win.setInterval(function () { if (!doc.hidden) refreshMatchAlerts(); }, 15000);
    refreshMatchAlerts();
    win.addEventListener('pagehide', function () { state.stopped = true; state.movementSeq++; [quoteTimer, stateTimer, reportTimer, movementTimer, ageTimer, matchTimer].forEach(win.clearInterval); $('spControlToken').value = ''; });
    Promise.all([refreshState(), loadMovementUniverse(), request(apiRoot + '/universe').then(function (j) { var symbols = arr(j.symbols).filter(function (x) { return typeof x === 'string'; }).sort(); $('spSymbol').innerHTML = symbols.map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + '</option>'; }).join(''); $('spSymbol').disabled = !symbols.length; if (symbols.length) return Promise.all([contracts(), selectMovement()]); inform('F&O શેરોની યાદી મળી નથી.', true); })]).catch(fail);
  }
  return { esc: esc, num: num, money: money, pct: pct, stamp: stamp, safeUrl: safeUrl, charts: charts, contractHtml: contractHtml, movementView: movementView, movementHtml: movementHtml, supertrendHtml: supertrendHtml, matchAlertsHtml: matchAlertsHtml, citations: citations, reportHtml: reportHtml, bookHtml: bookHtml, start: start };
});
