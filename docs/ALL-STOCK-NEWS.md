# All Stock News

Owner request: one separate tab for all NSE F&O-stock news, with special visibility for court cases, fraud/governance, CEO/management, employee/labour and important news that has not yet appeared across many collected sources.

## Surface

- Page: `/all-stock-news.html`
- API: `GET /api/all-stock-news?hours=24|48|168&symbol=&category=&spread=`
- Universe: current NSE F&O **stocks** only. Indices, index options and non-F&O equities are rejected.
- Sources: the existing normalized media feeds, NSE corporate-announcement feed and the append-only `stock-news` store. The route performs no upstream fetch.
- Time: the source's publication time plus the collector's first-seen time where available. Future-dated rows are withheld.

## Labels

`COURT_LEGAL`, `FRAUD_GOVERNANCE`, `CEO_MANAGEMENT`, `EMPLOYEE_LABOUR` and `GENERAL` are descriptive filters. Existing `fraud-radar` rules remain the authority for fraud/governance wording and preserve `CLOSED`, `ORDERED`, `CLAIMED`, `APPEAL`, official disclosure and media-report distinctions.

Similar headlines for the same stock within 36 hours are clustered. Independent source count uses the link host when possible and the collector source id otherwise. Corrections, clarifications and retractions are always separate stories, so a later correction never overwrites the original.

`LOW_SPREAD` requires both:

1. a material score of at least 60/100, based on the existing news-engine impact score plus public category/official-status evidence; and
2. only one independent collected source for that story.

This is a queue-priority score, not a probability. `LOW_SPREAD` means only that these collectors saw the material story at one source. It does not prove that media suppressed it, that the claim is true, or that the stock will move in any direction.

## Safety and failure behavior

- Read-only GET surface; no control token, mutation, broker, order or paid-AI path.
- External titles, names and URLs are escaped. Only credential-free HTTP(S) links render.
- Missing saved days and failed/silent feeds remain visible as incomplete coverage. Missing files never mean “no news”.
- The page gives no CALL/PUT, buy/sell or price-direction instruction.
