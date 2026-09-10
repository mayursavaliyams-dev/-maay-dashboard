'use strict';

const fs = require('fs');
const path = require('path');
const { analyze } = require('./engine');

const ROOT = path.resolve(__dirname, '..', '..');
const MASTER = path.join(ROOT, 'market-data', 'india_stock_master.json');
const INPUT = path.join(ROOT, 'data', 'range-research', 'daily');
const OUTPUT = path.join(ROOT, 'data', 'range-research', 'pilot');

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"' && quoted && text[i + 1] === '"') { field += '"'; i++; }
    else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { row.push(field); field = ''; }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
    } else field += char;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  if (rows.length < 2) return [];
  const headers = rows[0].map((value) => value.trim().toLowerCase());
  return rows.slice(1).map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ''])));
}

function choosePilot(master) {
  const eligible = master.filter((stock) => stock.nse_symbol && stock.nse_series === 'EQ' && stock.in_nifty50 === 'Y'
    && Number(stock.days_traded_22d) >= 20 && Number(stock.avg_turnover_cr_22d) > 0 && stock.corp_action_suspect !== 'Y');
  eligible.sort((a, b) => Number(b.avg_turnover_cr_22d) - Number(a.avg_turnover_cr_22d));
  const selected = [];
  const sectorCounts = new Map();
  for (const stock of eligible) {
    const sector = stock.sector || stock.macro_sector || 'Unclassified';
    if ((sectorCounts.get(sector) || 0) >= 2) continue;
    selected.push(stock);
    sectorCounts.set(sector, (sectorCounts.get(sector) || 0) + 1);
    if (selected.length === 20) break;
  }
  return selected;
}

function loadInput(symbol) {
  const csvPath = path.join(INPUT, `${symbol}.csv`);
  const metaPath = path.join(INPUT, `${symbol}.meta.json`);
  if (!fs.existsSync(csvPath) || !fs.existsSync(metaPath)) return { rows: [], metadata: {}, missing: true };
  return { rows: parseCsv(fs.readFileSync(csvPath, 'utf8')), metadata: JSON.parse(fs.readFileSync(metaPath, 'utf8')), missing: false };
}

function csvEscape(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function main() {
  const master = JSON.parse(fs.readFileSync(MASTER, 'utf8'));
  const pilot = choosePilot(master);
  const generatedAt = new Date().toISOString();
  const results = pilot.map((stock) => {
    const input = loadInput(stock.nse_symbol);
    const result = input.missing
      ? { status: 'DATA UNAVAILABLE / INSUFFICIENT DATA', errors: ['VERIFIED_ADJUSTED_OHLCV_FILE_MISSING'], bars: 0 }
      : analyze(input.rows, input.metadata);
    return { symbol: stock.nse_symbol, isin: stock.isin, company: stock.company_name, sector: stock.sector, liquidityTurnoverCr22d: Number(stock.avg_turnover_cr_22d), ...result };
  });
  fs.mkdirSync(OUTPUT, { recursive: true });
  const report = { phase: 2, generatedAt, policy: 'No range is published without verified adjusted real OHLCV.', inputDirectory: INPUT, pilotCount: pilot.length, results };
  fs.writeFileSync(path.join(OUTPUT, 'pilot-results.json'), JSON.stringify(report, null, 2));
  const columns = ['symbol', 'isin', 'company', 'sector', 'status', 'bars', 'range_lower', 'range_upper', 'strength', 'visits', 'errors'];
  const lines = [columns.join(',')];
  for (const item of results) lines.push([
    item.symbol, item.isin, item.company, item.sector, item.status, item.bars,
    item.range?.lower, item.range?.upper, item.score?.strength, item.visits?.count, item.errors?.join('|'),
  ].map(csvEscape).join(','));
  fs.writeFileSync(path.join(OUTPUT, 'pilot-results.csv'), `${lines.join('\n')}\n`);
  process.stdout.write(JSON.stringify({ output: OUTPUT, pilotCount: pilot.length, analyzed: results.filter((x) => x.status === 'VALID_RANGE_CANDIDATE').length, unavailable: results.filter((x) => x.status.includes('UNAVAILABLE')).length }, null, 2));
}

if (require.main === module) main();
module.exports = { choosePilot, parseCsv };
