' run-hidden.vbs - AUTO-START KIT (docs/246-AUTO-START-KIT.md)
' Starts a kit job with NO console window (window style 0) and waits for it to finish.
'   wscript.exe run-hidden.vbs <S1|S2|S3> <promptfile> [more run-session args]  -> scripts\run-session.cmd
'   wscript.exe run-hidden.vbs CATCHUP [args]                                    -> scripts\catchup.cmd
' The exit code of the job is passed back to Task Scheduler. Logs are written by run-session.ps1 as before.
Option Explicit
Dim sh, fso, dir, target, args, i, a, q, cmd, rc, first
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
q = Chr(34)
dir = fso.GetParentFolderName(WScript.ScriptFullName)
If WScript.Arguments.Count < 1 Then WScript.Quit 2
first = 0
If UCase(WScript.Arguments(0)) = "CATCHUP" Then
  target = dir & "\catchup.cmd"
  first = 1
Else
  target = dir & "\run-session.cmd"
End If
args = ""
For i = first To WScript.Arguments.Count - 1
  a = WScript.Arguments(i)
  If InStr(a, " ") > 0 Then a = q & a & q
  args = args & " " & a
Next
' cmd /s /c "..." strips only the outer pair of quotes
cmd = "cmd.exe /d /s /c " & q & q & target & q & args & q
rc = sh.Run(cmd, 0, True)
WScript.Quit rc
