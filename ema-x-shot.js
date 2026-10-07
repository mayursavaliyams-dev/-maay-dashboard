'use strict';
/**
 * ema-x-shot — the photo of ONE signal (never a collage), drawn as SVG on the server so it
 * exists even when no browser is open. The dashboard later saves the same picture as PNG.
 *
 * What it shows, like the owner's reference chart: candles, EMA 9/21/50/80/200, a circle on
 * the EMA intersection at the cross candle, a green ↑ (BUY) or red ↓ (SELL) marker, the label
 * "EMA CROSS SIGNAL" and an arrow "ALERT HERE". The last candle drawn IS the cross candle:
 * nothing after it exists at alert time, and nothing after it is ever drawn.
 */

const COLORS = { 9: '#2962ff', 21: '#ffd600', 50: '#00c853', 80: '#f48fb1', 200: '#fff59d' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const f2 = (v) => (isNum(v) ? v.toFixed(2) : '—');
const hm = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().slice(11, 16);
const ymd = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10);

/** Safe file name: RELIANCE-1400CE-5M-2026-09-30-1025-BUY-CROSS */
function shotName({ symbol, strike, type, tf, t, dir }) {
  const inst = type && strike !== null && strike !== undefined ? `${symbol}-${String(strike).replace('.', 'p')}${type}` : symbol;
  const base = `${inst}-${tf}M-${ymd(t)}-${hm(t).replace(':', '')}-${dir}-CROSS`;
  return base.toUpperCase().replace(/[^A-Z0-9-]/g, '');
}

/**
 * @param bars   candles oldest first; bars[i] = the cross candle
 * @param E      { 9:[…], 21:[…], … } EMA arrays aligned with bars (null = not shown)
 * @param i      index of the cross candle in bars
 * @param s      { title, dir:'BUY'|'SELL', status, tf, provider, prev:{fast,slow}, cur:{fast,slow}, pair }
 */
function renderSvg(bars, E, i, s, { width = 1000, height = 640, count = 60 } = {}) {
  const from = Math.max(0, i - count + 1), B = bars.slice(from, i + 1);
  const L = 70, R = width - 110, T = 86, Bt = height - 96;
  const vals = [];
  for (let k = 0; k < B.length; k++) {
    vals.push(B[k].h, B[k].l);
    for (const n of [9, 21, 50, 80, 200]) { const v = E[n] && E[n][from + k]; if (isNum(v)) vals.push(v); }
  }
  let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo || hi * 0.01 || 1) * 0.08; lo -= pad; hi += pad;
  const step = (R - L) / Math.max(B.length, 1), X = (k) => L + step * (k + 0.5), Y = (v) => T + (hi - v) / (hi - lo) * (Bt - T);
  const bw = Math.max(2, step * 0.6);
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Arial, Helvetica, sans-serif">`);
  out.push(`<rect width="${width}" height="${height}" fill="#0b0b0f"/>`);
  /* grid + price axis */
  for (let g = 0; g <= 6; g++) { const v = lo + (hi - lo) * g / 6, y = Y(v); out.push(`<line x1="${L}" x2="${R}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#1f2430"/>`, `<text x="${R + 8}" y="${(y + 4).toFixed(1)}" fill="#9aa3b2" font-size="12">${f2(v)}</text>`); }
  for (let k = 0; k < B.length; k += 6) out.push(`<text x="${X(k).toFixed(1)}" y="${Bt + 18}" fill="#6b7383" font-size="11" text-anchor="middle">${hm(B[k].t)}</text>`);
  /* candles */
  for (let k = 0; k < B.length; k++) {
    const b = B[k], up = b.c >= b.o, col = up ? '#26a69a' : '#ef5350', x = X(k);
    out.push(`<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${Y(b.h).toFixed(1)}" y2="${Y(b.l).toFixed(1)}" stroke="${col}"/>`);
    const y1 = Y(Math.max(b.o, b.c)), y2 = Y(Math.min(b.o, b.c));
    out.push(`<rect x="${(x - bw / 2).toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, y2 - y1).toFixed(1)}" fill="${col}"/>`);
  }
  /* EMA lines (only where shown) */
  for (const n of [200, 80, 50, 21, 9]) {
    const pts = [];
    for (let k = 0; k < B.length; k++) { const v = E[n] && E[n][from + k]; if (isNum(v)) pts.push(`${X(k).toFixed(1)},${Y(v).toFixed(1)}`); }
    if (pts.length > 1) out.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${COLORS[n]}" stroke-width="${n === 9 || n === 21 ? 2.2 : 1.6}"/>`);
  }
  /* the cross candle: circle on the intersection, marker, labels, arrow */
  const k = B.length - 1, x = X(k), c = bars[i];
  const yc = Y(((s.cur && isNum(s.cur.fast) ? s.cur.fast : c.c) + (s.cur && isNum(s.cur.slow) ? s.cur.slow : c.c)) / 2);
  const buy = s.dir === 'BUY', mk = buy ? '#00e676' : '#ff1744', solid = s.status !== 'UNCONFIRMED';
  out.push(`<circle cx="${x.toFixed(1)}" cy="${yc.toFixed(1)}" r="22" fill="none" stroke="#ff1744" stroke-width="3"/>`);
  out.push(`<line x1="${L}" x2="${R}" y1="${Y(c.c).toFixed(1)}" y2="${Y(c.c).toFixed(1)}" stroke="#ff1744" stroke-width="1.5" stroke-dasharray="6 4"/>`);
  out.push(`<rect x="${R + 2}" y="${(Y(c.c) - 11).toFixed(1)}" width="104" height="22" rx="3" fill="${mk}"/><text x="${R + 54}" y="${(Y(c.c) + 5).toFixed(1)}" fill="#000" font-size="13" font-weight="700" text-anchor="middle">${f2(c.c)}</text>`);
  const tri = buy ? `M${x - 9} ${Y(c.l) + 26} L${x + 9} ${Y(c.l) + 26} L${x} ${Y(c.l) + 10} Z` : `M${x - 9} ${Y(c.h) - 26} L${x + 9} ${Y(c.h) - 26} L${x} ${Y(c.h) - 10} Z`;
  out.push(`<path d="${tri}" fill="${solid ? mk : 'none'}" stroke="${mk}" stroke-width="2"/>`);
  /* "EMA CROSS SIGNAL" above-left of the candle, pointing at the circle */
  const lx = Math.max(L + 10, x - 330), ly = Math.max(T + 8, yc - 120);
  out.push(`<line x1="${(lx + 230).toFixed(1)}" y1="${(ly + 36).toFixed(1)}" x2="${(x - 16).toFixed(1)}" y2="${(yc - 14).toFixed(1)}" stroke="#ffd600" stroke-width="2.5"/>`);
  out.push(`<rect x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" width="240" height="38" rx="6" fill="#111" stroke="#ffd600" stroke-width="3"/><text x="${(lx + 120).toFixed(1)}" y="${(ly + 26).toFixed(1)}" fill="#fff" font-size="20" font-weight="700" text-anchor="middle">EMA CROSS SIGNAL</text>`);
  /* "ALERT HERE" below, with a red arrow up to the circle */
  const ax = Math.max(L + 10, x - 200), ay = Math.min(Bt - 50, yc + 90);
  out.push(`<line x1="${(ax + 110).toFixed(1)}" y1="${ay.toFixed(1)}" x2="${(x - 6).toFixed(1)}" y2="${(yc + 26).toFixed(1)}" stroke="#ff1744" stroke-width="6"/>`);
  out.push(`<path d="M${(x - 4).toFixed(1)} ${(yc + 22).toFixed(1)} l-20 6 l12 14 z" fill="#ff1744"/>`);
  out.push(`<rect x="${ax.toFixed(1)}" y="${ay.toFixed(1)}" width="220" height="46" rx="8" fill="#e10600" stroke="#fff" stroke-width="3"/><text x="${(ax + 110).toFixed(1)}" y="${(ay + 32).toFixed(1)}" fill="#fff" font-size="26" font-weight="800" text-anchor="middle">ALERT HERE</text>`);
  /* header and the values that prove the cross */
  const pairTxt = s.pair || '9x21', [pf, ps] = pairTxt.split('x');
  out.push(`<text x="${L}" y="32" fill="#fff" font-size="20" font-weight="700">${esc(s.title || '')}</text>`);
  out.push(`<text x="${L}" y="58" fill="${mk}" font-size="16" font-weight="700">${buy ? '▲ BUY CROSS' : '▼ SELL CROSS'} · EMA ${pf} ${buy ? '&gt;' : '&lt;'} EMA ${ps} · ${esc(s.status || 'CONFIRMED')} · ${s.tf || 5} MIN · ${ymd(c.t)} ${hm(c.t)}–${hm(c.t + (s.tf || 5) * 60e3)} IST</text>`);
  const leg = [9, 21, 50, 80, 200].map((n, j) => `<text x="${L + j * 150}" y="${height - 50}" fill="${COLORS[n]}" font-size="13">EMA ${n}: ${f2(E[n] && E[n][i])}</text>`).join('');
  out.push(leg);
  out.push(`<text x="${L}" y="${height - 24}" fill="#c9d1d9" font-size="13">previous: EMA ${pf} ${f2(s.prev && s.prev.fast)} ${buy ? '≤' : '≥'} EMA ${ps} ${f2(s.prev && s.prev.slow)}   →   this candle: ${f2(s.cur && s.cur.fast)} ${buy ? '&gt;' : '&lt;'} ${f2(s.cur && s.cur.slow)}   · close ${f2(c.c)} · source ${esc(s.provider || '—')}</text>`);
  out.push('</svg>');
  return out.join('');
}

module.exports = { renderSvg, shotName, COLORS };
