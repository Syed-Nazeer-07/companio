'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const SENSITIVE_PROCESSES = Object.freeze([
  '1password',
  'bitwarden',
  'keepass',
  'keepassxc',
  'lastpass',
  'dashlane',
  'nordpass',
  'protonpass',
  'roboform',
  'enpass',
  'credentialuibroker',
  'consent',
  'lockapp',
  'logonui',
  'authhost',
  'secinit',
  'windowssecurity',
  'companio'
]);

const SENSITIVE_TITLE_PATTERNS = Object.freeze([
  /\binprivate\b/i,
  /\bincognito\b/i,
  /\bprivate\s+browsing\b/i,
  /\btor\s+browser\b/i,
  /\b(?:1password|bitwarden|keepass(?:xc)?|lastpass|dashlane|nordpass|proton\s*pass)\b/i,
  /\b(?:enter|confirm|verify)\s+(?:your\s+)?password\b/i,
  /\b(?:two[- ]factor|2fa|one[- ]time\s+password|authenticator|recovery\s+phrase|seed\s+phrase|mnemonic)\b/i,
  /\bwindows\s+security\b/i,
  /\buser\s+account\s+control\b/i,
  /(?:^|[\\/])\s*\.env(?:\.\w+)?\b/i,
  /\b(?:private\s+key|id_rsa|api\s+keys?|secret\s+manager|netbanking|online\s+banking|paypal|metamask)\b/i
]);

function normalizeProcessName(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\.exe$/i, '')
    .replace(/[^a-z0-9._-]/g, '');
}

function isSensitiveWindow(info = {}, excludedApps = []) {
  const proc = normalizeProcessName(info.processName || info.appName || '');
  const title = String(info.windowTitle || info.title || '').trim();
  const excludedSet = new Set(
    (Array.isArray(excludedApps) ? excludedApps : []).map(normalizeProcessName).filter(Boolean)
  );

  if (proc && SENSITIVE_PROCESSES.includes(proc)) {
    return { sensitive: true, reason: `Protected system or password-manager application (${proc}).` };
  }
  if (proc && excludedSet.has(proc)) {
    return { sensitive: true, reason: `Application "${proc}" is in your exclusion list.` };
  }
  for (const app of excludedSet) {
    if (app.length >= 2 && title.toLowerCase().includes(app)) {
      return { sensitive: true, reason: `Window matches excluded application "${app}".` };
    }
  }
  for (const re of SENSITIVE_TITLE_PATTERNS) {
    if (re.test(title)) {
      return {
        sensitive: true,
        reason: 'Sensitive, private-browsing, authentication, or credential window blocked for privacy.'
      };
    }
  }
  return { sensitive: false, reason: '' };
}

function sanitizeScreenText(raw, maxLen = 4000) {
  if (typeof raw !== 'string' || !raw) return { text: '', redactionCount: 0 };
  let text = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
  let redactions = 0;

  const patterns = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    /\b(?:sk-[A-Za-z0-9_-]{12,}|sk-or-[A-Za-z0-9_-]{10,}|sk-ant-[A-Za-z0-9_-]{10,}|AIza[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|gsk_[A-Za-z0-9_-]{12,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g,
    /\b(?:bearer|token|api[_-]?key|secret|password|passwd|pwd)\s*[:=]\s*["']?([^\s"';]{4,})["']?/gi,
    /\b(?:\d{4}[ -]?){3}\d{4}\b/g,
    /npg_[A-Za-z0-9]{8,}/g,
    /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@[^\s"']+/gi
  ];

  for (const re of patterns) {
    text = text.replace(re, () => {
      redactions++;
      return '[REDACTED]';
    });
  }

  text = text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length > maxLen) {
    text = text.slice(0, maxLen) + '…';
  }
  return { text, redactionCount: redactions };
}

function validateRegion(region) {
  if (!region || typeof region !== 'object') {
    throw new Error('Region bounds { x, y, width, height } are required.');
  }
  const x = Math.round(Number(region.x));
  const y = Math.round(Number(region.y));
  const width = Math.round(Number(region.width));
  const height = Math.round(Number(region.height));
  if (![x, y, width, height].every(Number.isFinite)) {
    throw new Error('Region coordinates must be finite numbers.');
  }
  if (width < 24 || height < 24 || width > 7680 || height > 4320) {
    throw new Error('Region size must be between 24x24 and 7680x4320 pixels.');
  }
  return { x, y, width, height };
}

class ScreenContextController {
  constructor({
    desktopCapturer = null,
    screen = null,
    execFileProcess = execFile,
    fileSystem = fs,
    platform = process.platform
  } = {}) {
    this.desktopCapturer = desktopCapturer;
    this.screen = screen;
    this.execFileProcess = execFileProcess;
    this.fileSystem = fileSystem;
    this.platform = platform;
    this.config = {
      enabled: false,
      allowFullScreen: false,
      allowCloudTransmission: false,
      excludedApps: [],
      includeAccessibilityTree: true,
      includeOcr: true,
      freshnessSeconds: 90
    };
    this.currentContext = null;
    this.captureToken = 0;
    this.activeChild = null;
    this.capturing = false;
  }

  getStatus() {
    const ctx = this.getCurrentContext();
    return {
      supported: this.platform === 'win32',
      ...this.config,
      busy: this.capturing,
      hasContext: Boolean(ctx),
      contextSummary: ctx
        ? {
            id: ctx.id,
            mode: ctx.mode,
            processName: ctx.processName,
            windowTitle: ctx.windowTitle,
            capturedAt: ctx.capturedAt,
            ageMs: ctx.ageMs,
            stale: ctx.stale,
            sourceLabel: ctx.sourceLabel,
            redactionCount: ctx.redactionCount,
            hasImage: Boolean(ctx.imageDataUrl)
          }
        : null
    };
  }

  setConfig(patch = {}) {
    if (!patch || typeof patch !== 'object') return this.getStatus();
    if (typeof patch.enabled === 'boolean') this.config.enabled = patch.enabled;
    if (typeof patch.allowFullScreen === 'boolean') this.config.allowFullScreen = patch.allowFullScreen;
    if (typeof patch.allowCloudTransmission === 'boolean') {
      this.config.allowCloudTransmission = patch.allowCloudTransmission;
    }
    if (typeof patch.includeAccessibilityTree === 'boolean') {
      this.config.includeAccessibilityTree = patch.includeAccessibilityTree;
    }
    if (typeof patch.includeOcr === 'boolean') this.config.includeOcr = patch.includeOcr;
    if (Number.isFinite(patch.freshnessSeconds)) {
      this.config.freshnessSeconds = Math.max(15, Math.min(600, Math.round(Number(patch.freshnessSeconds))));
    }
    if (Array.isArray(patch.excludedApps)) {
      this.config.excludedApps = [...new Set(
        patch.excludedApps
          .map((item) => normalizeProcessName(item))
          .filter((item) => item && item.length <= 64)
      )].slice(0, 30);
    }
    if (!this.config.enabled) {
      this.cancelCapture();
      this.clearContext();
    }
    return this.getStatus();
  }

  clearContext() {
    this.currentContext = null;
    return { success: true, cleared: true };
  }

  cancelCapture() {
    this.captureToken++;
    const wasBusy = this.capturing || Boolean(this.activeChild);
    this.capturing = false;
    if (this.activeChild) {
      try { this.activeChild.kill(); } catch {}
      this.activeChild = null;
    }
    return { success: true, cancelled: wasBusy };
  }

  getCurrentContext({ includeImage = false } = {}) {
    if (!this.config.enabled || !this.currentContext) return null;
    const ageMs = Math.max(0, Date.now() - this.currentContext.capturedAt);
    const stale = ageMs > this.config.freshnessSeconds * 1000;
    return {
      ...this.currentContext,
      imageDataUrl: includeImage ? this.currentContext.imageDataUrl : undefined,
      ageMs,
      stale
    };
  }

  #parseJsonSafe(raw) {
    if (!raw || typeof raw !== 'string') return null;
    // PowerShell 5.1 ConvertTo-Json can pass unescaped 0x00-0x1F characters from Win32/UIA strings.
    const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (!cleaned) return null;
    return JSON.parse(cleaned);
  }

  #runPs(script, token, timeoutMs = 8500) {
    return new Promise((resolve, reject) => {
      if (token !== this.captureToken) return reject(new Error('Screen inspection cancelled.'));
      const utf8Script = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n" + script;
      const encoded = Buffer.from(utf8Script, 'utf16le').toString('base64');
      let settled = false;
      let child = null;
      const finish = (err, val) => {
        if (settled) return;
        settled = true;
        if (child && this.activeChild === child) this.activeChild = null;
        if (err) reject(err);
        else resolve(val);
      };
      child = this.execFileProcess(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
        { windowsHide: true, shell: false, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (token !== this.captureToken) {
            finish(new Error('Screen inspection cancelled.'));
            return;
          }
          if (error) {
            const msg = String(stderr || error.message || 'Windows inspection failed.').trim().slice(0, 240);
            finish(new Error(msg));
            return;
          }
          finish(null, String(stdout || '').trim());
        }
      );
      if (!settled && child) this.activeChild = child;
    });
  }

  async listVisibleWindows() {
    if (!this.config.enabled) {
      return {
        success: false,
        blocked: true,
        windows: [],
        error: 'Screen awareness is turned off. Enable it in Settings -> Screen Awareness first.'
      };
    }
    if (this.platform !== 'win32') {
      return { success: false, windows: [], error: 'Window listing is supported on Windows only.' };
    }
    const token = ++this.captureToken;
    const ps = `
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class WinEnum {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$fg = [WinEnum]::GetForegroundWindow().ToInt64()
$list = New-Object System.Collections.Generic.List[object]
$cb = [WinEnum+EnumWindowsProc]{
  param($hwnd, $lp)
  if (-not [WinEnum]::IsWindowVisible($hwnd) -or [WinEnum]::IsIconic($hwnd)) { return $true }
  $len = [WinEnum]::GetWindowTextLength($hwnd)
  if ($len -le 0) { return $true }
  $sb = New-Object System.Text.StringBuilder ($len + 1)
  $null = [WinEnum]::GetWindowText($hwnd, $sb, $sb.Capacity)
  $title = $sb.ToString().Trim()
  if (-not $title) { return $true }
  $rect = New-Object WinEnum+RECT
  $null = [WinEnum]::GetWindowRect($hwnd, [ref]$rect)
  $w = $rect.Right - $rect.Left
  $h = $rect.Bottom - $rect.Top
  if ($w -lt 80 -or $h -lt 60) { return $true }
  [uint32]$pidVal = 0
  $null = [WinEnum]::GetWindowThreadProcessId($hwnd, [ref]$pidVal)
  $procName = try { (Get-Process -Id $pidVal -ErrorAction Stop).ProcessName } catch { '' }
  $list.Add([pscustomobject]@{
    hwnd = [string]$hwnd.ToInt64()
    processName = $procName
    windowTitle = $title
    isForeground = ($hwnd.ToInt64() -eq $fg)
    bounds = @{ x = $rect.Left; y = $rect.Top; width = $w; height = $h }
  })
  return ($list.Count -lt 25)
}
$null = [WinEnum]::EnumWindows($cb, [IntPtr]::Zero)
$list | ConvertTo-Json -Depth 4 -Compress
`;
    try {
      const raw = await this.#runPs(ps, token, 7000);
      const parsed = this.#parseJsonSafe(raw) || [];
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const windows = [];
      for (const item of arr) {
        if (!item || !item.hwnd) continue;
        const guard = isSensitiveWindow(item, this.config.excludedApps);
        if (guard.sensitive) continue;
        windows.push({
          hwnd: String(item.hwnd),
          processName: normalizeProcessName(item.processName),
          windowTitle: sanitizeScreenText(String(item.windowTitle || ''), 140).text,
          isForeground: Boolean(item.isForeground),
          bounds: item.bounds
        });
      }
      return { success: true, windows };
    } catch (error) {
      return { success: false, windows: [], error: error?.message || 'Could not enumerate open windows.' };
    }
  }

  async #inspectNativeWindow({ mode, windowHandle, includeAccessibilityTree, token }) {
    const safeHwnd = typeof windowHandle === 'string' && /^\d+$/.test(windowHandle) ? windowHandle : '0';
    const wantUia = includeAccessibilityTree ? '$true' : '$false';
    const ps = `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class WinInspect {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$target = if ('${safeHwnd}' -ne '0') { [IntPtr]([int64]'${safeHwnd}') } else { [WinInspect]::GetForegroundWindow() }
if ($target -eq [IntPtr]::Zero) {
  @{ found = $false; error = 'No active window detected.' } | ConvertTo-Json -Compress
  exit 0
}
$sb = New-Object System.Text.StringBuilder 512
$null = [WinInspect]::GetWindowText($target, $sb, $sb.Capacity)
$title = $sb.ToString().Trim()
[uint32]$pidVal = 0
$null = [WinInspect]::GetWindowThreadProcessId($target, [ref]$pidVal)
$procName = try { (Get-Process -Id $pidVal -ErrorAction Stop).ProcessName } catch { '' }
$rect = New-Object WinInspect+RECT
$null = [WinInspect]::GetWindowRect($target, [ref]$rect)
$selectedText = ''
$controls = New-Object System.Collections.Generic.List[string]
$uiaError = ''
if (${wantUia}) {
  try {
    $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($focused) {
      $tp = $null
      if ($focused.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$tp)) {
        $sel = $tp.GetSelection()
        if ($sel -and $sel.Length -gt 0) {
          $selectedText = [string]$sel[0].GetText(1600)
        }
      }
    }
    $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($target)
    if ($rootEl) {
      $cond = [System.Windows.Automation.Condition]::TrueCondition
      $nodes = $rootEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
      $limit = [Math]::Min($nodes.Count, 120)
      for ($i = 0; $i -lt $limit; $i++) {
        $el = $nodes[$i]
        $nm = try { $el.Current.Name } catch { '' }
        if ($nm -and $nm.Trim().Length -gt 1) {
          $ct = try { $el.Current.ControlType.ProgrammaticName.Replace('ControlType.', '') } catch { 'Control' }
          $line = "$($ct): $($nm.Trim().Substring(0, [Math]::Min(120, $nm.Trim().Length)))"
          if (-not $controls.Contains($line)) {
            $controls.Add($line)
          }
          if ($controls.Count -ge 45) { break }
        }
      }
    }
  } catch {
    $uiaError = $_.Exception.Message
  }
}
@{
  found = $true
  hwnd = [string]$target.ToInt64()
  processName = $procName
  windowTitle = $title
  bounds = @{ x = $rect.Left; y = $rect.Top; width = [Math]::Max(1, $rect.Right - $rect.Left); height = [Math]::Max(1, $rect.Bottom - $rect.Top) }
  selectedText = $selectedText
  controls = @($controls)
  uiaError = $uiaError
} | ConvertTo-Json -Depth 4 -Compress
`;
    const raw = await this.#runPs(ps, token, 8000);
    return this.#parseJsonSafe(raw) || { found: false, error: 'Window metadata could not be read.' };
  }

  async #capturePngBuffer({ mode, bounds }) {
    if (!this.desktopCapturer || !this.screen) {
      return { success: false, error: 'Desktop screen capture bridge is unavailable in this environment.' };
    }
    const primary = this.screen.getPrimaryDisplay();
    const scale = Number.isFinite(primary?.scaleFactor) ? primary.scaleFactor : 1;
    const displays = typeof this.screen.getAllDisplays === 'function' ? this.screen.getAllDisplays() : [primary];
    const targetDisplay = bounds
      ? (this.screen.getDisplayMatching?.(bounds) || primary)
      : primary;
    const dispScale = Number.isFinite(targetDisplay?.scaleFactor) ? targetDisplay.scaleFactor : scale;
    const thumbnailSize = {
      width: Math.min(8192, Math.max(64, Math.round((targetDisplay?.size?.width || 1920) * dispScale))),
      height: Math.min(8192, Math.max(64, Math.round((targetDisplay?.size?.height || 1080) * dispScale)))
    };

    const sources = await this.desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
    const selected = sources.find((s) => String(s.display_id) === String(targetDisplay?.id)) || sources[0];
    if (!selected?.thumbnail || selected.thumbnail.isEmpty()) {
      return { success: false, error: 'Screen pixels unavailable (display may be locked or protected).' };
    }

    let img = selected.thumbnail;
    if (bounds && mode !== 'fullscreen') {
      const dispBounds = targetDisplay?.bounds || { x: 0, y: 0, width: 1920, height: 1080 };
      const relX = Math.max(0, Math.round((bounds.x - dispBounds.x) * dispScale));
      const relY = Math.max(0, Math.round((bounds.y - dispBounds.y) * dispScale));
      const relW = Math.max(24, Math.round(bounds.width * dispScale));
      const relH = Math.max(24, Math.round(bounds.height * dispScale));
      const imgSz = typeof img.getSize === 'function' ? img.getSize() : thumbnailSize;
      const cropRect = {
        x: Math.min(Math.max(0, relX), Math.max(0, imgSz.width - 24)),
        y: Math.min(Math.max(0, relY), Math.max(0, imgSz.height - 24)),
        width: Math.min(relW, imgSz.width - Math.min(Math.max(0, relX), Math.max(0, imgSz.width - 24))),
        height: Math.min(relH, imgSz.height - Math.min(Math.max(0, relY), Math.max(0, imgSz.height - 24)))
      };
      if (cropRect.width >= 24 && cropRect.height >= 24 && typeof img.crop === 'function') {
        img = img.crop(cropRect);
      }
    }

    const png = img.toPNG();
    let imageDataUrl;
    if (typeof img.resize === 'function' && typeof img.toJPEG === 'function') {
      const sz = img.getSize();
      const resized = sz.width > 896 ? img.resize({ width: 896 }) : img;
      const jpg = resized.toJPEG(75);
      if (Buffer.isBuffer(jpg) && jpg.length <= 450 * 1024) {
        imageDataUrl = 'data:image/jpeg;base64,' + jpg.toString('base64');
      }
    }
    return { success: true, png, imageDataUrl };
  }

  async #runWinRtOcrOnPng(pngBuffer, token) {
    const tmpDir = this.fileSystem.mkdtempSync(path.join(os.tmpdir(), 'companio-ocr-'));
    const pngFile = path.join(tmpDir, 'frame.png');
    try {
      this.fileSystem.writeFileSync(pngFile, pngBuffer, { flag: 'wx', mode: 0o600 });
      const safePath = pngFile.replace(/'/g, "''");
      const ps = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*'
} | Select-Object -First 1
function AwaitOp($op, $type) {
  $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $t.Wait()
  return $t.Result
}
$file = AwaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync('${safePath}')) ([Windows.Storage.StorageFile])
$stream = AwaitOp ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try {
  $decoder = AwaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bmp = AwaitOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  try {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if (-not $engine) {
      @{ success = $false; error = 'No Windows OCR language pack installed.' } | ConvertTo-Json -Compress
      exit 0
    }
    $res = AwaitOp ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
    @{ success = $true; text = [string]$res.Text } | ConvertTo-Json -Compress
  } finally {
    $bmp.Dispose()
  }
} finally {
  $stream.Dispose()
}
`;
      const raw = await this.#runPs(ps, token, 8000);
      return this.#parseJsonSafe(raw) || { success: false, error: 'Empty OCR response.' };
    } finally {
      try { this.fileSystem.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  }

  async captureContext(options = {}) {
    if (!this.config.enabled) {
      return {
        success: false,
        blocked: true,
        error: 'Screen awareness is turned off. Enable it in Settings -> Screen Awareness or toggle screen context first.'
      };
    }
    if (this.capturing) {
      return { success: false, error: 'Screen capture is already in progress.' };
    }

    const mode = ['active_window', 'window_by_id', 'region', 'fullscreen'].includes(options.mode)
      ? options.mode
      : 'active_window';

    if (mode === 'fullscreen' && !this.config.allowFullScreen) {
      return {
        success: false,
        blocked: true,
        error: 'Full-screen capture requires enabling Allow full-screen capture in Settings -> Screen Awareness.'
      };
    }

    let validRegion = null;
    if (mode === 'region') {
      try { validRegion = validateRegion(options.region); }
      catch (err) { return { success: false, error: err.message }; }
    }

    const token = ++this.captureToken;
    this.capturing = true;
    const t0 = Date.now();

    try {
      let winMeta = {
        found: true,
        processName: '',
        windowTitle: mode === 'fullscreen' ? 'Full Display Capture' : 'Selected Region',
        bounds: validRegion,
        selectedText: '',
        controls: []
      };

      if (this.platform === 'win32' && (mode === 'active_window' || mode === 'window_by_id')) {
        winMeta = await this.#inspectNativeWindow({
          mode,
          windowHandle: options.windowHandle,
          includeAccessibilityTree: this.config.includeAccessibilityTree,
          token
        });
        if (token !== this.captureToken) {
          return { success: false, cancelled: true, error: 'Screen capture cancelled.' };
        }
        if (!winMeta?.found) {
          return { success: false, error: winMeta?.error || 'Could not inspect active application window.' };
        }
      } else if (this.platform === 'win32') {
        // Check active foreground window too so private/password overlays aren't bypassed via region mode
        const fg = await this.#inspectNativeWindow({
          mode: 'active_window',
          includeAccessibilityTree: false,
          token
        });
        if (token !== this.captureToken) {
          return { success: false, cancelled: true, error: 'Screen capture cancelled.' };
        }
        if (fg?.found) {
          const guardFg = isSensitiveWindow(fg, this.config.excludedApps);
          if (guardFg.sensitive) {
            return { success: false, blocked: true, sensitive: true, error: guardFg.reason };
          }
          winMeta.processName = fg.processName || '';
          winMeta.windowTitle = mode === 'fullscreen'
            ? `Display (${fg.windowTitle || fg.processName || 'Desktop'})`
            : `Selected Region (${fg.processName || 'Desktop'})`;
        }
      }

      const guard = isSensitiveWindow(winMeta, this.config.excludedApps);
      if (guard.sensitive) {
        this.clearContext();
        return { success: false, blocked: true, sensitive: true, error: guard.reason };
      }

      let ocrText = '';
      let ocrLatencyMs = 0;
      let ocrWarning = '';
      let imageDataUrl;

      const wantPixels = this.config.includeOcr || options.includeImage === true || mode === 'region' || mode === 'fullscreen';
      if (wantPixels) {
        const cap = await this.#capturePngBuffer({
          mode,
          bounds: validRegion || (mode === 'fullscreen' ? null : winMeta.bounds)
        });
        if (token !== this.captureToken) {
          return { success: false, cancelled: true, error: 'Screen capture cancelled.' };
        }
        if (cap.success && cap.png) {
          if (options.includeImage === true) imageDataUrl = cap.imageDataUrl;
          if (this.config.includeOcr && this.platform === 'win32') {
            const tOcr = Date.now();
            const ocrRes = await this.#runWinRtOcrOnPng(cap.png, token);
            ocrLatencyMs = Date.now() - tOcr;
            if (token !== this.captureToken) {
              return { success: false, cancelled: true, error: 'Screen capture cancelled.' };
            }
            if (ocrRes?.success) ocrText = String(ocrRes.text || '');
            else if (ocrRes?.error) ocrWarning = ocrRes.error;
          }
        } else if (cap.error) {
          ocrWarning = cap.error;
        }
      }

      const titleClean = sanitizeScreenText(String(winMeta.windowTitle || ''), 240);
      const selectedClean = sanitizeScreenText(String(winMeta.selectedText || ''), 1600);
      const controlsClean = sanitizeScreenText(
        Array.isArray(winMeta.controls) ? winMeta.controls.join('\n') : '',
        2200
      );
      const ocrClean = sanitizeScreenText(ocrText, 4000);
      const redactionCount =
        titleClean.redactionCount +
        selectedClean.redactionCount +
        controlsClean.redactionCount +
        ocrClean.redactionCount;

      const snapshot = {
        id: 'scr_' + crypto.randomBytes(6).toString('hex'),
        mode,
        processName: normalizeProcessName(winMeta.processName) || 'desktop',
        windowTitle: titleClean.text || 'Untitled Window',
        bounds: validRegion || winMeta.bounds || null,
        selectedText: selectedClean.text,
        controlsSummary: controlsClean.text,
        ocrText: ocrClean.text,
        ocrLatencyMs,
        ocrWarning: ocrWarning || undefined,
        captureLatencyMs: Date.now() - t0,
        capturedAt: Date.now(),
        redactionCount,
        sourceLabel: imageDataUrl
          ? 'Local WinRT OCR, UIA & Optional Vision Frame'
          : (ocrClean.text ? 'Local WinRT OCR & UIA' : 'Local Windows UIA'),
        imageDataUrl
      };

      this.currentContext = snapshot;
      return {
        success: true,
        context: {
          ...snapshot,
          imageDataUrl: options.includeImage === true ? snapshot.imageDataUrl : undefined,
          ageMs: 0,
          stale: false
        }
      };
    } catch (error) {
      if (token !== this.captureToken) {
        return { success: false, cancelled: true, error: 'Screen capture cancelled.' };
      }
      return { success: false, error: error?.message || 'Screen inspection failed.' };
    } finally {
      this.capturing = false;
    }
  }
}

module.exports = {
  ScreenContextController,
  SENSITIVE_PROCESSES,
  SENSITIVE_TITLE_PATTERNS,
  isSensitiveWindow,
  sanitizeScreenText,
  validateRegion
};
