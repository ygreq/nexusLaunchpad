Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
Set-Location $scriptDir

# Helper to open the standalone app window
function Open-NexusApp {
    $edgeArgs = "--app=http://localhost:3333 --window-size=1440,920 --enable-features=msForceNoRoundedCornerAndMargin --disable-features=msEdgeSidebarV2,msHub"
    $cleanArgs = "--app=http://localhost:3333 --window-size=1440,920"
    $bravePath = "$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe"
    $chromePath = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
    $edgePath = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"

    if (Test-Path $bravePath) {
        Start-Process $bravePath -ArgumentList $cleanArgs
    } elseif (Test-Path $chromePath) {
        Start-Process $chromePath -ArgumentList $cleanArgs
    } elseif (Test-Path $edgePath) {
        Start-Process $edgePath -ArgumentList $edgeArgs
    } else {
        Start-Process "msedge" -ArgumentList $edgeArgs
    }
}

# Check if port 3333 is already in Listen state
$portCheck = Get-NetTCPConnection -LocalPort 3333 -State Listen -ErrorAction SilentlyContinue
if ($portCheck) {
    # If server is already running, just open the standalone app window and exit
    Open-NexusApp
    Exit
}

# Spawn Nexus Launchpad Node.js server in a hidden background process
$processInfo = New-Object System.Diagnostics.ProcessStartInfo
$processInfo.FileName = "node"
$processInfo.Arguments = "server.js"
$processInfo.WorkingDirectory = $scriptDir
$processInfo.CreateNoWindow = $true
$processInfo.UseShellExecute = $false

$global:nexusProcess = $null
try {
    $global:nexusProcess = [System.Diagnostics.Process]::Start($processInfo)
} catch {
    [System.Windows.Forms.MessageBox]::Show("Failed to start Nexus Launchpad background server. Ensure Node.js is installed.", "Nexus Launchpad Error", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Error)
    Exit
}

# Create System Tray Icon with 🚀 Rocket Icon
$trayIcon = New-Object System.Windows.Forms.NotifyIcon
$icoPath = Join-Path $scriptDir "NexusLaunchpad.ico"

if (Test-Path $icoPath) {
    $trayIcon.Icon = New-Object System.Drawing.Icon($icoPath)
} else {
    $bmp = New-Object System.Drawing.Bitmap 32, 32
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)
    $brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(79, 70, 229))
    $g.FillEllipse($brush, 1, 1, 30, 30)
    $font = New-Object System.Drawing.Font("Segoe UI Emoji", 15, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
    $textBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $g.DrawString([char]::ConvertFromUtf32(0x1F680), $font, $textBrush, 7, 5)
    $iconHandle = $bmp.GetHicon()
    $trayIcon.Icon = [System.Drawing.Icon]::FromHandle($iconHandle)
}

$trayIcon.Text = "Nexus Launchpad (Port 3333)"
$trayIcon.Visible = $true

# Helper to stop the server cleanly
function Stop-Server {
    if ($global:nexusProcess -and -not $global:nexusProcess.HasExited) {
        $pidToKill = $global:nexusProcess.Id
        Start-Process -FilePath "taskkill" -ArgumentList "/pid $pidToKill /T /F" -NoNewWindow -Wait -ErrorAction SilentlyContinue
    }
}

# Context Menu
$contextMenu = New-Object System.Windows.Forms.ContextMenuStrip

$menuOpen = New-Object System.Windows.Forms.ToolStripMenuItem("🚀 Open Nexus Launchpad")
$menuOpen.Font = New-Object System.Drawing.Font($menuOpen.Font, [System.Drawing.FontStyle]::Bold)
$menuOpen.Add_Click({ Open-NexusApp })

$menuSep1 = New-Object System.Windows.Forms.ToolStripSeparator

$menuRestart = New-Object System.Windows.Forms.ToolStripMenuItem("🔄 Restart Server")
$menuRestart.Add_Click({
    Stop-Server
    Start-Sleep -Seconds 1
    $global:nexusProcess = [System.Diagnostics.Process]::Start($processInfo)
    $trayIcon.ShowBalloonTip(2000, "Nexus Launchpad Restarted", "Background server process refreshed.", [System.Windows.Forms.ToolTipIcon]::Info)
})

$menuExit = New-Object System.Windows.Forms.ToolStripMenuItem("⏹️ Exit Nexus Launchpad")
$menuExit.Add_Click({
    Stop-Server
    $trayIcon.Visible = $false
    [System.Windows.Forms.Application]::Exit()
})

$contextMenu.Items.AddRange(@(
    $menuOpen,
    $menuSep1,
    $menuRestart,
    $menuExit
))

$trayIcon.ContextMenuStrip = $contextMenu

# Double-click opens the standalone app
$trayIcon.Add_DoubleClick({ Open-NexusApp })

# Show initial balloon tip
$trayIcon.ShowBalloonTip(2500, "Nexus Launchpad Running", "Nexus Launchpad is active in the system tray. Double-click to open.", [System.Windows.Forms.ToolTipIcon]::Info)

# Hook clean exit
[System.AppDomain]::CurrentDomain.add_ProcessExit({
    Stop-Server
})

# Message loop
[System.Windows.Forms.Application]::Run()
