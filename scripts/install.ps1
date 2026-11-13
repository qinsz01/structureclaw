param([switch]$Cn)
$ErrorActionPreference = 'Stop'
if ($Cn) {
  $env:SCLAW_PROFILE = 'cn'
  if (-not $env:NPM_CONFIG_REGISTRY) { $env:NPM_CONFIG_REGISTRY = 'https://registry.npmmirror.com' }
}
$runtimeDir = if ($env:SCLAW_DATA_DIR) { $env:SCLAW_DATA_DIR } else { Join-Path $HOME '.structureclaw' }
$prefix = if ($env:SCLAW_NPM_PREFIX) { $env:SCLAW_NPM_PREFIX } else { Join-Path $runtimeDir 'npm-global' }
$nodeSource = if ($env:SCLAW_NODE_DIST_BASE) { $env:SCLAW_NODE_DIST_BASE } elseif ($Cn) { 'https://npmmirror.com/mirrors/node/latest-v24.x' } else { 'https://nodejs.org/dist/latest-v24.x' }
$nodeOK = $false
if ((Get-Command node -ErrorAction SilentlyContinue) -and (Get-Command npm -ErrorAction SilentlyContinue)) {
  $major = & node -p "Number(process.versions.node.split('.')[0])"
  $nodeOK = $LASTEXITCODE -eq 0 -and [int]$major -ge 22
}
$paths = @($prefix)
if (-not $nodeOK) {
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  $tempDir = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force $tempDir | Out-Null
  try {
    $sums = (Invoke-WebRequest -UseBasicParsing "$nodeSource/SHASUMS256.txt").Content
    $match = [regex]::Match($sums, "(?m)^([a-f0-9]{64})\s+(node-v[^\s]+-win-$arch\.zip)\s*$")
    if (-not $match.Success) { throw 'Cannot resolve Node archive' }
    $archive = Join-Path $tempDir $match.Groups[2].Value
    Invoke-WebRequest -UseBasicParsing "$nodeSource/$($match.Groups[2].Value)" -OutFile $archive
    if ((Get-FileHash -Algorithm SHA256 $archive).Hash.ToLowerInvariant() -ne $match.Groups[1].Value) { throw 'Node checksum mismatch' }
    $parent = if ($env:SCLAW_NODE_INSTALL_PARENT) { $env:SCLAW_NODE_INSTALL_PARENT } else { Join-Path $runtimeDir 'node' }
    New-Item -ItemType Directory -Force $parent | Out-Null
    Expand-Archive -LiteralPath $archive -DestinationPath $parent -Force
    $paths += Join-Path $parent ([IO.Path]::GetFileNameWithoutExtension($archive))
  } finally { Remove-Item -LiteralPath $tempDir -Recurse -Force }
}
$env:PATH = ($paths -join ';') + ';' + $env:PATH
$env:NPM_CONFIG_PREFIX = $prefix
$env:SCLAW_DATA_DIR = $runtimeDir
& npm.cmd install -g '@structureclaw/structureclaw@latest'
if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
[Environment]::SetEnvironmentVariable('Path', (($paths + @($userPath)) -join ';'), 'User')
[Environment]::SetEnvironmentVariable('SCLAW_DATA_DIR', $runtimeDir, 'User')
if ($Cn) { & sclaw_cn.cmd doctor } else { & sclaw.cmd doctor }
if ($LASTEXITCODE -ne 0) { throw 'sclaw doctor failed' }
Write-Host 'Open a new terminal, then run: sclaw start'
