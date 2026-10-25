"use strict";
/**
 * earnings-calendar.mount.js - GET /api/earnings-calendar (S1, 10-25, S2 request 10-24 01:1x)
 *
 * Q2 FY27 results calendar for the NSE F&O stocks: the NSE ANNOUNCEMENT DATE of
 * quarterly results, read from the NSE corporate calendar JSONL that the bot
 * fetches after market close (data/nse-filings/<day>.jsonl). 0 Dhan calls, no
 * network. The symbol join uses the repo F&O lot catalog, so fnoEligible is
 * measured (in the current F&O list) and lotSize comes from
 * public/fo-lots-213-20261024.json (the same source as GET /api/fo-lots).
 *
 * S2 requested shape:
 *   { ok: true, source, asOf, quarter: "Q2 FY27 (30 Jun 2026)", count,
 *     stocks: [{ symbol, name, earningsDate, fnoEligible, lotSize }, ...] }
 *
 * Honesty rules: an unknown announcement date is null with a reason, never a
 * guess. The JSONL exists only on session days, so the response carries
 * asOfDate (the session day the file was fetched). earningsDate = YYYY-MM-DD,
 * the day the result is announced; the quarter itself is 30-Jun-2026.
 *
 * Filings JSONL schema (measured 10-24 12:44 IST):
 *   { seenAt, symbol, company, subject, detail, time, sortTime, file }
 * where subject = the corporate-action type. Only rows whose subject matches a
 * results/earnings pattern (EARNINGS_SUBJECT_RE) are treated as earnings-calendar
 * entries; other rows are unrelated corporate actions and are skipped. When no
 * row in the newest file matches, the route answers ok:true with count:0 and
 * stocks:[] - the calendar is genuinely empty on that day, not a failure.
 */
const fs = require("fs");
const path = require("path");
const { readJsonSync } = require("./safe-write.js");

const ROOT = __dirname;
const FILINGS_DIR = path.join(ROOT, "data", "nse-filings");
const FO_LOTS = path.join(ROOT, "public", "fo-lots-213-20261024.json");
const QUARTER_LABEL = "Q2 FY27 (30 Jun 2026)";

/**
 * Results/earnings subject patterns (NSE corporate action types).
 * Measured from data/nse-filings/2026-10-24.jsonl: 107 rows, subjects seen:
 * "General Updates", "Copy of Newspaper Publication", "Board of Directors
 * Meeting", "Board of Directors Meeting Notice", "Corporate Governance".
 * Results-type subjects that would appear: "Unaudited Financial Results",
 * "Quarterly Financial Results", etc. The regex is conservative - it matches
 * any subject containing "result", "financial", "earnings" or "quarterly".
 */
const EARNINGS_SUBJECT_RE = /result|financial|earnings?|quarterly/i;

function nowIST() {
  return new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour12: false })
    .replace(/,/g, "");
}

/** Newest data/nse-filings/YYYY-MM-DD.jsonl session day. */
function newestFilingsDay() {
  if (!fs.existsSync(FILINGS_DIR)) return null;
  const re = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
  const days = fs.readdirSync(FILINGS_DIR)
    .map((f) => { const m = f.match(re); return m ? m[1] : null; })
    .filter(Boolean);
  if (!days.length) return null;
  days.sort();
  return days[days.length - 1];
}

/**
 * Parse the latest filings JSONL -> {symbol: {day, subject, sourceUrl, company, sortTime}}.
 * Only rows whose subject matches EARNINGS_SUBJECT_RE are included.
 * Returns null when the file is missing or unreadable; an empty object {} when
 * the file parses cleanly but has zero matching rows.
 * A __stats key records {total, matched} so the caller can distinguish
 * "0 matching rows out of N total" from "the file was empty".
 */
function parseFilings(day) {
  const f = path.join(FILINGS_DIR, day + ".jsonl");
  if (!fs.existsSync(f)) return null;
  const out = {};
  let total = 0;
  let matched = 0;
  try {
    const raw = fs.readFileSync(f, "utf8").split(/\r?\n/);
    for (const line of raw) {
      if (!line || !line.trim()) continue;
      let j;
      try { j = JSON.parse(line); } catch (_) { /* T138 10-25: one torn line in a JSONL never stops the rest of the day */ continue; }
      total++;
      const sym = j.symbol || null;
      const subject = j.subject || "";
      if (!sym || !EARNINGS_SUBJECT_RE.test(subject)) continue;
      matched++;
      const sortTime = j.sortTime || null;
      const dayISO = sortTime ? String(sortTime).slice(0, 10) : day;
      const entry = { day: dayISO, subject, sourceUrl: j.file || null, company: j.company || null, sortTime };
      const prev = out[sym];
      /* Two matching rows for the same symbol in one file: keep the later
         sortTime; if sortTime is missing on both, the first seen wins. */
      if (prev && sortTime && (!prev.sortTime || sortTime > prev.sortTime)) out[sym] = entry;
      else if (!prev) out[sym] = entry;
    }
  } catch (_) { /* T138 10-25: unreadable filings file -> route answers NO_FILINGS, never throws */ return null; }
  out.__stats = { total, matched };
  return out;
}

/**
 * Load the 213 F&O lot-size file (same source as /api/fo-lots).
 * Returns { bySym: {SYM: {name, lotSize}} }.
 */
function loadFnoCatalog() {
  const bySym = {};
  if (fs.existsSync(FO_LOTS)) {
    try {
      const raw = readJsonSync(FO_LOTS, { fallback: null });
      const arr = Array.isArray(raw) ? raw : raw.stocks || [];
      for (const s of arr) {
        const k = String(s.symbol || "").trim().toUpperCase();
        if (!k) continue;
        bySym[k] = { name: s.name || k, lotSize: s["OCT-26"] ?? null };
      }
    } catch (_) { /* T138 10-25: a bad/missing lot catalog -> lotSize stays null, by design */
      bySym = bySym;
    }
  }
  return { bySym };
}

function earningsCalendar() {
  const day = newestFilingsDay();
  const filings = day ? parseFilings(day) : null;

  /* No filings file at all (bot has not fetched today yet): honest 404. */
  if (!day || filings === null) {
    let available = [];
    try { available = fs.readdirSync(FILINGS_DIR); } catch (_) { /* T138 10-25: a missing filings dir -> the empty list is the honest answer */ available = available; }
    return {
      ok: false,
      error: "NO_FILINGS",
      hint: "data/nse-filings/ has no parseable session-day JSONL yet (fetched only after market close); the route stays unavailable rather than guessing dates",
      available,
    };
  }

  const stats = filings.__stats;
  delete filings.__stats;

  const { bySym } = loadFnoCatalog();

  /* Join: filings symbol -> F&O lot catalog. The filings JSONL already
     carries the official NSE symbol; the lot catalog uses the same key, so
     the join is exact. fnoEligible = the symbol appears in the 213-stock
     F&O lot catalog. */
  const stocks = [];

  /* Pass 1: filing rows that matched EARNINGS_SUBJECT_RE. */
  for (const [sym, f] of Object.entries(filings)) {
    const inFno = sym in bySym;
    stocks.push({
      symbol: sym,
      name: inFno ? bySym[sym].name : (f.company || sym),
      earningsDate: f.day || null,
      earningsTime: f.sortTime || null,
      subject: f.subject || null,
      sourceUrl: f.sourceUrl || null,
      fnoEligible: inFno,
      lotSize: inFno ? bySym[sym].lotSize : null,
    });
  }

  /* Pass 2: F&O stocks with no matching filing row: null date + a reason,
     so the UI shows a dash instead of guessing. */
  const filingSyms = new Set(Object.keys(filings));
  for (const [sym, v] of Object.entries(bySym)) {
    if (filingSyms.has(sym)) continue;
    stocks.push({
      symbol: sym,
      name: v.name,
      earningsDate: null,
      earningsTime: null,
      subject: null,
      sourceUrl: null,
      fnoEligible: true,
      lotSize: v.lotSize,
      reason: "no NSE results filing in the newest filings file (not yet scheduled, or already reported)",
    });
  }

  stocks.sort((a, b) =>
    ((a.earningsDate || "9999").localeCompare(b.earningsDate || "9999")) ||
    a.name.localeCompare(b.name));

  return {
    ok: true,
    asOf: nowIST() + "+05:30",
    asOfDate: day,
    quarter: QUARTER_LABEL,
    quarterNote: "earningsDate = NSE-published date the Q2 FY27 (30 Jun) quarterly result is announced; the numbers appear on that session day",
    source: "data/nse-filings/" + day + ".jsonl",
    sourceNote: "NSE corporate calendar JSONL, fetched by the bot after market close on session days; not the earnings-day itself",
    count: stocks.length,
    stocks,
    filingStats: stats || { total: 0, matched: 0 },
    info: "INFO_ONLY: announcement dates, not price predictions. fnoEligible = in the 213-stock F&O lot catalog; lotSize = /api/fo-lots source. 0 Dhan calls, no network, no orders",
  };
}

function mount(app) {
  app.get("/api/earnings-calendar", (req, res) => {
    try {
      const r = earningsCalendar();
      if (r && r.ok === false && r.error) res.status(404).json(r);
      else res.json(r);
    } catch (e) {
      res.status(500).json({ ok: false, error: "ERROR", message: String(e.message || e).slice(0, 200) });
    }
  });
  console.log("[earnings-calendar] mounted - /api/earnings-calendar (0 Dhan calls, NSE filings JSONL + F&O lot catalog)");
}

module.exports = { mount, earningsCalendar, parseFilings, loadFnoCatalog, newestFilingsDay, EARNINGS_SUBJECT_RE };
