# 129 — The test suite was the writer

Traced 2026-09-10. `agents-engine.js`, `strangle-engine.js`,
`trend-ride-engine.js` (paths), `test/agents-engine.test.js` (the redirect),
`test/no-test-writes-production.test.js` (17 assertions). Suite **145/145** —
green for the first time.

Closes the `[UNKNOWN]` left open by [124](124-THE-FOSSIL.md) and
[127](127-THE-FOSSIL-IS-STILL-RUNNING.md).

Grades: **[MEASURED]** counted · **[VERIFIED]** observed.

---

## 0. THE ANSWER

**`npm test` was writing into the production ledger.**

`test/agents-engine.test.js` constructs `AgentsEngine` eight times and calls
`_enter()` from four of them. Three blocks redirected the engine's files to a
temp path by hand. **Two did not.** The engine's paths were
`path.join(__dirname, 'data', …)` — unoverridable — so those two blocks called

```js
_enter('NIFTY', { decision: 'BUY', probability: 72 },
       { atm: 24000, rows: [{ strike: 24000, ce: { ltp: 100 } }] }, 600)
```

and `_saveOpen()` wrote **NIFTY CE 24000 @ ₹100** into the real
`data/ai-agents-open.json`.

The next server boot restored it, managed it against a live chain where that
strike is worth ₹10 against an entry of ₹100, stopped it out, and wrote the close
to the real ledger.

**Every test run planted it. Every restart harvested it.**

---

## 1. THE OBSERVATION THAT SETTLED IT

The server log, counted: **[MEASURED]**

| | OPEN lines | CLOSE lines |
|---|---|---|
| **NIFTY CE 24000** (the fossil) | **1** | **24** |
| NIFTY PE 24000 (a normal position) | 2 | 2 |

Every real position has matched pairs. The fossil has **one open and twenty-four
closes** — and the single genuine open was at **₹67.05**, not ₹100. So the
entry-100 position was never opened by the engine at all.

Everything else follows from that:

| observation | explanation |
|---|---|
| `entry: 100`, `strike: 24000` | `test/agents-engine.test.js:80` fixture chain |
| `probability: 72` | line 82 and line 227, identical in both blocks |
| `openMins: 600` | the `mins` argument, hard-coded `600` in the test |
| `factors: null` | one of the two blocks omits the factors argument |
| `openedAt` spread over 24 hours — 00:38, 05:22, **23:59** | when the test suite happened to be run |
| 38 rows over 25 days | the number of test runs |
| 2 more written yesterday | I ran `npm test` twice yesterday |

`docs/124` recorded these as *"could not have come from `_enter`, because it is
gated on market hours"*. That reasoning was right about the **server's** `_enter`
and never considered that a **test** calls the same method directly, with no gate
in front of it.

---

## 2. AND IT EXPLAINS THE +₹421,393

In July, NIFTY was near 24,400 — so a 24000 CE was worth **₹600–700**. The
harvest of a ₹100-entry position at that price fabricated a 6× gain, over and
over. **That was the entire apparent profit of the only engine in this repository
that looked like it worked.**

NIFTY is now 23,450, the same strike is worth ₹10, and the same mechanism
fabricates **losses** instead. Nothing about the mechanism changed; only the
market moved past it.

---

## 3. THE FIX, AND WHY IT IS NOT THE ONE LINE

The obvious repair was to add the missing `_openFile` redirect to the block that
lacked it. That was done — and it was **the same mistake at a smaller scale**:
there were two such blocks, not one, and the second was still planting the fossil
after the "fix". Measured: the file was still being rewritten after a full suite
run.

**A line somebody has to remember at every new block is not a protection.**

So three things changed, in order of how much they protect:

1. **Every engine data path now goes through `dataPath()`** with a required
   override name — `agents-engine` (3 paths), `strangle-engine` (3, including
   `data/migrations`, which git showed was also being written by test runs) and
   `trend-ride-engine` (1). `dataPath` **throws a TypeError when no override name
   is given**, so a path that cannot be redirected is now a crash at construction
   rather than a silent corruption discovered five weeks later.

2. **One environment redirect at the top of the suite**, set *before* the engine
   is required, covers every engine the file will ever construct — including ones
   added later by someone who never reads the comment.

3. **`test/no-test-writes-production.test.js`** asserts the property rather than
   the line: no engine builds a data path from `__dirname`; the override
   demonstrably works; and no suite assigns a production path to a writable
   engine field. That last scan was narrowed once — its first version flagged the
   suites that legitimately *read* the real archive, and reading was never the
   defect — and it is proved both ways against a synthetic offending line and a
   correct one.

**[VERIFIED]** After a full `npm test`:

```
ai-agents-open    UNCHANGED
ai-agents-trades  UNCHANGED   rows 137 -> 137
strangle-trades   UNCHANGED
trend-ride-trades UNCHANGED
```

---

## 4. WHAT IS STILL TRUE, AND WHAT THE OWNER HAS TO DO

- **The 38 contaminated rows are still in the ledger.** They cannot be repaired,
  only excluded, and `npm run audit:paper` withholds the total for that reason.
  Removing them is a decision about someone's records, not a bug fix.
- **One fossil is planted right now.** The last contaminating run, at 14:01 IST
  today, left `NIFTY CE 24000 @ 100` in `data/ai-agents-open.json`. **The running
  server will harvest it and write a 39th row.** Clearing the `directional` array
  in that file is the last step, and it is the owner's to take.
- **The guards from 124 and 127 stay.** They did not find the cause and the
  chain-presence one never could — but a position that outlives its market and a
  close that precedes its own open are both real impossibilities worth refusing,
  independently of how this one got in.

---

## 5. THE GENERAL FORM

Three documents chased this. The first guarded *presence in the chain* and was
looking at the wrong invariant. The second guarded *frozen fields* and *timestamp
causality* and caught the shape without the cause. Both were reasonable; both
were downstream.

The cause was upstream of all of it: **a test could write where production reads,
because the path had no seam.** Every guard added in 124 and 127 describes a
ledger that has already been corrupted. Only the seam prevents the corruption.

And the most uncomfortable part is worth stating plainly: **I contaminated this
ledger myself, every time I ran the suite during this investigation** — including
the two rows written while writing `docs/124`, which examined those very rows as
evidence.
