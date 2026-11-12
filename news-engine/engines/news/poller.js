'use strict';
// Polite RSS poller: Tier A every 2 min, Tier B every 10 min, max N req/min, 08:30-23:30 IST
const { parseRss } = require('./rss');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

function istMinutes(d = new Date()) {
  const ist = new Date(d.getTime() + 5.5 * 3.6e6);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

class Poller {
  constructor({ feeds, onItems, maxPerMin = 30, tierAMs = 120000, tierBMs = 600000, window = [8 * 60 + 30, 23 * 60 + 30], log = console.log }) {
    this.feeds = feeds;
    this.onItems = onItems;
    this.maxPerMin = maxPerMin;
    this.every = { A: tierAMs, B: tierBMs };
    this.window = window;
    this.log = log;
    this.state = new Map(); // id -> {next, etag, lastMod, status, error, lastOk, items, fails}
    const now = Date.now();
    feeds.forEach((f, i) => this.state.set(f.id, { next: now + i * 300, status: null, fails: 0, items: 0 }));
    this.sent = [];
    this.timer = null;
    this.nseCookie = null;
  }

  inWindow() { const m = istMinutes(); return m >= this.window[0] && m <= this.window[1]; }

  async nseWarmup() {
    try {
      const r = await fetch('https://www.nseindia.com/', { headers: { 'User-Agent': UA, Accept: 'text/html' } });
      const c = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
      this.nseCookie = c.map((x) => x.split(';')[0]).join('; ') || null;
    } catch (e) { this.nseCookie = null; }
  }

  async fetchFeed(f) {
    const st = this.state.get(f.id);
    const headers = { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml, */*' };
    if (st.etag) headers['If-None-Match'] = st.etag;
    if (st.lastMod) headers['If-Modified-Since'] = st.lastMod;
    const isNse = /nseindia\.com/.test(f.url);
    /* Measured 2026-11-11: the NSE RSS files answer 200 with NO cookie. A www.nseindia.com cookie sent again
       ~2 minutes later makes the same request hang until the 20 s abort (every NSE feed showed "timeout" after
       its first ok). So the cookie is used ONLY after NSE itself answers 403, and is dropped on any failure. */
    if (isNse && this.nseNeedsCookie) {
      if (!this.nseCookie) await this.nseWarmup();
      if (this.nseCookie) { headers.Cookie = this.nseCookie; headers.Referer = 'https://www.nseindia.com/'; }
    }
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch(f.url, { headers, signal: ctl.signal });
      st.status = r.status;
      if (r.status === 304) { st.fails = 0; st.lastOk = new Date().toISOString(); return; }
      if (!r.ok) {
        st.fails++;
        st.error = `HTTP ${r.status}`;
        if (isNse && r.status === 403) { this.nseNeedsCookie = !headers.Cookie; this.nseCookie = null; }
        return;
      }
      st.etag = r.headers.get('etag'); st.lastMod = r.headers.get('last-modified');
      const items = parseRss(await r.text());
      st.fails = 0; st.error = null; st.lastOk = new Date().toISOString(); st.items = items.length;
      await this.onItems(f, items);
    } catch (e) {
      st.fails++; st.status = null; st.error = e.name === 'AbortError' ? 'timeout' : String(e.message || e);
      if (isNse && headers.Cookie) { this.nseCookie = null; this.nseNeedsCookie = false; }   // a stale cookie is what hangs
    } finally { clearTimeout(to); }
  }

  backoff(st, base) { return base * Math.min(16, 2 ** Math.max(0, st.fails - 1)); }

  async tick() {
    if (!this.inWindow()) return;
    const now = Date.now();
    this.sent = this.sent.filter((t) => now - t < 60000);
    const due = this.feeds.filter((f) => this.state.get(f.id).next <= now)
      .sort((a, b) => (a.tier === b.tier ? this.state.get(a.id).next - this.state.get(b.id).next : a.tier === 'A' ? -1 : 1));
    for (const f of due) {
      if (this.sent.length >= this.maxPerMin) break;
      this.sent.push(Date.now());
      const st = this.state.get(f.id);
      const base = this.every[f.tier];
      st.next = Date.now() + base + Math.random() * 15000;
      await this.fetchFeed(f);
      if (st.fails) st.next = Date.now() + this.backoff(st, base);
      if (st.status === 429) st.next = Date.now() + 15 * 60000;
    }
  }

  start() { if (!this.timer) { this.timer = setInterval(() => this.tick().catch((e) => this.log('[news] tick error', e.message)), 2000); this.tick(); } }
  stop() { clearInterval(this.timer); this.timer = null; }

  health() {
    return this.feeds.map((f) => {
      const s = this.state.get(f.id);
      const status = s.status === null && !s.error ? 'pending' : s.fails === 0 ? 'ok' : (s.status === 403 ? 'blocked' : 'error');
      return { title: f.title, folder: f.folder, tier: f.tier, status, http: s.status, reason: s.error || null, lastOk: s.lastOk || null, itemsLastFetch: s.items };
    });
  }
}

module.exports = { Poller, istMinutes };
