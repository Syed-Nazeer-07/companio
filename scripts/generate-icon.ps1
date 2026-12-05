$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

# Generate matching, high-DPI Obsidian & Pearl Windows icon assets from one vector-like drawing.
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

    $bg = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
      [System.Drawing.PointF]::new(0, 0),
      [System.Drawing.PointF]::new(128, 128),
      [System.Drawing.Color]::FromArgb(28, 31, 38),
      [System.Drawing.Color]::FromArgb(13, 15, 19)
    )
    $border = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(48, 54, 66), [float]2.5)
    $shape = [System.Drawing.Drawing2D.GraphicsPath]::new()
    try {
      $shape.AddArc(4, 4, 60, 60, 180, 90)
      $shape.AddArc(64, 4, 60, 60, 270, 90)
      $shape.AddArc(64, 64, 60, 60, 0, 90)
      $shape.AddArc(4, 64, 60, 60, 90, 90)
      $shape.CloseFigure()
      $graphics.FillPath($bg, $shape)
      $graphics.DrawPath($border, $shape)
    } finally {
      $shape.Dispose()
      $border.Dispose()
      $bg.Dispose()
    }

    $pearl = [System.Drawing.Color]::FromArgb(245, 247, 250)
    $stroke = [System.Drawing.Pen]::new($pearl, [float]15.5)
    try {
      $stroke.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
      $stroke.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
      $graphics.DrawArc($stroke, 24, 29, 73, 70, 54, 234)
    } finally {
      $stroke.Dispose()
    }

    $silver = [System.Drawing.Color]::FromArgb(214, 220, 230)
    $barPen = [System.Drawing.Pen]::new($silver, [float]13.5)
    try {
      $barPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
      $barPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
      $graphics.DrawLine($barPen, [float]93.0, [float]54.0, [float]93.0, [float]74.0)
    } finally {
      $barPen.Dispose()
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
