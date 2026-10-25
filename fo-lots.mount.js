"use strict";
/**
 * fo-lots.mount.js - GET /api/fo-lots (S1, 10-25, S2 request 10-24 01:1x)
 *
 * S2 built public/fo-lots-display.html and fetches GET /api/fo-lots. The
 * source is public/fo-lots-213-20261024.json (extracted from the NSE F&O
 * market-lots CSV, as of 2026-10-24; 213 entries, lot size = units per
 * contract). No Dhan calls, no network, read-only.
 *
 * Response shape (S2's request, exact):
 *   { ok: true, source: string, asOf: string, count: 213,
 *     stocks: [{ name, symbol, OCT_26, NOV_26, DEC_26 }, ...] }
 *
 * The static file's keys are "OCT-26" / "NOV-26" / "DEC-26"; this route
 * maps them to the underscore keys S2's page reads.
 */
const fs = require("fs");
const path = require("path");
const { readJsonSync } = require("./safe-write.js");

const ROOT = __dirname;

function asOf() {
  return new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour12: false })
    .replace(",", "") + "+05:30";
}

function foLots() {
  const f = path.join(ROOT, "public", "fo-lots-213-20261024.json");
  if (!fs.existsSync(f)) {
    return { ok: false, error: "NO_FO_LOTS", hint: "public/fo-lots-213-20261024.json missing" };
  }
  let raw;
  try {
    raw = readJsonSync(f, { fallback: null });
  } catch (e) {
    return { ok: false, error: "BAD_FO_LOTS", message: String(e.message || e).slice(0, 200) };
  }
  const arr = Array.isArray(raw) ? raw : (raw.stocks || []);
  const stocks = arr.map((s) => ({
    name: s.name ?? null,
    symbol: s.symbol ?? null,
    OCT_26: s["OCT-26"] ?? null,
    NOV_26: s["NOV-26"] ?? null,
    DEC_26: s["DEC-26"] ?? null,
  }));
  return {
    ok: true,
    source: path.relative(ROOT, f),
    asOf: raw.asOf || asOf(),
    count: stocks.length,
    stocks,
    note: "lotSize = units per contract, from the NSE F&O market-lots CSV; asOf is when the CSV was extracted, not a live quote",
  };
}

function mount(app) {
  app.get("/api/fo-lots", (req, res) => {
    try {
      const r = foLots();
      if (r && r.ok === false && r.error) res.status(404).json(r);
      else res.json(r);
    } catch (e) {
      res.status(500).json({ ok: false, error: "ERROR", message: String(e.message || e).slice(0, 200) });
    }
  });
  console.log("[fo-lots] mounted - /api/fo-lots (0 Dhan calls, static source public/fo-lots-213-20261024.json)");
}

module.exports = { mount, foLots, asOf };
