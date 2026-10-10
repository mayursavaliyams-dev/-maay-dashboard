'use strict';
/**
 * fast-news — the owner's OWN fast sources (owner, 02-10: "90% of the news sources are not with
 * you; a lot of news reaches us first, and some never reaches you at all").
 *
 * The owner gets news first from Telegram channels, WhatsApp groups / the broker app and TV
 * (CNBC Awaaz, Zee Business). The bot cannot log into WhatsApp, a broker app or TV, and it never
 * will (no credentials are handled here). Two ways in, both READ ONLY:
 *
 *   1. PUBLIC Telegram channels: every public channel has a web preview at t.me/s/<name> that
 *      anyone can open without logging in. The owner lists the channel names; the bot reads each
 *      preview every 60 s and keeps every post with the post's own time and the time we saw it.
 *      Private channels / groups (invite links) have no preview and cannot be read this way.
 *   2. PASTE: anything from WhatsApp, the broker app or TV is pasted on the News Speed page
 *      (from the PC or a phone on the same Wi-Fi) with the time the owner got it.
 *
 * news-speed.js then answers the owner's question with data: for each item, did the NSE filing
 * and the newspapers reach the bot BEFORE or AFTER the owner's source, by how many minutes, and
 * which items never reached the bot at all.
 */
const fs = require('fs');
const path = require('path');

const IST = 5.5 * 3600e3;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const MAX_CHANNELS = 25;
const FROM_LIST = ['WhatsApp', 'Broker app', 'CNBC Awaaz', 'Zee Business', 'ET Now', 'CNBC-TV18', 'Telegram', 'X (Twitter)', 'Friend / call', 'Other'];
/* F&O symbols that are also everyday upper-case words in market chat — never matched as a bare symbol */
const SYMBOL_STOP = new Set(['IDEA', 'ALL', 'NEW', 'BUY', 'SELL', 'CALL', 'PUT', 'TARGET', 'NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NSE', 'BSE', 'IPO', 'GST', 'RBI', 'SEBI']);

const unhtml = (s) => String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();

/** channel name from "name", "@name", "t.me/name", "https://t.me/s/name/123"; null when not a public name */
function channelName(input) {
  let s = String(input || '').trim();
  if (/t\.me\/(\+|joinchat\/)/i.test(s)) return null;                         // private invite link
  s = s.replace(/^https?:\/\//i, '').replace(/^(www\.)?(t\.me|telegram\.me)\/(s\/)?/i, '').replace(/^@/, '').split(/[/?#]/)[0];
  return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(s) ? s : null;
}

/** t.me/s/<channel> HTML → [{ post, id, text, postedAt(ms|null), link }] */
function parseTelegram(html) {
  const out = [], h = String(html || '');
  const re = /<div class="tgme_widget_message [^"]*"[^>]*data-post="([^"]+)"/g; const starts = []; let m;
  while ((m = re.exec(h)) !== null) starts.push({ i: m.index, post: m[1] });
  for (let k = 0; k < starts.length; k++) {
    const b = h.slice(starts[k].i, k + 1 < starts.length ? starts[k + 1].i : h.length);
    const tm = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(b);
    const dt = /<time datetime="([^"]+)" class="time"/.exec(b) || /<time datetime="([^"]+)"/.exec(b);
    const text = tm ? unhtml(tm[1]) : '';
    if (!text) continue;                                                        // photo / video without a caption
    const t = dt ? Date.parse(dt[1]) : NaN, id = Number(starts[k].post.split('/').pop());
    out.push({ post: starts[k].post, id: Number.isFinite(id) ? id : null, text, postedAt: Number.isFinite(t) ? t : null, link: 'https://t.me/' + starts[k].post });
  }
  return out;
}

/** "HH:MM" (IST, today) or an ISO time → ms; null if unreadable, in the future, or older than 2 days */
function heardTime(v, nowMs) {
  if (v == null || v === '') return null;
  let t = null; const s = String(v).trim();
  const hh = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (hh) { t = Date.parse(`${ymd(nowMs)}T${hh[1].padStart(2, '0')}:${hh[2]}:00+05:30`); if (t > nowMs + 60e3) t -= 86400e3; }   // "23:50" typed after midnight = yesterday
  else { const x = Date.parse(s); t = Number.isFinite(x) ? x : null; }
  if (!Number.isFinite(t) || t > nowMs + 60e3 || t < nowMs - 2 * 86400e3) return null;
  return t;
}

/** private-network request (the PC itself or a phone on the same Wi-Fi) */
function isLocalNet(req) {
  const a = String((req && req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
  return a === '::1' || /^127\./.test(a) || /^10\./.test(a) || /^192\.168\./.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a) || /^fe80:/i.test(a) || /^f[cd][0-9a-f]{2}:/i.test(a);
}

function create(deps = {}) {
  const dir = deps.dir || process.env.FAST_NEWS_DIR || path.join(__dirname, 'data', 'fast-news');
  const cfgFile = deps.cfgFile || path.join(__dirname, 'config', 'fast-news.json');
  const now = deps.now || Date.now;
  const fetchFn = deps.fetch || ((u, o) => fetch(u, o));
  const foSymbols = deps.foSymbols || (() => []);
  const detect = deps.detect || ((t) => { try { return [...(require('./news-engine').detectStocks(t).stocks || [])]; } catch (_) { return []; } });
  const S = { day: null, rows: [], seen: new Set(), ch: {}, lastError: null };

  function cfg() { try { const c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); return { telegram: [], ...c }; } catch (_) { return { telegram: [] }; } }
  function channels() { return (cfg().telegram || []).map((c) => (typeof c === 'string' ? { name: c } : c)).map((c) => ({ ...c, name: channelName(c.name) })).filter((c) => c.name).slice(0, MAX_CHANNELS); }
  function setChannels(list) {
    const bad = [], good = [];
    for (const x of (Array.isArray(list) ? list : String(list || '').split(/[\s,]+/)).filter(Boolean)) { const n = channelName(x); if (n) { if (!good.some((g) => g.toLowerCase() === n.toLowerCase())) good.push(n); } else bad.push(String(x).slice(0, 80)); }
    if (good.length > MAX_CHANNELS) throw new Error(`at most ${MAX_CHANNELS} channels`);
    const c = cfg(); c.telegram = good.map((name) => ({ name })); c.updatedAt = new Date(now()).toISOString();
    fs.mkdirSync(path.dirname(cfgFile), { recursive: true }); fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2));
    return { channels: good, rejected: bad };
  }

  /* stocks a text names: the news engine's company names + bare F&O symbols written in capitals ("HAL", "BEL") */
  function stocksIn(text) {
    const set = new Set(detect(text));
    const fo = new Set(foSymbols());
    if (fo.size) for (const w of String(text).match(/\b[A-Z][A-Z0-9&-]{2,14}\b/g) || []) if (fo.has(w) && !SYMBOL_STOP.has(w)) set.add(w);
    return fo.size ? [...set].filter((s) => fo.has(s)) : [...set];
  }

  const fileOf = (day) => path.join(dir, `${day}.jsonl`);
  function loadDay(day) {
    S.day = day; S.rows = [];
    try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JSON.parse(l); S.rows.push(r); S.seen.add(r.uid); } catch (_) {} } } catch (_) {}
    try { for (const l of fs.readFileSync(fileOf(ymd(Date.parse(day + 'T12:00:00+05:30') - 86400e3)), 'utf8').split('\n')) { if (!l) continue; try { S.seen.add(JSON.parse(l).uid); } catch (_) {} } } catch (_) {}
  }
  function keep(row) {
    const d = ymd(row.seenAt); if (S.day !== ymd(now())) loadDay(ymd(now()));
    fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(fileOf(d), JSON.stringify(row) + '\n');
    S.seen.add(row.uid); if (d === S.day) S.rows.push(row);
    if (S.seen.size > 50000) S.seen = new Set([...S.seen].slice(-20000));
  }

  async function pollChannel(c) {
    const st = S.ch[c.name] || (S.ch[c.name] = { ok: null, at: null, posts: null, kept: null, error: null, nextAt: 0, primed: false });
    const t0 = now(); if (st.nextAt > t0) return; st.nextAt = t0 + 60e3;
    const ac = new AbortController(); const to = setTimeout(() => ac.abort(), 20000);
    try {
      const r = await fetchFn(`https://t.me/s/${encodeURIComponent(c.name)}`, { headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html' }, signal: ac.signal, redirect: 'follow' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const html = await r.text(), posts = parseTelegram(html);
      if (!posts.length && !/tgme_widget_message/.test(html)) throw new Error('no public preview (private channel, group, or wrong name)');
      const priming = !st.primed; let kept = 0;
      for (const p of posts) {
        const uid = `tg|${p.post}`; if (S.seen.has(uid)) continue;
        const seenAt = now(); kept++;
        keep({ uid, kind: 'telegram', source: 'Telegram @' + c.name, channel: c.name, text: p.text.slice(0, 800), link: p.link, postedAt: p.postedAt, seenAt,
          lagSec: p.postedAt ? Math.round((seenAt - p.postedAt) / 1000) : null, firstRead: priming, stocks: stocksIn(p.text) });
      }
      Object.assign(st, { ok: true, at: now(), posts: posts.length, kept, error: null, primed: true });
    } catch (e) { Object.assign(st, { ok: false, at: now(), error: String(e.name === 'AbortError' ? 'timeout 20 s' : e.message).slice(0, 160) }); }
    finally { clearTimeout(to); }
  }
  let busy = false;
  async function tick() {
    if (busy) return; busy = true;
    try {
      const day = ymd(now()); if (S.day !== day) loadDay(day);
      for (const c of channels()) await pollChannel(c);                         // one after another: polite to t.me
    } catch (e) { S.lastError = e.message; } finally { busy = false; }
  }

  /** a pasted item from WhatsApp / broker app / TV */
  function addTip(body = {}) {
    const text = String(body.text || '').replace(/\r/g, '').trim();
    if (text.length < 8) throw new Error('paste the news text (at least 8 characters)');
    if (text.length > 4000) throw new Error('too long — paste one news item at a time (max 4000 characters)');
    const t = now();
    if (S.day !== ymd(t)) loadDay(ymd(t));
    if (S.rows.filter((r) => r.kind === 'tip').length >= 500) throw new Error('500 pasted items today already');
    const from = FROM_LIST.includes(body.from) ? body.from : 'Other';
    const heard = heardTime(body.heardAt, t);
    if (body.heardAt && heard == null) throw new Error('time not understood — use HH:MM (IST), not in the future, within 2 days');
    const extra = String(body.symbols || '').toUpperCase().match(/[A-Z][A-Z0-9&-]{1,14}/g) || [];
    const fo = new Set(foSymbols());
    const stocks = [...new Set(stocksIn(text).concat(extra.filter((s) => !fo.size || fo.has(s))))];
    const row = { uid: `tip|${t}|${Math.random().toString(36).slice(2, 8)}`, kind: 'tip', source: from, text: text.slice(0, 1500), link: null,
      postedAt: heard != null ? heard : t, seenAt: t, lagSec: null, firstRead: false, stocks, heardTyped: heard != null };
    keep(row);
    return row;
  }

  function rowsOf(day) {
    if (S.day == null) loadDay(ymd(now()));
    if (day === S.day) return S.rows.slice();
    const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.push(JSON.parse(l)); } catch (_) {} } } catch (_) {}
    return out;
  }
  function status() { return channels().map((c) => ({ name: c.name, link: 'https://t.me/s/' + c.name, ...(S.ch[c.name] || { ok: null }), nextAt: undefined })); }
  return { tick, addTip, rowsOf, status, channels, setChannels, stocksIn, S, FROM_LIST, _pollChannel: pollChannel };
}

module.exports = { create, parseTelegram, channelName, heardTime, isLocalNet, FROM_LIST, SYMBOL_STOP };
