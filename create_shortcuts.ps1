$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$exePath = Join-Path $scriptDir "NexusLaunchpad.exe"
$icoPath = Join-Path $scriptDir "NexusLaunchpad.ico"

if (-not (Test-Path $exePath)) {
    Write-Error "NexusLaunchpad.exe not found. Run .\build_exe.ps1 first."
    Exit 1
}

$wsh = New-Object -ComObject WScript.Shell

# 1. Desktop Shortcut
$desktopPath = [Environment]::GetFolderPath("Desktop")
$desktopLnk = Join-Path $desktopPath "Nexus Launchpad.lnk"
$shortcut = $wsh.CreateShortcut($desktopLnk)
$shortcut.TargetPath = $exePath
$shortcut.WorkingDirectory = $scriptDir
$shortcut.IconLocation = "$icoPath,0"
$shortcut.Description = "Nexus Launchpad - Unified Workstation & Homelab Command Center"
$shortcut.Save()
Write-Host "Created Desktop shortcut: $desktopLnk" -ForegroundColor Green

# 2. Start Menu Shortcut
$startMenuPath = [Environment]::GetFolderPath("Programs")
$startMenuLnk = Join-Path $startMenuPath "Nexus Launchpad.lnk"
$shortcut = $wsh.CreateShortcut($startMenuLnk)
$shortcut.TargetPath = $exePath
$shortcut.WorkingDirectory = $scriptDir
$shortcut.IconLocation = "$icoPath,0"
$shortcut.Description = "Nexus Launchpad - Unified Workstation & Homelab Command Center"
$shortcut.Save()
Write-Host "Created Start Menu shortcut: $startMenuLnk" -ForegroundColor Green
Write-Host "You can now search 'Nexus Launchpad' in Start Menu or right-click either shortcut to 'Pin to taskbar'." -ForegroundColor Cyan
