# સોમવાર તૈયારી ચેક — 2026-10-12

ચલાવ્યું: 2026-10-09 18:56 IST · સાધન: `node tools/monday-preflight.js --day 2026-10-12` · ફક્ત વાંચે છે, બ્રોકરને કોઈ કૉલ નથી, ટોકન છાપતું નથી.

## ટૂંકમાં

કુલ પરિણામ: **WARN** (ધ્યાન આપો). PASS 9 · WARN 3 · FAIL 0.

- **ડ્હાન ટોકન** — ધ્યાન આપો: stored token 18.6 h left now, -50 h at 2026-10-12 15:30 — expires before/inside the session; the bot mints a new one itself (PIN+TOTP set, refresh window 3 h)
- **કોન્ટ્રાક્ટ લિસ્ટ** — ધ્યાન આપો: built 2026-10-09T10:15:03.148Z, 3.2 h old now, 65.5 h at open; 4113 live NIFTY contracts — older than a day at open (weekend); refresh Monday before 09:00 with `npm run preflight:registry` (public file, no token)
- **રીસ્ટાર્ટ પછી ચાલુ થનાર કોડ** — ધ્યાન આપો: 9 server-side file(s) changed after boot go live only at the owner's restart: config/alerts.json, config/ema-cross-watchlist.json, ema-scanner/indicators.js, iv-oi-ema.js, iv-oi-ema.mount.js, iv-percentile.js, reversal-engine.js, risk-module.js, server.js · 5 public file(s) already served from disk (their new APIs need the restart): public/css/app.css, public/iv-oi-ema.html, public/js/iv-oi-ema-view.js, public/js/links.js, public/js/rail.js

## કોષ્ટક

| સ્થિતિ | ચેક | વિગત |
|---|---|---|
| WARN | ડ્હાન ટોકન (Dhan token) | stored token 18.6 h left now, -50 h at 2026-10-12 15:30 — expires before/inside the session; the bot mints a new one itself (PIN+TOTP set, refresh window 3 h) |
| WARN | કોન્ટ્રાક્ટ લિસ્ટ (Contract master) | built 2026-10-09T10:15:03.148Z, 3.2 h old now, 65.5 h at open; 4113 live NIFTY contracts — older than a day at open (weekend); refresh Monday before 09:00 with `npm run preflight:registry` (public file, no token) |
| PASS | બ્લાસ્ટ-વોચ સ્ટ્રાઇક યાદી (Blast-watch ladder) | 213 stocks, 3006 contracts, expiry 2026-10-27, built 2026-10-09T10:10:02.196Z |
| PASS | ગઈકાલની IV નોંધ (IV history (yesterday)) | 2026-10-09: 218/218 = 100% with an IV row |
| PASS | EMA સ્કેનર સેટિંગ (EMA-scanner config) | validates (23 sections, option-system layer applied) |
| PASS | ઓપ્શન-સિસ્ટમ સેટિંગ (Option-system config) | validates (18 sections) |
| PASS | એલર્ટ સેટિંગ (Alerts config) | validates; rules.emaCross OFF (Phase 7 verdict, takes effect at the next restart) |
| PASS | માલિકનો STOP ફ્લેગ (Owner-stop flag) | absent |
| PASS | રજા કેલેન્ડર (Holiday calendar) | 2026-10-12 is a trading day (prev 2026-10-09) |
| PASS | ડિસ્ક જગ્યા (Disk space) | 189.5 GB free on the project drive |
| PASS | બોટ ચાલુ છે? (Bot /healthz) | running, booted 2026-10-09T07:56:48.510Z (5.5 h up) |
| WARN | રીસ્ટાર્ટ પછી ચાલુ થનાર કોડ (Code waiting for restart) | 9 server-side file(s) changed after boot go live only at the owner's restart: config/alerts.json, config/ema-cross-watchlist.json, ema-scanner/indicators.js, iv-oi-ema.js, iv-oi-ema.mount.js, iv-percentile.js, reversal-engine.js, risk-module.js, server.js · 5 public file(s) already served from disk (their new APIs need the restart): public/css/app.css, public/iv-oi-ema.html, public/js/iv-oi-ema-view.js, public/js/links.js, public/js/rail.js |

## શું કરવું

- WARN "ડ્હાન ટોકન": ચાલુ બોટ ટોકન પૂરો થવા આવે ત્યારે પોતે નવો બનાવે છે (PIN+TOTP સેટ હોય તો). સોમવારે 09:00 પહેલાં ડેશબોર્ડ પર ટોકન જુઓ.
- WARN "કોન્ટ્રાક્ટ લિસ્ટ": સોમવારે 09:00 પહેલાં `npm run preflight:registry` ચલાવો (જાહેર ફાઇલ, ટોકન નથી જોઈતો) — લિસ્ટ નવું થશે.
- WARN "રીસ્ટાર્ટ પછી ચાલુ થનાર કોડ": આ ફાઇલો ચાલુ બોટમાં હજુ નથી; માલિક રીસ્ટાર્ટ કરે ત્યારે જ ચાલુ થશે (કમિટ પણ બાકી).
- ફરી ચલાવો: સોમવારે 08:45 આસપાસ એ જ કમાન્ડ.
