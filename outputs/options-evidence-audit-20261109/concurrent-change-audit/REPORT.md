# Concurrent file-change audit

## Findings

1. **The exact server.js edit during 16:05:01.845–16:05:29.680 IST is established.** It added only a 569-byte bot-auditor mount block. The current file minus the later 440-byte NSE mount block hashes exactly to the recorded run-after SHA-256. Removing the auditor block then hashes exactly to run-before. Both reconstructions were performed in memory; server.js was never edited. This is stronger than a broad dirty Git diff.

2. **Functional source effect:** the added block calls bot-auditor.js.mount(app), provides an 8-second-timeout loopback JSON fetcher using PORT or 3000, logs the audit routes, and catches mount errors. The module/documentation register GET latest/day and POST run, with a five-minute timer that runs at/after 18:30 IST. The audit reads evidence, can make an AI request and saves its own reports. It is not a broker-order or strategy change. No claim is made that these disk edits were loaded in the running bot during the research. The module itself changed later, so the historical module body is not fully isolated.

3. **Server writer identity remains unverified.** The auditor test mtime is 16:05:02 IST and its documentation 16:05:52 IST, bracketing the server mtime 16:05:09.696. These support the feature association but do not identify a person or agent. Latest server Git commit is Nov 1; none of 19 known server backup files matches the recorded before/after hashes. Current Git diff includes older unrelated changes and must not be attributed to the 29-second research interval.

4. **The backfill status changes strongly fit the existing downloader's normal progress writes.** Current checkpoint and lock identify PID 13244. OS confirms that node process began 16:00:03.560 IST and that its command line matches stock-paper-backfill.js run; raw command line and environment were not exposed. Existing scheduled task last ran at 16:00:01, launcher log at 16:00:03.483, lock at 16:00:03.684. Source lines 214/222 name and write this exact checkpoint; lines 242/249 rewrite it before and after each task. Its cursor and bar counts continue advancing.

5. **The exact historical checkpoint delta is not recoverable from the inspected evidence.** The research retained hashes, not checkpoint bytes. Current PID/process/path evidence supports the downloader attribution but is not an OS-level record of the precise 16:05 writes. Do not claim a particular historical cursor/bar delta or rule out all other writers.

## Evidence

- EVIDENCE.json: observed timestamps, exact hashes, process checks, source and backup inventory.
- server-in-run-added-block.js.txt: exact 569-byte addition.
- server-later-added-block.js.txt: later 440-byte NSE addition, outside the measured run.
- verify_server_reconstruction.py: read-only reconstruction check, fails closed if current source changed.

No bot restart, source/settings edit, process/task modification, provider/account/order call, credential read or session-store inspection was performed. Only this isolated audit folder was written.
