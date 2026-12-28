# The assistant on Windows, the way a student's Codex drives it: Windows PowerShell 5.1, every
# command read through a pipe (it must end and close its output while the assistant keeps
# running), a home folder with a space in it, and a fake codex installed the way npm installs it.
#   pwsh -File assistant-round.ps1 -Shell powershell -Src <this checkout>
# Nothing links to WhatsApp: the gateway stays unlinked.
param(
  [Parameter(Mandatory)] [string]$Shell,
  [Parameter(Mandatory)] [string]$Src,
  [int]$TimeoutSec = 300
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'piped.ps1')
function Fail($msg) { Write-Host "FAIL $msg"; exit 1 }
function Ok($msg) { Write-Host "ok   $msg" }

$h = Join-Path $env:RUNNER_TEMP 'Student Home'
New-Item -ItemType Directory -Force -Path $h | Out-Null
$env:USERPROFILE = $h; $env:HOME = $h
$env:APPDATA = Join-Path $h 'AppData\Roaming'
$env:WA_GATEWAY_HOME = Join-Path $h '.whatsapp-gateway'
$env:CODEX_HOME = Join-Path $h '.codex'
$env:WA_GATEWAY_SRC = $Src
$W = $env:WA_GATEWAY_HOME

# A fake codex, installed the way npm installs the real one (codex.cmd + node_modules).
$npm = Join-Path $h 'npm'
$bin = Join-Path $npm 'node_modules\@openai\codex\bin'
New-Item -ItemType Directory -Force -Path $bin | Out-Null
Copy-Item (Join-Path $Src 'plugins/whatsapp-gateway/server/test/fixtures/fake-codex.mjs') (Join-Path $bin 'codex.js')
Set-Content -NoNewline -Path (Join-Path $bin 'package.json') -Value '{"type":"module"}'
Set-Content -NoNewline -Path (Join-Path $npm 'codex.cmd') -Value "@echo off`r`nnode `"%~dp0node_modules\@openai\codex\bin\codex.js`" %*`r`n"
$codex = Join-Path $npm 'codex.cmd'

function Piped([string]$label, [string]$command) {
  $argv = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', $command)
  if ($Shell -eq 'pwsh') { $argv = @('-NoProfile', '-Command', $command) }
  return Invoke-PipedOrFail $label $Shell $argv $TimeoutSec
}

$installer = Join-Path $Src 'plugins/whatsapp-gateway/install.ps1'
$r = Piped 'install.ps1' "& '$installer'"
if ($r.Output -notmatch 'Done\. Restart Codex') { Fail "install.ps1 stopped before the end:`n$($r.Output)" }
$wa = Join-Path $W 'bin\wa-assistant.cmd'
if (-not (Test-Path -LiteralPath $wa)) { Fail 'the installer did not write wa-assistant.cmd' }
Ok 'the installer wrote wa-assistant.cmd'

# No 550 MB speech model on a CI machine.
New-Item -ItemType Directory -Force -Path (Join-Path $W 'assistant') | Out-Null
Set-Content -NoNewline -Path (Join-Path $W 'assistant\settings.json') -Value '{"voice":{"autoSetup":false}}'

$r = Piped 'wa-assistant on' "& '$wa' on --name 'Test Helper' --codex '$codex'"
if ($r.Output -notmatch '"Test Helper" is on \(pid (\d+)\)') { Fail "on did not say it is on:`n$($r.Output)" }
$daemonPid = [int]$Matches[1]
Ok "on came back through the pipe in $([math]::Round($r.ClosedAt, 1)) s"
Start-Sleep -Seconds 3
if (-not (Get-Process -Id $daemonPid -ErrorAction SilentlyContinue)) { Fail "the assistant (pid $daemonPid) is not running after on returned" }
Ok "the assistant runs on after the command ended (pid $daemonPid)"

$startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\WhatsApp assistant.cmd'
if (-not (Test-Path -LiteralPath $startup)) { Fail 'no Startup entry' }
Ok 'it starts at login (Startup folder, no administrator rights)'

$r = Piped 'wa-assistant status' "& '$wa' status"
if ($r.Output -notmatch '"running": true') { Fail "status does not say running:`n$($r.Output)" }

# What the Startup entry runs at login: the gateway service, then the assistant.
$r = Piped 'wa-assistant ensure (the login start)' "& '$wa' ensure"
Ok 'the login start returned'

$r = Piped 'wa-assistant check' "& '$wa' check --quick"
foreach ($want in @('Codex is here and signed in with your ChatGPT plan', 'WhatsApp is not linked to this computer', 'The assistant is running', 'It starts by itself when you log in')) {
  if ($r.Output -notmatch [regex]::Escape($want)) { Fail "check does not say '$want':`n$($r.Output)" }
}
Ok 'check says in plain words what works and what is missing'

# A spoken answer with Windows' own voice, Hindi text through a UTF-8 file. Which voice the
# runner has is printed (Windows Server has no Hindi voice; a student's Windows 11 may).
$js = @"
import { Voice } from './src/assistant/voice.js'
import { assistantPaths, SETTINGS_DEFAULTS } from './src/assistant/home.js'
const v = new Voice({ P: assistantPaths(), settings: SETTINGS_DEFAULTS })
const t = Date.now()
const r = await v.speak('नमस्ते, आज तीन ऑर्डर आए। Total 4,250 rupees.')
const fs = await import('node:fs')
console.log('SPOKEN ' + JSON.stringify({ voice: r.voice, bytes: fs.statSync(r.file).size, ms: Date.now() - t }))
"@
$probe = Join-Path (Join-Path $Src 'plugins/whatsapp-gateway/server') 'tts-probe.mjs'
Set-Content -Path $probe -Value $js -Encoding UTF8
Push-Location (Join-Path $Src 'plugins/whatsapp-gateway/server')
try { $out = & node $probe 2>&1 | Out-String } finally { Pop-Location; Remove-Item $probe -Force }
if ($out -notmatch 'SPOKEN (\{.*\})') { Fail "the spoken answer failed:`n$out" }
$sp = $Matches[1] | ConvertFrom-Json
if ($sp.bytes -lt 1000) { Fail "the spoken answer is empty: $out" }
Ok "a spoken answer was made in $($sp.ms) ms with: $($sp.voice)"

$r = Piped 'wa-assistant off' "& '$wa' off"
if ($r.Output -notmatch 'is off') { Fail "off did not say off:`n$($r.Output)" }
Start-Sleep -Seconds 2
if (Get-Process -Id $daemonPid -ErrorAction SilentlyContinue) { Fail 'the assistant still runs after off' }
if (Test-Path -LiteralPath $startup) { Fail 'the Startup entry is still there after off' }
if (-not (Test-Path -LiteralPath (Join-Path $W 'assistant\memory.md'))) { Fail 'off removed the memory' }
Ok 'off stops it and removes the login start; memory stays'

& (Join-Path $W 'bin\wa-gateway.cmd') stop | Out-Null
Write-Host 'assistant round passed'
