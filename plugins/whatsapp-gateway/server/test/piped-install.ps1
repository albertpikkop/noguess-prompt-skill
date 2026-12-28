# The installer read through a pipe, as Codex reads a command: it must come back (end, and close
# its output) within the time limit while the gateway service it started keeps running.
#   pwsh -File piped-install.ps1 -Shell powershell -Src <this checkout>
# Uses the real home folder: run it on a throwaway CI machine, or with HOME set to a temp folder.
param(
  [Parameter(Mandatory)] [string]$Shell,
  [Parameter(Mandatory)] [string]$Src,
  [int]$TimeoutSec = 300
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'piped.ps1')
function Fail($msg) { Write-Host "FAIL $msg"; exit 1 }

$env:WA_GATEWAY_SRC = $Src
$installer = Join-Path $Src 'plugins/whatsapp-gateway/install.ps1'
$shellArgs = @('-NoProfile', '-File', $installer)
if ($Shell -eq 'powershell') { $shellArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $installer) }
$r = Invoke-PipedOrFail "install.ps1 under $Shell" $Shell $shellArgs $TimeoutSec
if ($r.Code -ne 0) { Fail "install.ps1 under $Shell exited $($r.Code)" }
if ($r.Output -notmatch 'Done\. Restart Codex') { Fail "install.ps1 under $Shell stopped before the end" }

# The service it started must still run after the installer has gone.
$W = Join-Path $HOME '.whatsapp-gateway'
$svc = Get-Content -Raw -LiteralPath (Join-Path $W 'service.json') | ConvertFrom-Json
if (-not (Get-Process -Id $svc.pid -ErrorAction SilentlyContinue)) { Fail "the service (pid $($svc.pid)) is not running after the install" }
try {
  $h = Invoke-RestMethod -Uri "http://127.0.0.1:$($svc.port)/health" -Headers @{ authorization = "Bearer $($svc.token)" } -TimeoutSec 5
} catch { Fail "the service does not answer /health: $($_.Exception.Message)" }
if (-not $h.ok) { Fail 'the service /health is not ok' }
Write-Host "ok   the service runs on after the installer returned (pid $($svc.pid))"
Write-Host 'piped install round passed'
