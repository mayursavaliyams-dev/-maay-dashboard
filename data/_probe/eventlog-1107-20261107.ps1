$ErrorActionPreference = "Continue"
$from = Get-Date "2026-11-07 16:30:00"
$to   = Get-Date "2026-11-07 20:00:00"
Write-Output "===== System/Power events 16:30-20:00 IST 11-07 ====="
Get-WinEvent -LogName System -FilterXPath "*[System[TimeCreated[@SystemTime > '$(Get-Date '2026-11-07 03:00:00Z')' and @SystemTime < '$(Get-Date '2026-11-07 06:30:00Z')']]]" -ErrorAction SilentlyContinue |
  Where-Object { $_.Id -in 41,42,6005,6006,6008,1074,107 } |
  Sort-Object TimeCreated |
  ForEach-Object {
    $m = $_.Message -replace "`r`n"," "
    $short = if ($m.Length -gt 140) { $m.Substring(0,140) } else { $m }
    Write-Output ($_.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss") + "  id=" + $_.Id + "  " + $short)
  }
Write-Output ""
Write-Output "===== last-shutdown.json + crash.log all EADDRINUSE timestamps ====="
$cs = Get-Content "C:\Users\Admin\Downloads\Expiry-Friday-5x\data\crash.log" -ErrorAction SilentlyContinue
$cs | ForEach-Object { if ($_ -match "^\[([0-9T:.\-]+Z)\]" -or $_ -match "EADDRINUSE") { } }
Select-String -Path "C:\Users\Admin\Downloads\Expiry-Friday-5x\data\crash.log" -Pattern "^\[([0-9TZ:.-]+)\]" | ForEach-Object { $_.Line }
