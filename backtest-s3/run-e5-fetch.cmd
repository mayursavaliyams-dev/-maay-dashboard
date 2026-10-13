@echo off
rem S3 E5: fetch the missing A8 stock years (data-s3/fetch-spec-e5.json) as worker slot 0 of 3 (chain ro-0 / ro-1 use 1/3, 2/3)
cd /d C:\Users\Admin\Downloads\Expiry-Friday-5x
set PHASE4_SLOT=0/3
"C:\Program Files\nodejs\node.exe" backtest-s3\fetch-underlying.js stocks data-s3\fetch-spec-e5.json --win 30 >> data-s3\logs\fetch-e5-2026-10-14.log 2>&1
