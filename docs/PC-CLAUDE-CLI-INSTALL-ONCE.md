# One-time PC step: install the `claude` CLI so the EF5X scheduled runs can self-run

**Status (2026-11-01):** the EF5X-* hourly loop kit (`logs/sessions/runs.jsonl`) fails every
run with exit=1 because its command line calls `claude -p ...` and `claude` is NOT on the PC's
PATH — `C:\Program Files\nodejs\claude.cmd` does not exist. Node/npm ARE installed there.
Interactive Claude-in-VS-Code sessions are unaffected; only the scheduled/`-p` headless path is stuck.

## The one-time fix (owner, ~2 min)

```bat
:: 1) install the CLI globally (next to the existing node/npm)
npm install -g @anthropic-ai/claude-code

:: 2) verify it is now on PATH
where claude
rem    → should list  C:\Program Files\nodejs\claude.cmd

:: 3) one headless smoke call (uses the .env key the bot already has)
claude -p "reply OK" --max-turns 1
```

## Done when
- `where claude` shows the `claude.cmd` path, and
- the next scheduled EF5X run (12:33:58 S1/S2/S3 fires) writes a row to `logs/sessions/runs.jsonl`
  with **exitCode 0** instead of 1.

No bot code change, no restart, no Dhan. If `npm install -g` is refused (execution policy /
admin rights), the alternative is running the kit's command with the full node path, but the
owner should confirm which form the kit actually invokes first.
