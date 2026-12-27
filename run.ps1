param(
  [string] $Java,
  [ValidateRange(1,65535)][int] $Port = 18790,
  [switch] $Build,
  [switch] $NoBrowser,
  [switch] $Verify
)
$ErrorActionPreference='Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
  if (-not $Java) {
    $javaCommand=Get-Command java -ErrorAction SilentlyContinue
    if ($env:JAVA_HOME -and (Test-Path -LiteralPath "$env:JAVA_HOME/bin/java.exe")) {
      $Java="$env:JAVA_HOME/bin/java.exe"
    } elseif ($javaCommand) {
      $Java=$javaCommand.Source
    } else {
      $Java=Get-ChildItem -LiteralPath "$env:USERPROFILE/.jdks" -Directory -ErrorAction SilentlyContinue |
        ForEach-Object { Join-Path $_.FullName 'bin/java.exe' } |
        Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    }
  }
  if (-not $Java) { throw 'Java 22 required. Specify -Java path-to-java.exe.' }
  if ($Build -or $Verify -or -not (Test-Path -LiteralPath 'dist/index.html')) {
    if (-not (Test-Path -LiteralPath 'node_modules/.bin/vite.cmd')) {
      npm.cmd ci
      if ($LASTEXITCODE -ne 0) {throw 'npm ci failed'}
    }
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) {throw 'Web build failed'}
  }
  if (-not (Test-Path -LiteralPath 'runtime/studio.jar')) {throw 'Missing runtime/studio.jar, see README.'}
  if (!$NoBrowser -and !$Verify) {
    if ($Build -or !(Test-Path -LiteralPath 'AICDebugger.exe')) { & ./desktop/build.ps1 }
    $env:AIC_JAVA=$Java
    Start-Process -FilePath (Resolve-Path -LiteralPath 'AICDebugger.exe').Path -ArgumentList "--port=$Port" -WindowStyle Normal
    return
  }
  $env:AIC_PORT="$Port"
  $env:AIC_URL="http://127.0.0.1:$Port"
  $env:AIC_WEB_ROOT=(Resolve-Path -LiteralPath dist).Path
  $server=Start-Process -FilePath $Java -ArgumentList @('-Xmx2g','-cp','runtime/studio.jar;runtime/lib/*','services.system.api.Main') -WindowStyle Hidden -PassThru
  try {
    $ready=$false
    for ($i=0; $i -lt 80; $i++) {
      if ($server.HasExited){ throw "Server failed to start. Check Java 22 and port $Port." }
      try {
        $health=Invoke-WebRequest -UseBasicParsing -Uri "$env:AIC_URL/health" -TimeoutSec 1
        if ($health.StatusCode -eq 200){ $ready=$true;break }
      } catch {Start-Sleep -Milliseconds 250}
    }
    if (-not $ready -or $server.HasExited) { throw 'Server not ready' }
    if ($Verify) {
      New-Item -ItemType Directory -Path .local -Force | Out-Null
      npm.cmd test
      if ($LASTEXITCODE -ne 0) {throw 'Unit tests failed'}
      npm.cmd run test:storage
      if ($LASTEXITCODE -ne 0) {throw 'Storage tests failed'}
      npm.cmd run test:studio
      if ($LASTEXITCODE -ne 0) {throw 'Studio tests failed'}
      foreach ($suite in 'resources','analysis-protocol','analysis','experiment','special') {
        npm.cmd run "test:$suite"
        if ($LASTEXITCODE -ne 0) {throw "Workbench suite failed - $suite"}
      }
      npm.cmd run test:shoudun
      if ($LASTEXITCODE -ne 0) {throw 'Mixed filling comparison failed'}
      npm.cmd run test:bases
      if ($LASTEXITCODE -ne 0) {throw 'Base workspace tests failed'}
      npm.cmd run test:ui
      if ($LASTEXITCODE -ne 0) {throw 'UI tests failed'}
      & ./desktop/build.ps1
      $env:AIC_JAVA=$Java
      $checkPort=if($Port -eq 18791){18792}else{18791}
      $check=Start-Process -FilePath ./AICDebugger.exe -ArgumentList '--verify',"--port=$checkPort" -WindowStyle Hidden -PassThru -Wait
      if ($check.ExitCode -ne 0) { throw 'Desktop test failed, see .local/desktop-check.log' }
      Write-Host 'PASS Windows desktop playback'
    } else {
      Write-Host "AIC: $env:AIC_URL/   Ctrl+C to stop"
      while (-not $server.HasExited){Start-Sleep -Seconds 1}
    }
  } finally {
    if (-not $server.HasExited) {$server.Kill()}
    $server.Dispose()
  }
} finally {Pop-Location}

