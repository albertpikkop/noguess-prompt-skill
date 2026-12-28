# Starting the gateway service on Windows (or anywhere pwsh runs):
#   1. a start that fails (a broken config.json) comes back with the reason, writes it to
#      logs/service.out.log, and leaves no service running;
#   2. "wa-gateway stop" and then "start" at once, 20 times, give a new service every time.
#   pwsh -File start-rounds.ps1 -Server <plugins/whatsapp-gateway/server, with npm ci done>
param([Parameter(Mandatory)] [string]$Server)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'piped.ps1')
function Fail($msg) { Write-Host "FAIL $msg"; exit 1 }
function Ok($msg) { Write-Host "ok   $msg" }
$cli = Join-Path $Server 'bin/wa-gateway.js'
$node = (Get-Command node).Source
$env:WA_GATEWAY_APP_DIR = $Server

# Windows (a clean CI runner): every node.exe running service.js. Elsewhere: only the ones with our
# temporary home in their environment, so a gateway the machine already runs is left out.
function ServiceProcesses {
  if ($env:OS -eq 'Windows_NT') {
    return @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like '*service.js*' } | ForEach-Object { [int]$_.ProcessId })
  }
  return @(/bin/ps -AEwwo pid=,command= | Where-Object { $_ -like '*service.js*' -and $_ -like "*WA_GATEWAY_HOME=$($env:WA_GATEWAY_HOME)*" } | ForEach-Object { [int](($_.Trim() -split '\s+')[0]) })
}
function NewHome { $h = Join-Path ([IO.Path]::GetTempPath()) ('wa start ' + [guid]::NewGuid()); New-Item -ItemType Directory -Path $h | Out-Null; return $h }
function StopService($h) { $env:WA_GATEWAY_HOME = $h; [void](Invoke-Piped $node @($cli, 'stop') 60) }

# 1. A failing start.
$h1 = NewHome
Set-Content -LiteralPath (Join-Path $h1 'config.json') -Value '{ broken'
$env:WA_GATEWAY_HOME = $h1
if ((ServiceProcesses).Count -ne 0) { Fail "a gateway service is already running before the rounds: $(ServiceProcesses)" }
$r = Invoke-PipedOrFail 'wa-gateway start with a broken config.json' $node @($cli, 'start') 120
if ($r.Code -eq 0) { Fail 'the failing start reported success' }
if ($r.Output -notmatch 'config\.json is not valid JSON') { Fail "the failing start did not say why: $($r.Output)" }
Ok 'the failing start came back with the reason'
$outLog = Join-Path $h1 'logs/service.out.log'
if (-not (Test-Path -LiteralPath $outLog)) { Fail 'no service.out.log' }
$text = Get-Content -Raw -LiteralPath $outLog
if ($text -notmatch 'could not start' -or $text -notmatch 'config\.json is not valid JSON') { Fail "service.out.log does not hold the reason: '$text'" }
Ok 'service.out.log holds the reason'
Start-Sleep -Seconds 1
if ((ServiceProcesses).Count -ne 0) { Fail "a service is still running after the failing start: $(ServiceProcesses)" }
Ok 'no service left running'

# Runs n starts at the same moment through pipes and returns the pid each one reports.
function StartAtOnce([int]$n) {
  $procs = foreach ($i in 1..$n) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo($node)
    $psi.Arguments = "`"$cli`" start"
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    [pscustomobject]@{ P = $p; Out = $p.StandardOutput.ReadToEndAsync(); Err = $p.StandardError.ReadToEndAsync() }
  }
  $pids = @()
  foreach ($x in $procs) {
    if (-not $x.P.WaitForExit(120000)) { Fail 'a start did not come back within 120 s' }
    $out = $x.Out.Result + $x.Err.Result
    if ($x.P.ExitCode -ne 0) { Fail "a start failed: $out" }
    $pids += ($x.Out.Result | ConvertFrom-Json).pid
  }
  return ,$pids
}

# 2. "wa-gateway stop" and then "start" at once, 20 times: a new service every time.
$h3 = NewHome
$env:WA_GATEWAY_HOME = $h3
try {
  $prev = (StartAtOnce 1)[0]
  foreach ($try in 1..20) {
    $s = Invoke-Piped $node @($cli, 'stop') 60
    if ($s.Output -notmatch 'Stopped') { Fail "try ${try}: stop said: $($s.Output)" }
    $now = (StartAtOnce 1)[0]
    if ($now -eq $prev) { Fail "try ${try}: start reported the stopped service ($now)" }
    $running = ServiceProcesses
    if ($running.Count -ne 1 -or $running[0] -ne $now) { Fail "try ${try}: expected one service ($now), running: $($running -join ', ')" }
    $prev = $now
  }
  Ok 'stop and then start at once, 20 times: a new service every time'
} finally {
  StopService $h3
}
Write-Host 'start rounds passed'
