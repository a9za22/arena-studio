[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Host '[arena-studio] Node.js not found. Install Node.js >= 22.13 first.' -ForegroundColor Red
  exit 1
}

$versionOk = $true
try {
  & node -e 'const v=process.versions.node.split(".").map(Number);process.exit((v[0]>22||(v[0]===22&&v[1]>=13))?0:1)'
  $versionOk = ($LASTEXITCODE -eq 0)
} catch { $versionOk = $false }
if (-not $versionOk) {
  $current = (& node -v).Trim()
  Write-Host ("[arena-studio] Node.js >= 22.13 is required; current version: " + $current) -ForegroundColor Red
  exit 1
}

if ([string]::IsNullOrWhiteSpace($env:DATA_DIR)) {
  $env:DATA_DIR = Join-Path $root 'data'
}
if (-not (Test-Path -LiteralPath $env:DATA_DIR)) {
  New-Item -ItemType Directory -Path $env:DATA_DIR -Force | Out-Null
}
if ([string]::IsNullOrWhiteSpace($env:HOST)) { $env:HOST = '127.0.0.1' }
if ([string]::IsNullOrWhiteSpace($env:PORT)) { $env:PORT = '3000' }

$displayHost = if ($env:HOST -eq '0.0.0.0' -or $env:HOST -eq '::') { '127.0.0.1' } else { $env:HOST }
Write-Host ("[arena-studio] Project root : " + $root)
Write-Host ("[arena-studio] Node          : " + ((& node -v).Trim()))
Write-Host ("[arena-studio] DATA_DIR      : " + $env:DATA_DIR)
Write-Host ("[arena-studio] Console URL   : http://" + $displayHost + ":" + $env:PORT + "/")
Write-Host '[arena-studio] Starting server... (Ctrl+C to stop)'

& node server/server.mjs
exit $LASTEXITCODE
