@echo off
rem S3 data lake A1 raw layer — NSE public archives, ONE request at a time (polite), resume-safe. 0 Dhan calls.
cd /d C:\Users\Admin\Downloads\Expiry-Friday-5x
"C:\Program Files\nodejs\node.exe" backtest-s3\lake\fetch-archives.js --kinds cm,mto --from 2012-01-01 --to 2014-08-31 --pause 1200 >> data-s3\logs\lake-fetch-archives.log 2>&1
"C:\Program Files\nodejs\node.exe" backtest-s3\lake\fetch-archives.js --kinds fo,poi,ban --from 2012-01-01 --to 2026-10-14 --pause 1200 >> data-s3\logs\lake-fetch-archives.log 2>&1
