#!/usr/bin/env node
'use strict';
/* E24 collector (PREREG reports/s3/E24-PREREG.md): per day, every scanner event 10:00-15:00 (STARTING/RUNNING) with relVolume
   + E14 simTrade result. Resumable: data-s3/e24-ckpt.json written after every day. Offline, 0 Dhan.
   node backtest-s3/e24-collect.js --budget-sec 600 */
const fs = require('fs'), path = require('path');
const E12 = require('./e23-r1'); // reuses classify only to keep module graph identical
const VARIANTS = { V3: (e) => e.state === 'STARTING' && e.rv >= 3, V2: (e) => e.state === 'STARTING' && e.rv >= 2, V15: (e) => e.state === 'STARTING' && e.rv >= 1.5, VRUN: (e) => e.state === 'STARTING' || e.state === 'RUNNING' };
// first qualifying event per symbol (events already sorted by closeT)
function pick(events, fn) { const seen = new Set(), out = []; for (const e of events) { if (seen.has(e.s) || !fn(e)) continue; seen.add(e.s); out.push(e); } return out; }
module.exports = { VARIANTS, pick, E12 };
