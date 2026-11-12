$ErrorActionPreference = "Continue"
$names = @(
  "Expiry-Friday-5x EVENTS-EOD",
  "Expiry-Friday-5x EVENTS-PREOPEN",
  "Expiry-Friday-5x opening-drive-forward",
  "Expiry-Friday-5x OUTLOOK-EARLY",
  "Expiry-Friday-5x OUTLOOK-EVENING",
  "Expiry-Friday-5x OUTLOOK-MEASURE",
  "Expiry-Friday-5x OUTLOOK-MORNING",
  "Expiry-Friday-5x RESULTS-WATCH",
  "Expiry-Friday-5x results-watch-enable",
  "Expiry-Friday-5x watchdog"
)
foreach ($name in $names) {
  Write-Output "############### $name"
  try {
    $t = Get-ScheduledTask -TaskName $name
    # Action
    foreach ($a in $t.Actions) {
      Write-Output ("ACTION execute=" + $a.Execute + " args=[" + $a.Arguments + "] workdir=[" + $a.WorkingDirectory + "]")
    }
    # Triggers (raw XML for full fidelity)
    foreach ($tr in $t.Triggers) {
      $xml = [xml]([System.Xml.Serialization.XmlSerializer]::new($tr.GetType(), [System.Xml.XmlNode].Type.FullName) | Out-Null)
    }
    $x = Export-ScheduledTask -TaskName $name
    # Print only Triggers + Settings blocks
    $trig = [regex]::Match($x, '(?s)<Triggers>.*?</Triggers>')
    $set  = [regex]::Match($x, '(?s)<Settings>.*?</Settings>')
    if ($trig.Success) { Write-Output $trig.Value }
    if ($set.Success)  { Write-Output $set.Value }
  } catch {
    Write-Output ("ERR: " + $_.Exception.Message)
  }
  Write-Output ""
}
