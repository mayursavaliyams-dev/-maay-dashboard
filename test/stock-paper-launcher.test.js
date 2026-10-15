'use strict';
/** @test:integration @test:regression @test:failure
 * Windows PowerShell 5 parses the real launcher. ONLY its function definition
 * executes, with process/CIM/logging fully stubbed and a dummy process key.
 * Never executes the launcher body, User-key lookup, real launch or scheduler. */
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path'),{spawnSync}=require('child_process');
if(process.platform!=='win32'){console.log('stock-paper-launcher: Windows PowerShell test skipped');process.exit(0);}
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'stock-paper-launcher-'));
const ps=String.raw`param([string]$Launcher)
$ErrorActionPreference='Stop'
$script:checks=0
function Assert([bool]$Pass,[string]$Label) { if(-not $Pass){throw $Label};$script:checks++ }
$tokens=$null;$errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($Launcher,[ref]$tokens,[ref]$errors)
Assert ($errors.Count -eq 0) 'Real launcher parses on Windows PowerShell'
$fn=$ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Start-IfMissing'},$true)
Assert ($null -ne $fn) 'Exact real function found'
. ([scriptblock]::Create($fn.Extent.Text))
$Root=$PSScriptRoot;$LogDir=$PSScriptRoot
$script:logged=@();$script:creates=0;$script:attached=0;$script:cimFail=$false
function Add-Content {param($Path,$Value) $script:logged += [string]$Value}
function Write-Host {param($Object) $script:logged += [string]$Object}
function New-CimInstance {param($ClassName,[switch]$ClientOnly,$Property) $script:startup=$Property;return [pscustomobject]@{Fake=$true}}
function Invoke-CimMethod {param($ClassName,$MethodName,$Arguments) $script:creates++;$script:launchArgs=$Arguments;if($script:cimFail){throw 'fixture failure fixture-only-not-a-key'};return [pscustomobject]@{ReturnValue=0}}
function Start-Process {param($FilePath,$ArgumentList,$WorkingDirectory,$WindowStyle) $script:attached++;$script:fallback=@{File=$FilePath;Args=$ArgumentList;Directory=$WorkingDirectory;Style=$WindowStyle;Key=[Environment]::GetEnvironmentVariable('OPENAI_API_KEY','Process')}}
Assert ([Environment]::GetEnvironmentVariable('OPENAI_API_KEY','Process') -eq 'fixture-only-not-a-key') 'Only dummy process key is available to server branch'
$running=@([pscustomobject]@{CommandLine='node mcp-server.js';ProcessId=1234})
Start-IfMissing -Match 'server.js' -Title 'fixture' -Command 'node server.js' -Log 'server.log'
Assert ($script:creates -eq 1 -and $script:attached -eq 0) 'MCP decoy does not block detached server launch'
Assert ($script:startup.ShowWindow -eq 0) 'Detached window is hidden'
Assert ($script:startup.EnvironmentVariables -contains 'OPENAI_API_KEY=fixture-only-not-a-key') 'Server CIM environment explicitly carries dummy key'
Assert ($script:launchArgs.CurrentDirectory -eq $Root) 'Detached working directory retained'
Assert (-not ($script:launchArgs.CommandLine -match 'fixture-only')) 'Key is absent from process command line'
Assert (-not (($script:logged -join ' ') -match 'fixture-only')) 'Success logs contain no key'
$running=@([pscustomobject]@{CommandLine='node server.js';ProcessId=4321})
Start-IfMissing -Match 'server.js' -Title 'fixture' -Command 'node server.js' -Log 'server.log'
Assert ($script:creates -eq 1 -and $script:attached -eq 0) 'Existing server skips all process creation'
$running=@();$script:cimFail=$true
Start-IfMissing -Match 'server.js' -Title 'fixture' -Command 'node server.js' -Log 'server.log'
Assert ($script:attached -eq 1 -and $script:fallback.Style -eq 'Hidden') 'Detached failure uses hidden fallback'
Assert ($script:fallback.Key -eq 'fixture-only-not-a-key') 'Fallback receives dummy process key in memory'
Assert ([Environment]::GetEnvironmentVariable('OPENAI_API_KEY','Process') -eq 'fixture-only-not-a-key') 'Fallback restores prior process environment'
Assert (-not (($script:logged -join ' ') -match 'fixture-only')) 'Failure exception containing dummy key is not logged'
$script:cimFail=$false
Start-IfMissing -Match 'warehouse-api.js' -Title 'fixture' -Command 'node warehouse-api.js' -Log 'warehouse.log'
Assert (-not $script:startup.ContainsKey('EnvironmentVariables')) 'Helper gets no explicit key environment block'
Assert ($script:startup.ShowWindow -eq 0) 'Helper remains hidden'
[Console]::WriteLine(('stock-paper-launcher: {0} assertions passed' -f $script:checks))
`;
try{
  const file=path.join(TMP,'fixture.ps1');fs.writeFileSync(file,ps);
  // Minimal nonsecret environment, not the parent application's credentials.
  const env={};for(const k of ['SystemRoot','WINDIR','PATH','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','COMSPEC'])if(process.env[k])env[k]=process.env[k];
  env.OPENAI_API_KEY='fixture-only-not-a-key';
  const r=spawnSync('powershell',['-NoProfile','-ExecutionPolicy','Bypass','-File',file,path.join(__dirname,'../start-bot.ps1')],{encoding:'utf8',timeout:30000,windowsHide:true,env});
  assert.strictEqual(r.status,0,(r.stderr||r.stdout||'').slice(-1500));
  assert.ok(/16 assertions passed/.test(r.stdout),'all isolated launcher assertions ran');console.log(r.stdout.trim());
}finally{if(!path.resolve(TMP).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('unsafe temp cleanup');fs.rmSync(TMP,{recursive:true,force:true});}
