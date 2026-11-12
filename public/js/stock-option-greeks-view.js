/* Stock detail presentation only. No I/O, Greek calculation or unit conversion. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.agStockGreeks = factory();
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const FIELDS = ['delta', 'gamma', 'theta', 'vega'];
  const NAMES = ['Delta', 'Gamma', 'Theta', 'Vega'];
  const TEXT = {
    en: {
      title: 'Stock option Greeks', call: 'CALL', put: 'PUT', strike: 'Strike',
      provider: 'Greek provider', broker: 'Broker supplied', unverified: 'Source unverified', unrecorded: 'Provenance not recorded',
      receipt: 'Received locally (response processing)', sourceTime: 'Provider Greek observation time', unknown: 'Unknown',
      unavailable: 'Data unavailable / not recorded', suppressed: 'Modeled or unresolved input: not shown as broker Greeks.',
      units: 'Provider-native values; units are not normalized or verified. No lot conversion applied.',
      clock: 'Local receipt time is not the market observation time and does not prove freshness. Provider observation time is unavailable.',
      legend: '— = unavailable / not recorded. ? = value has unverified source. No modeled replacement. Small nonzero values may use scientific notation; hover for the exact supplied number. On narrow screens, scroll the table sideways for PUT columns.',
      legacy: 'Greek fields or provenance are unavailable in this response. Older archives and older running versions may not contain them.',
      noRows: 'No strike rows available.', empty: 'No broker Greeks available in this response.',
      hints: ['Sensitivity to underlying price', 'Change in Delta', 'Sensitivity to time', 'Sensitivity to volatility']
    },
    gu: {
      title: 'સ્ટોક ઑપ્શન Greeks', call: 'CALL', put: 'PUT', strike: 'Strike',
      provider: 'Greeks નો સ્રોત', broker: 'Broker દ્વારા મળેલ', unverified: 'સ્રોત ચકાસાયેલ નથી', unrecorded: 'સ્રોતની નોંધ નથી',
      receipt: 'સ્થાનિક રીતે મળ્યાનો સમય (response processing)', sourceTime: 'Provider નો Greeks માપ્યાનો સમય', unknown: 'માહિતી નથી',
      unavailable: 'ડેટા મળ્યો નથી / નોંધાયેલ નથી', suppressed: 'Modeled અથવા unresolved ડેટાને broker Greeks તરીકે બતાવ્યા નથી.',
      units: 'Provider ના મૂળ મૂલ્યો; units સમાન કરેલ કે ચકાસેલ નથી. Lot પ્રમાણે રૂપાંતર કર્યું નથી.',
      clock: 'સ્થાનિક મળ્યાનો સમય બજારમાં માપ્યાનો સમય નથી અને ડેટા તાજો હોવાનો પુરાવો નથી. Provider નો માપ્યાનો સમય ઉપલબ્ધ નથી.',
      legend: '— = ડેટા મળ્યો નથી / નોંધાયેલ નથી. ? = મૂલ્યનો સ્રોત ચકાસાયેલ નથી. Model થી ખાલી મૂલ્યો ભર્યા નથી. નાનાં nonzero મૂલ્યો scientific notation માં હોઈ શકે; ચોક્કસ મળેલું મૂલ્ય hover કરતાં દેખાશે. નાની screen પર PUT જોવા ટેબલને બાજુમાં scroll કરો.',
      legacy: 'આ response માં Greeks અથવા સ્રોતની નોંધ ઉપલબ્ધ નથી. જૂના archive અથવા હાલ ચાલી રહેલા જૂના version માં તે ન હોઈ શકે.',
      noRows: 'Strike નો ડેટા મળ્યો નથી.', empty: 'આ response માં broker Greeks મળ્યા નથી.',
      hints: ['શેરના ભાવ પ્રત્યે સંવેદનશીલતા', 'Delta માં ફેરફાર', 'સમય પ્રત્યે સંવેદનશીલતા', 'Volatility પ્રત્યે સંવેદનશીલતા']
    }
  };
  const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const object = x => x && typeof x === 'object' && !Array.isArray(x) ? x : {};
  const blocked = x => x && (x.unresolved === true || x.modelFallback === true || ['MODEL', 'MODELED', 'BSM', 'UNAVAILABLE'].includes(x.origin));
  // The JSON API contract supplies numbers, not strings. Do not coerce old/malformed payloads.
  const number = x => typeof x === 'number' && Number.isFinite(x) ? x : null;
  function format(x) {
    const n = number(x); if (n === null) return '—'; if (n === 0) return '0';
    return Math.abs(n) < 1e-6 || Math.abs(n) >= 1e8 ? n.toExponential(5) : n.toLocaleString('en-IN', { maximumSignificantDigits: 8 });
  }
  function receipt(x) {
    if (number(x) === null || x <= 0) return null;
    const d = new Date(x); if (!Number.isFinite(d.getTime())) return null;
    return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }) + ' IST';
  }
  function render(input, lang) {
    const c = object(input), e = object(c.greeksEvidence), w = TEXT[lang] || TEXT.en;
    const suppressed = blocked(c) || blocked(e);
    const usable = !suppressed && e.version === 1 && e.modelFallback === false && ['BROKER_SUPPLIED', 'UNVERIFIED_CHAIN'].includes(e.origin);
    const known = usable && e.origin === 'BROKER_SUPPLIED' && ['dhan', 'upstox'].includes(e.provider);
    const provider = known ? (e.provider === 'dhan' ? 'Dhan' : 'Upstox') : w.unknown;
    const status = known ? w.broker : usable ? w.unverified : w.unrecorded;
    const received = usable && e.receivedAtBasis === 'LOCAL_ADAPTER_RESPONSE_PROCESSING' ? receipt(e.receivedAt) : null;
    const rows = Array.isArray(c.strikes) ? c.strikes.filter(s => s && typeof s === 'object' && !Array.isArray(s)) : [];
    let available = 0;
    const cells = (leg, side) => FIELDS.map((field, i) => {
      const l = object(leg), marker = object(l.greekSources)[field];
      const modeled = typeof marker === 'string' && ['MODEL', 'MODELED', 'BSM', 'UNRESOLVED'].includes(marker.toUpperCase());
      const n = suppressed || blocked(l) || modeled ? null : number(l[field]);
      const source = n !== null && known && object(l.greekSources)[field] === 'broker' ? 'broker' : n !== null ? 'unverified' : 'unknown';
      if (source === 'broker') available++;
      const title = n === null ? w.unavailable : `${NAMES[i]}: ${String(n)} · ${source === 'broker' ? w.broker + ' · ' + provider : w.unverified} · ${w.units}`;
      return `<td data-greek="${side}-${field}" data-source="${source}" title="${esc(title)}">${esc(format(n))}${source === 'unverified' ? '<span class="mu" aria-label="' + esc(w.unverified) + '"> ?</span>' : ''}</td>`;
    }).join('');
    const body = rows.map(s => `<tr class="${number(s.k) !== null && s.k === c.atmStrike ? 'atm' : ''}">${cells(s.ce, 'ce')}<th scope="row" class="k">${esc(format(s.k))}</th>${cells(s.pe, 'pe')}</tr>`).join('');
    const head = side => NAMES.map((name, i) => `<th scope="col" title="${esc(w.hints[i] + ' · ' + w.units)}">${side} ${name}</th>`).join('');
    return `<section class="dsec stock-greeks" aria-label="${esc(w.title)}"><h3>${esc(w.title)}</h3>`
      + `<div class="kv"><div><b>${esc(w.provider)}</b>${esc(provider + ' · ' + status)}</div><div><b>${esc(w.receipt)}</b>${esc(received || w.unknown)}</div><div><b>${esc(w.sourceTime)}</b>${esc(w.unknown)}</div></div>`
      + `<div class="legend">${esc(w.units)}<br>${esc(w.clock)}${!usable ? '<br>' + esc(w.legacy) : ''}${suppressed ? '<br>' + esc(w.suppressed) : ''}${!available ? '<br>' + esc(w.empty) : ''}</div>`
      + `<div class="tablewrap" tabindex="0" role="region" aria-label="${esc(w.title)}"><table class="chain greek-table" aria-label="${esc(w.title)}"><thead><tr>${head(w.call)}<th scope="col">${esc(w.strike)}</th>${head(w.put)}</tr></thead><tbody>${body || '<tr><td colspan="9">' + esc(w.noRows) + '</td></tr>'}</tbody></table></div>`
      + `<div class="legend">${esc(w.legend)}</div></section>`;
  }
  return { render, format, receipt };
});
