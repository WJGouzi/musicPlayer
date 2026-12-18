<#
.SYNOPSIS
  Regenerate crisp anti-aliased circular transparent-background Windows icons
  (PNG set + multi-size 16..256px icon.ico) from src-tauri/icons/icon.png.
#>
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$IconsDir = (Resolve-Path (Join-Path $PSScriptRoot '..\src-tauri\icons')).Path
$SourcePath = Join-Path $IconsDir 'icon.png'
if (-not (Test-Path $SourcePath)) {
  throw "Source icon not found: $SourcePath"
}

# Load source bitmap completely into memory so we can overwrite icon.png safely
$srcBytes = [System.IO.File]::ReadAllBytes($SourcePath)
$srcMs = New-Object System.IO.MemoryStream(,$srcBytes)
$srcImg = [System.Drawing.Image]::FromStream($srcMs)

function New-CircularIconBitmap([System.Drawing.Image]$source, [int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    # Slight 2% safe inset so circular edge never clips on Windows taskbar/tray scaling
    $pad = [Math]::Max(0.5, $size * 0.02)
    $diam = $size - ($pad * 2.0)

    # Build supersampled circular clip path
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddEllipse([float]$pad, [float]$pad, [float]$diam, [float]$diam)
    $g.SetClip($path)

    # Slight 1.03x overscale inside the circle to keep the central PureTone note generous & crisp
    $drawPad = $pad - ($diam * 0.015)
    $drawSize = $diam * 1.03
    $g.DrawImage($source, [float]$drawPad, [float]$drawPad, [float]$drawSize, [float]$drawSize)

    $g.ResetClip()

    # Subtle optical Apple-style inner specular rim around the circle
    if ($size -ge 32) {
      $penWidth = [Math]::Max(1.0, $size * 0.014)
      $rimInset = $pad + ($penWidth * 0.5)
      $rimDiam = $diam - $penWidth
      $rimBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF(0, [float]$pad)),
        (New-Object System.Drawing.PointF(0, [float]($pad + $diam))),
        [System.Drawing.Color]::FromArgb(110, 255, 255, 255),
        [System.Drawing.Color]::FromArgb(40, 12, 20, 48)
      )
      $pen = New-Object System.Drawing.Pen($rimBrush, [float]$penWidth)
      $g.DrawEllipse($pen, [float]$rimInset, [float]$rimInset, [float]$rimDiam, [float]$rimDiam)
      $pen.Dispose()
      $rimBrush.Dispose()
    }
    $path.Dispose()
  } finally {
    $g.Dispose()
  }
  return $bmp
}

function Save-CircularPng([System.Drawing.Image]$source, [int]$size, [string]$destPath) {
  $bmp = New-CircularIconBitmap $source $size
  try {
    $bmp.Save($destPath, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    $bmp.Dispose()
  }
}

function Save-MultiSizeIco([System.Drawing.Image]$source, [int[]]$sizes, [string]$destPath) {
  $pngFrames = @()
  foreach ($sz in $sizes) {
    $bmp = New-CircularIconBitmap $source $sz
    $ms = New-Object System.IO.MemoryStream
    try {
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $pngFrames += ,@($sz, $ms.ToArray())
    } finally {
      $ms.Dispose()
      $bmp.Dispose()
    }
  }

  $fs = New-Object System.IO.FileStream($destPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
  $bw = New-Object System.IO.BinaryWriter($fs)
  try {
    # ICONDIR header: reserved=0, type=1 (ICO), count=N
    $bw.Write([UInt16]0)
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]$pngFrames.Count)

    $offset = 6 + (16 * $pngFrames.Count)
    foreach ($frame in $pngFrames) {
      $sz = [int]$frame[0]
      $bytes = [byte[]]$frame[1]
      $dimByte = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
      $bw.Write($dimByte)            # width
      $bw.Write($dimByte)            # height
      $bw.Write([byte]0)             # color count
      $bw.Write([byte]0)             # reserved
      $bw.Write([UInt16]1)           # color planes
      $bw.Write([UInt16]32)          # bits per pixel
      $bw.Write([UInt32]$bytes.Length)
      $bw.Write([UInt32]$offset)
      $offset += $bytes.Length
    }
    foreach ($frame in $pngFrames) {
      $bw.Write([byte[]]$frame[1])
    }
  } finally {
    $bw.Dispose()
    $fs.Dispose()
  }
}

$pngTargets = @{
  'icon.png'              = 512
  '32x32.png'             = 32
  '64x64.png'             = 64
  '128x128.png'           = 128
  '128x128@2x.png'        = 256
  'StoreLogo.png'         = 50
  'Square30x30Logo.png'   = 30
  'Square44x44Logo.png'   = 44
  'Square71x71Logo.png'   = 71
  'Square89x89Logo.png'   = 89
  'Square107x107Logo.png' = 107
  'Square142x142Logo.png' = 142
  'Square150x150Logo.png' = 150
  'Square284x284Logo.png' = 284
  'Square310x310Logo.png' = 310
}

try {
  foreach ($entry in $pngTargets.GetEnumerator()) {
    Save-CircularPng $srcImg $entry.Value (Join-Path $IconsDir $entry.Key)
  }
  Save-MultiSizeIco $srcImg @(16, 24, 32, 48, 64, 128, 256) (Join-Path $IconsDir 'icon.ico')
  Write-Host "Generated $($pngTargets.Count) circular PNGs + 7-size icon.ico cleanly in $IconsDir" -ForegroundColor Green
} finally {
  $srcImg.Dispose()
  $srcMs.Dispose()
}
