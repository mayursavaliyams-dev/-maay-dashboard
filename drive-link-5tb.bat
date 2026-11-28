@echo off
rem ============================================================
rem  drive-link-5tb — link the owner's 5 TB Google Drive (their
rem  Gmail/Google account) + offload the 5-year backtest corpus.
rem
rem  Already linked once: rclone remote "google-drive:" exists
rem  (token in %USERPROFILE%\AppData\Roaming\rclone\rclone.conf,
rem  NOT in any repo). This file re-runs the link if it was lost.
rem
rem  Offload form: 96 per-symbol .tar.gz under
rem      My Drive/fno-backtest/tarballs/<SYMBOL>_stock-paper-1m.tar.gz
rem  (fast 200x upload vs raw 20k files; each tarball is one
rem   symbol's full 1-min option + equity history, self-contained).
rem ============================================================
cd /d "C:\Users\Admin\Downloads\Expiry-Friday-5x"

if not exist tools\bin\rclone.exe (
    echo [setup] installing rclone into tools\bin ...
    python -c "import urllib.request,zipfile,os,shutil;os.makedirs(r'tools\bin',exist_ok=True);urllib.request.urlretrieve('https://github.com/rclone/rclone/releases/download/v1.69.2/rclone-v1.69.2-windows-amd64.zip',r'tools\bin\_r.zip');zipfile.ZipFile(r'tools\bin\_r.zip').extract('rclone-v1.69.2-windows-amd64/rclone.exe',r'tools\bin');shutil.move(r'tools\bin\rclone-v1.69.2-windows-amd64\rclone.exe',r'tools\bin\rclone.exe');os.remove(r'tools\bin\_r.zip')"
)

tools\bin\rclone.exe lsd google-drive: >nul 2>&1
if errorlevel 1 (
    echo [link] rclone remote "google-drive:" missing/unreachable.
    echo    A browser tab opens: sign in to the 5-TB Google account, "Allow".
    echo.
    tools\bin\rclone.exe config create google-drive drive scope=drive
    if errorlevel 1 ( echo [link] link failed — re-run this file. & pause & exit /b 1 )
)

echo === tar the current 5-year cache (per-symbol, ~96 tarballs) ===
python tools\drive-offload-tar.py 2>nul || python - <<'PY'
import os, tarfile, gzip
job=r'bt-data\stock-paper-1m-20261020'; cacheroot=os.path.join(job,'cache')
staging=r'data\drive-offload\staging'; os.makedirs(staging, exist_ok=True)
for sym in sorted(os.listdir(cacheroot)):
    src=os.path.join(cacheroot,sym)
    if not os.path.isdir(src): continue
    out=os.path.join(staging, f'{sym}_stock-paper-1m.tar.gz')
    with gzip.open(out,'wb') as g:
        with tarfile.open(fileobj=g, mode='w') as t:
            for root,_,files in os.walk(src):
                for f in sorted(files):
                    if f.endswith('.json.gz') and '.tmp' not in f:
                        p=os.path.join(root,f); t.add(p, arcname=os.path.relpath(p,job))
print('tarballs ready:', len(os.listdir(staging)))
PY

echo === upload to Drive\fno-backtest\tarballs (incremental) ===
tools\bin\rclone.exe copy "data\drive-offload\staging" "google-drive:fno-backtest/tarballs" -P --transfers 4
echo.
tools\bin\rclone.exe size "google-drive:fno-backtest/tarballs" 2>nul
echo [drive-link] done — 5-year corpus is in  My Drive/fno-backtest/tarballs
pause
