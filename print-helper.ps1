# الطباعة المباشرة: يستقبل الملصق من التطبيق على هذا الجهاز فقط، ويرسله إلى طابعة Zebra بلغتها (ZPL)
# وبمقاسه، فلا يعتمد على مقاس الورق في التعريف، وبلا نافذة طباعة ولا هوامش ولا تاريخ.
# ويحفظ بيانات التطبيق في ملف واحد (المجلد data) تقرؤه كل المتصفحات على هذا الجهاز.
# -Site: رابط الموقع المسموح له بالطباعة. -Printer: اسم طابعة محددة. -OutFile: للتجربة، يكتب الأوامر في ملف بدل الطابعة.
param([string]$Printer = '', [int]$Port = 17420, [string]$OutFile = '', [string]$Site = 'https://paper-pricing.mnmn030405.workers.dev', [string]$DataDir = (Join-Path $PSScriptRoot 'data'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.ComponentModel; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices; using System.Text;
public static class RawLabel {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct DocInfo { public string Name, Output, Type; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinter(string name, out IntPtr h, IntPtr defaults);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern int StartDocPrinter(IntPtr h, int level, ref DocInfo info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] data, int count, out int written);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  static Exception Fail(string step) { var e = new Win32Exception(Marshal.GetLastWin32Error()); return new Exception(step + " (" + e.NativeErrorCode + "): " + e.Message); }

  public static void Send(string printer, byte[] data) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw Fail("OpenPrinter");
    try {
      var info = new DocInfo { Name = "Label", Type = "RAW" };
      if (StartDocPrinter(h, 1, ref info) == 0) throw Fail("StartDocPrinter");
      int written;
      if (!WritePrinter(h, data, data.Length, out written) || written != data.Length) { var e = Fail("WritePrinter"); EndDocPrinter(h); throw e; }
      if (!EndDocPrinter(h)) throw Fail("EndDocPrinter");
    } finally { ClosePrinter(h); }
  }

  /// الصورة كأمر ^GFA: كل نقطة سوداء = 1
  public static string Graphic(Bitmap b) {
    int row = (b.Width + 7) / 8;
    var hex = new StringBuilder(row * b.Height * 2 + 40);
    hex.AppendFormat("^GFA,{0},{0},{1},", row * b.Height, row);
    var d = b.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
    try {
      var line = new int[b.Width];
      for (int y = 0; y < b.Height; y++) {
        Marshal.Copy(new IntPtr(d.Scan0.ToInt64() + (long)y * d.Stride), line, 0, b.Width);
        for (int i = 0; i < row; i++) {
          int v = 0;
          for (int k = 0; k < 8; k++) { int x = i * 8 + k; if (x < b.Width && ((line[x] >> 8) & 255) < 128) v |= 128 >> k; }
          hex.Append(v.ToString("X2"));
        }
      }
    } finally { b.UnlockBits(d); }
    return hex.ToString();
  }
}
'@

function Find-LabelPrinter {
  $all = @(Get-CimInstance Win32_Printer)
  if ($Printer) { $found = @($all | Where-Object { $_.Name -eq $Printer }) }
  else { $found = @($all | Where-Object { "$($_.Name) $($_.DriverName)" -match 'zebra|zdesigner|ZD4\d\d' } | Sort-Object WorkOffline, { $_.Name -notmatch 'copy|نسخ' }, { -not $_.Default }) } # «نسخة 1» هي الأحدث تعريفًا عادةً
  if (-not $found.Count) { throw 'لم نجد طابعة Zebra على هذا الجهاز. تأكد من تعريفها في Windows.' }
  $found
}

# دقة الطابعة من تعريفها: 203 أو 300
function Get-PrinterDpi([string]$name) {
  try {
    $s = New-Object Drawing.Printing.PrinterSettings
    $s.PrinterName = $name
    $g = $s.CreateMeasurementGraphics()
    $dpi = $g.DpiX
    $g.Dispose()
    if ($dpi -gt 250 -and $dpi -lt 350) { return 300 }
  } catch { }
  203
}

function Get-Number($value, [double]$min, [double]$max) {
  $n = [double]$value
  if (-not ($n -ge $min -and $n -le $max)) { throw 'بيانات الملصق غير صالحة.' }
  $n
}

# الأبعاد كلها بالمليمتر، ويرسلها التطبيق من نفس التصميم الذي يعرضه في المعاينة
function Get-LabelZpl($job, [int]$dpi) {
  $w = Get-Number $job.width 20 110
  $h = Get-Number $job.height 10 100
  $copies = [int](Get-Number $job.copies 1 500)
  $script:items = @($job.items)
  if ($items.Count -lt 1 -or $items.Count -gt 20) { throw 'بيانات الملصق غير صالحة.' }
  $perMm = if ($dpi -eq 300) { 300 / 25.4 } else { 8 }
  $image = New-Object Drawing.Bitmap([int][math]::Round($w * $perMm), [int][math]::Round($h * $perMm), [Drawing.Imaging.PixelFormat]::Format32bppRgb)
  $image.SetResolution($dpi, $dpi)
  $g = [Drawing.Graphics]::FromImage($image)
  try {
    $g.Clear([Drawing.Color]::White)
    $g.TextRenderingHint = [Drawing.Text.TextRenderingHint]::SingleBitPerPixelGridFit
    Write-LabelPage $g
    # السطر الأول يعيد رموز أوامر ZPL إلى أصلها، كما يفعل تعريف Zebra
    [string][char]16 + "CT~~CD,~CC^~CT~`r`n^XA^PON^LH0,0^PW$($image.Width)^LL$($image.Height)^FO0,0" + [RawLabel]::Graphic($image) + "^FS^PQ$copies^XZ`r`n"
  } finally { $g.Dispose(); $image.Dispose() }
}

function Send-Label($job) {
  if ($OutFile) {
    [IO.File]::WriteAllText($OutFile, (Get-LabelZpl $job 203), [Text.Encoding]::ASCII)
    return $OutFile
  }
  $failures = @()
  $printers = @(Find-LabelPrinter)
  if ($job.printer) { # اختيار المستخدم من الإعدادات
    $printers = @($printers | Where-Object { $_.Name -eq $job.printer })
    if (-not $printers.Count) { throw "الطابعة المختارة في الإعدادات غير موجودة: $($job.printer)" }
  }
  foreach ($p in $printers) {
    $data = [Text.Encoding]::ASCII.GetBytes((Get-LabelZpl $job (Get-PrinterDpi $p.Name)))
    try { [RawLabel]::Send($p.Name, $data); return $p.Name }
    catch {
      $reason = $_.Exception.GetBaseException().Message
      $failures += "$($p.Name) [$($p.PortName)]: $reason"
      # نجرب طابعة Zebra التالية فقط إن لم تبدأ المهمة، حتى لا يُطبع الملصق مرتين
      if ($reason -notmatch '^(OpenPrinter|StartDocPrinter) ') { break }
    }
  }
  throw ($failures -join ' | ')
}

function Write-LabelPage($g) {
  $g.PageUnit = [Drawing.GraphicsUnit]::Pixel # نقاط الطابعة نفسها
  $dx = $g.DpiX / 25.4; $dy = $g.DpiY / 25.4
  foreach ($i in $script:items) {
    $x = [double]$i.x * $dx; $y = [double]$i.y * $dy; $w = [double]$i.w * $dx; $h = [double]$i.h * $dy
    if ($i.bits) {
      # كل شريط عدد صحيح من نقاط الطابعة حتى يقرأه القارئ
      $dot = [math]::Max(1, [math]::Floor($w / $i.bits.Length + .02))
      $start = [math]::Round($x + ($w - $dot * $i.bits.Length) / 2)
      foreach ($m in [regex]::Matches($i.bits, '1+')) {
        $g.FillRectangle([Drawing.Brushes]::Black, [single]($start + $m.Index * $dot), [single][math]::Round($y), [single]($m.Length * $dot), [single][math]::Round($h))
      }
      continue
    }
    $brush = if ($i.invert) { [Drawing.Brushes]::White } else { [Drawing.Brushes]::Black }
    if ($i.mono) { # الشعار ورمز الريال: نقاط جاهزة بدقة الطابعة
      $sx = [math]::Round($w) / $i.mono.w; $sy = [math]::Round($h) / $i.mono.h
      $left = [math]::Round($x); $line = [math]::Round($y)
      foreach ($row in $i.mono.rows) {
        foreach ($m in [regex]::Matches($row, '1+')) {
          $g.FillRectangle($brush, [single]($left + $m.Index * $sx), [single]$line, [single]($m.Length * $sx), [single]$sy)
        }
        $line += $sy
      }
      continue
    }
    if ($i.fill) {
      $d = [single](2 * [double]$i.radius * $dx); $x = [math]::Round($x); $y = [math]::Round($y)
      $path = New-Object Drawing.Drawing2D.GraphicsPath
      $path.AddArc([single]$x, [single]$y, $d, $d, 180, 90)
      $path.AddArc([single]($x + $w - $d), [single]$y, $d, $d, 270, 90)
      $path.AddArc([single]($x + $w - $d), [single]($y + $h - $d), $d, $d, 0, 90)
      $path.AddArc([single]$x, [single]($y + $h - $d), $d, $d, 90, 90)
      $path.CloseFigure()
      $g.FillPath([Drawing.Brushes]::Black, $path)
      $path.Dispose()
      continue
    }
    $style = if ($i.bold) { [Drawing.FontStyle]::Bold } else { [Drawing.FontStyle]::Regular }
    $font = New-Object Drawing.Font('Arial', [single]($i.pt * $g.DpiY / 72), $style, [Drawing.GraphicsUnit]::Pixel)
    $format = New-Object Drawing.StringFormat([Drawing.StringFormat]::GenericTypographic) # بلا حشو جانبي، كالمعاينة
    try {
      $format.FormatFlags = [Drawing.StringFormatFlags]::NoWrap
      if ($i.rtl) { $format.FormatFlags = $format.FormatFlags -bor [Drawing.StringFormatFlags]::DirectionRightToLeft }
      $format.Trimming = [Drawing.StringTrimming]::EllipsisCharacter
      # Near هو اليمين عند اتجاه RTL
      $format.Alignment = if ($i.align -eq 'center') { 'Center' } elseif (($i.align -eq 'left') -eq [bool]$i.rtl) { 'Far' } else { 'Near' }
      $box = New-Object Drawing.RectangleF([single]$x, [single]$y, [single]$w, [single]$h)
      $g.DrawString([string]$i.text, $font, $brush, $box, $format)
    } finally { $font.Dispose(); $format.Dispose() }
  }
}

# ---------- ملف البيانات ----------
$dataFile = Join-Path $DataDir 'paper-pricing-data.json'

# مفتاح يقرؤه التطبيق من القرص. بدونه لا تُقرأ البيانات، فلا تصل إليها مواقع الإنترنت
function Get-DataKey {
  $file = Join-Path $DataDir 'key.js'
  [void][IO.Directory]::CreateDirectory($DataDir)
  if ((Test-Path -LiteralPath $file) -and [IO.File]::ReadAllText($file) -match "'([0-9a-f]{64})'") { return $Matches[1] }
  $random = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($random); $rng.Dispose()
  $key = [BitConverter]::ToString($random).Replace('-', '').ToLower()
  [IO.File]::WriteAllText($file, "window.PAPER_PRICING_KEY = '$key';", [Text.Encoding]::ASCII)
  $key
}

function Get-Revision([byte[]]$bytes) {
  $sha = [Security.Cryptography.SHA256]::Create()
  try { [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '').ToLower() } finally { $sha.Dispose() }
}

# الكتابة في ملف مؤقت ثم التبديل، فلا يتلف الملف إن انقطعت الكهرباء. ونسخة يومية قبل أول تعديل، لآخر 30 يوم عمل
function Save-Data([byte[]]$bytes) {
  [void][IO.Directory]::CreateDirectory($DataDir)
  $temp = "$dataFile.tmp"
  $stream = New-Object IO.FileStream($temp, [IO.FileMode]::Create)
  try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
  if (-not [IO.File]::Exists($dataFile)) { [IO.File]::Move($temp, $dataFile); return }
  $backups = Join-Path $DataDir 'backups'
  [void][IO.Directory]::CreateDirectory($backups)
  $daily = Join-Path $backups ((Get-Date).ToString('yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture) + '.json')
  if (-not [IO.File]::Exists($daily)) {
    [IO.File]::Copy($dataFile, $daily)
    Get-ChildItem -LiteralPath $backups -Filter '????-??-??.json' | Sort-Object Name -Descending | Select-Object -Skip 30 | Remove-Item -Force
  }
  [IO.File]::Replace($temp, $dataFile, "$dataFile.previous")
}

# نسخة سابقة من هذا البرنامج قد تكون تعمل: أوقفها حتى تعمل النسخة الحالية
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
  Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match '-File\s+"?[^"]*print-helper\.ps1' } |
  ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch { } }
Start-Sleep -Milliseconds 300

$listener = New-Object Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try { $listener.Start() } catch { exit 1 }
$dataKey = ''
try { $dataKey = Get-DataKey } catch { } # الطباعة تعمل حتى لو تعذرت الكتابة في المجلد
while ($listener.IsListening) {
  $c = $listener.GetContext()
  $code = 200; $reply = @{}; $raw = $null
  try {
    $origin = $c.Request.Headers['Origin']
    if ($origin -cne 'null' -and $origin -cne $Site) { $code = 403; throw 'مصدر غير مسموح.' } # صفحات file:// ترسل null
    $c.Response.Headers.Add('Access-Control-Allow-Origin', $origin)
    $c.Response.Headers.Add('Access-Control-Allow-Headers', 'Content-Type, X-Key, X-Base')
    $c.Response.Headers.Add('Access-Control-Expose-Headers', 'X-Rev')
    $c.Response.Headers.Add('Access-Control-Allow-Private-Network', 'true')
    if ($c.Request.HttpMethod -eq 'POST' -and $c.Request.Url.AbsolutePath -eq '/print') {
      if ($c.Request.ContentType -notlike 'application/json*' -or $c.Request.ContentLength64 -gt 100000) { $code = 400; throw 'طلب غير صالح.' }
      $reader = New-Object IO.StreamReader($c.Request.InputStream, [Text.Encoding]::UTF8)
      $code = 500
      $reply.printer = Send-Label ($reader.ReadToEnd() | ConvertFrom-Json)
      $code = 200
    } elseif ($c.Request.HttpMethod -eq 'GET' -and $c.Request.Url.AbsolutePath -eq '/printers') {
      $code = 500
      $reply.printers = @(Find-LabelPrinter | ForEach-Object { @{ name = $_.Name; port = $_.PortName; offline = [bool]$_.WorkOffline } })
      $code = 200
    } elseif ($c.Request.HttpMethod -in 'GET', 'POST' -and $c.Request.Url.AbsolutePath -eq '/data') {
      if (-not $dataKey) { $code = 500; $dataKey = Get-DataKey }
      if ($c.Request.Headers['X-Key'] -cne $dataKey) { $code = 403; throw 'مفتاح غير صحيح.' }
      $code = 500
      $base = $c.Request.Headers['X-Base']
      $rev = 'none'; $stored = $null
      if ([IO.File]::Exists($dataFile)) { $stored = [IO.File]::ReadAllBytes($dataFile); $rev = Get-Revision $stored }
      if ($c.Request.HttpMethod -eq 'GET') {
        if ($rev -eq 'none') { $code = 404 }
        elseif ($rev -eq $base) { $code = 204 }
        else { $raw = $stored; $code = 200 }
      } elseif ($base -ne $rev) { $code = 409 } # غيّره متصفح آخر
      else {
        $length = $c.Request.ContentLength64
        if ($c.Request.ContentType -notlike 'application/json*' -or $length -lt 2 -or $length -gt 50MB) { $code = 400; throw 'طلب غير صالح.' }
        $memory = New-Object IO.MemoryStream
        $c.Request.InputStream.CopyTo($memory)
        $body = $memory.ToArray()
        if ($body.Length -ne $length) { $code = 400; throw 'وصلت البيانات ناقصة.' }
        Save-Data $body
        $rev = Get-Revision $body
        $code = 200
      }
      $c.Response.Headers.Add('X-Rev', $rev)
    } elseif ($c.Request.HttpMethod -ne 'OPTIONS') { $code = 404; throw 'غير موجود.' }
  } catch { $reply = @{ error = $_.Exception.Message } }
  try {
    $c.Response.StatusCode = $code
    if ($code -eq 204) { $c.Response.Close(); continue }
    $bytes = if ($raw) { , $raw } else { , [Text.Encoding]::UTF8.GetBytes(($reply | ConvertTo-Json -Compress -Depth 4)) }
    $c.Response.ContentType = 'application/json; charset=utf-8'
    $c.Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $c.Response.Close()
  } catch { }
}
