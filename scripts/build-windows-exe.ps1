# Builds the self-contained one-click Windows setup & system-tray executable:
#   public/downloads/Cellar-Relay-Setup.exe
# Requires only built-in Windows .NET Framework 4.x csc.exe (zero downloads).
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) {
  $csc = 'C:\Windows\Microsoft\NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path $csc)) {
  throw 'Windows .NET Framework 4.x csc.exe not found.'
}

$bundle = Join-Path $root 'public\downloads\cellar-relay-pc-bundle.zip'
$icon = Join-Path $root 'windows\relay-icon.ico'
$src = Join-Path $root 'windows\CellarRelaySetup.cs'
$outExe = Join-Path $root 'public\downloads\Cellar-Relay-Setup.exe'

if (-not (Test-Path $bundle)) {
  node (Join-Path $root 'scripts\build-downloads.mjs')
}

$frameworkDir = Split-Path -Parent $csc
& $csc `
  /nologo `
  /target:winexe `
  /optimize+ `
  /platform:anycpu `
  "/out:$outExe" `
  "/win32icon:$icon" `
  "/resource:$bundle,CellarRelayBundle.zip" `
  "/resource:$icon,CellarRelayIcon.ico" `
  /reference:System.dll `
  /reference:System.Core.dll `
  /reference:System.Drawing.dll `
  /reference:System.Windows.Forms.dll `
  /reference:System.IO.Compression.dll `
  /reference:System.IO.Compression.FileSystem.dll `
  /reference:System.Web.Extensions.dll `
  $src

if ($LASTEXITCODE -ne 0) {
  throw "csc.exe failed with exit code $LASTEXITCODE"
}

$size = (Get-Item $outExe).Length
Write-Output "Built self-contained Windows Setup EXE: $outExe ($size bytes)"

# Refresh release-manifest.json so EXE byte size & SHA-256 stay verified
$manifestPath = Join-Path $root 'public\downloads\release-manifest.json'
if (Test-Path $manifestPath) {
  $manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
  $exeHash = (Get-FileHash -Algorithm SHA256 -Path $outExe).Hash.ToLowerInvariant()
  $updated = $false
  $assetsList = @()
  foreach ($item in $manifest.assets) {
    if ($item.name -eq 'Cellar-Relay-Setup.exe') {
      $item.bytes = $size
      $item.sha256 = $exeHash
      $updated = $true
    }
    $assetsList += $item
  }
  if (-not $updated) {
    $assetsList = @([PSCustomObject]@{
      name = 'Cellar-Relay-Setup.exe'
      platform = 'Windows 10/11 (x64, standalone tray EXE)'
      bytes = $size
      sha256 = $exeHash
      url = './downloads/Cellar-Relay-Setup.exe'
      releaseUrl = 'https://github.com/suryandugy-glitch/Cellar-Relay/releases/download/v5.1.0/Cellar-Relay-Setup.exe'
    }) + $assetsList
  }
  $manifest.assets = $assetsList
  $manifest.generatedAt = (Get-Date).ToUniversalTime().ToString('o')
  $jsonOut = ($manifest | ConvertTo-Json -Depth 5) + "`n"
  [System.IO.File]::WriteAllText($manifestPath, $jsonOut, (New-Object System.Text.UTF8Encoding($false)))
  Write-Output "Updated release-manifest.json with EXE SHA-256: $exeHash"
}
