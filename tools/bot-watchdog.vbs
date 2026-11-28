' Runs tools\bot-watchdog.ps1 with no window (Task Scheduler, every 5 minutes).
' A .vbs is used only so no console window flashes on the screen every 5 minutes.
CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -File ""C:\Users\Admin\Downloads\Expiry-Friday-5x\tools\bot-watchdog.ps1""", 0, False
