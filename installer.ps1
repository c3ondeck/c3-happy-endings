param([string]$Mode = "install")
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

function Pause-Exit($code) { Write-Host ""; Read-Host "Press Enter to close"; exit $code }
function Fail($msg) { Write-Host ""; Write-Host "ERROR: $msg" -ForegroundColor Red; Pause-Exit 1 }

# ---- run as administrator (game folders can be protected) ----
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host "Asking for administrator permission..."
  Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$($MyInvocation.MyCommand.Path)`" $Mode"
  exit
}

try {
  Write-Host "=== C3 Happy Endings: $Mode ===" -ForegroundColor Red

  if (Get-Process -Name "Happy Endings" -ErrorAction SilentlyContinue) { Fail "Happy Endings is running. Close it and run this again." }

  # ---- find the game ----
  function Find-Game {
    $libs = @()
    foreach ($k in @("HKCU:\Software\Valve\Steam", "HKLM:\SOFTWARE\WOW6432Node\Valve\Steam", "HKLM:\SOFTWARE\Valve\Steam")) {
      try {
        $p = (Get-ItemProperty $k -ErrorAction Stop)
        foreach ($n in @("SteamPath", "InstallPath")) { if ($p.$n) { $libs += ($p.$n -replace "/", "\") } }
      } catch {}
    }
    $libs = $libs | Select-Object -Unique
    foreach ($l in @($libs)) {
      $vdf = Join-Path $l "steamapps\libraryfolders.vdf"
      if (Test-Path $vdf) {
        foreach ($line in Get-Content $vdf) {
          if ($line -match '"path"\s+"(.+)"') { $libs += ($Matches[1] -replace "\\\\", "\") }
        }
      }
    }
    foreach ($l in ($libs | Select-Object -Unique)) {
      $common = Join-Path $l "steamapps\common"
      if (-not (Test-Path $common)) { continue }
      foreach ($d in Get-ChildItem $common -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "*Happy*Endings*" }) {
        $hit = Get-ChildItem $d.FullName -Recurse -Filter "app.asar" -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($hit) { return $hit.FullName }
      }
    }
    return $null
  }

  $asar = Find-Game
  if (-not $asar) {
    Write-Host "Could not find the game automatically." -ForegroundColor Yellow
    $res = Read-Host "Paste the full path of the game's 'resources' folder (the one that contains app.asar)"
    $asar = Join-Path ($res.Trim('"')) "app.asar"
    if (-not (Test-Path $asar)) { Fail "app.asar not found there." }
  }
  $resDir = Split-Path -Parent $asar
  Write-Host "Found game: $resDir"
  $orig = Join-Path $resDir "app.asar.orig"

  if ($Mode -eq "uninstall") {
    if (-not (Test-Path $orig)) { Fail "No backup (app.asar.orig) found. Use Steam > Properties > Verify integrity of game files instead." }
    Copy-Item $orig $asar -Force
    Write-Host "Restored the original game files. Mod removed." -ForegroundColor Green
    Pause-Exit 0
  }

  # ---- need Node.js (only used for the asar tool) ----
  function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User") }
  if (-not (Get-Command npx.cmd -ErrorAction SilentlyContinue)) {
    Write-Host "Node.js not found. Trying to install it with winget..." -ForegroundColor Yellow
    if (Get-Command winget -ErrorAction SilentlyContinue) {
      & winget install -e --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
      Refresh-Path
    }
    if (-not (Get-Command npx.cmd -ErrorAction SilentlyContinue)) { Fail "Node.js is needed. Install the LTS version from https://nodejs.org , then run this installer again." }
  }

  $modSrc = Join-Path $here "mod.js"
  if (-not (Test-Path $modSrc)) { Fail "mod.js is missing next to the installer." }

  # ---- work in a temp folder ----
  $work = Join-Path $env:TEMP "c3-he-work"
  if (Test-Path $work) { Remove-Item $work -Recurse -Force }
  New-Item -ItemType Directory $work | Out-Null
  $out = Join-Path $work "app"
  $newAsar = Join-Path $work "app_new.asar"

  Write-Host "Unpacking game archive (first run downloads a small tool)..."
  & npx.cmd --yes "@electron/asar" extract $asar $out
  if ($LASTEXITCODE -ne 0) { Fail "Could not unpack app.asar." }

  $index = Join-Path $out "app\index.html"
  if (-not (Test-Path $index)) {
    $f = Get-ChildItem $out -Recurse -Filter index.html | Where-Object { $_.FullName -notmatch "node_modules" } | Select-Object -First 1
    if (-not $f) { Fail "index.html not found inside the game archive." }
    $index = $f.FullName
  }
  $enc = New-Object System.Text.UTF8Encoding($false)
  $html = [IO.File]::ReadAllText($index, $enc)
  $alreadyPatched = $html.Contains('<script src="mod.js"></script>')

  # backup the untouched original once
  if (-not $alreadyPatched -and -not (Test-Path $orig)) { Copy-Item $asar $orig -Force; Write-Host "Backup saved: app.asar.orig" }
  elseif (-not $alreadyPatched -and (Test-Path $orig)) { Copy-Item $asar $orig -Force; Write-Host "Backup refreshed (game was updated)." }

  if (-not $alreadyPatched) {
    $i = $html.LastIndexOf("</body>")
    if ($i -lt 0) { Fail "Unexpected index.html (no </body>)." }
    $html = $html.Insert($i, '<script src="mod.js"></script>' + "`n")
    [IO.File]::WriteAllText($index, $html, $enc)
  }
  Copy-Item $modSrc (Join-Path (Split-Path -Parent $index) "mod.js") -Force

  Write-Host "Building new archive..."
  Push-Location $work
  & npx.cmd --yes "@electron/asar" pack $out $newAsar --unpack-dir "node_modules/steamworks.js"
  $code = $LASTEXITCODE
  Pop-Location
  if ($code -ne 0 -or -not (Test-Path $newAsar)) { Fail "Could not build the new archive." }
  $dll = Join-Path $work "app_new.asar.unpacked\node_modules\steamworks.js\dist\win64\steam_api64.dll"
  if (-not (Test-Path $dll)) { Fail "Steam files were not packed correctly. Nothing was changed." }

  Copy-Item $newAsar $asar -Force
  Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue

  Write-Host ""
  Write-Host "DONE. Launch Happy Endings from Steam. Press F2 / Insert or click the C3 tab (bottom-left)." -ForegroundColor Green
  Write-Host "If Steam updates the game, just run this installer again."
  Pause-Exit 0
} catch {
  Fail $_.Exception.Message
}
