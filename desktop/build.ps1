$ErrorActionPreference='Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
  $sdk='.local/wv-sdk'
  $zip='.local/wv-sdk.zip'
  $version='1.0.4402.50'
  $target='runtime/desktop'
  New-Item -ItemType Directory -Force -Path '.local',$target | Out-Null
  if (!(Test-Path $zip)) {
    Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $zip -UseBasicParsing
  }
  if ((Get-FileHash $zip).Hash -ne 'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B') {throw 'WebView2 package digest mismatch'}
  if (!(Test-Path $sdk)) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path $zip).Path,(Join-Path (Get-Location) $sdk))
  }
  $core='Microsoft.Web.WebView2.Core.dll'
  $forms='Microsoft.Web.WebView2.WinForms.dll'
  Copy-Item -LiteralPath "$sdk/lib/net462/$core","$sdk/lib/net462/$forms","$sdk/build/native/x64/WebView2Loader.dll","$sdk/LICENSE.txt","$sdk/NOTICE.txt" -Destination $target
  & "$env:windir/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /target:winexe /platform:x64 /codepage:65001 /optimize+ /out:AICDebugger.exe /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Net.Http.dll "/r:runtime\desktop\$core" "/r:runtime\desktop\$forms" desktop\Workbench.cs
  if ($LASTEXITCODE -ne 0) {throw 'Desktop compilation failed'}
} finally { Pop-Location }
