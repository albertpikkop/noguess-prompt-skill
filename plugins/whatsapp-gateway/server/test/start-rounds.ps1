# Starting the gateway service on Windows (or anywhere pwsh runs):
#   1. a start that fails (a broken config.json) comes back with the reason, writes it to
#      logs/service.out.log, and leaves no service running;
#   2. starts at the same moment give one service: from a clean state, after a killed service and
#      with leftover lock files, $Rounds rounds each.
#   pwsh -File start-rounds.ps1 -Server <plugins/whatsapp-gateway/server, with npm ci done> [-Rounds 3]
param([Parameter(Mandatory)] [string]$Server, [int]$Rounds = 3)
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

# 2. Starts at the same moment, from a clean state, after a killed service (Stop-Process -Force:
#    the service gets no chance to clean up) and with leftover lock files, several rounds each.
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
function WaitNoService { for ($i = 0; $i -lt 100 -and (ServiceProcesses).Count -ne 0; $i++) { Start-Sleep -Milliseconds 200 } }

$h2 = NewHome
$env:WA_GATEWAY_HOME = $h2
try {
  foreach ($round in 1..$Rounds) {
    foreach ($state in 'clean', 'killed', 'leftover') {
      $pids = StartAtOnce 4
      $unique = @($pids | Sort-Object -Unique)
      if ($unique.Count -ne 1) { Fail "$state round ${round}: the starts report different services: $($pids -join ', ')" }
      # the others leave once they find the lock held (they wait a few seconds for it first)
      for ($i = 0; $i -lt 75 -and (ServiceProcesses).Count -gt 1; $i++) { Start-Sleep -Milliseconds 200 }
      $running = ServiceProcesses
      if ($running.Count -ne 1 -or $running[0] -ne $unique[0]) { Fail "$state round ${round}: expected one service ($($unique[0])), running: $($running -join ', ')" }
      Ok "$state round ${round}: four starts at once gave one service (pid $($unique[0]))"
      if ($state -eq 'clean') {
        Stop-Process -Id $unique[0] -Force   # leaves service.json and the lock file behind
      } else {
        StopService $h2
      }
      WaitNoService
      if ((ServiceProcesses).Count -ne 0) { Fail "$state round ${round}: the service did not end" }
      if ($state -eq 'killed') {
        # what a crash in the middle of a write leaves, and the start lock of an earlier build
        [IO.File]::WriteAllBytes((Join-Path $h2 'service.lock-journal'), [byte[]]::new(512))
        Set-Content -LiteralPath (Join-Path $h2 'service-start.lock') -Value '{"pid":1,"at":0}'
      }
    }
  }
} finally {
  StopService $h2
}

# 3. "wa-gateway stop" and then "start" at once, 20 times: the service shutting down still holds
#    the lock for a moment after it removed service.json; the new one must wait for it, not leave.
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
