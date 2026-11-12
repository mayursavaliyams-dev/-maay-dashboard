-- F&O event database — schema v1 (2026-11-12). SQLite (node:sqlite). Research / paper only.
-- Rules: every time is an IST ISO string or NULL (+ a reason). Raw prices only. Nothing is silently overwritten:
-- changes to an event go through event_revision. Rows are excluded by status, never deleted.

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS symbol (
  symbol_id INTEGER PRIMARY KEY,
  nse_symbol TEXT NOT NULL UNIQUE,
  company_name TEXT,
  isin TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS symbol_alias (
  alias_id INTEGER PRIMARY KEY,
  symbol_id INTEGER NOT NULL REFERENCES symbol(symbol_id),
  old_symbol TEXT NOT NULL,
  valid_from TEXT,
  valid_to TEXT,
  source_url TEXT,
  UNIQUE (symbol_id, old_symbol)
);

-- one row per refresh of the exchange lot file; the member count is whatever the file says (never hardcoded)
CREATE TABLE IF NOT EXISTS universe_snapshot (
  snapshot_id INTEGER PRIMARY KEY,
  snapshot_day TEXT NOT NULL,
  fetched_at TEXT,
  source_url TEXT,
  content_sha256 TEXT NOT NULL,
  stock_count INTEGER NOT NULL,
  index_count INTEGER NOT NULL,
  imported_at TEXT NOT NULL,
  UNIQUE (snapshot_day, content_sha256)
);

CREATE TABLE IF NOT EXISTS universe_member (
  snapshot_id INTEGER NOT NULL REFERENCES universe_snapshot(snapshot_id),
  symbol_id INTEGER NOT NULL REFERENCES symbol(symbol_id),
  segment TEXT NOT NULL CHECK (segment IN ('STOCK', 'INDEX')),
  lot_size INTEGER,
  PRIMARY KEY (snapshot_id, symbol_id)
);

-- every observed item, once. Only permitted metadata: no full copyrighted article text.
CREATE TABLE IF NOT EXISTS source_item (
  item_id INTEGER PRIMARY KEY,
  source_type TEXT NOT NULL CHECK (source_type IN
    ('NSE_FILING', 'BSE_FILING', 'COMPANY_IR', 'COURT', 'REGULATOR', 'MEDIA', 'AGGREGATOR', 'OTHER')),
  source_name TEXT,
  url TEXT,
  item_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  source_doc_id TEXT,
  doc_sha256 TEXT,
  published_at TEXT,
  source_updated_at TEXT,
  first_seen_at TEXT NOT NULL,
  time_note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS event (
  event_id INTEGER PRIMARY KEY,
  symbol_id INTEGER NOT NULL REFERENCES symbol(symbol_id),
  event_type TEXT NOT NULL,
  legal_stage TEXT NOT NULL DEFAULT 'NA' CHECK (legal_stage IN
    ('NA', 'ALLEGATION', 'INVESTIGATION', 'HEARING', 'INTERIM_ORDER', 'FINAL_OUTCOME')),
  headline TEXT NOT NULL,
  summary_gu TEXT,
  amount_value REAL,
  amount_unit TEXT,
  occurred_at TEXT,
  first_public_at TEXT,
  source_updated_at TEXT,
  bot_first_seen_at TEXT NOT NULL,
  time_unknown_reason TEXT,
  novelty TEXT NOT NULL DEFAULT 'NEW' CHECK (novelty IN ('NEW', 'OLD', 'NEW_DEVELOPMENT')),
  parent_event_id INTEGER REFERENCES event(event_id),
  verification TEXT NOT NULL DEFAULT 'UNVERIFIED' CHECK (verification IN
    ('PRIMARY_VERIFIED', 'SECONDARY_ONLY', 'UNVERIFIED', 'CONTRADICTED')),
  confidence TEXT CHECK (confidence IN ('HIGH', 'MEDIUM', 'LOW')),
  impact_score INTEGER CHECK (impact_score BETWEEN 1 AND 10),
  impact_reason TEXT,
  in_fno_at_event TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (in_fno_at_event IN ('YES', 'NO', 'UNKNOWN')),
  dedup_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS event_symbol_time ON event (symbol_id, first_public_at);
CREATE INDEX IF NOT EXISTS event_type_time ON event (event_type, first_public_at);

CREATE TABLE IF NOT EXISTS event_source (
  event_id INTEGER NOT NULL REFERENCES event(event_id),
  item_id INTEGER NOT NULL REFERENCES source_item(item_id),
  role TEXT NOT NULL CHECK (role IN ('ORIGINAL', 'SUPPORTING', 'CORRECTION', 'DISCOVERY')),
  linked_at TEXT NOT NULL,
  PRIMARY KEY (event_id, item_id)
);

-- append-only history: the earlier value always stays readable
CREATE TABLE IF NOT EXISTS event_revision (
  revision_id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES event(event_id),
  changed_at TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  reason TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trading_day (
  trade_date TEXT PRIMARY KEY,
  session_type TEXT NOT NULL CHECK (session_type IN ('REGULAR', 'SPECIAL')),
  source TEXT NOT NULL
);

-- raw, unadjusted closes; one row per (symbol, day, source)
CREATE TABLE IF NOT EXISTS price_daily (
  symbol_id INTEGER NOT NULL REFERENCES symbol(symbol_id),
  trade_date TEXT NOT NULL,
  open REAL, high REAL, low REAL,
  close REAL NOT NULL,
  prev_close REAL,
  volume REAL,
  source TEXT NOT NULL,
  quality TEXT NOT NULL CHECK (quality IN ('OFFICIAL_EOD', 'DELAYED', 'LIVE_SNAPSHOT')),
  source_ref TEXT,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (symbol_id, trade_date, source)
);

CREATE TABLE IF NOT EXISTS corporate_action (
  action_id INTEGER PRIMARY KEY,
  symbol_id INTEGER NOT NULL REFERENCES symbol(symbol_id),
  ex_date TEXT NOT NULL,
  kind TEXT NOT NULL,
  ratio_text TEXT,
  price_factor REAL,
  reviewed INTEGER NOT NULL DEFAULT 0,
  source_url TEXT,
  UNIQUE (symbol_id, ex_date, kind)
);

CREATE TABLE IF NOT EXISTS calc_version (
  calc_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  rules_json TEXT NOT NULL,
  rules_sha256 TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

-- one row per (event, rule version); a new rule version adds rows, it never rewrites old ones
CREATE TABLE IF NOT EXISTS study_result (
  event_id INTEGER NOT NULL REFERENCES event(event_id),
  calc_id INTEGER NOT NULL REFERENCES calc_version(calc_id),
  computed_at TEXT NOT NULL,
  status TEXT NOT NULL,
  exclusion_reason TEXT,
  anchor_rule TEXT,
  anchor_session TEXT,
  pre_close_date TEXT,
  pre_close REAL,
  closes_json TEXT,
  ret3 REAL, ret5 REAL,
  strict3 TEXT, strict5 TEXT,
  side3 TEXT, side5 TEXT,
  net3 TEXT, net5 TEXT,
  PRIMARY KEY (event_id, calc_id)
);

CREATE TABLE IF NOT EXISTS ingest_run (
  run_id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  seen INTEGER NOT NULL DEFAULT 0,
  inserted INTEGER NOT NULL DEFAULT 0,
  duplicates INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  note TEXT
);

CREATE TABLE IF NOT EXISTS backup_log (
  backup_id INTEGER PRIMARY KEY,
  made_at TEXT NOT NULL,
  file_path TEXT NOT NULL,
  size_bytes INTEGER,
  sha256 TEXT,
  verified_at TEXT,
  restore_tested_at TEXT,
  restore_ok INTEGER,
  note TEXT
);
