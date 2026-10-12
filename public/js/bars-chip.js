/* ═══════════════════════════════════════════════════════════════════════════
   BarsChip — the SAMPLED / WS / OFFICIAL honesty chip (T141, docs/233 §T141).

   S1's T78 (docs/198 §60) labelled 25+ API outputs with a `bars` field that says
   how the candles / highs / lows behind that answer were built:
       'sampled'    price SAMPLES (REST chain polls, quote polls)  → amber SAMPLED chip
       'ws-trades'  every WebSocket trade (T83/T84)                → neutral WS chip
       'official'   broker official 1-minute history               → quiet OFFICIAL chip
   This file turns THAT FIELD into a chip. It never guesses:
     · a missing field, null, a number (on the official routes `bars` is a COUNT —
       docs/198 §60 "not relabelled — bars is a count there") or any unknown string
       → no chip at all;
     · the tooltip quotes the payload's own `<field>Why` text when it sends one.
   The only number it adds is the one measurement docs/198 §60 states WITH its date:
   sampled index-option OHLC matched official 1-min within 0–0.6 % on 2026-10-12
   (Phase 2). It is labelled with that date and scope (index options only).

   Use (browser):  <script src="/js/bars-chip.js"></script>
     BarsChip.of(payload)                    → chip HTML ('' when no known label)
     BarsChip.of(payload, 'candleBars')      → reads payload.candleBars / .candleBarsWhy
     BarsChip.html(value, why, {compact, prefix}) → chip HTML for one value (compact = per-row; prefix names the pane)
     BarsChip.pick([p1, p2], field)          → the first payload carrying a known label
     BarsChip.mount(hostOrId, payload, opts) → puts / updates / removes the chip at the end of host
     BarsChip.after(el, payload, opts)       → same, as a sibling right after el
   No try/catch in this file: nothing here can throw on bad input (every read is guarded).
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  var GAP_NOTE = 'Measured 2026-10-12 (Phase 2, docs/198 §60): sampled INDEX-OPTION OHLC matched official 1-min within 0–0.6 %. Stock samples were not measured.';

  var KINDS = {
    sampled: {
      kind: 'sampled', label: 'SAMPLED — highs/lows can be missed', short: 'SAMPLED',
      base: 'Built from price SAMPLES (polled quotes / REST chain snapshots), not from every trade. A high or low made and reversed between two samples is not in these numbers, so the real range can be wider than shown. Use official 1-min candles for any measurement.',
      gap: true
    },
    ws: {
      kind: 'ws', label: 'WS candles', short: 'WS',
      base: 'Built from every WebSocket trade, closed at the minute boundary + grace (T83/T84).',
      gap: false
    },
    official: {
      kind: 'official', label: 'OFFICIAL', short: 'OFFICIAL',
      base: 'Broker official 1-minute history.',
      gap: false
    }
  };

  /** The payload value → 'sampled' | 'ws' | 'official' | null. Only strings count. */
  function kindOf(v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'sampled') return 'sampled';
    if (s === 'ws-trades' || s === 'ws') return 'ws';
    if (s === 'official') return 'official';
    return null;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /** Tooltip text: the payload's own why first, then what the label means, then the dated measurement (sampled only). */
  function tip(kind, why, raw) {
    var K = KINDS[kind];
    if (!K) return '';
    var parts = [];
    if (typeof why === 'string' && why.trim()) parts.push('Server says: ' + why.trim());
    parts.push(K.base);
    if (K.gap) parts.push(GAP_NOTE);
    parts.push('Label from the payload: bars = "' + raw + '" (T78).');
    return parts.join('\n\n');
  }

  /** Chip HTML for one value; '' when the value is not a known label. */
  function html(value, why, opts) {
    var kind = kindOf(value);
    if (!kind) return '';
    var K = KINDS[kind], o = opts || {};
    var text = (o.prefix ? o.prefix + ' · ' : '') + (o.compact ? K.short : K.label);
    return '<span class="bars-chip bars-chip--' + kind + '" data-bars="' + esc(kind) + '" title="' + esc(tip(kind, why, value)) + '">' + esc(text) + '</span>';
  }

  function fieldOf(opts) {
    if (typeof opts === 'string') return opts;
    return (opts && opts.field) || 'bars';
  }

  /** Chip HTML from a payload: payload[field] + payload[field + 'Why']. */
  function of(payload, opts) {
    if (!payload || typeof payload !== 'object') return '';
    var f = fieldOf(opts);
    return html(payload[f], payload[f + 'Why'], typeof opts === 'object' ? opts : null);
  }

  /** First payload in the list whose field is a known label (several instruments of one route). */
  function pick(list, opts) {
    var f = fieldOf(opts);
    if (!list || typeof list.length !== 'number') return null;
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (p && typeof p === 'object' && kindOf(p[f])) return p;
    }
    return null;
  }

  var CSS =
    '.bars-chip{display:inline-flex;align-items:center;gap:4px;font:600 10px/1.3 var(--font-ui,system-ui,sans-serif);letter-spacing:.03em;' +
    'padding:2px 7px;border-radius:999px;border:1px solid;white-space:normal;overflow-wrap:anywhere;max-width:100%;box-sizing:border-box;vertical-align:middle;cursor:help;margin:0 4px}' +
    '.bars-chip--sampled{color:var(--amber,#f0b429);border-color:var(--amber-line,rgba(240,180,41,.55));background:var(--amber-dim,rgba(240,180,41,.12))}' +
    '.bars-chip--ws{color:var(--muted,#9aa4b2);border-color:var(--border,rgba(154,164,178,.4));background:transparent}' +
    '.bars-chip--official{color:var(--green,#3fb950);border-color:var(--green-line,rgba(63,185,80,.4));background:transparent;opacity:.85}' +
    '.bars-chip-slot:empty{display:none}';

  function ensureCss() {
    if (typeof document === 'undefined' || document.getElementById('bars-chip-css')) return;
    var st = document.createElement('style');
    st.id = 'bars-chip-css';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function elOf(x) {
    if (typeof document === 'undefined' || !x) return null;
    return typeof x === 'string' ? document.getElementById(x) : x;
  }

  /** Put / update / remove the chip in a slot at the END of host. Returns the chip HTML ('' = none). */
  function mount(host, payload, opts) {
    var h = elOf(host);
    var out = of(payload, opts);
    if (!h) return out;
    ensureCss();
    var slot = null;
    for (var i = 0; i < h.children.length; i++) {
      if (h.children[i].className === 'bars-chip-slot') { slot = h.children[i]; break; }
    }
    if (!slot) {
      if (!out) return out;
      slot = document.createElement('span');
      slot.className = 'bars-chip-slot';
      h.appendChild(slot);
    }
    slot.innerHTML = out;
    return out;
  }

  /** Same as mount, but the slot is the sibling right after el. */
  function after(el, payload, opts) {
    var e = elOf(el);
    var out = of(payload, opts);
    if (!e || !e.parentNode) return out;
    ensureCss();
    var slot = e.nextElementSibling;
    if (!slot || slot.className !== 'bars-chip-slot') {
      if (!out) return out;
      slot = document.createElement('span');
      slot.className = 'bars-chip-slot';
      e.parentNode.insertBefore(slot, e.nextSibling);
    }
    slot.innerHTML = out;
    return out;
  }

  ensureCss();
  var API = { kindOf: kindOf, html: html, of: of, pick: pick, mount: mount, after: after, tip: tip, KINDS: KINDS, GAP_NOTE: GAP_NOTE };
  root.BarsChip = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
