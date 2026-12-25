param(
  [string] $Godot,
  [string] $Java,
  [switch] $Verify,
  [switch] $VerifyRegions,
  [switch] $VerifyLaunch,
  [switch] $VerifyDevice,
  [switch] $ReviewPages,
  [switch] $VerifyIndustrial
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
if (-not $Godot) {
  $godotCommand = Get-Command 'godot' -ErrorAction SilentlyContinue
  if ($godotCommand) {
    $Godot = $godotCommand.Source
  } else {
    $godotCandidates = @(
      (Join-Path $root 'Godot_v4.7.2-stable_win64.exe'),
      (Join-Path $root '../Godot_v4.7.2-stable_win64.exe'),
      (Join-Path $root '../../Godot_v4.7.2-stable_win64.exe')
    )
    $Godot = $godotCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  }
}
if (-not $Godot -or -not (Test-Path -LiteralPath $Godot)) {
  throw 'Provide the Godot 4.7.2 executable with -Godot.'
}

if (-not $Java) {
  $javaCommand = Get-Command 'java' -ErrorAction SilentlyContinue
  if ($javaCommand) {
    $Java = $javaCommand.Source
  } elseif ($env:JAVA_HOME -and (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin/java.exe'))) {
    $Java = Join-Path $env:JAVA_HOME 'bin/java.exe'
  } else {
    $javaDirectory = Join-Path $env:USERPROFILE '.jdks'
    $Java = Get-ChildItem -LiteralPath $javaDirectory -Directory -ErrorAction SilentlyContinue |
      ForEach-Object { Join-Path $_.FullName 'bin/java.exe' } |
      Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  }
}
$application = Join-Path $root 'runtime/aic-debugger.jar'
$qa = Join-Path $root '.local'
$jobs = Join-Path $qa 'requests'
$game = Join-Path $root 'godot'
$importLog = Join-Path $qa 'godot-import.log'
New-Item -ItemType Directory -Path $jobs -Force | Out-Null
$env:AIC_WORKBENCH_HOME = $qa
if (Test-Path -LiteralPath $application) {
  if (-not $Java -or -not (Test-Path -LiteralPath $Java)) {
    throw 'Provide the Java 22 executable with -Java or add it to PATH.'
  }
  $env:AIC_BRIDGE_JAVA = (Resolve-Path -LiteralPath $Java).Path
  $env:AIC_BRIDGE_CLASSPATH = $application + ';' + (Join-Path $root 'runtime/lib/*')
  $env:AIC_BRIDGE_DIR = $jobs
}
$engine = (Resolve-Path -LiteralPath $Godot).Path
$quotedGame = '"' + $game + '"'
$quotedImportLog = '"' + $importLog + '"'
if (-not (Test-Path -LiteralPath (Join-Path $game '.godot/global_script_class_cache.cfg'))) {
  $import = Start-Process -FilePath $engine -ArgumentList @('--headless','--path',$quotedGame,'--editor','--import','--quit','--log-file',$quotedImportLog) -WindowStyle Hidden -Wait -PassThru
  if ($import.ExitCode -ne 0) { throw "Godot import failed. See $importLog." }
}

if ($VerifyIndustrial) {
  $log = Join-Path $qa 'industrial-ui.log'
  $arguments = @('--headless','--path',$quotedGame,'--script','res://tests/verify_industrial.gd','--log-file',('"' + $log + '"'))
  $process = Start-Process -FilePath $engine -ArgumentList $arguments -WindowStyle Hidden -PassThru
  if (-not $process.WaitForExit(360000)) {
    Stop-Process -Id $process.Id
    throw "Industrial test timed out. See $log."
  }
  $lines = Get-Content -Encoding UTF8 -LiteralPath $log
  $lines | Select-Object -Last 15
  if ($process.ExitCode -ne 0 -or -not ($lines -match '^INDUSTRIAL_UI_PASSED') -or ($lines -match 'ERROR:')) {
    throw "Industrial UI test failed. See $log."
  }
  exit 0
}

if ($VerifyDevice -or $ReviewPages) {
  $log = Join-Path $qa 'device-ui.log'
  $marker = 'DEVICE_UI_PASSED'
  $arguments = @('--headless','--path',$quotedGame,'--script','res://tests/verify_device_ui.gd','--log-file',('"' + $log + '"'))
  if ($ReviewPages) {
    $env:AIC_SHOTS = Join-Path $qa 'pages-final'
    $log = Join-Path $qa 'pages-final.log'
    $marker = 'PAGE_REVIEW_COMPLETE'
    $arguments = @('--path',$quotedGame,'--windowed','--resolution','1280x720','--script','res://tests/review_pages.gd','--log-file',('"' + $log + '"'),'--','--all')
  }
  $process = Start-Process -FilePath $engine -ArgumentList $arguments -WindowStyle Hidden -PassThru
  if (-not $process.WaitForExit(360000)) {
    Stop-Process -Id $process.Id
    throw "UI verification timed out. See $log."
  }
  $lines = Get-Content -Encoding UTF8 -LiteralPath $log
  $lines | Select-Object -Last 6
  if ($process.ExitCode -ne 0 -or $lines -notcontains $marker -or ($lines -match 'ERROR:|^(TRIM|SPILL|OVERLAP|OUTSIDE) ')) {
    throw "UI verification failed. See $log."
  }
  exit 0
}

if ($VerifyLaunch) {
  $launchLog = Join-Path $qa 'godot-launch.log'
  $arguments = @('--headless', '--path', $quotedGame, '--script', 'res://tests/verify_launch.gd', '--log-file', ('"' + $launchLog + '"'))
  $process = Start-Process -FilePath $engine -ArgumentList $arguments -WindowStyle Hidden -PassThru
  if (-not $process.WaitForExit(120000)) {
    Stop-Process -Id $process.Id
    throw "Launch verification timed out. See $launchLog."
  }
  $lines = Get-Content -Encoding UTF8 -LiteralPath $launchLog
  $lines | Select-Object -Last 20
  if ($process.ExitCode -ne 0 -or $lines -notcontains 'LAUNCH_AND_REPLAY_PASSED' -or ($lines -match 'ERROR:')) {
    throw "Launch verification failed. See $launchLog."
  }
  exit 0
}

if ($VerifyRegions) {
  $regionLog = Join-Path $qa 'godot-regions.log'
  $arguments = @('--headless', '--path', $quotedGame, '--script', 'res://tests/verify_regions.gd', '--log-file', ('"' + $regionLog + '"'))
  $process = Start-Process -FilePath $engine -ArgumentList $arguments -WindowStyle Hidden -PassThru
  if (-not $process.WaitForExit(120000)) {
    Stop-Process -Id $process.Id
    throw "Regional verification timed out. See $regionLog."
  }
  $lines = Get-Content -Encoding UTF8 -LiteralPath $regionLog
  $lines | Select-Object -Last 20
  if ($process.ExitCode -ne 0 -or $lines -notcontains 'REGIONAL_UI_PASSED' -or ($lines -match 'ERROR:')) {
    throw "Regional verification failed. See $regionLog."
  }
  exit 0
}

if ($Verify) {
  $verifyLog = Join-Path $qa 'godot-live.log'
  $verificationProcess = Start-Process -FilePath $engine -ArgumentList @('--headless','--path',$quotedGame,'--log-file',('"' + $verifyLog + '"'),'--','--verify-live') -WindowStyle Hidden -PassThru
  if (-not $verificationProcess.WaitForExit(60000)) {
    Stop-Process -Id $verificationProcess.Id
    throw "Godot verification timed out. See $verifyLog."
  }
  Get-Content -Encoding UTF8 -LiteralPath $verifyLog | Select-Object -Last 20
  exit $verificationProcess.ExitCode
}
Start-Process -FilePath $engine -ArgumentList @('--path',$quotedGame) -WorkingDirectory $root

