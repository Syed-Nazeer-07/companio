$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

# Generate matching, high-DPI Companio voice mark Windows icon assets from one vector-like drawing.
# Never depend on a developer's personal C:\Users path.
$outDir = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\build'))
[System.IO.Directory]::CreateDirectory($outDir) | Out-Null

function New-CompanioImage([int]$size) {
  $bitmap = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.Clear([System.Drawing.Color]::Transparent)
    $graphics.ScaleTransform(($size / 128.0), ($size / 128.0))

    $disc = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(11, 11, 12))
    $ring = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(108, 108, 118), [float]3)
    $wave = [System.Drawing.Pen]::new([System.Drawing.Color]::White, [float]13)
    try {
      $graphics.FillEllipse($disc, 2, 2, 124, 124)
      $graphics.DrawEllipse($ring, 2, 2, 124, 124)
      $graphics.TranslateTransform(64, 64)
      $graphics.RotateTransform(13)
      $graphics.TranslateTransform(-64, -64)
      $wave.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
      $wave.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
      $graphics.DrawLine($wave, 34, 60, 34, 80)
      $graphics.DrawLine($wave, 54, 36, 54, 94)
      $graphics.DrawLine($wave, 74, 46, 74, 80)
      $graphics.DrawLine($wave, 94, 48, 94, 60)
    } finally {
      $wave.Dispose()
      $disc.Dispose()
      $ring.Dispose()
    }
  } finally {
    $graphics.Dispose()
  }
  return $bitmap
}

$pngPath = Join-Path $outDir 'icon.png'
$icoPath = Join-Path $outDir 'icon.ico'
$master = New-CompanioImage 256
try { $master.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png) }
finally { $master.Dispose() }

# ICO format: 6-byte header, 16-byte entry per resolution, then PNG bytes.
# PNG-backed ICO entries are supported by Windows 10/11 and look sharp at
# 16px taskbar/tray scale as well as 256px Explorer icon scale.
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$payloads = @()
foreach ($size in $sizes) {
  $frame = New-CompanioImage $size
  $buffer = [System.IO.MemoryStream]::new()
  try {
    $frame.Save($buffer, [System.Drawing.Imaging.ImageFormat]::Png)
    $payloads += ,$buffer.ToArray()
  } finally {
    $frame.Dispose()
    $buffer.Dispose()
  }
}

$file = [System.IO.FileStream]::new($icoPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
$writer = [System.IO.BinaryWriter]::new($file)
try {
  $writer.Write([UInt16]0)
  $writer.Write([UInt16]1)
  $writer.Write([UInt16]$sizes.Count)
  $offset = 6 + 16 * $sizes.Count
  for ($i = 0; $i -lt $sizes.Count; $i++) {
    $size = $sizes[$i]
    $dimension = if ($size -eq 256) { [byte]0 } else { [byte]$size }
    $writer.Write($dimension)
    $writer.Write($dimension)
    $writer.Write([byte]0)
    $writer.Write([byte]0)
    $writer.Write([UInt16]1)
    $writer.Write([UInt16]32)
    $writer.Write([UInt32]$payloads[$i].Length)
    $writer.Write([UInt32]$offset)
    $offset += $payloads[$i].Length
  }
  foreach ($payload in $payloads) { $writer.Write([byte[]]$payload) }
} finally {
  $writer.Dispose()
  $file.Dispose()
}
