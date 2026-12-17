# Growtricity Basic kit for Codex on Windows. Copies the kit's skills into
# $env:CODEX_HOME\skills (default %USERPROFILE%\.codex\skills), where Codex finds them on its
# next start. No admin rights. The only network use is git clone of two public repos.
# Re-run it to update.
$ErrorActionPreference = 'Stop'
$Kit = $PSScriptRoot
$CodexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$Dest = Join-Path $CodexHome 'skills'
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Host 'Git is missing. Install Git for Windows from https://git-scm.com, then run this line again.'
  exit 1
}
$Tmp = Join-Path ([IO.Path]::GetTempPath()) ('gt-kit-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $Tmp | Out-Null
try {
  Write-Host 'Downloading the video and Meta skills...'
  foreach ($r in 'remotion-ffmpeg-video-skill', 'meta-growth-system-skill') {
    git clone -q --depth 1 "https://github.com/albertpikkop/$r" (Join-Path $Tmp $r)
    if ($LASTEXITCODE -ne 0) { throw "git clone of $r failed" }
  }
  $Skills = @(
    (Join-Path $Kit 'plugins/noguess/skills/noguess'),
    (Join-Path $Kit 'plugins/business-blueprint/skills/business-blueprint'),
    (Join-Path $Kit 'plugins/simple-english/skills/simple-english'),
    (Join-Path $Kit 'plugins/build-first-crm-sheets/skills/build-first-crm-sheets'),
    (Join-Path $Tmp 'remotion-ffmpeg-video-skill/skills/remotion-ffmpeg-video')
  )
  $Skills += (Get-ChildItem -Directory (Join-Path $Kit 'plugins/growtricity-basic/skills')).FullName
  $Skills += (Get-ChildItem -Directory (Join-Path $Tmp 'meta-growth-system-skill/skills')).FullName
  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  foreach ($s in $Skills) {
    if (-not (Test-Path (Join-Path $s 'SKILL.md'))) { throw "Missing $s\SKILL.md" }
    $Name = Split-Path $s -Leaf
    $Target = Join-Path $Dest $Name
    if (Test-Path $Target) { Remove-Item -Recurse -Force $Target }
    Copy-Item -Recurse $s $Target
    Write-Host "  installed $Name"
  }
  Write-Host "Done. Skills are in $Dest. Close Codex and open it again, then type `$ to see them."
} finally {
  Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue
}
