Add-Type -AssemblyName System.Drawing

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$icoPath = Join-Path $scriptDir "NexusLaunchpad.ico"
$pngPath = Join-Path $scriptDir "public\favicon.png"

# Sizes to generate for a professional Windows .ico
$sizes = @(256, 64, 48, 32, 16)
$bitmaps = @()

foreach ($size in $sizes) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear([System.Drawing.Color]::Transparent)

    # Rounded background squircle
    $margin = [Math]::Max(1, [int]($size * 0.04))
    $rect = New-Object System.Drawing.Rectangle $margin, $margin, ($size - 2 * $margin), ($size - 2 * $margin)
    $radius = [Math]::Max(2, [int]($size * 0.22))
    
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddArc($rect.X, $rect.Y, $radius, $radius, 180, 90)
    $path.AddArc($rect.Right - $radius, $rect.Y, $radius, $radius, 270, 90)
    $path.AddArc($rect.Right - $radius, $rect.Bottom - $radius, $radius, $radius, 0, 90)
    $path.AddArc($rect.X, $rect.Bottom - $radius, $radius, $radius, 90, 90)
    $path.CloseFigure()

    # Dark Indigo to Violet Gradient
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.Point 0, 0),
        (New-Object System.Drawing.Point $size, $size),
        [System.Drawing.Color]::FromArgb(15, 23, 42), # Slate 900
        [System.Drawing.Color]::FromArgb(67, 56, 202)  # Indigo 700
    )
    $g.FillPath($brush, $path)

    # Subtle Border
    $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(99, 102, 241), [Math]::Max(1, [int]($size * 0.03)))
    $g.DrawPath($pen, $path)

    # Rocket Emoji 🚀 (0x1F680)
    $fontSize = [int]($size * 0.52)
    $font = New-Object System.Drawing.Font("Segoe UI Emoji", $fontSize, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
    $format = New-Object System.Drawing.StringFormat
    $format.Alignment = [System.Drawing.StringAlignment]::Center
    $format.LineAlignment = [System.Drawing.StringAlignment]::Center

    $textRect = New-Object System.Drawing.RectangleF 0, ($size * 0.02), $size, $size
    $textBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $g.DrawString([char]::ConvertFromUtf32(0x1F680), $font, $textBrush, $textRect, $format)

    $g.Dispose()
    $bitmaps += $bmp

    if ($size -eq 256) {
        $bmp.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
    }
}

# Pack into multi-resolution .ico file
$ms = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($ms)

# ICONDIR header
$bw.Write([uint16]0) # Reserved
$bw.Write([uint16]1) # Type (1 for icon)
$bw.Write([uint16]$bitmaps.Count) # Image count

$pngStreams = @()
foreach ($b in $bitmaps) {
    $pngMs = New-Object System.IO.MemoryStream
    $b.Save($pngMs, [System.Drawing.Imaging.ImageFormat]::Png)
    $pngStreams += $pngMs
}

$offset = 6 + (16 * $bitmaps.Count)

for ($i = 0; $i -lt $bitmaps.Count; $i++) {
    $b = $bitmaps[$i]
    $pngMs = $pngStreams[$i]
    $dataLength = [uint32]$pngMs.Length

    $w = if ($b.Width -ge 256) { [byte]0 } else { [byte]$b.Width }
    $h = if ($b.Height -ge 256) { [byte]0 } else { [byte]$b.Height }

    $bw.Write($w)          # Width
    $bw.Write($h)          # Height
    $bw.Write([byte]0)     # Color count
    $bw.Write([byte]0)     # Reserved
    $bw.Write([uint16]1)   # Color planes
    $bw.Write([uint16]32)  # Bits per pixel
    $bw.Write($dataLength) # Size of image data
    $bw.Write([uint32]$offset) # Offset to image data

    $offset += $dataLength
}

for ($i = 0; $i -lt $bitmaps.Count; $i++) {
    $pngBytes = $pngStreams[$i].ToArray()
    $bw.Write($pngBytes, 0, $pngBytes.Length)
    $pngStreams[$i].Dispose()
    $bitmaps[$i].Dispose()
}

$bw.Flush()
[System.IO.File]::WriteAllBytes($icoPath, $ms.ToArray())
$bw.Dispose()
$ms.Dispose()

Write-Host "Successfully generated multi-res icon at $icoPath and $pngPath"
