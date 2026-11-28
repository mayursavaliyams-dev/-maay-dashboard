$u = [Environment]::GetEnvironmentVariable('OPENAI_API_KEY','User')
$p = [Environment]::GetEnvironmentVariable('OPENAI_API_KEY','Process')
if ($u) { Write-Output ("User-level OPENAI_API_KEY: SET (" + $u.Length + " chars, prefix " + $u.Substring(0,[Math]::Min(3,$u.Length)) + "...)") } else { Write-Output "User-level OPENAI_API_KEY: NOT SET" }
if ($p) { Write-Output ("Process-level OPENAI_API_KEY: SET (" + $p.Length + " chars)") } else { Write-Output "Process-level OPENAI_API_KEY: NOT SET" }
$machine = [Environment]::GetEnvironmentVariable('OPENAI_API_KEY','Machine')
if ($machine) { Write-Output ("Machine-level OPENAI_API_KEY: SET") } else { Write-Output "Machine-level OPENAI_API_KEY: NOT SET" }
