# Fyers expired-option history probe

This is a one-request, read-only capability check. It does not mint or refresh credentials, write market data, or call any order endpoint.

The owner must privately provide a confirmed expired NSE stock-option symbol and its trading date. Do not paste credentials into chat or logs. The script reads only `FYERS_APP_ID` and `FYERS_ACCESS_TOKEN` from its process environment; it does not open `.env` or print either value.

From the bot root, after privately arranging those two environment variables:

```powershell
node tools\probe-fyers-expired.js --symbol NSE:RELIANCE26MAR2500CE --date 2026-03-02
```

Replace the example with an actual expired contract/session. The script makes one GET to Fyers history at one-minute resolution, then reports only the contract, date, bar count, and OI coverage. Exit 0 means every returned candle has numeric OI; exit 2 means missing credentials, invalid input, no candles, a failed request, or OI that is missing/partial. A successful response proves only this one contract/date, not historical coverage or data quality generally.

**Owner action required:** set the Fyers credentials privately and supply/choose a confirmed expired symbol/date before running the probe. Credentials were not inspected and no network request was made for this patch.
