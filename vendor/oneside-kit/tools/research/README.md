# Research scripts (Claude, 18–19 Nov 2026) — reproduce docs/EMA-BACKTEST-60D.md
Not part of the live bot. Data = Yahoo (5-min 60 d in BT_DIR/raw/<SYM>.json, 1-min 4 weeks in
BT_DIR/raw1m/<SYM>_<w>.json, NIFTY in BT_DIR/idx/NIFTY.json). Set BT_DIR (default ./bt).
- ema_bt.py <rawdir> <cost> <slMult> — Part 1 (EMA 9/21 / +50 / +200)
- feat_bt.py then eval.py — Part 2 (volume / volatility filters)
- oneside_bt.js <symlist> <out.jsonl>, then os_eval.py (reads BT_DIR/os/all.jsonl) — Part 3 (kit One-Side)
For real decisions use the 14-year data + option prices (E10/E11), not these.
