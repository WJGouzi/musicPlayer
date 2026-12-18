<#
.SYNOPSIS
  Pure-vector Apple macOS Big Sur / Tahoe style Rounded-Rectangle (Squircle) Windows icon generator.
  Renders the official MELUNE PureToneMark crescent-moon musical note SVG path at 1024px via WPF
  onto a 22.5% rounded rectangle with Moonlit Indigo Liquid Glass gradients & optical specular rim,
  then outputs the full src-tauri/icons/*.png suite + 7-size icon.ico (16..256px).
#>
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Drawing

$IconsDir = (Resolve-Path (Join-Path $PSScriptRoot '..\src-tauri\icons')).Path

# Official MELUNE PureToneMark SVG path (viewBox 0 0 108 108)
$NoteShadowPathData = 'M53.16,56.21 L53.16,31.96 C53.16,28.38 56.11,25.85 59.70,26.59 C67.93,28.27 75.31,32.81 79.32,39.24 C81.00,41.98 80.05,45.57 77.21,46.94 C74.78,48.10 71.93,47.26 70.35,45.15 C67.61,41.46 64.34,39.24 61.17,38.29 L61.17,69.72 A15.40,15.40 0 1,1 30.39,69.16 A11.18,11.18 0 1,0 44.55,54.37 A15.40,15.40 0 0,1 53.16,56.21 Z'
$NoteMainPathData   = 'M53.16,54.41 L53.16,30.16 C53.16,26.58 56.11,24.05 59.70,24.79 C67.93,26.47 75.31,31.01 79.32,37.44 C81.00,40.18 80.05,43.77 77.21,45.14 C74.78,46.30 71.93,45.46 70.35,43.35 C67.61,39.66 64.34,37.44 61.17,36.49 L61.17,67.92 A15.40,15.40 0 1,1 30.39,67.36 A11.18,11.18 0 1,0 44.55,52.57 A15.40,15.40 0 0,1 53.16,54.41 Z'

function Render-MasterSquircle1024 {
  $S = 1024.0
  # Crisp 4% bleed so Windows 16px/32px taskbar & 48px/64px desktop icons show unmistakable macOS squircle corners
  $pad = [Math]::Round($S * 0.04)
  $box = $S - ($pad * 2.0)
  $radius = $box * 0.225

  $dv = New-Object System.Windows.Media.DrawingVisual
  $dc = $dv.RenderOpen()
  try {
    $rect = New-Object System.Windows.Rect($pad, $pad, $box, $box)
    $squircleGeo = New-Object System.Windows.Media.RectangleGeometry($rect, $radius, $radius)

    # 1. Subtle crisp contact elevation shadow strictly inside the 4% bleed margin
    for ($i = 3; $i -ge 1; $i--) {
      $spread = $i * 3.0
      $dy = $i * 4.0
      $alpha = [byte]([Math]::Round(22 / $i))
      $shadowRect = New-Object System.Windows.Rect(($pad - $spread * 0.25), ($pad + $dy), ($box + $spread * 0.5), ($box + $spread * 0.25))
      $shadowGeo = New-Object System.Windows.Media.RectangleGeometry($shadowRect, ($radius + $spread * 0.15), ($radius + $spread * 0.15))
      $shadowBrush = New-Object System.Windows.Media.SolidColorBrush([System.Windows.Media.Color]::FromArgb($alpha, 6, 11, 30))
      $dc.DrawGeometry($shadowBrush, $null, $shadowGeo)
    }

    # 2. Clip everything inside the crisp Apple rounded rectangle
    $dc.PushClip($squircleGeo)

    # Base Moonlit Indigo 155-deg linear gradient matching PureToneMark.vue
    $baseGrad = New-Object System.Windows.Media.LinearGradientBrush
    $baseGrad.StartPoint = New-Object System.Windows.Point(0.18, 0.0)
    $baseGrad.EndPoint = New-Object System.Windows.Point(0.84, 1.0)
    $baseGrad.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(255, 58, 96, 206), 0.0)))
    $baseGrad.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(255, 29, 50, 124), 0.48)))
    $baseGrad.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(255, 11, 19, 56), 1.0)))
    $dc.DrawRectangle($baseGrad, $null, $rect)

    # Top-left icy-blue Liquid Glass radial glow
    $glowTop = New-Object System.Windows.Media.RadialGradientBrush
    $glowTop.Center = New-Object System.Windows.Point(0.32, 0.14)
    $glowTop.GradientOrigin = New-Object System.Windows.Point(0.32, 0.14)
    $glowTop.RadiusX = 0.68
    $glowTop.RadiusY = 0.68
    $glowTop.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(115, 174, 212, 255), 0.0)))
    $glowTop.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(28, 106, 149, 247), 0.48)))
    $glowTop.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(0, 106, 149, 247), 1.0)))
    $dc.DrawRectangle($glowTop, $null, $rect)

    # Bottom-right violet atmospheric highlight
    $glowBot = New-Object System.Windows.Media.RadialGradientBrush
    $glowBot.Center = New-Object System.Windows.Point(0.84, 0.86)
    $glowBot.GradientOrigin = New-Object System.Windows.Point(0.84, 0.86)
    $glowBot.RadiusX = 0.58
    $glowBot.RadiusY = 0.58
    $glowBot.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(72, 129, 112, 255), 0.0)))
    $glowBot.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(0, 123, 107, 255), 1.0)))
    $dc.DrawRectangle($glowBot, $null, $rect)

    # 3. Official MELUNE Crescent-Moon Musical Note (scaled cleanly from 108x108 viewBox onto tile)
    $glyphScale = ($box * 0.94) / 108.0
    $glyphOffset = $pad + ($box * 0.03)
    $xf = New-Object System.Windows.Media.TransformGroup
    $xf.Children.Add((New-Object System.Windows.Media.ScaleTransform($glyphScale, $glyphScale)))
    $xf.Children.Add((New-Object System.Windows.Media.TranslateTransform($glyphOffset, $glyphOffset)))

    $dc.PushTransform($xf)
    $shadowNoteGeo = [System.Windows.Media.Geometry]::Parse($NoteShadowPathData)
    $shadowNoteBrush = New-Object System.Windows.Media.SolidColorBrush([System.Windows.Media.Color]::FromArgb(92, 4, 9, 34))
    $dc.DrawGeometry($shadowNoteBrush, $null, $shadowNoteGeo)

    $mainNoteGeo = [System.Windows.Media.Geometry]::Parse($NoteMainPathData)
    $mainNoteGrad = New-Object System.Windows.Media.LinearGradientBrush
    $mainNoteGrad.StartPoint = New-Object System.Windows.Point(0.2, 0.0)
    $mainNoteGrad.EndPoint = New-Object System.Windows.Point(0.8, 1.0)
    $mainNoteGrad.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(255, 255, 255, 255), 0.0)))
    $mainNoteGrad.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(255, 234, 242, 255), 1.0)))
    $dc.DrawGeometry($mainNoteGrad, $null, $mainNoteGeo)
    $dc.Pop() # transform

    # 4. Apple Liquid Glass top specular inner rim
    $rimInset = 6.0
    $rimRect = New-Object System.Windows.Rect(($pad + $rimInset), ($pad + $rimInset), ($box - $rimInset * 2), ($box - $rimInset * 2))
    $rimGeo = New-Object System.Windows.Media.RectangleGeometry($rimRect, ($radius - $rimInset), ($radius - $rimInset))
    $rimGrad = New-Object System.Windows.Media.LinearGradientBrush
    $rimGrad.StartPoint = New-Object System.Windows.Point(0.5, 0.0)
    $rimGrad.EndPoint = New-Object System.Windows.Point(0.5, 1.0)
    $rimGrad.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(135, 255, 255, 255), 0.0)))
    $rimGrad.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(26, 255, 255, 255), 0.42)))
    $rimGrad.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(45, 8, 14, 38), 1.0)))
    $rimPen = New-Object System.Windows.Media.Pen($rimGrad, 10.0)
    $dc.DrawGeometry($null, $rimPen, $rimGeo)

    $dc.Pop() # clip
  } finally {
    $dc.Close()
  }

  $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap(1024, 1024, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
  $rtb.Render($dv)

  $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
  $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
  $ms = New-Object System.IO.MemoryStream
  $enc.Save($ms)
  $ms.Position = 0
  return [System.Drawing.Image]::FromStream($ms)
}

function Resize-IconBitmap([System.Drawing.Image]$master, [int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($master, 0, 0, $size, $size)
  } finally {
    $g.Dispose()
  }
  return $bmp
}

function Save-Png([System.Drawing.Image]$master, [int]$size, [string]$destPath) {
  $bmp = Resize-IconBitmap $master $size
  try {
    $bmp.Save($destPath, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    $bmp.Dispose()
  }
}

function Convert-BitmapToIcoDibBytes([System.Drawing.Bitmap]$bmp) {
  $w = $bmp.Width
  $h = $bmp.Height
  $andStride = [int]([Math]::Ceiling($w / 32.0) * 4)
  $xorSize = $w * $h * 4
  $andSize = $andStride * $h

  $ms = New-Object System.IO.MemoryStream
  $bw = New-Object System.IO.BinaryWriter($ms)
  try {
    # BITMAPINFOHEADER (40 bytes) — standard Windows 32-bit BGRA ICO DIB
    $bw.Write([UInt32]40)                 # biSize
    $bw.Write([Int32]$w)                  # biWidth
    $bw.Write([Int32]($h * 2))            # biHeight (XOR + AND)
    $bw.Write([UInt16]1)                  # biPlanes
    $bw.Write([UInt16]32)                 # biBitCount
    $bw.Write([UInt32]0)                  # biCompression (BI_RGB)
    $bw.Write([UInt32]($xorSize + $andSize)) # biSizeImage
    $bw.Write([Int32]0)                   # biXPelsPerMeter
    $bw.Write([Int32]0)                   # biYPelsPerMeter
    $bw.Write([UInt32]0)                  # biClrUsed
    $bw.Write([UInt32]0)                  # biClrImportant

    # Bottom-up 32-bit BGRA XOR pixel rows
    $xorBuf = New-Object byte[] $xorSize
    $andBuf = New-Object byte[] $andSize
    $dstOff = 0
    for ($y = $h - 1; $y -ge 0; $y--) {
      $andRowBase = ($h - 1 - $y) * $andStride
      for ($x = 0; $x -lt $w; $x++) {
        $px = $bmp.GetPixel($x, $y)
        $xorBuf[$dstOff]     = $px.B
        $xorBuf[$dstOff + 1] = $px.G
        $xorBuf[$dstOff + 2] = $px.R
        $xorBuf[$dstOff + 3] = $px.A
        $dstOff += 4
        if ($px.A -eq 0) {
          $byteIdx = $andRowBase + ($x -shr 3)
          $bitMask = 1 -shl (7 - ($x -band 7))
          $andBuf[$byteIdx] = [byte]($andBuf[$byteIdx] -bor $bitMask)
        }
      }
    }
    $bw.Write($xorBuf)
    $bw.Write($andBuf)
    $bw.Flush()
    return $ms.ToArray()
  } finally {
    $bw.Dispose()
    $ms.Dispose()
  }
}

function Save-MultiSizeIco([System.Drawing.Image]$master, [int[]]$sizes, [string]$destPath) {
  # Official Microsoft ICO spec: 16..128 as uncompressed 32-bit BGRA DIB + AND mask; 256 as PNG
  $frames = @()
  foreach ($sz in $sizes) {
    $bmp = Resize-IconBitmap $master $sz
    try {
      if ($sz -ge 256) {
        $ms = New-Object System.IO.MemoryStream
        try {
          $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
          $frames += ,@($sz, $ms.ToArray())
        } finally {
          $ms.Dispose()
        }
      } else {
        $dibBytes = Convert-BitmapToIcoDibBytes $bmp
        $frames += ,@($sz, $dibBytes)
      }
    } finally {
      $bmp.Dispose()
    }
  }

  $fs = New-Object System.IO.FileStream($destPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
  $bw = New-Object System.IO.BinaryWriter($fs)
  try {
    $bw.Write([UInt16]0)
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]$frames.Count)

    $offset = 6 + (16 * $frames.Count)
    foreach ($frame in $frames) {
      $sz = [int]$frame[0]
      $bytes = [byte[]]$frame[1]
      $dimByte = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
      $bw.Write($dimByte)
      $bw.Write($dimByte)
      $bw.Write([byte]0)
      $bw.Write([byte]0)
      $bw.Write([UInt16]1)
      $bw.Write([UInt16]32)
      $bw.Write([UInt32]$bytes.Length)
      $bw.Write([UInt32]$offset)
      $offset += $bytes.Length
    }
    foreach ($frame in $frames) {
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

$master = Render-MasterSquircle1024
try {
  foreach ($entry in $pngTargets.GetEnumerator()) {
    Save-Png $master $entry.Value (Join-Path $IconsDir $entry.Key)
  }
  Save-MultiSizeIco $master @(16, 24, 32, 48, 64, 128, 256) (Join-Path $IconsDir 'icon.ico')
  Write-Host "Generated $($pngTargets.Count) pure-vector macOS squircle PNGs + 7-size icon.ico in $IconsDir" -ForegroundColor Green
} finally {
  $master.Dispose()
}
