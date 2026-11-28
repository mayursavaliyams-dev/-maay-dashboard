/**
 * Shared ticker browser regressions. Run: node test/ticker.test.js
 * @test:unit @test:regression @test:failure @test:integration @test:security
 *
 * A fixed market-hours clock and controlled fetch promises exercise the actual
 * browser script. No real server, broker controls, or ledgers are involved.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ticker.js'), 'utf8');
let checks = 0;
const ok = (value, message) => { assert.ok(value, message); checks++; console.log('  ✓ ' + message); };

class Element {
  constructor() {
    this.innerHTML = ''; this.textContent = ''; this.listeners = {}; this.children = [];
    this.style = { setProperty(name, value) { this[name] = value; } };
    const classes = new Set();
    this.classList = {
      add: name => classes.add(name), contains: name => classes.has(name),
      toggle(name) { const on = !classes.has(name); if (on) classes.add(name); else classes.delete(name); return on; },
    };
  }
  addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
  setAttribute(name, value) { this[name] = value; }
  appendChild(child) { this.children.push(child); }
  dispatch(type) { for (const callback of this.listeners[type] || []) callback({ target: this }); }
}

function browser() {
  const requests = [], timeouts = new Map(), intervals = new Map(), elements = new Map();
  let timerId = 0;
  const get = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  const document = Object.assign(new Element(), {
    readyState: 'complete', hidden: false,
    head: new Element(), body: new Element(), documentElement: new Element(),
    getElementById: get, createElement: () => new Element(),
  });
  const window = Object.assign(new Element(), { AGMarket: { isHoliday: () => false } });
  const setTimeout = (callback, delay) => { const id = ++timerId; timeouts.set(id, { callback, delay }); return id; };
  const setInterval = (callback, delay) => { const id = ++timerId; intervals.set(id, { callback, delay }); return id; };
  const fetch = (url, options) => new Promise((resolve, reject) => {
    requests.push({ url, options, resolve, reject, jsonReads: 0 });
    options.signal.addEventListener('abort', () => {
      const error = new Error('Request aborted'); error.name = 'AbortError'; reject(error);
    });
  });
  // UTC-backed local methods make the script's IST session check independent
  // of the timezone of the machine running this test.
  class ClockDate extends Date {
    constructor(...args) { super(args.length ? args[0] : ClockDate.now()); }
    static now() { return Date.parse('2026-10-05T04:10:00Z'); }
    getTimezoneOffset() { return 0; }
    getDay() { return this.getUTCDay(); }
    getHours() { return this.getUTCHours(); }
    getMinutes() { return this.getUTCMinutes(); }
  }
  const context = {
    window, document, Date: ClockDate, AbortController, console, fetch,
    localStorage: { getItem: () => null, setItem() {} },
    getComputedStyle: () => ({ paddingLeft: '276px' }),
    setTimeout, clearTimeout: id => timeouts.delete(id),
    setInterval, clearInterval: id => intervals.delete(id),
  };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'ticker.js' });
  return { context, window, document, get, requests, timeouts, intervals,
    poll() { for (const timer of intervals.values()) timer.callback(); } };
}

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const respond = (request, body, status = 200) => request.resolve({
  ok: status >= 200 && status < 300, status,
  json: async () => { request.jsonReads++; return body; },
});
const quote = (inst, overrides = {}) => ({
  inst, price: 24200, change: 0, changePct: 0, traded: true, source: 'Dhan',
  updatedAt: '2026-10-05T04:09:55Z', timestampBasis: 'source', freshness: 'fresh', ...overrides,
});
const quotes = () => ({ ok: true, quoted: 3, total: 5, indices: [
  quote('NIFTY'),
  quote('BANKNIFTY', { price: 56000, change: null, changePct: null, freshness: 'stale', timestampBasis: 'receipt' }),
  quote('SENSEX', { price: 80000, change: '', changePct: '', source: 'Dhan <broker> "stream"' }),
  quote('FINNIFTY', { price: false, change: true, changePct: false, traded: false, updatedAt: null, freshness: 'missing' }),
  quote('MIDCPNIFTY', { price: '', change: '', changePct: '', traded: false, updatedAt: null, freshness: 'missing' }),
] });
function row(html, inst) {
  const label = '<span class="agtk-n">' + inst + '</span>', at = html.indexOf(label);
  assert.ok(at >= 0, 'ticker row exists for ' + inst);
  const start = html.lastIndexOf('<span class="agtk-i', at), next = html.indexOf('<span class="agtk-i', at + label.length);
  return html.slice(start, next < 0 ? undefined : next);
}

(async () => {
  console.log('ticker');
  const b = browser(), html = () => b.get('agtkScroll').innerHTML;
  ok(b.requests.length === 1 && b.requests[0].url === '/api/indices'
    && b.requests[0].options.cache === 'no-store',
    'the ticker starts with one uncached batched index request');
  b.poll(); b.poll(); b.document.dispatch('visibilitychange');
  ok(b.requests.length === 1,
    'poll and visibility triggers coalesce while a quote request is pending');
  b.document.hidden = true; b.poll(); b.document.dispatch('visibilitychange');
  b.document.hidden = false; b.document.dispatch('visibilitychange');
  ok(b.requests.length === 1,
    'hiding and reopening the tab during its initial request does not duplicate the fetch');
  const initial = quotes();
  respond(b.requests[0], initial);
  await flush();
  const original = html();
  ok(/24,200\.00/.test(row(original, 'NIFTY')) && /\+0\.00 \(\+0\.00%\)/.test(row(original, 'NIFTY')),
    'a genuine unchanged quote renders its price and zero change');
  ok(/56,000\.00/.test(row(original, 'BANKNIFTY')) && /agtk-c na">—/.test(row(original, 'BANKNIFTY')),
    'a missing change remains a dash while its valid quote price stays visible');
  ok(/STALE/.test(row(original, 'BANKNIFTY')) && /freshness|stale/.test(row(original, 'BANKNIFTY')),
    'an old quote carries a visible stale marker');
  ok(/Source time/.test(row(original, 'NIFTY')) && /Received/.test(row(original, 'BANKNIFTY')),
    'tooltips distinguish the source timestamp from the receipt timestamp');
  ok(/Dhan &lt;broker&gt; &quot;stream&quot;/.test(row(original, 'SENSEX')),
    'quote source labels are escaped inside tooltip attributes');
  ok(/agtk-c na">—/.test(row(original, 'SENSEX')),
    'empty change values remain unknown instead of becoming zero');
  ok(/agtk-p">—/.test(row(original, 'FINNIFTY')) && /agtk-c na">—/.test(row(original, 'FINNIFTY')),
    'boolean price and change values are rejected instead of being coerced to numbers');
  ok(/agtk-p">—/.test(row(original, 'MIDCPNIFTY')) && /agtk-c na">—/.test(row(original, 'MIDCPNIFTY')),
    'empty prices and changes remain explicit blanks');
  ok(/WATCH/.test(row(original, 'FINNIFTY')) && /3 of 5 quoted/.test(original),
    'watched instruments and a partial feed remain explicitly labelled');
  ok(b.timeouts.size === 0 && b.intervals.size === 1,
    'settled requests release their timeout and leave one polling timer');

  b.poll();
  b.requests[1].reject(new Error('Fixture network <down>'));
  await flush();
  ok(/index feed unreachable/.test(html()) && /&lt;down&gt;/.test(html()),
    'a network failure replaces old prices with an escaped outage message');
  b.poll();
  respond(b.requests[2], initial);
  await flush();
  ok(html() === original && /24,200\.00/.test(html()),
    'recovery restores quotes even when the payload is identical to the pre-outage snapshot');

  b.document.hidden = true; b.poll(); b.document.dispatch('visibilitychange');
  ok(b.requests.length === 3, 'hidden tabs stop fetching index quotes');
  b.document.hidden = false; b.document.dispatch('visibilitychange');
  ok(b.requests.length === 4, 'returning to a visible tab refreshes index quotes');
  respond(b.requests[3], initial);
  await flush();
  b.get('agtkTg').dispatch('click'); b.poll();
  ok(b.requests.length === 4 && b.document.documentElement.classList.contains('agtk-shut'),
    'a collapsed ticker stops quote requests');
  b.get('agtkTg').dispatch('click');
  ok(b.requests.length === 5, 'expanding the ticker immediately refreshes it');
  respond(b.requests[4], initial);
  await flush();

  b.poll();
  respond(b.requests[5], initial, 503);
  await flush();
  ok(/HTTP 503/.test(html()) && b.requests[5].jsonReads === 0,
    'an HTTP error cannot be mistaken for a successful quote body');
  ok(/index feed unreachable/.test(html()) && !/not on this origin/.test(html()),
    'a non-404 HTTP error keeps the feed-outage wording');
  b.poll();
  respond(b.requests[6], initial, 404);
  await flush();
  ok(/bot API not on this origin/.test(html()) && /HTTP 404/.test(html()) && b.requests[6].jsonReads === 0,
    'a 404 names a page served outside the bot instead of a feed outage');
  b.poll();
  respond(b.requests[7], initial);
  await flush();
  ok(html() === original, 'quotes recover after a 404');
  b.poll();
  const timeout = [...b.timeouts][0];
  ok(!!timeout, 'a stalled quote request has a bounded timeout');
  b.timeouts.delete(timeout[0]); timeout[1].callback();
  await flush();
  ok(/index feed unreachable/.test(html()) && b.timeouts.size === 0,
    'a timed-out quote request reports an outage and releases its transport guard');
  b.poll();
  respond(b.requests[9], initial);
  await flush();
  ok(html() === original, 'the ticker restores quote values after timeout recovery');

  b.poll();
  respond(b.requests[10], { ok: true });
  await flush();
  ok(/index feed unavailable|index feed unreachable/.test(html()) && !/no indices configured/.test(html()),
    'an incomplete successful response reports missing evidence instead of an empty configuration');
  b.poll();
  respond(b.requests[11], initial);
  await flush();
  ok(html() === original, 'quote display recovers after an invalid response');
  vm.runInContext(source, b.context, { filename: 'ticker.js' });
  ok(b.requests.length === 12 && b.intervals.size === 1,
    'loading the shared ticker script twice does not create duplicate polling');
  console.log(`\n${checks} assertions passed`);
})().catch(error => { console.error(error); process.exitCode = 1; });
