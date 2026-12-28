# Growtricity AI Lab: the Growtricity Basic course kit for Codex on Windows. Copies the kit's skills into
# $env:CODEX_HOME\skills (default %USERPROFILE%\.codex\skills), where Codex finds them on its
# next start. No admin rights. The only network use is git clone of two public repos.
# Re-run it to update. The front door is growtricity-ai-lab (type "start"). It replaced
# growtricity-start, which this script removes when it finds it with the kit marker.
# It replaces only folders it installed itself (they hold a
# .growtricity-kit file). A folder of the same name that it did not install, a link or junction,
# or anything outside the skills folder is left untouched and reported.
$ErrorActionPreference = 'Stop'
$Kit = $PSScriptRoot
$CodexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$Dest = Join-Path $CodexHome 'skills'
$Base = if ($env:GT_KIT_GIT_BASE) { $env:GT_KIT_GIT_BASE } else { 'https://github.com/albertpikkop' }  # GT_KIT_GIT_BASE: for tests only
$Mark = '.growtricity-kit'
# Run a program; return its exit code and every output line (stdout and stderr) as text.
# Windows PowerShell 5.1 turns a program's stderr into errors when stderr is redirected (as Codex
# runs it), and 'Stop' would end the script on git's or node's progress lines; so stderr is
# never treated as an error here, and only the exit code says whether it worked.
function Invoke-Native([string]$Exe, [string[]]$Argv) {
  $eap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $lines = @(& $Exe @Argv 2>&1 | ForEach-Object {
      if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.Exception.Message } else { "$_" }
    })
    return @{ Code = $LASTEXITCODE; Lines = $lines }
  } finally { $ErrorActionPreference = $eap }
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Host 'Git is missing. Install Git for Windows from https://git-scm.com, then run this line again.'
  exit 1
}
# Delete a folder the kit installed. A link or junction found inside is removed itself, never
# followed, so nothing outside the folder is touched (Remove-Item -Recurse may follow junctions).
function Remove-KitFolder([string]$Path) {
  foreach ($c in Get-ChildItem -LiteralPath $Path -Force) {
    if ($c.Attributes -band [IO.FileAttributes]::ReparsePoint) {
      if ($c.PSIsContainer) {
        [void](Invoke-Native 'cmd' @('/c', 'rmdir', $c.FullName))
        if (Test-Path -LiteralPath $c.FullName) { throw "Could not remove the link $($c.FullName)" }
      } else { [IO.File]::Delete($c.FullName) }
    } elseif ($c.PSIsContainer) {
      Remove-KitFolder $c.FullName
    } else {
      $c.Attributes = 'Normal'
      [IO.File]::Delete($c.FullName)
    }
  }
  [IO.Directory]::Delete($Path, $false)
}
$Tmp = Join-Path ([IO.Path]::GetTempPath()) ('gt-kit-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $Tmp | Out-Null
$Skipped = @()
try {
  Write-Host 'Downloading the video and Meta skills...'
  foreach ($r in 'remotion-ffmpeg-video-skill', 'meta-growth-system-skill') {
    $g = Invoke-Native 'git' @('clone', '-q', '--depth', '1', "$Base/$r", (Join-Path $Tmp $r))
    if ($g.Code -ne 0) { $g.Lines | ForEach-Object { Write-Host $_ }; throw "git clone of $r failed" }
  }
  # Class 2 needs the Raw to Reel recipe (remotion-ffmpeg-video-skill c4b68e7 or later).
  foreach ($f in 'references/raw-to-reel.md', 'template/raw-to-reel/README.md') {
    if (-not (Test-Path -LiteralPath (Join-Path $Tmp "remotion-ffmpeg-video-skill/skills/remotion-ffmpeg-video/$f"))) {
      Write-Host "The video skill download has no Raw to Reel ($f). Nothing installed. Run this line again later."
      exit 1
    }
  }
  $Skills = @(
    (Join-Path $Kit 'plugins/noguess/skills/noguess'),
    (Join-Path $Kit 'plugins/business-blueprint/skills/business-blueprint'),
    (Join-Path $Kit 'plugins/first-mvp/skills/first-mvp'),
    (Join-Path $Kit 'plugins/simple-english/skills/simple-english'),
    (Join-Path $Kit 'plugins/build-first-crm-sheets/skills/build-first-crm-sheets'),
    (Join-Path $Kit 'plugins/whatsapp-gateway/skills/whatsapp-gateway'),
    (Join-Path $Tmp 'remotion-ffmpeg-video-skill/skills/remotion-ffmpeg-video')
  )
  $Skills += (Get-ChildItem -Directory (Join-Path $Kit 'plugins/growtricity-basic/skills')).FullName
  $Skills += (Get-ChildItem -Directory (Join-Path $Tmp 'meta-growth-system-skill/skills')).FullName
  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  $DestItem = Get-Item -LiteralPath $Dest -Force
  $DestReal = $DestItem.FullName.TrimEnd('\', '/')
  foreach ($s in $Skills) {
    if (-not (Test-Path -LiteralPath (Join-Path $s 'SKILL.md'))) { throw "Missing $s\SKILL.md" }
    $Name = Split-Path $s -Leaf
    $Target = Join-Path $DestReal $Name
    $Item = Get-Item -LiteralPath $Target -Force -ErrorAction SilentlyContinue
    if ($Item) {
      $IsLink = [bool]($Item.Attributes -band [IO.FileAttributes]::ReparsePoint)
      $Parent = Split-Path $Item.FullName.TrimEnd('\', '/') -Parent
      $Ours = Test-Path -LiteralPath (Join-Path $Item.FullName $Mark) -PathType Leaf
      if ($IsLink -or -not $Item.PSIsContainer -or ($Parent -ne $DestReal) -or -not $Ours) {
        Write-Host "  SKIPPED ${Name}: $Target was not installed by this kit (or is a link), left untouched."
        $Skipped += $Name
        continue
      }
      Remove-KitFolder $Item.FullName
    }
    Copy-Item -Recurse -LiteralPath $s -Destination $Target
    Set-Content -LiteralPath (Join-Path $Target $Mark) -Value 'Installed by the Growtricity AI Lab kit installer. It may replace this folder on the next run.'
    Write-Host "  installed $Name"
  }
  # One front door: growtricity-ai-lab replaced growtricity-start. Remove the old folder only when
  # the new one landed and the old one is a real folder in the skills folder holding the kit marker.
  if ($Skipped -notcontains 'growtricity-ai-lab') {
    $OldPath = Join-Path $DestReal 'growtricity-start'
    $Old = Get-Item -LiteralPath $OldPath -Force -ErrorAction SilentlyContinue
    if ($Old) {
      $OldIsLink = [bool]($Old.Attributes -band [IO.FileAttributes]::ReparsePoint)
      $OldParent = Split-Path $Old.FullName.TrimEnd('\', '/') -Parent
      if (-not $OldIsLink -and $Old.PSIsContainer -and ($OldParent -eq $DestReal) -and (Test-Path -LiteralPath (Join-Path $Old.FullName $Mark) -PathType Leaf)) {
        Remove-KitFolder $Old.FullName
        Write-Host '  removed the old growtricity-start (growtricity-ai-lab is the front door now)'
      } else {
        Write-Host "  NOTE: $OldPath was not installed by this kit, left untouched. Move it away yourself so only growtricity-ai-lab answers `"start`"."
      }
    }
  }
  # The WhatsApp gateway's tools come from its MCP server: register it with Codex. Needs Node.js
  # 20+; its packages download on first use, and sending stays off until the owner switches it on.
  $Node = Get-Command node -ErrorAction SilentlyContinue
  $NodeMajor = 0
  if ($Node) {
    $v = Invoke-Native 'node' @('-p', "process.versions.node.split('.')[0]")
    if ($v.Code -eq 0) { [void][int]::TryParse((($v.Lines | Where-Object { $_ -match '^\d+$' } | Select-Object -First 1) -as [string]), [ref]$NodeMajor) }
  }
  if ($NodeMajor -ge 20) {
    $wa = Invoke-Native 'node' @((Join-Path $Kit 'plugins/whatsapp-gateway/server/bin/wa-gateway.js'), 'install', '--codex', '--lazy', '--no-skill')
    # Only the lines meant for the owner (for example the old daily limit being lifted), not the JSON.
    $wa.Lines | Where-Object { $_ -match '^(Daily limit|Note):' } | ForEach-Object { Write-Host "  WhatsApp gateway: $_" }
    if ($wa.Code -eq 0) { Write-Host "  registered the WhatsApp gateway's tools for Codex" }
    else {
      # Show what it said, so the reason is not lost.
      $wa.Lines | ForEach-Object { Write-Host "    $_" }
      Write-Host '  WhatsApp gateway: could not register its tools with Codex (see plugins/whatsapp-gateway/README.md).'
    }
  } else {
    Write-Host '  WhatsApp gateway: its tools need Node.js 20 or newer (nodejs.org). Install it, then run this line again.'
  }
  if ($Skipped.Count -gt 0) {
    Write-Host "Not installed: $($Skipped -join ', '). A folder with that name is already in $DestReal. Move it away yourself, then run this line again."
    exit 1
  }
  Write-Host "Done. Skills are in $DestReal. Close Codex and open it again, then type start."
} finally {
  Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue
}
