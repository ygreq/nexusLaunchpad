$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
Set-Location $scriptDir

Write-Host "Building Nexus Launchpad Native Desktop Executable..." -ForegroundColor Cyan

# Locate modern Roslyn C# compiler (VS 2019/2022 Build Tools) or fallback to .NET Framework
$cscCandidates = @(
    "C:\Program Files (x86)\Microsoft Visual Studio\2019\BuildTools\MSBuild\Current\Bin\Roslyn\csc.exe",
    "C:\Program Files\Microsoft Visual Studio\2022\Community\MSBuild\Current\Bin\Roslyn\csc.exe",
    "C:\Program Files\Microsoft Visual Studio\2022\Professional\MSBuild\Current\Bin\Roslyn\csc.exe",
    "C:\Program Files\Microsoft Visual Studio\2022\Enterprise\MSBuild\Current\Bin\Roslyn\csc.exe",
    "C:\Program Files (x86)\Microsoft Visual Studio\2019\Community\MSBuild\Current\Bin\Roslyn\csc.exe",
    "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
)

$csc = $null
foreach ($cand in $cscCandidates) {
    if (Test-Path $cand) {
        $csc = $cand
        break
    }
}

if (-not $csc) {
    Write-Error "Could not find a C# compiler (csc.exe). Please install Visual Studio Build Tools or .NET Framework."
    Exit 1
}

Write-Host "Using compiler: $csc" -ForegroundColor Gray

# Ensure required assemblies exist
$coreDll = Join-Path $scriptDir "Microsoft.Web.WebView2.Core.dll"
$winFormsDll = Join-Path $scriptDir "Microsoft.Web.WebView2.WinForms.dll"
$loaderDll = Join-Path $scriptDir "WebView2Loader.dll"

if (-not (Test-Path $coreDll) -or -not (Test-Path $winFormsDll) -or -not (Test-Path $loaderDll)) {
    Write-Host "WebView2 libraries missing. Fetching official NuGet package..." -ForegroundColor Yellow
    $tempZip = "$env:TEMP\wv2_pkg_build.zip"
    $tempExt = "$env:TEMP\wv2_pkg_build_ext"
    Invoke-WebRequest -Uri "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.2903.40" -OutFile $tempZip
    Expand-Archive -Path $tempZip -DestinationPath $tempExt -Force
    Copy-Item "$tempExt\lib\net462\Microsoft.Web.WebView2.Core.dll" $coreDll -Force
    Copy-Item "$tempExt\lib\net462\Microsoft.Web.WebView2.WinForms.dll" $winFormsDll -Force
    Copy-Item "$tempExt\build\native\x64\WebView2Loader.dll" $loaderDll -Force
    Remove-Item $tempZip -Force -ErrorAction SilentlyContinue
    Remove-Item $tempExt -Recurse -Force -ErrorAction SilentlyContinue
}

$icoPath = Join-Path $scriptDir "NexusLaunchpad.ico"
$srcPath = Join-Path $scriptDir "Program.cs"
$outPath = Join-Path $scriptDir "NexusLaunchpad.exe"

$references = @(
    "System.dll",
    "System.Core.dll",
    "System.Drawing.dll",
    "System.Windows.Forms.dll",
    "`"$coreDll`"",
    "`"$winFormsDll`""
) -join ","

$args = @(
    "/target:winexe",
    "/platform:x64",
    "/optimize+",
    "/win32icon:`"$icoPath`"",
    "/reference:$references",
    "/out:`"$outPath`"",
    "`"$srcPath`""
)

# If NexusLaunchpad.exe is running, kill it before overwriting
$running = Get-Process -Name "NexusLaunchpad" -ErrorAction SilentlyContinue
if ($running) {
    Write-Host "Stopping running NexusLaunchpad process..." -ForegroundColor Yellow
    $running | Stop-Process -Force
    Start-Sleep -Milliseconds 500
}

Write-Host "Compiling NexusLaunchpad.exe..." -ForegroundColor Cyan
& $csc $args

if ($LASTEXITCODE -eq 0 -and (Test-Path $outPath)) {
    Write-Host "Build Succeeded: $outPath" -ForegroundColor Green
} else {
    Write-Error "Build Failed with exit code $LASTEXITCODE"
    Exit 1
}
