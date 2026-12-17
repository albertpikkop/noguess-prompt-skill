# WhatsApp gateway: set up on Windows (PowerShell) for Codex, and the wa-gateway command.
#   irm https://raw.githubusercontent.com/albertpikkop/noguess-prompt-skill/main/plugins/whatsapp-gateway/install.ps1 | iex
# Claude Code users can install the plugin instead (see README); set $env:WA_GATEWAY_CLAUDE = '1'
# before running this to also register the MCP server with Claude Code directly.
$ErrorActionPreference = 'Stop'

function Have($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }

if (-not (Have 'node')) { throw 'Node.js is missing. Install the LTS: winget install OpenJS.NodeJS.LTS  (then open a new PowerShell and run this again)' }
$major = [int]((node -p "process.versions.node.split('.')[0]").Trim())
if ($major -lt 20) { throw "Node.js 20 or newer is needed (found $(node -v)). winget upgrade OpenJS.NodeJS.LTS" }
if (-not (Have 'git')) { throw 'Git is missing. Install it: winget install Git.Git  (then open a new PowerShell and run this again)' }

$home_ = Join-Path $HOME '.whatsapp-gateway'
$src = Join-Path $home_ 'src'
if ($env:WA_GATEWAY_SRC) {
  $src = $env:WA_GATEWAY_SRC   # a local checkout (tests, or an offline copy)
} elseif (Test-Path (Join-Path $src '.git')) {
  git -C $src pull --ff-only --quiet
} else {
  New-Item -ItemType Directory -Force -Path $home_ | Out-Null
  git clone --depth 1 --quiet https://github.com/albertpikkop/noguess-prompt-skill $src
}

if (-not (Have 'ffmpeg')) {
  Write-Host 'Note: ffmpeg is not installed. Videos will go without thumbnails and audio as a file, not a voice note.'
  Write-Host '      To add it: winget install Gyan.FFmpeg   (then open a new terminal)'
}

$cli = Join-Path $src 'plugins\whatsapp-gateway\server\bin\wa-gateway.js'
$flags = @('install', '--codex')
if ($env:WA_GATEWAY_CLAUDE -eq '1') { $flags += '--claude' }
node $cli @flags
if ($LASTEXITCODE -ne 0) { throw 'The install did not finish; the lines above say why.' }

$bin = Join-Path $home_ 'bin'
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if (-not ($userPath -split ';' | Where-Object { $_ -eq $bin })) {
  [Environment]::SetEnvironmentVariable('Path', ($userPath.TrimEnd(';') + ';' + $bin).TrimStart(';'), 'User')
  Write-Host "Added $bin to your PATH. Open a new terminal to use the wa-gateway command."
}
Write-Host ''
Write-Host 'Done. Restart Codex, then ask it: "link my WhatsApp". Or in a new terminal: wa-gateway link'
