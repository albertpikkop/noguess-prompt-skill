# The route a student's Codex really takes: "irm <install.ps1 URL> | iex", with no
# WA_GATEWAY_SRC, so the installer itself clones ~/.whatsapp-gateway/src the first time and
# git-pulls it the next time. Here the script comes over HTTP from a local server, the clone
# from a local bare repo of this checkout, and the home folder, the repo and the served folder
# all have a space in their path. The installer runs in the given shell (powershell = Windows
# PowerShell 5.1, or pwsh) with stdout and stderr redirected, as Codex runs it.
#   pwsh -File irm-round.ps1 -Shell powershell -NewSrc <this checkout>
param(
  [Parameter(Mandatory)] [string]$Shell,
  [Parameter(Mandatory)] [string]$NewSrc
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'piped.ps1')
function Fail($msg) { Write-Host "FAIL $msg"; exit 1 }
function Ok($msg) { Write-Host "ok   $msg" }
function Invoke-Git([string[]]$argv) {
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $o = (& git @argv 2>&1 | Out-String); if ($LASTEXITCODE -ne 0) { Fail "git $($argv -join ' '): $o" }; return $o.Trim() }
  finally { $ErrorActionPreference = $eap }
}

$root = Join-Path ([IO.Path]::GetTempPath()) ('wa irm ' + [guid]::NewGuid())
$userHome = Join-Path $root 'Student Home'
$bare = Join-Path $root 'bare repo.git'
$served = Join-Path $root 'served files'
$work = Join-Path $root 'upstream work'
New-Item -ItemType Directory -Force -Path $userHome, $served | Out-Null

# The "GitHub" side: a bare repo holding this checkout's HEAD, and the installer served over HTTP.
# A real branch, as on GitHub: CI checks out a detached commit, which a bare clone would copy.
Invoke-Git @('init', '--quiet', '--bare', $bare) | Out-Null
Invoke-Git @('-C', $bare, 'symbolic-ref', 'HEAD', 'refs/heads/main') | Out-Null
Invoke-Git @('-C', $bare, 'config', 'receive.shallowUpdate', 'true') | Out-Null   # CI checks out with depth 1
Invoke-Git @('-C', $NewSrc, 'push', '--quiet', $bare, 'HEAD:refs/heads/main') | Out-Null
Copy-Item (Join-Path $NewSrc 'plugins/whatsapp-gateway/install.ps1') (Join-Path $served 'install.ps1')
$port = Get-Random -Minimum 20000 -Maximum 40000
$py = if (Get-Command python3 -ErrorAction SilentlyContinue) { 'python3' } else { 'python' }
$server = Start-Process -FilePath $py -ArgumentList @('-m', 'http.server', "$port", '--bind', '127.0.0.1', '--directory', "`"$served`"") `
  -PassThru -NoNewWindow -RedirectStandardOutput (Join-Path $root 'http.out.txt') -RedirectStandardError (Join-Path $root 'http.err.txt')
$url = "http://127.0.0.1:$port/install.ps1"
for ($i = 0; $i -lt 50; $i++) { try { Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2 | Out-Null; break } catch { Start-Sleep -Milliseconds 200 } }

$W = Join-Path $userHome '.whatsapp-gateway'
$src = Join-Path $W 'src'
$launcher = Join-Path $W 'launcher/bin/wa-gateway.js'

# One run of the student's line, in a fresh shell whose home is the student home.
function Set-StudentEnv {
  $env:USERPROFILE = $userHome   # Windows: node's home folder, and $HOME in Windows PowerShell
  if ($env:OS -eq 'Windows_NT') {
    $env:HOMEDRIVE = Split-Path -Qualifier $userHome
    $env:HOMEPATH = $userHome.Substring($env:HOMEDRIVE.Length)
  } else { $env:HOME = $userHome }  # Mac and Linux
  $env:CODEX_HOME = Join-Path $userHome '.codex'
  $env:WA_GATEWAY_REPO = $bare
  Remove-Item Env:WA_GATEWAY_SRC -ErrorAction SilentlyContinue
}

function Run-Line($label) {
  Set-StudentEnv
  $cmd = "irm $url | iex"
  $shellArgs = @('-NoProfile', '-Command', $cmd)
  if ($Shell -eq 'powershell') { $shellArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', $cmd) }
  # Read through pipes, as Codex does: it must come back while the service runs on.
  $r = Invoke-PipedOrFail "$label run under $Shell" $Shell $shellArgs 300
  $text = $r.Output
  if ($r.Code -ne 0) { Fail "$label under $Shell exited $($r.Code)" }
  if ($text -notmatch 'Done\. Restart Codex') { Fail "$label under $Shell stopped before the end" }
  return $text
}

try {
  # The shell under test must see the student home (with its space) as $HOME.
  Set-StudentEnv
  $probe = (& $Shell -NoProfile -Command '[Console]::Out.Write($HOME)' | Out-String).Trim()
  if ($probe -ne $userHome) { Fail "$Shell sees HOME as '$probe', not '$userHome'; this round cannot isolate the home" }
  Ok "$Shell sees the student home with a space: $userHome"

  # First run: the installer clones src.
  Run-Line 'first' | Out-Null
  if (-not (Test-Path -LiteralPath (Join-Path $src '.git'))) { Fail 'the first run did not clone src' }
  $first = Invoke-Git @('-C', $src, 'rev-parse', 'HEAD')
  Ok "irm | iex under $Shell cloned src into a home with a space ($first)"
  if (-not (Test-Path -LiteralPath $launcher)) { Fail 'no launcher after the first run' }

  # Upstream moves on, as GitHub does after a release.
  Invoke-Git @('clone', '--quiet', $bare, $work) | Out-Null
  Add-Content -LiteralPath (Join-Path $work 'CHANGELOG.md') -Value "`nirm round marker"
  Invoke-Git @('-C', $work, '-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'commit', '--quiet', '-am', 'test: upstream moves on') | Out-Null
  Invoke-Git @('-C', $work, 'push', '--quiet', 'origin', 'HEAD:refs/heads/main') | Out-Null
  $upstream = Invoke-Git @('-C', $work, 'rev-parse', 'HEAD')

  # Second run: the installer git-pulls src to the new commit; the service keeps serving.
  Run-Line 'second' | Out-Null
  $second = Invoke-Git @('-C', $src, 'rev-parse', 'HEAD')
  if ($second -ne $upstream) { Fail "src is at $second after the pull, not $upstream" }
  if ((Get-Content -Raw -LiteralPath (Join-Path $src 'CHANGELOG.md')) -notmatch 'irm round marker') { Fail 'the pulled change is not in src' }
  Ok "irm | iex under $Shell pulled src forward ($first -> $second)"
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $st = (& node $launcher status 2>$null | Out-String)
  $ErrorActionPreference = $eap
  if ($st -notmatch '"state": "unlinked"' -or $st -notmatch '"enabled": false' -or $st -notmatch '"dailyLimit": "none"') { Fail "status: $st" }
  Ok 'service answers after the update: unlinked, sending off, no daily limit'
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  & node $launcher stop 2>$null | Out-Null
  $ErrorActionPreference = $eap
  Write-Host 'irm round passed'
} finally {
  if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
}
