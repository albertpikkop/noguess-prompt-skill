# Tests for install.ps1, run on a Windows runner in CI: powershell -File scripts/test_install.ps1
# No network: the two outside repos are made-up local git repos (GT_KIT_GIT_BASE), and
# CODEX_HOME is a throwaway folder.
$ErrorActionPreference = 'Stop'
$Root = Split-Path $PSScriptRoot -Parent
$script:Failed = 0
$env:GIT_AUTHOR_NAME = 't'; $env:GIT_AUTHOR_EMAIL = 't@example.com'
$env:GIT_COMMITTER_NAME = 't'; $env:GIT_COMMITTER_EMAIL = 't@example.com'

$RawToReel = @('references/raw-to-reel.md', 'template/raw-to-reel/README.md')
$Meta = @('meta-growth-system', 'build-meta-ads', 'connect-meta-whatsapp', 'create-meta-content')

function New-FakeRepo($Base, $Name, $Skills, $Extra = @()) {
  $d = Join-Path $Base $Name
  foreach ($s in $Skills) {
    New-Item -ItemType Directory -Force -Path (Join-Path $d "skills/$s") | Out-Null
    Set-Content -LiteralPath (Join-Path $d "skills/$s/SKILL.md") -Value "---`nname: $s`ndescription: test`n---"
    foreach ($f in $Extra) {
      New-Item -ItemType Directory -Force -Path (Split-Path (Join-Path $d "skills/$s/$f") -Parent) | Out-Null
      Set-Content -LiteralPath (Join-Path $d "skills/$s/$f") -Value 'test'
    }
  }
  git -C $d init -q -b main; git -C $d add -A; git -C $d commit -q -m start
  if ($LASTEXITCODE -ne 0) { throw "fake repo $Name failed" }
}

function New-Case([bool]$WithRawToReel = $true) {
  $t = Join-Path ([IO.Path]::GetTempPath()) ('install-test-' + [guid]::NewGuid())
  $extra = if ($WithRawToReel) { $RawToReel } else { @() }
  New-FakeRepo (Join-Path $t 'git') 'remotion-ffmpeg-video-skill' @('remotion-ffmpeg-video') $extra
  New-FakeRepo (Join-Path $t 'git') 'meta-growth-system-skill' $Meta
  $env:CODEX_HOME = Join-Path $t 'codex'
  $env:WA_GATEWAY_HOME = Join-Path $t 'wa'
  $env:GT_KIT_GIT_BASE = 'file:///' + ((Join-Path $t 'git') -replace '\\', '/')
  return $t
}

function Invoke-Install {
  $ErrorActionPreference = 'Continue'
  $out = & (Get-Process -Id $PID).Path -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root 'install.ps1') 2>&1 | Out-String
  return @{ Code = $LASTEXITCODE; Out = $out }
}

function Check($Name, $Ok, $R) {
  if ($Ok) { Write-Host "ok   $Name" } else { $script:Failed++; Write-Host "FAIL $Name"; if ($R) { Write-Host $R.Out } }
}

# A fresh install, then a re-run that replaces the kit's own folders.
$t = New-Case; $skills = Join-Path $t 'codex/skills'
$r = Invoke-Install
$names = (Get-ChildItem -Directory $skills).Name
$want = @('noguess', 'business-blueprint', 'first-mvp', 'run-meta-ads', 'simple-english', 'build-first-crm-sheets', 'quote-from-note',
  'daily-crm-report', 'listing-and-whatsapp-link', 'one-page-website', 'remotion-ffmpeg-video', 'whatsapp-gateway',
  'growtricity-ai-lab', 'keep-improving') + $Meta
Check 'fresh install: exit 0 and every skill' (($r.Code -eq 0) -and (-not (Compare-Object @($names | Sort-Object) @($want | Sort-Object)))) $r
Check 'the video skill keeps its Raw to Reel reference and template' (@($RawToReel | Where-Object { -not (Test-Path (Join-Path $skills "remotion-ffmpeg-video/$_")) }).Count -eq 0) $null
Check 'keep-improving keeps its script' (Test-Path (Join-Path $skills 'keep-improving/scripts/keep-improving.mjs')) $null
$toml = Join-Path $t 'codex/config.toml'
Check 'WhatsApp gateway MCP server registered for Codex, launcher in place' ((Test-Path $toml) -and ((Get-Content -Raw $toml) -match '\[mcp_servers\.whatsapp-gateway\]') -and (Test-Path (Join-Path $t 'wa/launcher/bin/wa-gateway.js'))) $r
Check 'WhatsApp gateway: nothing installed or started yet (lazy)' (-not (Test-Path (Join-Path $t 'wa/app')) -and -not (Test-Path (Join-Path $t 'wa/service.json'))) $null
Check 'each installed folder holds the kit marker' (@($names | Where-Object { -not (Test-Path (Join-Path $skills "$_/.growtricity-kit")) }).Count -eq 0) $null
Set-Content (Join-Path $skills 'noguess/stale.txt') 'old'
$r = Invoke-Install
Check 're-run replaces a folder the kit installed' (($r.Code -eq 0) -and -not (Test-Path (Join-Path $skills 'noguess/stale.txt'))) $r

# An update over a kit that had growtricity-start: the old front door goes, only one stays.
$t = New-Case; $skills = Join-Path $t 'codex/skills'
New-Item -ItemType Directory -Force -Path (Join-Path $skills 'growtricity-start') | Out-Null
Set-Content (Join-Path $skills 'growtricity-start/SKILL.md') 'old'
Set-Content (Join-Path $skills 'growtricity-start/.growtricity-kit') 'marker'
$r = Invoke-Install
Check 'update: old growtricity-start with the marker removed, one front door' (($r.Code -eq 0) -and -not (Test-Path (Join-Path $skills 'growtricity-start')) -and (Test-Path (Join-Path $skills 'growtricity-ai-lab/SKILL.md'))) $r

# A growtricity-start the kit did not install is left untouched and reported.
$t = New-Case; $skills = Join-Path $t 'codex/skills'
New-Item -ItemType Directory -Force -Path (Join-Path $skills 'growtricity-start') | Out-Null
Set-Content (Join-Path $skills 'growtricity-start/SKILL.md') 'mine'
$r = Invoke-Install
Check 'foreign growtricity-start: untouched and reported' (($r.Code -eq 0) -and ((Get-Content (Join-Path $skills 'growtricity-start/SKILL.md')) -eq 'mine') -and ($r.Out -match 'NOTE:')) $r

# A junction named growtricity-start is never followed or removed, even with the marker behind it.
$t = New-Case; $skills = Join-Path $t 'codex/skills'
$outside = Join-Path $t 'outside'
New-Item -ItemType Directory -Force -Path $outside, $skills | Out-Null
Set-Content (Join-Path $outside '.growtricity-kit') 'planted'
New-Item -ItemType Junction -Path (Join-Path $skills 'growtricity-start') -Target $outside | Out-Null
$r = Invoke-Install
Check 'junction growtricity-start: junction and target untouched' ((Test-Path (Join-Path $skills 'growtricity-start')) -and (Test-Path (Join-Path $outside '.growtricity-kit'))) $r

# A folder of the same name that the kit did not install is left untouched.
$t = New-Case; $skills = Join-Path $t 'codex/skills'
New-Item -ItemType Directory -Force -Path (Join-Path $skills 'noguess') | Out-Null
Set-Content (Join-Path $skills 'noguess/SKILL.md') 'my own skill'
$r = Invoke-Install
Check 'foreign folder: exit 1 and reported' (($r.Code -eq 1) -and ($r.Out -match 'SKIPPED noguess')) $r
Check 'foreign folder: untouched' (((Get-Content (Join-Path $skills 'noguess/SKILL.md')) -eq 'my own skill') -and -not (Test-Path (Join-Path $skills 'noguess/.growtricity-kit'))) $null
Check 'foreign folder: the other skills still install' (Test-Path (Join-Path $skills 'simple-english/.growtricity-kit')) $null

# A junction named like a skill is refused, even when what it points to carries the marker.
$t = New-Case; $skills = Join-Path $t 'codex/skills'
$outside = Join-Path $t 'outside'
New-Item -ItemType Directory -Force -Path $outside, $skills | Out-Null
Set-Content (Join-Path $outside '.growtricity-kit') 'planted'
Set-Content (Join-Path $outside 'precious.txt') 'keep me'
New-Item -ItemType Junction -Path (Join-Path $skills 'business-blueprint') -Target $outside | Out-Null
$r = Invoke-Install
Check 'junction target: exit 1 and reported' (($r.Code -eq 1) -and ($r.Out -match 'SKIPPED business-blueprint')) $r
Check 'junction target: what it points to untouched' (((Get-Content (Join-Path $outside 'precious.txt')) -eq 'keep me') -and ((Get-ChildItem -Force $outside).Count -eq 2)) $null

# Replacing a kit folder removes a junction inside it, never what the junction points to.
$t = New-Case; $skills = Join-Path $t 'codex/skills'
Invoke-Install | Out-Null
$outside = Join-Path $t 'outside'
New-Item -ItemType Directory -Force -Path $outside | Out-Null
Set-Content (Join-Path $outside 'precious.txt') 'keep me'
New-Item -ItemType Junction -Path (Join-Path $skills 'noguess/link') -Target $outside | Out-Null
$r = Invoke-Install
Check 'junction inside a kit folder: replaced, its target untouched' (($r.Code -eq 0) -and -not (Test-Path (Join-Path $skills 'noguess/link')) -and ((Get-Content (Join-Path $outside 'precious.txt')) -eq 'keep me')) $r

# A video skill download without Raw to Reel stops the install before anything is copied.
$t = New-Case $false; $skills = Join-Path $t 'codex/skills'
$r = Invoke-Install
Check 'video skill without Raw to Reel: exit 1, nothing installed' (($r.Code -eq 1) -and ($r.Out -match 'Raw to Reel') -and -not ((Test-Path $skills) -and (Get-ChildItem $skills))) $r

if ($script:Failed -gt 0) { exit 1 } else { exit 0 }
