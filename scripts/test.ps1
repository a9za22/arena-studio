[CmdletBinding()]
param(
  [switch]$WithBench
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Host '[arena-studio] Node.js not found. Install Node.js >= 22.13 first.' -ForegroundColor Red
  exit 1
}

Write-Host '[arena-studio] (1/2) node server/smoke.mjs'
& node server/smoke.mjs
if ($LASTEXITCODE -ne 0) {
  Write-Host ("[arena-studio] smoke failed (exit " + $LASTEXITCODE + ")") -ForegroundColor Red
  exit $LASTEXITCODE
}

$runAllArgs = @('tests/run-all.mjs')
if ($WithBench) { $runAllArgs += '--with-bench' }
Write-Host ('[arena-studio] (2/2) node ' + ($runAllArgs -join ' '))
& node @runAllArgs
$code = $LASTEXITCODE
if ($code -eq 0) {
  Write-Host '[arena-studio] ALL TESTS PASSED' -ForegroundColor Green
} else {
  Write-Host ("[arena-studio] tests failed (exit " + $code + ")") -ForegroundColor Red
}
exit $code
