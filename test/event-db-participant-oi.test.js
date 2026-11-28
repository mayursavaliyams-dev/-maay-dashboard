'use strict';
// @test:unit @test:regression
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseParticipantOi } = require('../event-db/participant-oi');

// Exact bytes shape of the NSE file 31-08-2026 (CRLF, doubled quotes, padded headers).
const SAMPLE = [
  '""Participant wise Open Interest (no. of contracts) in Equity Derivatives as on Aug 31, 2026"",,,,,,,,,,,,,,',
  'Client Type,Future Index Long,Future Index Short,Future Stock Long,Future Stock Short       ,Option Index Call Long,Option Index Put Long,Option Index Call Short,Option Index Put Short,Option Stock Call Long,Option Stock Put Long,Option Stock Call Short,Option Stock Put Short,Total Long Contracts      ,Total Short Contracts',
  'Client,243172,64953,3399737,207114,3753284,2879869,3557602,3565915,1769390,677903,1060575,1039321,12723354,9495480',
  'DII,43452,23164,295304,4516143,4676,31824,366,40,4567,42206,237549,12695,422029,4789957',
  'FII,24195,233510,3460600,2896720,646758,1075482,872220,524075,80033,191218,219084,98745,5478286,4844354',
  'Pro,44539,33731,826373,362037,1122063,1123332,1096592,1020477,710888,851370,1047670,611936,4678565,4172444',
  'TOTAL,355358,355358,7982014,7982014,5526780,5110507,5526780,5110507,2564878,1762697,2564878,1762697,23302235,23302235',
].join('\r\n') + '\r\n';

test('parses the NSE file: date, rows, FII net', () => {
  const r = parseParticipantOi(SAMPLE);
  assert.strictEqual(r.asOf, '2026-08-31');
  assert.strictEqual(r.rows.FII.futIndexShort, 233510);
  assert.strictEqual(r.net.FII.futIndex, 24195 - 233510);
  assert.strictEqual(r.net.Client.optIndexPut, 2879869 - 3565915);
  assert.deepStrictEqual(Object.keys(r.net), ['Client', 'DII', 'FII', 'Pro']);
  assert.ok(r.roundingDiffs.length >= 1 && r.roundingDiffs.every((d) => Math.abs(d.diff) <= 2), 'NSE 1-contract rounding is accepted and recorded');
});

test('TOTAL that does not add up is refused', () => {
  const bad = SAMPLE.replace('TOTAL,355358,355358', 'TOTAL,365358,365358'); // 10,000 off: a broken file (1-2 contract NSE rounding is accepted)
  assert.throws(() => parseParticipantOi(bad), /PARTICIPANT_OI_BAD_FILE/);
});

test('missing row, non-number cell, no date, empty file are refused', () => {
  assert.throws(() => parseParticipantOi(SAMPLE.replace(/^Pro,.*\r\n/m, '')), /PARTICIPANT_OI_BAD_FILE/);
  assert.throws(() => parseParticipantOi(SAMPLE.replace('DII,43452', 'DII,-')), /not a whole number/);
  assert.throws(() => parseParticipantOi(SAMPLE.replace('as on Aug 31, 2026', 'today')), /date/);
  assert.throws(() => parseParticipantOi(''), /empty/);
  assert.throws(() => parseParticipantOi(SAMPLE.replace('Client,243172', 'Bank,243172')), /unknown client type/);
});

test('held lake files (if present) all parse with a matching date', (t) => {
  const dir = path.join(__dirname, '..', 'data-s3', 'lake', 'raw', 'poi', '2026');
  if (!fs.existsSync(dir)) { t.skip('no held lake files'); return; }
  const files = fs.readdirSync(dir).filter((f) => /^fao_participant_oi_\d{8}\.csv$/.test(f));
  let ok = 0;
  for (const f of files) {
    const d = f.slice(19, 27);
    const r = parseParticipantOi(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.strictEqual(r.asOf, `${d.slice(4)}-${d.slice(2, 4)}-${d.slice(0, 2)}`, f);
    ok++;
  }
  assert.ok(ok > 0);
});
