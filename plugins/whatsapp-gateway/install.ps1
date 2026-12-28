# WhatsApp gateway: set up on Windows (PowerShell) for Codex, and the wa-gateway command.
#   irm https://raw.githubusercontent.com/albertpikkop/noguess-prompt-skill/main/plugins/whatsapp-gateway/install.ps1 | iex
# Claude Code users can install the plugin instead (see README); set $env:WA_GATEWAY_CLAUDE = '1'
# before running this to also register the MCP server with Claude Code directly.
$ErrorActionPreference = 'Stop'

function Have($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }

# Run a program and return its exit code. Its output (stdout and stderr) is shown as plain text.
# Windows PowerShell 5.1 turns a program's stderr into errors when stderr is redirected (as Codex
# runs it), and 'Stop' would end the script on git's or node's progress lines; so stderr is
# never treated as an error here, and only the exit code says whether it worked.
function Invoke-Native([string]$exe, [string[]]$argv) {
  $eap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & $exe @argv 2>&1 | ForEach-Object {
      if ($_ -is [System.Management.Automation.ErrorRecord]) { Write-Host $_.Exception.Message } else { Write-Host $_ }
    }
    return $LASTEXITCODE
  } finally { $ErrorActionPreference = $eap }
}

# Run a program and return its stdout as one trimmed string ('' when it fails).
function Get-NativeOutput([string]$exe, [string[]]$argv) {
  $eap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = & $exe @argv 2>$null
    if ($LASTEXITCODE -ne 0) { return '' }
    return (($out | Out-String).Trim())
  } catch { return '' } finally { $ErrorActionPreference = $eap }
}

if (-not (Have 'node')) { throw 'Node.js is missing. Install the LTS: winget install OpenJS.NodeJS.LTS  (then open a new PowerShell and run this again)' }
$major = 0
[void][int]::TryParse((Get-NativeOutput 'node' @('-p', "process.versions.node.split('.')[0]")), [ref]$major)
if ($major -lt 20) { throw "Node.js 20 or newer is needed (found $(Get-NativeOutput 'node' @('-v'))). winget upgrade OpenJS.NodeJS.LTS" }
if (-not (Have 'git')) { throw 'Git is missing. Install it: winget install Git.Git  (then open a new PowerShell and run this again)' }

$home_ = Join-Path $HOME '.whatsapp-gateway'
$repo = if ($env:WA_GATEWAY_REPO) { $env:WA_GATEWAY_REPO } else { 'https://github.com/albertpikkop/noguess-prompt-skill' }  # WA_GATEWAY_REPO: for tests only
$src = Join-Path $home_ 'src'
if ($env:WA_GATEWAY_SRC) {
  $src = $env:WA_GATEWAY_SRC   # a local checkout (tests, or an offline copy)
} elseif (Test-Path (Join-Path $src '.git')) {
  # Fast-forward only: local edits are never thrown away, and old code is never reinstalled.
  if ((Invoke-Native 'git' @('-C', $src, 'pull', '--ff-only', '--quiet')) -ne 0) {
    throw "Could not update $src (git pull failed: no internet, or files in that folder were changed by hand). Nothing was installed or changed. Check the internet and run this line again; if it still fails, move that src folder away and run it again."
  }
} else {
  New-Item -ItemType Directory -Force -Path $home_ | Out-Null
  if ((Invoke-Native 'git' @('clone', '--depth', '1', '--quiet', $repo, $src)) -ne 0) {
    throw 'Could not download the gateway (git clone failed). Check the internet and run this line again.'
  }
}

if (-not (Have 'ffmpeg')) {
  Write-Host 'Note: ffmpeg is not installed. Videos will go without thumbnails and audio as a file, not a voice note.'
  Write-Host '      To add it: winget install Gyan.FFmpeg   (then open a new terminal)'
}

$cli = Join-Path $src 'plugins/whatsapp-gateway/server/bin/wa-gateway.js'
$flags = @('install', '--codex')
if ($env:WA_GATEWAY_CLAUDE -eq '1') { $flags += '--claude' }
if ((Invoke-Native 'node' (@($cli) + $flags)) -ne 0) { throw 'The install did not finish; the lines above say why.' }

$bin = Join-Path $home_ 'bin'
# A user may have no Path of their own yet: then it is created with just this folder.
$userPath = [string][Environment]::GetEnvironmentVariable('Path', 'User')
if (-not ($userPath -split ';' | Where-Object { $_ -eq $bin })) {
  try {
    [Environment]::SetEnvironmentVariable('Path', ($userPath.TrimEnd(';') + ';' + $bin).TrimStart(';'), 'User')
    Write-Host "Added $bin to your PATH. Open a new terminal to use the wa-gateway command."
  } catch {
    Write-Host "Could not add $bin to your PATH ($($_.Exception.Message)). Use the full path: $bin\wa-gateway.cmd"
  }
}
Write-Host ''
Write-Host 'Done. Restart Codex, then ask it: "link my WhatsApp". Or in a new terminal: wa-gateway link'
