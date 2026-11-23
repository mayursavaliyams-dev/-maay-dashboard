' Runs tools\bot-watchdog.ps1 with no window (Task Scheduler, every minute).
' A .vbs is used only so no console window flashes on the screen every minute.
' The path is taken from this file's own folder (2026-11-23: the bot moved to C:\Expiry-Friday-5x).
Dim here : here = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & here & "\bot-watchdog.ps1""", 0, False
