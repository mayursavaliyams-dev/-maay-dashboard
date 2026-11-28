'use strict';
// T309 part 1 (S1): parser for the NSE public participant-wise OI file
// fao_participant_oi_DDMMYYYY.csv (Client / DII / FII / Pro / TOTAL).
// Pure function, no network, no file I/O. NOT wired into the 19:30 event-db
// daily job yet (that needs the owner OK to change the daily task).
// Any malformed file throws — never a partial or guessed row.

const TYPES = ['Client', 'DII', 'FII', 'Pro', 'TOTAL'];
const COLS = [
  ['futIndexLong', 'Future Index Long'], ['futIndexShort', 'Future Index Short'],
  ['futStockLong', 'Future Stock Long'], ['futStockShort', 'Future Stock Short'],
  ['optIndexCallLong', 'Option Index Call Long'], ['optIndexPutLong', 'Option Index Put Long'],
  ['optIndexCallShort', 'Option Index Call Short'], ['optIndexPutShort', 'Option Index Put Short'],
  ['optStockCallLong', 'Option Stock Call Long'], ['optStockPutLong', 'Option Stock Put Long'],
  ['optStockCallShort', 'Option Stock Call Short'], ['optStockPutShort', 'Option Stock Put Short'],
  ['totalLong', 'Total Long Contracts'], ['totalShort', 'Total Short Contracts'],
];
const PAIRS = [
  ['futIndexLong', 'futIndexShort'], ['futStockLong', 'futStockShort'],
  ['optIndexCallLong', 'optIndexCallShort'], ['optIndexPutLong', 'optIndexPutShort'],
  ['optStockCallLong', 'optStockCallShort'], ['optStockPutLong', 'optStockPutShort'],
  ['totalLong', 'totalShort'],
];
const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

const TOTAL_TOLERANCE = 2;   // contracts; see the TOTAL check below
function fail(msg) { const e = new Error('PARTICIPANT_OI_BAD_FILE: ' + msg); e.code = 'PARTICIPANT_OI_BAD_FILE'; throw e; }
const norm = (s) => String(s).replace(/"/g, '').replace(/\s+/g, ' ').trim();

function parseAsOf(title) {
  const m = /as on\s+([A-Z][a-z]{2})\s+(\d{1,2}),\s*(\d{4})/.exec(title);
  if (!m || !MONTHS[m[1]]) fail('title has no "as on <Mon> <d>, <yyyy>" date');
  const d = Number(m[2]);
  if (d < 1 || d > 31) fail('bad day in title');
  return `${m[3]}-${String(MONTHS[m[1]]).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseParticipantOi(text) {
  if (typeof text !== 'string' || !text.trim()) fail('empty file');
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 7) fail('expected title + header + 5 rows');
  const asOf = parseAsOf(norm(lines[0]));
  const header = lines[1].split(',').map(norm);
  if (header[0] !== 'Client Type') fail('header must start with Client Type');
  const idx = COLS.map(([key, label]) => {
    const i = header.indexOf(label);
    if (i < 0) fail('missing column ' + label);
    return [key, i];
  });
  const rows = {};
  for (const line of lines.slice(2)) {
    const cells = line.split(',').map(norm);
    const type = cells[0];
    if (!TYPES.includes(type)) fail('unknown client type ' + JSON.stringify(type));
    if (rows[type]) fail('duplicate row ' + type);
    const row = {};
    for (const [key, i] of idx) {
      const raw = cells[i];
      if (raw === undefined || !/^\d+$/.test(raw)) fail(`${type}.${key} not a whole number`);
      row[key] = Number(raw);
    }
    rows[type] = row;
  }
  for (const t of TYPES) if (!rows[t]) fail('missing row ' + t);
  // TOTAL must equal the sum of the four participants, and every long must
  // match its short in TOTAL (each contract has one buyer and one seller).
  const roundingDiffs = [];
  for (const [key] of COLS) {
    const sum = TYPES.slice(0, 4).reduce((a, t) => a + rows[t][key], 0);
    // NSE's own file is off by 1 contract in some columns (measured 31-08-2026: optIndexCallLong
    // TOTAL 5526780 vs sum 5526781), so up to 2 contracts is accepted as exchange rounding and
    // recorded; anything larger is a broken file (2026-11-29 fix: the strict rule refused real files).
    const diff = rows.TOTAL[key] - sum;
    if (Math.abs(diff) > TOTAL_TOLERANCE) fail(`TOTAL.${key} ${rows.TOTAL[key]} != sum ${sum}`);
    if (diff) roundingDiffs.push({ key, total: rows.TOTAL[key], sum, diff });
  }
  for (const [l, s] of PAIRS) if (rows.TOTAL[l] !== rows.TOTAL[s]) fail(`TOTAL ${l} != ${s}`);
  const net = {};
  for (const t of TYPES.slice(0, 4)) {
    const r = rows[t];
    net[t] = {
      futIndex: r.futIndexLong - r.futIndexShort,
      futStock: r.futStockLong - r.futStockShort,
      optIndexCall: r.optIndexCallLong - r.optIndexCallShort,
      optIndexPut: r.optIndexPutLong - r.optIndexPutShort,
      optStockCall: r.optStockCallLong - r.optStockCallShort,
      optStockPut: r.optStockPutLong - r.optStockPutShort,
    };
  }
  return { asOf, unit: 'contracts', source: 'NSE fao_participant_oi', rows, net, roundingDiffs };
}

module.exports = { parseParticipantOi, TYPES };
