'use strict';
// T46 batch 4 - fix the 12 remaining tier-4 sites in 5 S1 files.
// Silent catches -> named with count + one-time log. Idempotent.
const fs = require('fs');
const R = 'C:/Users/Admin/Downloads/Expiry-Friday-5x/';

function apply(file, edits) {
  let src = fs.readFileSync(R + file, 'utf8');
  const crlf = src.includes(String.fromCharCode(13, 10));
  const NL = crlf ? String.fromCharCode(13, 10) : String.fromCharCode(10);
  const joinN = (lines) => lines.join(NL);
  for (const e of edits) {
    for (const core of e.cores) {
      const parts = src.split(core);
      if (parts.length === 1) throw new Error(file + ' [' + e.tag + '] NOT FOUND');
      if (parts.length > 2) throw new Error(file + ' [' + e.tag + '] MULTI: ' + (parts.length - 1));
      src = parts[0] + joinN(e.news) + parts[1];
      console.log(file + ' [' + e.tag + '] OK');
    }
  }
  fs.writeFileSync(R + file, src);
}

// === safe-write.js: add _noteCatch helper + 6 named catches ===
apply('safe-write.js', [
  { tag: 'noteCatch-helper',
    cores: [
      'function _unlinkQuiet(p) {',
    ],
    news: [
      '/** silent catch bookkeeping (docs/094 pattern) */',
      'const _noteCatchLog = {};',
      'function _noteCatch(tag, err) {',
      '  _noteCatchLog[tag] = (_noteCatchLog[tag] || 0) + 1;',
      '  const n = _noteCatchLog[tag];',
      '  if (n === 1 || (n % 600 === 0)) {',
      '    console.error("[safe-write] " + tag + ": " + String(err && (err.message || err)) + " (count " + n + ")");',
      '  }',
      '}',
      '',
      'function _unlinkQuiet(p) {',
    ]
  },
  { tag: 'unlink-quiet',
    cores: [
      '  try { fs.unlinkSync(p); } catch (_) { /* already gone */ }',
    ],
    news: [
      '  try { fs.unlinkSync(p); } catch (e) { _noteCatch("unlink-quiet", e); }',
    ]
  },
  { tag: 'fsyncDir-close',
    cores: [
      '  finally { try { fs.closeSync(fd); } catch (_) {} }',
    ],
    news: [
      '  finally { try { fs.closeSync(fd); } catch (e) { _noteCatch("fsyncDir-close", e); } }',
    ]
  },
  { tag: 'atomicStat',
    cores: [
      '  catch (_) { /* new file */ }',
    ],
    news: [
      '  catch (_) { /* new file */ _noteCatch("atomicStat-new", null); }',
    ]
  },
  { tag: 'chmod-noop',
    cores: [
      '    try { fs.chmodSync(tmp, mode); } catch (_) { /* e.g. Windows: no-op */ }',
    ],
    news: [
      '    try { fs.chmodSync(tmp, mode); } catch (e) { _noteCatch("chmod-noop", e); /* e.g. Windows: no-op */ }',
    ]
  },
  { tag: 'atomicFfClose',
    cores: [
      '    if (fd !== undefined) { try { fs.closeSync(fd); } catch (_) {} }',
    ],
    news: [
      '    if (fd !== undefined) { try { fs.closeSync(fd); } catch (e) { _noteCatch("atomicFfClose", e); } }',
    ]
  },
  { tag: 'cleanupTempUnlink',
    cores: [
      '    try { fs.unlinkSync(p); removed.push(p); } catch (_) {}',
    ],
    news: [
      '    try { fs.unlinkSync(p); removed.push(p); } catch (e) { _noteCatch("cleanupTempUnlink", e); }',
    ]
  },
]);

// === forward-test-logger.js ===
apply('forward-test-logger.js', [
  { tag: 'ensureDir',
    cores: [
      '    try { fs.mkdirSync(this.dataDir, { recursive: true }); } catch (_) {}',
    ],
    news: [
      '    try { fs.mkdirSync(this.dataDir, { recursive: true }); } catch (e) {',
      '      if (this._ensureDirFails === undefined) this._ensureDirFails = 0;',
      '      this._ensureDirFails++;',
      '      if (this._ensureDirFails === 1) console.error("[forward-test] _ensureDir mkdir failed: " + (e && e.message));',
      '    }',
    ]
  },
]);

// === redis-store.js ===
apply('redis-store.js', [
  { tag: 'loadAllOptHLParse',
    cores: [
      '            } catch (_) {}',
    ],
    news: [
      '            } catch (e) {',
      '              if (!client._optHlParseErrors) client._optHlParseErrors = 0;',
      '              client._optHlParseErrors++;',
      '              if (client._optHlParseErrors === 1) console.warn("[redis] loadAllOptHL JSON.parse failed: " + (e && e.message));',
      '            }',
    ]
  },
]);

// === dhan-history.js ===
apply('dhan-history.js', [
  { tag: 'postParse',
    cores: [
      '      try { json = JSON.parse(text); } catch (_) { /* reported below with the status */ }',
    ],
    news: [
      '      try { json = JSON.parse(text); } catch (e) {',
      '        this._stats.jsonParseErrors = (this._stats.jsonParseErrors || 0) + 1;',
      '        if (this._stats.jsonParseErrors === 1) console.error("[dhan-history] JSON.parse failed: " + (e && e.message));',
      '        /* reported below with the status */',
      '      }',
    ]
  },
]);

/* candles-builder tier-4 silent catches (scanner/candles.js) */
apply(['ema','scanner','candles.js'].join('/'), [
  { tag: 'lateCounter-helper',
    cores: [
      "   this.onLate = null;               // (event) => void — set by the live loop (late-ticks log)",
    ],
    news: [
      "   this.onLate = null;               // (event) => void — set by the live loop (late-ticks log)",
      '   this._lateLogErrors = 0;          // count of onLate call failures (docs/094)',
    ]
  },
  { tag: 'restRevision',
    cores: [
      "          if (this.onLate) { try { this.onLate({ kind: 'REST_REVISION', minute: b.t, old: old ? { o: old.o, h: old.h, l: old.l, c: old.c, v: old.v, src: old.src } : null, new: { o: b.o, h: b.h, l: b.l, c: b.c, v: b.v } }); } catch (_) { /* a logger never stops the builder */ } }",
    ],
    news: [
      "          if (this.onLate) { try { this.onLate({ kind: 'REST_REVISION', minute: b.t, old: old ? { o: old.o, h: old.h, l: old.l, c: old.c, v: old.v, src: old.src } : null, new: { o: b.o, h: b.h, l: b.l, c: b.c, v: b.v } }); } catch (e) { this._lateLogErrors++; if (this._lateLogErrors === 1) console.error('[candles] onLate REST_REVISION failed: ' + (e && e.message)); } }",
    ]
  },
  { tag: 'outOfOrder',
    cores: [
      "      if (this.onLate) { try { this.onLate({ kind: 'OUT_OF_ORDER_TICK', minute: t, ts: t0, lastTs: this._lastTickTs, ltp: price }); } catch (_) { /* never stops the builder */ } }",
    ],
    news: [
      "      if (this.onLate) { try { this.onLate({ kind: 'OUT_OF_ORDER_TICK', minute: t, ts: t0, lastTs: this._lastTickTs, ltp: price }); } catch (e) { this._lateLogErrors++; if (this._lateLogErrors === 1) console.error('[candles] onLate OUT_OF_ORDER_TICK failed: ' + (e && e.message)); } }",
    ]
  },
  { tag: 'frozenMinute',
    cores: [
      "      if (this.onLate) { try { this.onLate({ kind: 'TICK_ON_FROZEN_MINUTE', minute: t, ts: t0, ltp: price }); } catch (_) { /* never stops the builder */ } }",
    ],
    news: [
      "      if (this.onLate) { try { this.onLate({ kind: 'TICK_ON_FROZEN_MINUTE', minute: t, ts: t0, ltp: price }); } catch (e) { this._lateLogErrors++; if (this._lateLogErrors === 1) console.error('[candles] onLate TICK_ON_FROZEN_MINUTE failed: ' + (e && e.message)); } }",
    ]
  },
]);

console.log('All 12 tier-4 sites fixed (batch 4).');
