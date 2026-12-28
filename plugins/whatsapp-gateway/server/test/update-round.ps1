# An update over an old install, the way a student's Codex runs it on Windows: the old gateway
# is installed and its service keeps running; the owner has their own agent folder, a session,
# history, media and a config.json with a BOM and the old cap of 40; then the new installer runs
# in the given shell (powershell = Windows PowerShell 5.1, or pwsh) with stdout and stderr
# redirected. Checks: it finishes, says the limit was lifted, keeps every file it did not
# install, keeps every setting, and the service now runs the new code.
#   pwsh -File update-round.ps1 -Shell powershell -OldSrc <checkout of the old version> [-OldVersion 0.1.0] -NewSrc <this checkout>
# Uses the real home folder: run it on a throwaway CI machine, or with HOME set to a temp folder.
param(
  [Parameter(Mandatory)] [string]$Shell,
  [Parameter(Mandatory)] [string]$OldSrc,
  [string]$OldVersion = '0.1.0',
  [Parameter(Mandatory)] [string]$NewSrc,
  [switch]$NoUserPath   # remove the user's own Path variable first (restored afterwards)
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'piped.ps1')
$W = Join-Path $HOME '.whatsapp-gateway'
$launcher = Join-Path $W 'launcher/bin/wa-gateway.js'
function Fail($msg) { Write-Host "FAIL $msg"; exit 1 }
function Ok($msg) { Write-Host "ok   $msg" }
function Json($rel) { Get-Content -Raw -LiteralPath (Join-Path $W $rel) | ConvertFrom-Json }
function Gw([string[]]$argv) {
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { (& node $launcher @argv 2>$null | Out-String) } finally { $ErrorActionPreference = $eap }
}

# 1. The old version, installed the old way; its service stays running.
$env:WA_GATEWAY_SRC = $OldSrc
# Judged by its running service, not its exit code: the old installer can end on its own PATH bug.
$oldRun = Invoke-Piped 'pwsh' @('-NoProfile', '-File', (Join-Path $OldSrc 'plugins/whatsapp-gateway/install.ps1')) 300
Write-Host ("note old install: ended {0} after {1:N1} s, pipes closed {2} after {3:N1} s, exit {4}" -f $oldRun.Exited, $oldRun.ExitAt, $oldRun.PipesClosed, $oldRun.ClosedAt, $oldRun.Code)
if (-not (Test-Path -LiteralPath (Join-Path $W 'service.json'))) { Fail 'the old install did not start its service' }
$old = Json 'service.json'
if ($old.version -ne $OldVersion) { Fail "the old service is $($old.version), not $OldVersion" }
Ok "old service $($old.version) running, pid $($old.pid)"

# 2. What the owner made: their own agent, a session, history, media, and settings.
$own = @('sunny/settings.json', 'sunny/notes/log.txt', 'auth/keep.txt', 'media/x/photo.jpg')
foreach ($rel in $own) {
  $p = Join-Path $W $rel
  New-Item -ItemType Directory -Force -Path (Split-Path $p) | Out-Null
  [IO.File]::WriteAllText($p, "{`"owner`": `"Test Owner`", `"file`": `"$rel`", `"limit`": 40}")
}
$cfg = '{"sending":{"enabled":true,"dailyCap":40,"allowedChats":["+15550100001"]},"logLevel":"warn","mine":"kept"}'
[IO.File]::WriteAllText((Join-Path $W 'config.json'), $cfg, (New-Object Text.UTF8Encoding($true)))   # with a BOM, as Notepad writes it
$before = $own | ForEach-Object { (Get-FileHash -LiteralPath (Join-Path $W $_)).Hash }
$storeBefore = (Get-Item -LiteralPath (Join-Path $W 'store.db')).Length

# The old service must still be alive at this moment: its process and its /health answer.
function Alive($svc) {
  if (-not (Get-Process -Id $svc.pid -ErrorAction SilentlyContinue)) { return $false }
  try {
    $h = Invoke-RestMethod -Uri "http://127.0.0.1:$($svc.port)/health" -Headers @{ authorization = "Bearer $($svc.token)" } -TimeoutSec 5
    return [bool]$h.ok -and ($h.pid -eq $svc.pid)
  } catch { return $false }
}
if (-not (Alive $old)) { Fail "the old service (pid $($old.pid)) is not alive right before the update" }
Ok "old service alive right before the update (process and /health, pid $($old.pid))"

# 3. The new installer, in the shell under test, output redirected as Codex does.
$savedPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($NoUserPath) { [Environment]::SetEnvironmentVariable('Path', $null, 'User') }
try {
  $env:WA_GATEWAY_SRC = $NewSrc
  $installer = Join-Path $NewSrc 'plugins/whatsapp-gateway/install.ps1'
  $shellArgs = @('-NoProfile', '-File', $installer)
  if ($Shell -eq 'powershell') { $shellArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $installer) }
  # Read through pipes, as Codex does: it must come back while the service runs on.
  $r = Invoke-PipedOrFail "new install under $Shell" $Shell $shellArgs 300
  $out = $r.Output
  if ($r.Code -ne 0) { Fail "the new install under $Shell exited $($r.Code)" }
} finally {
  if ($NoUserPath) { [Environment]::SetEnvironmentVariable('Path', $savedPath, 'User') }
}
if ($out -notmatch 'Daily limit: .*40.*none') { Fail 'the install did not say the old 40 was lifted' }
Ok 'the install said the old 40 was lifted'

# 4. Nothing it did not install changed; every setting kept; sending as the owner left it.
$after = $own | ForEach-Object { (Get-FileHash -LiteralPath (Join-Path $W $_)).Hash }
if (Compare-Object $before $after) { Fail "the owner's own files changed" }
if (-not (Test-Path -LiteralPath (Join-Path $W 'store.db'))) { Fail 'store.db is gone' }
if ((Get-Item -LiteralPath (Join-Path $W 'store.db')).Length -lt $storeBefore) { Fail 'store.db shrank' }
Ok "sunny/, auth/, media/ byte for byte; store.db kept"
$c = Json 'config.json'
if ($c.sending.dailyCap -ne 0 -or $c.sending.enabled -ne $true -or $c.sending.allowedChats[0] -ne '+15550100001' -or
    $c.logLevel -ne 'warn' -or $c.mine -ne 'kept' -or $c.configVersion -ne 2) { Fail "config.json: $($c | ConvertTo-Json -Depth 5)" }
Ok 'config.json: 40 became 0; sending still on; allowlist and other keys kept'

# 5. The service restarted on the new code by itself.
$new = Json 'service.json'
$want = (Get-Content -Raw -LiteralPath (Join-Path $NewSrc 'plugins/whatsapp-gateway/server/package.json') | ConvertFrom-Json).version
if ($new.version -ne $want) { Fail "the service is $($new.version), not $want" }
if ($new.pid -eq $old.pid) { Fail 'the old service was not restarted' }
if (Get-Process -Id $old.pid -ErrorAction SilentlyContinue) { Fail "the old service (pid $($old.pid)) is still running" }
if (-not (Alive $new)) { Fail 'the new service does not answer /health' }
$st = Gw @('status')
if ($st -notmatch '"dailyLimit": "none"' -or $st -notmatch "`"version`": `"$want`"") { Fail "status: $st" }
Ok "service restarted: pid $($old.pid) -> $($new.pid), version $want, no daily limit"
if ($NoUserPath -and -not ([Environment]::GetEnvironmentVariable('Path', 'User') -eq $savedPath)) { Fail 'the user Path was not restored' }
Gw @('stop') | Out-Null
Write-Host 'update round passed'
