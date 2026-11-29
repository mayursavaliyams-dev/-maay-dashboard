'use strict';

const fs = require('fs');
const path = require('path');
const { readJsonSync } = require('../safe-write');

function mergeUniverse(staticRows, snapshot) {
  const rows = new Map();
  for (const row of staticRows || []) {
    if (!row || row.f !== 1 || typeof row.s !== 'string') continue;
    const symbol = row.s.trim().toUpperCase();
    if (symbol) rows.set(symbol, { ...row, s: symbol });
  }

  if (!snapshot) return { rows: [...rows.values()], snapshotDay: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(snapshot.day || '')) ||
      !snapshot.symbols || typeof snapshot.symbols !== 'object' || Array.isArray(snapshot.symbols)) {
    throw new Error('latest F&O eligibility snapshot has an invalid shape');
  }
  const symbols = Object.keys(snapshot.symbols);
  if (!symbols.length) throw new Error('latest F&O eligibility snapshot is empty');
  for (const raw of symbols) {
    const symbol = raw.trim().toUpperCase();
    if (!/^[A-Z0-9&.-]+$/.test(symbol)) throw new Error(`invalid F&O symbol: ${raw}`);
    if (!rows.has(symbol)) rows.set(symbol, { s: symbol, f: 1 });
  }
  return { rows: [...rows.values()], snapshotDay: snapshot.day };
}

function loadUniverse(root) {
  const dataDir = path.join(root, 'data');
  const stockDoc = JSON.parse(fs.readFileSync(path.join(dataDir, 'stock-universe.json'), 'utf8'));
  if (!stockDoc || !Array.isArray(stockDoc.stocks)) throw new Error('stock-universe.json has an invalid shape');
  const dir = path.join(dataDir, 'fo-eligibility');
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort();
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const latest = files.length ? files[files.length - 1] : null;
  // readJsonSync: missing/corrupt still throws (no fallback) - same fail-closed rule, validated read (perf-budget).
  const snapshot = latest ? readJsonSync(path.join(dir, latest)) : null;
  if (latest && (!snapshot || typeof snapshot !== 'object')) throw new Error('F&O snapshot has an invalid shape');
  if (latest && snapshot.day !== latest.slice(0, 10)) throw new Error('F&O snapshot date does not match its filename');
  return mergeUniverse(stockDoc.stocks, snapshot);
}

module.exports = { loadUniverse, mergeUniverse };
