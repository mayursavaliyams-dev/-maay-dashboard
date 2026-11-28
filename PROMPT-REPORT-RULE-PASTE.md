# REPORT RULE — 4 ચાલતી ચેટ્સ મેં paste કરવો (owner 01-11-2026)

દરેક ચાલતી chat ની પહેલી કામ-સંદેશ બાદ, એ chat ની પસંદ કોપિ paste કરો.
એ પછી ની દરેક જવાબ અંતે `📋 REPORT FOR CHAT CLAUDE` code block આવશે.

---

## → S-1 BACKEND chat માં paste કરો:

```
નવો standing નિયમ (owner 01-11): હવે તારો દરેક જવાબ (દરેક run loop પૂરું થયા પછી) ના
અંતે એક "📋 REPORT FOR CHAT CLAUDE" code block જોઈએ, English માં, exact 5 ભાગ:
1) What I did
2) Files changed (full paths)
3) Test results
4) Errors
5) Questions
ખાલી હોય તો "none". કંઈક verify ન થયું હોય તો "UNVERIFIED". આ નિયમ હંમેશા ચાલુ,
કામ ની રૂપરેખા બદલાશે નહીં. હવે થી આ રીતે જવાબ આપ.
```

## → S-2 FRONTEND chat માં paste કરો:

```
નવો standing નિયમ (owner 01-11): હવે તારો દરેક જવાબ (દરેક run loop પૂરું થયા પછી) ના
અંતે એક "📋 REPORT FOR CHAT CLAUDE" code block જોઈએ, English માં, exact 5 ભાગ:
1) What I did
2) Files changed (full paths)
3) Test results
4) Errors
5) Questions
ખાલી હોય તો "none". કંઈક verify ન થયું હોય તો "UNVERIFIED". આ નિયમ હંમેશા ચાલુ,
કામ ની રૂપરેખા બદલાશે નહીં. હવે થી આ રીતે જવાબ આપ.
```

## → S-3 BACKTEST-RESULT chat માં paste કરો:

```
નવો standing નિયમ (owner 01-11): હવે તારો દરેક જવાબ (દરેક run loop પૂરું થયા પછી) ના
અંતે એક "📋 REPORT FOR CHAT CLAUDE" code block જોઈએ, English માં, exact 5 ભાગ:
1) What I did
2) Files changed (full paths)
3) Test results
4) Errors
5) Questions
ખાલી હોય તો "none". કંઈક verify ન થયું હોય તો "UNVERIFIED". Backtest result report
નવી સંખ્યા (n/PF/OOS/baseline/edge-verdict) "Test results" ભાગેં નામથી લખ. આ નિયમ
હંમેશા ચાલુ, કામ ની રૂપરેખા બદલાશે નહીં. હવે થી આ રીતે જવાબ આપ.
```

## → S-4 MAIN TESTING-VERIFY-GREEN FLAG chat માં paste કરો:

```
નવો standing નિયમ (owner 01-11): હવે તારો દરેક જવાબ (દરેક verify pass પૂરું થયા પછી) ના
અંતે એક "📋 REPORT FOR CHAT CLAUDE" code block જોઈએ, English માં, exact 5 ભાગ:
1) What I did
2) Files changed (full paths)
3) Test results
4) Errors
5) Questions
ખાલી હોય તો "none". કંઈક verify ન થયું હોય તો "UNVERIFIED". GREEN/RED flag અને 5
verdicts "Test results" ભાગેં નામથી લખ. આ નિયમ હંમેશા ચાલુ, કામ ની રૂપરેખા બદલાશે
નહીં. હવે થી આ રીતે જવાબ આપ.
```

---

## કયારે અપેક્ષા રાખવી (expectation)

- દરેક ચેટની કામ-સંદેશ પછી ની દરેક જવાબનું અંત: Gujarati 3-લાઈન સંક્ષેપ + `આગળનું
  પગલું`, પછી છેવટે એક `📋 REPORT FOR CHAT CLAUDE` code block (ઉપરની exact 5-ભાગ format).
- કોઈ ભાગ ખાલી હોય તો `none` — નંબર કોઈ પણ કિસ્સામાં છોડશો નહીં.
- "UNVERIFIED" માર્કિંગ: કોઈ ચેક VM/ડિસ્ક પરથી ન થઈ શકાય (જેમ E:/.git) તો એ નામથી
  લખવો, એના બદલે કંઈ ઘડવું નહીં.
