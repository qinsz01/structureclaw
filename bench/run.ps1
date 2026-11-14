# Runs one benchmark case on the Windows native host, with the benchmark's worker capture around
# every analysis call and the PKPM/YJK settings the engine reads from the environment.
# Usage:
#   powershell -NoProfile -File bench\run.ps1 -Case <case-dir> -Out <collection-dir> `
#     -Wrapper <bench>\scripts\research300_v3\capture_structureclaw_worker_v32.py -CaptureExe <capture-worker.exe> `
#     -Python <python.exe with the engine requirements> -YjkRoot <yjk-sdk> -YjkPython <yjk-sdk>\python310\python.exe
param(
  [Parameter(Mandatory)] [string]$Case,
  [Parameter(Mandatory)] [string]$Out,
  [Parameter(Mandatory)] [string]$Wrapper,
  [Parameter(Mandatory)] [string]$CaptureExe,
  [Parameter(Mandatory)] [string]$Python,
  [string]$PkpmCycle = 'C:\PKPM2027R1.0.1\PkpmCycle\JWSCYCLE.exe',
  [string]$YjkRoot = '',
  [string]$YjkPython = '',
  [string]$YjkVersion = '8.0.0',
  [string]$PkpmPython = '',
  [string]$CodegenPkpmRoot = '',
  [string]$CodegenYjkRoot = '',
  [string]$VendorDocs = ''
)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Name = Split-Path -Leaf $Case

# The launcher finds the wrapper in its own directory, so both live in the collection's collector folder.
$collector = Join-Path $Out 'collector'
New-Item -ItemType Directory -Force $collector | Out-Null
foreach ($pair in @(@($Wrapper, 'capture_structureclaw_worker_v32.py'), @($CaptureExe, 'capture-worker.exe'))) {
  $target = Join-Path $collector $pair[1]
  if (-not (Test-Path $target)) { Copy-Item $pair[0] "$target.$PID"; Move-Item -Force "$target.$PID" $target }
  if ((Get-FileHash $pair[0]).Hash -ne (Get-FileHash $target).Hash) { throw "collection copy of $($pair[1]) differs from $($pair[0])" }
}

$caseOut = Join-Path $Out "cases\$Name"
if (Test-Path $caseOut) { throw "already collected: $caseOut" }
New-Item -ItemType Directory -Force $caseOut | Out-Null
$env:SCLAW_PYTHON = Join-Path $collector 'capture-worker.exe'
$env:SCLAW_BENCH_PYTHON = $Python
$env:SCLAW_BENCH_CAPTURE_ROOT = Join-Path $caseOut 'captures'
$env:PKPM_CYCLE_PATH = $PkpmCycle
$env:PKPM_WORK_DIR = Join-Path $caseOut 'native\pkpm'
if ($YjkRoot) {
  $env:YJK_PATH = $YjkRoot; $env:YJKS_ROOT = $YjkRoot; $env:YJK_PYTHON_BIN = $YjkPython; $env:YJK_VERSION = $YjkVersion
  $env:YJK_WORK_DIR = Join-Path $caseOut 'native\yjk'; $env:YJK_TIMEOUT_S = '600'; $env:YJK_INVISIBLE = '1'
}
$disableArgs = @()
if ($env:SCLAW_DISABLE) { $disableArgs = @('--disable', $env:SCLAW_DISABLE) }
$variant = if ($env:SCLAW_VARIANT) { $env:SCLAW_VARIANT } else { 'structureclaw' }
if ($PkpmPython) { $env:SCLAW_CODEGEN_PKPM_PYTHON = $PkpmPython }
if ($YjkPython) { $env:SCLAW_CODEGEN_YJK_PYTHON = $YjkPython }
if ($CodegenPkpmRoot) { $env:SCLAW_CODEGEN_PKPM_ROOT = $CodegenPkpmRoot }
if ($CodegenYjkRoot) { $env:SCLAW_CODEGEN_YJK_ROOT = $CodegenYjkRoot }
if ($VendorDocs) { $env:SCLAW_VENDOR_DOCS = $VendorDocs }
& node (Join-Path $Root 'node_modules\tsx\dist\cli.mjs') (Join-Path $Root 'src\cli.ts') $Case --out (Join-Path $caseOut 'session') --variant $variant @disableArgs
exit $LASTEXITCODE
