$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$exePath = Join-Path $scriptDir "NexusLauncher.exe"
$icoPath = Join-Path $scriptDir "NexusLauncher.ico"

if (-not (Test-Path $exePath)) {
    Write-Error "NexusLauncher.exe not found. Run .\build_exe.ps1 first."
    Exit 1
}

$wsh = New-Object -ComObject WScript.Shell

# 1. Desktop Shortcut
$desktopPath = [Environment]::GetFolderPath("Desktop")
$desktopLnk = Join-Path $desktopPath "Nexus Launcher.lnk"
$shortcut = $wsh.CreateShortcut($desktopLnk)
$shortcut.TargetPath = $exePath
$shortcut.WorkingDirectory = $scriptDir
$shortcut.IconLocation = "$icoPath,0"
$shortcut.Description = "Nexus Launcher - Unified Workstation & Homelab Command Center"
$shortcut.Save()
Write-Host "Created Desktop shortcut: $desktopLnk" -ForegroundColor Green

# 2. Start Menu Shortcut
$startMenuPath = [Environment]::GetFolderPath("Programs")
$startMenuLnk = Join-Path $startMenuPath "Nexus Launcher.lnk"
$shortcut = $wsh.CreateShortcut($startMenuLnk)
$shortcut.TargetPath = $exePath
$shortcut.WorkingDirectory = $scriptDir
$shortcut.IconLocation = "$icoPath,0"
$shortcut.Description = "Nexus Launcher - Unified Workstation & Homelab Command Center"
$shortcut.Save()
Write-Host "Created Start Menu shortcut: $startMenuLnk" -ForegroundColor Green
Write-Host "You can now search 'Nexus Launcher' in Start Menu or right-click either shortcut to 'Pin to taskbar'." -ForegroundColor Cyan
