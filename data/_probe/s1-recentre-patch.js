const fs = require('fs'); const p = 'subscription-manager.js'; let s = fs.readFileSync(p, 'utf8');
const crlf = s.includes('\r\n'); s = s.replace(/\r\n/g, '\n');
const rep = (a, b) => { if (!s.includes(a)) throw new Error('missing ' + a.slice(0, 60)); s = s.replace(a, () => b); };
rep('  band(u, ltp, n, day) {', '  band(u, ltp, n, day, liveLtp = null) {');
rep('      const lo = Math.max(0, i - n), hi = Math.min(ks.length - 1, i + n);\n',
  '      let lo = Math.max(0, i - n), hi = Math.min(ks.length - 1, i + n);\n      /* RE-CENTRE RULE (ORDER-1845 C): the band stays on the anchored price; the live ATM±1 (T0/T1) is always added */\n      if (isNum(liveLtp) && liveLtp !== ltp) { let j = 0; for (let q = 1; q < ks.length; q++) if (Math.abs(ks[q] - liveLtp) < Math.abs(ks[j] - liveLtp)) j = q; lo = Math.min(lo, Math.max(0, j - 1)); hi = Math.max(hi, Math.min(ks.length - 1, j + 1)); }\n');
rep("      per.push({ u, ltp, tier, n: u.kind === 'INDEX' ? c.indexStrikesEachSide : c.stockStrikesEachSide });",
`      /* anchor: re-centre a stock ladder at most once per recenterMin (default 5) minutes; indices follow live */
      let anchorLtp = ltp; const rm = isNum(c.recenterMin) ? c.recenterMin : 5;
      if (ltp !== null && u.kind !== 'INDEX' && rm > 0) {
        const an = this.anchors.get(u.symbol);
        if (an && t - an.at < rm * 60e3 && t >= an.at) anchorLtp = an.ltp;
        else if (!preview) this.anchors.set(u.symbol, { ltp, at: t });
      }
      per.push({ u, ltp, anchorLtp, tier, n: u.kind === 'INDEX' ? c.indexStrikesEachSide : c.stockStrikesEachSide });`);
rep('const build = () => { const req = new Map(); const bands = new Map(); for (const p of per) { if (p.ltp === null) continue; const b = this.band(p.u, p.ltp, p.n, day);',
  'let useLive = false;\n    const build = () => { const req = new Map(); const bands = new Map(); for (const p of per) { if (p.ltp === null) continue; const b = useLive ? this.band(p.u, p.ltp, p.n, day) : this.band(p.u, p.anchorLtp, p.n, day, p.ltp);');
rep('    let { req, bands } = build();\n    const trims = [];',
  '    let { req, bands } = build();\n    if (req.size > budget && per.some((p) => p.anchorLtp !== p.ltp)) { useLive = true; ({ req, bands } = build()); }   // pressure: the live centre wins (T1 never starved)\n    const trims = [];');
rep('    this.lastLtp = new Map();', '    this.anchors = new Map();       // stock → { ltp, at } the price its ladder was last centred on\n    this.lastLtp = new Map();');
fs.writeFileSync(p, crlf ? s.replace(/\n/g, '\r\n') : s); console.log('ok');
