'use strict';
// Desktop skills that need no AI: put a window where the user wants it, type
// into an app, and open the first YouTube result. Every value that reaches
// PowerShell is Base64 data, never script.

const { findOnYouTube, searchUrl } = require('./youtubeSearch.cjs');

const SKILL_TOOLS = Object.freeze({
  'win.layout.place': ['kind', 'target', 'position', 'browser'],
  'win.type.text': ['app', 'text'],
  'win.window.control': ['app', 'action']
});
const ACTIONS = ['close', 'minimize', 'maximize', 'switch'];
const KINDS = ['app', 'url', 'video', 'playlist'];
const POSITIONS = [
  'left', 'right', 'top', 'bottom',
  'top-left', 'top-right', 'bottom-left', 'bottom-right',
  'left-third', 'center-third', 'right-third', 'left-two-thirds', 'right-two-thirds',
  'full', 'minimize', 'any'
];
const BROWSERS = ['default', 'chrome', 'edge'];
// Typed text could run as a command in these, so Companio never types into them.
const NO_TYPING = /^(?:cmd|command prompt|powershell|windows powershell|terminal|windows terminal|git bash|wsl|ubuntu|run|registry editor|regedit)$/i;

const bad = error => ({ success: false, verified: false, error });
const done = (message, data = {}) => ({ success: true, verified: true, message, ...data });
const data = value => "[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + Buffer.from(String(value), 'utf8').toString('base64') + "'))";

function webAddress(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function validateSkill(tool, input) {
  if (!Object.hasOwn(SKILL_TOOLS, tool)) return null;
  // Which search result to play and which monitor to target are optional.
  const { pick, monitor, ...rest } = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  if (pick !== undefined || monitor !== undefined) {
    if (tool !== 'win.layout.place') return bad('Unsupported parameter.');
    if (pick !== undefined && !/^(?:[1-9]|10)$/.test(String(pick))) return bad('Unsupported result number.');
    if (monitor !== undefined && monitor !== '' && !/^[1-4]$/.test(String(monitor))) return bad('Monitor must be between 1 and 4.');
    const checked = validateSkill(tool, rest);
    if (!checked.success) return checked;
    const extras = {};
    if (pick !== undefined) extras.pick = String(pick);
    if (monitor !== undefined && monitor !== '') extras.monitor = String(monitor);
    return { ...checked, params: { ...checked.params, ...extras } };
  }
  const keys = SKILL_TOOLS[tool];
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== keys.length || keys.some(key => typeof input[key] !== 'string' || !input[key].trim())) {
    return bad('Missing or unexpected parameters.');
  }
  if (tool === 'win.type.text') {
    const app = input.app.trim(), text = input.text.replace(/[\r\n\t]+/g, ' ').trim();
    if (app.length > 120 || /[\x00-\x1f\x7f]/.test(app)) return bad('Invalid app name.');
    if (!text || text.length > 2000 || /[\x00-\x1f\x7f]/.test(text)) return bad('Invalid text to type.');
    if (NO_TYPING.test(app)) return bad('I don’t type into terminals or system tools, because the text could run as a command.');
    return { success: true, toolName: tool, params: { app, text } };
  }
  if (tool === 'win.window.control') {
    const app = input.app.trim();
    if (app.length > 120 || /[\x00-\x1f\x7f]/.test(app)) return bad('Invalid app name.');
    if (!ACTIONS.includes(input.action)) return bad('Unsupported window action.');
    return { success: true, toolName: tool, params: { app, action: input.action } };
  }
  const params = { kind: input.kind, target: input.target.trim(), position: input.position, browser: input.browser };
  if (!KINDS.includes(params.kind) || !POSITIONS.includes(params.position) || !BROWSERS.includes(params.browser)) return bad('Unsupported window request.');
  if (params.target.length > 500 || /[\x00-\x1f\x7f]/.test(params.target)) return bad('Invalid target.');
  if (params.kind === 'url' && !webAddress(params.target)) return bad('Only web addresses starting with http or https can be opened.');
  return { success: true, toolName: tool, params };
}

const WHERE = {
  left: 'on the left',
  right: 'on the right',
  top: 'at the top',
  bottom: 'at the bottom',
  'top-left': 'in the top left',
  'top-right': 'in the top right',
  'bottom-left': 'in the bottom left',
  'bottom-right': 'in the bottom right',
  'left-third': 'in the left third',
  'center-third': 'in the center third',
  'right-third': 'in the right third',
  'left-two-thirds': 'across the left two-thirds',
  'right-two-thirds': 'across the right two-thirds',
  full: 'full screen',
  minimize: 'minimized',
  any: ''
};

function describeSkill(tool, p) {
  if (tool === 'win.type.text') return 'Type into ' + p.app;
  if (tool === 'win.window.control') return ({ close: 'Close ', minimize: 'Minimize ', maximize: 'Maximize ', switch: 'Switch to ' })[p.action] + p.app;
  const nth = p.pick && p.pick !== '1' ? 'video number ' + p.pick : 'the first video';
  const what = p.kind === 'video' ? nth + ' for “' + p.target + '”'
    : p.kind === 'playlist' ? 'the first playlist for “' + p.target + '”'
    : p.kind === 'url' ? p.target.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, '').slice(0, 60) : p.target;
  const mon = p.monitor && p.position !== 'any' && p.position !== 'minimize' ? ' on monitor ' + p.monitor : '';
  return ('Open ' + what + (WHERE[p.position] ? ' ' + WHERE[p.position] : '') + mon).trim();
}

// Process names are more reliable than titles for apps that rename their window.
const PROCESSES = Object.freeze({
  googlechrome: ['chrome'], microsoftedge: ['msedge'], visualstudiocode: ['Code'], notepad: ['notepad'],
  claude: ['claude'], chatgpt: ['ChatGPT'], fileexplorer: ['explorer'], paint: ['mspaint'], spotify: ['Spotify'],
  whatsapp: ['WhatsApp', 'WhatsApp.Root'], discord: ['Discord'], microsoftword: ['WINWORD'], word: ['WINWORD'],
  excel: ['EXCEL'], powerpoint: ['POWERPNT'], antigravity: ['Antigravity'], cursor: ['Cursor']
});

function windowHints(appName) {
  const squashed = appName.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const known = PROCESSES[squashed];
  return known ? { processes: known, title: '' } : { processes: [squashed], title: appName };
}

const NATIVE = `
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class CompanioWindow {
  delegate bool EnumProc(IntPtr h, IntPtr p);
  delegate bool MonitorEnumProc(IntPtr m, IntPtr dc, ref RECT rc, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int size; public RECT monitor, work; public uint flags; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSE { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEY { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSE mouse; [FieldOffset(0)] public KEY key; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonitorEnumProc f, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int Cloaked(IntPtr h, int a, out int v, int size);
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int Frame(IntPtr h, int a, out RECT v, int size);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint flags);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint message, IntPtr w, IntPtr l);
  public static bool Close(IntPtr h) { return PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); }
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);

  public static List<string> List() {
    var found = new List<string>();
    EnumWindows(delegate(IntPtr h, IntPtr p) {
      int hidden = 0; Cloaked(h, 14, out hidden, 4);
      if (!IsWindowVisible(h) || hidden != 0 || GetWindow(h, 4) != IntPtr.Zero) return true;
      var title = new StringBuilder(300); GetWindowTextW(h, title, 300);
      if (title.Length == 0 || title.ToString() == "Program Manager") return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      found.Add(h.ToInt64() + "\\t" + pid + "\\t" + title.ToString());
      return true;
    }, IntPtr.Zero);
    return found;
  }
  static void Key(byte vk, uint flags) { keybd_event(vk, 0, flags, UIntPtr.Zero); }
  // "x,y,width,height,screenWidth,screenHeight" inside the taskbar-free area, or "" when minimised.
  public static string Bounds(IntPtr h) {
    if (IsIconic(h)) return "";
    var info = new MONITORINFO(); info.size = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(MonitorFromWindow(h, 2), ref info)) return "";
    RECT outer, inner; GetWindowRect(h, out outer);
    if (Frame(h, 9, out inner, 16) != 0) inner = outer;
    RECT a = info.work;
    return (inner.L - a.L) + "," + (inner.T - a.T) + "," + (inner.R - inner.L) + "," + (inner.B - inner.T) + "," + (a.R - a.L) + "," + (a.B - a.T);
  }
  public static bool Focus(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    if (GetForegroundWindow() != h) {
      // Alt lifts the foreground lock. The unused key 0xE8 pressed with it stops
      // Alt alone from opening a menu, which would swallow the next letter.
      Key(0x12, 0); Key(0xE8, 0); Key(0xE8, 2); Key(0x12, 2);
      SetForegroundWindow(h);
    }
    Thread.Sleep(150);
    return GetForegroundWindow() == h;
  }
  static List<MONITORINFO> GetMonitors() {
    var list = new List<MONITORINFO>();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr m, IntPtr dc, ref RECT rc, IntPtr data) {
      var info = new MONITORINFO(); info.size = Marshal.SizeOf(typeof(MONITORINFO));
      if (GetMonitorInfo(m, ref info)) list.Add(info);
      return true;
    }, IntPtr.Zero);
    list.Sort(delegate(MONITORINFO a, MONITORINFO b) {
      bool ap = (a.flags & 1) != 0, bp = (b.flags & 1) != 0;
      if (ap != bp) return ap ? -1 : 1;
      int lx = a.work.L.CompareTo(b.work.L);
      return lx != 0 ? lx : a.work.T.CompareTo(b.work.T);
    });
    return list;
  }
  public static bool Place(IntPtr h, string side) { return Place(h, side, 0); }
  public static bool Place(IntPtr h, string side, int monitorIndex) {
    if (side == "minimize") return ShowWindow(h, 6) || true;
    var info = new MONITORINFO(); info.size = Marshal.SizeOf(typeof(MONITORINFO));
    bool hasMon = false;
    if (monitorIndex > 0) {
      var mons = GetMonitors();
      if (monitorIndex <= mons.Count) { info = mons[monitorIndex - 1]; hasMon = true; }
    }
    if (!hasMon && !GetMonitorInfo(MonitorFromWindow(h, 2), ref info)) return false;
    RECT a = info.work; int w = a.R - a.L, t = a.B - a.T, x = a.L, y = a.T;
    if (side == "full") {
      if (monitorIndex > 0) {
        ShowWindow(h, 9); Thread.Sleep(120);
        SetWindowPos(h, IntPtr.Zero, x, y, w, t, 0x0040);
      }
      ShowWindow(h, 3); Focus(h); return true;
    }
    ShowWindow(h, 9); Thread.Sleep(200);
    if (side == "left") w /= 2;
    else if (side == "right") { x += w / 2; w -= w / 2; }
    else if (side == "top") t /= 2;
    else if (side == "bottom") { y += t / 2; t -= t / 2; }
    else if (side == "top-left") { w /= 2; t /= 2; }
    else if (side == "top-right") { x += w / 2; w -= w / 2; t /= 2; }
    else if (side == "bottom-left") { w /= 2; y += t / 2; t -= t / 2; }
    else if (side == "bottom-right") { x += w / 2; w -= w / 2; y += t / 2; t -= t / 2; }
    else if (side == "left-third") { w = w / 3; }
    else if (side == "center-third") { int third = w / 3; x += third; w = third; }
    else if (side == "right-third") { int third = w / 3; x += third * 2; w -= third * 2; }
    else if (side == "left-two-thirds") { w = (w * 2) / 3; }
    else if (side == "right-two-thirds") { int one = w / 3; x += one; w -= one; }
    RECT outer, inner;
    GetWindowRect(h, out outer);
    if (Frame(h, 9, out inner, 16) != 0) inner = outer;
    // Windows 11 windows have an invisible border; widen to close the gap.
    bool ok = SetWindowPos(h, IntPtr.Zero, x - (inner.L - outer.L), y - (inner.T - outer.T),
      w + (inner.L - outer.L) + (outer.R - inner.R), t + (inner.T - outer.T) + (outer.B - inner.B), 0x0040);
    Focus(h);
    return ok;
  }
  public static bool Type(IntPtr h, string text) {
    foreach (char c in text) {
      // Stop if the user moves to another window: the rest is not meant for it.
      if (GetForegroundWindow() != h) return false;
      var keys = new INPUT[2];
      for (int i = 0; i < 2; i++) { keys[i].type = 1; keys[i].u.key.scan = c; keys[i].u.key.flags = (uint)(i == 0 ? 4 : 6); }
      if (SendInput(2, keys, Marshal.SizeOf(typeof(INPUT))) != 2) return false;
      Thread.Sleep(4);
    }
    return true;
  }
}`;

// One script: find the window (opening it first when needed), then act on it.
function windowScript({ appId, url, browser, processes, title, selfPid, position, monitor, text }) {
  const launch = url
    ? [
      '$url = ' + data(url),
      browser === 'default'
        ? "$id = (Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice' -ErrorAction SilentlyContinue).ProgId\n" +
          "$exe = if ($id -like 'Chrome*') { 'chrome.exe' } elseif ($id -like 'Firefox*') { 'firefox.exe' } else { 'msedge.exe' }"
        : "$exe = '" + (browser === 'chrome' ? 'chrome.exe' : 'msedge.exe') + "'",
      "Start-Process -FilePath $exe -ArgumentList '--new-window', ('\"' + $url + '\"')",
      '$names = @($exe -replace "\\.exe$","")'
    ]
    : [
      '$names = @(' + processes.map(data).join(', ') + ')',
      '$appId = ' + data(appId)
    ];
  return [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    "if (-not ('CompanioWindow' -as [type])) { Add-Type -TypeDefinition @'" + NATIVE + "\n'@ }",
    '[void][CompanioWindow]::SetProcessDpiAwarenessContext([IntPtr](-4))',
    'function Get-Open { foreach ($row in [CompanioWindow]::List()) { $p = $row -split "`t", 3',
    '  if ([int]$p[1] -eq ' + (Number(selfPid) || 0) + ') { continue }',
    '  $proc = (Get-Process -Id ([int]$p[1]) -ErrorAction SilentlyContinue).ProcessName',
    "  if ($proc -eq 'companio') { continue }",
    '  [pscustomobject]@{ h = [int64]$p[0]; title = $p[2]; proc = $proc } } }',
    '$title = ' + data(title || ''),
    'function Test-Match($w) { ($names -contains $w.proc) -or ($title -and $w.title.ToLower().Contains($title.ToLower())) }',
    '$before = @(Get-Open)',
    ...(url
      ? [...launch, '$pick = $null']
      : [...launch,
        '$pick = $before | Where-Object { Test-Match $_ } | Select-Object -First 1',
        "if (-not $pick) { Start-Process -FilePath 'explorer.exe' -ArgumentList ('\"shell:AppsFolder\\' + $appId + '\"') }"]),
    'for ($i = 0; -not $pick -and $i -lt 40; $i++) {',
    '  Start-Sleep -Milliseconds 250',
    '  $now = @(Get-Open)',
    '  $new = @($now | Where-Object { $before.h -notcontains $_.h })',
    '  $pick = $new | Where-Object { Test-Match $_ } | Select-Object -First 1',
    // Some apps reuse a window or use an unexpected process name.
    ...(url ? [] : ['  if (-not $pick -and $i -ge 16) { $pick = @($now | Where-Object { Test-Match $_ }) + $new | Select-Object -First 1 }']),
    '}',
    "if (-not $pick) { 'COMPANIO_NO_WINDOW'; return }",
    ...(text === undefined
      ? ['Start-Sleep -Milliseconds 300',
        "if ([CompanioWindow]::Place([IntPtr]$pick.h, '" + position + "', " + (Number(monitor) || 0) + ")) { 'COMPANIO_DONE' } else { 'COMPANIO_REFUSED' }"]
      : [
        "if (@('cmd','powershell','pwsh','WindowsTerminal','OpenConsole','conhost','mintty','regedit') -contains $pick.proc) { 'COMPANIO_TERMINAL'; return }",
        'Start-Sleep -Milliseconds 500',
        "if (-not [CompanioWindow]::Focus([IntPtr]$pick.h)) { 'COMPANIO_NOT_FOCUSED'; return }",
        "if ([CompanioWindow]::Type([IntPtr]$pick.h, " + data(text) + ")) { 'COMPANIO_DONE' } else { 'COMPANIO_STOPPED' }"])
  ].join('\n');
}

// Lists the open windows with where they sit, for "save my screen". Window titles
// are read only for Store apps, whose process does not carry their name.
function captureScript({ selfPid }) {
  return [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    "if (-not ('CompanioWindow' -as [type])) { Add-Type -TypeDefinition @'" + NATIVE + "\n'@ }",
    '[void][CompanioWindow]::SetProcessDpiAwarenessContext([IntPtr](-4))',
    'foreach ($row in [CompanioWindow]::List()) { $p = $row -split "`t", 3',
    '  if ([int]$p[1] -eq ' + (Number(selfPid) || 0) + ') { continue }',
    '  $proc = Get-Process -Id ([int]$p[1]) -ErrorAction SilentlyContinue',
    "  if (-not $proc -or $proc.ProcessName -eq 'companio') { continue }",
    '  $bounds = [CompanioWindow]::Bounds([IntPtr][int64]$p[0])',
    '  if (-not $bounds) { continue }',
    "  $name = if ($proc.ProcessName -eq 'ApplicationFrameHost') { $p[2] } else { $proc.Description }",
    '  "$($proc.ProcessName)`t$name`t$bounds" }'
  ].join('\n');
}

// Which half, quarter or third of the screen a window covers, allowing for imperfect snapping.
function positionOf([x, y, width, height, screenWidth, screenHeight]) {
  const wide = width >= screenWidth * 0.9, tall = height >= screenHeight * 0.9;
  if (wide && tall) return 'full';
  const half = (size, whole) => size >= whole * 0.4 && size <= whole * 0.6;
  const third = (size, whole) => size >= whole * 0.26 && size <= whole * 0.4;
  const twoThirds = (size, whole) => size >= whole * 0.6 && size <= whole * 0.74;
  if (half(width, screenWidth) && half(height, screenHeight)) {
    const vert = y + height / 2 < screenHeight / 2 ? 'top' : 'bottom';
    const horiz = x + width / 2 < screenWidth / 2 ? 'left' : 'right';
    return vert + '-' + horiz;
  }
  if (tall && half(width, screenWidth)) return x + width / 2 < screenWidth / 2 ? 'left' : 'right';
  if (tall && third(width, screenWidth)) {
    const cx = x + width / 2;
    return cx < screenWidth / 3 ? 'left-third' : cx > (screenWidth * 2) / 3 ? 'right-third' : 'center-third';
  }
  if (tall && twoThirds(width, screenWidth)) {
    return x + width / 2 < screenWidth / 2 ? 'left-two-thirds' : 'right-two-thirds';
  }
  if (wide && half(height, screenHeight)) return y + height / 2 < screenHeight / 2 ? 'top' : 'bottom';
  return 'any';
}

// Process names whose app is listed in the Start menu under another name.
const APP_NAMES = Object.freeze({
  chrome: 'Google Chrome', msedge: 'Microsoft Edge', code: 'Visual Studio Code', explorer: 'File Explorer',
  windowsterminal: 'Terminal', winword: 'Word', excel: 'Excel', powerpnt: 'PowerPoint', mspaint: 'Paint'
});

// Turns the capture into workspace rows, keeping only apps that can be opened again.
function itemsFromWindows(output, installed) {
  const squash = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
  const known = new Map(installed.map(name => [squash(name), name]));
  const items = [], skipped = [];
  for (const line of String(output).split(/\r?\n/)) {
    const [proc, name, bounds] = line.split('\t');
    const numbers = String(bounds || '').trim().split(',').map(Number);
    if (!proc || numbers.length !== 6 || numbers.some(value => !Number.isFinite(value))) continue;
    const app = [APP_NAMES[proc.toLowerCase()], name, proc].filter(Boolean).map(candidate => known.get(squash(candidate))).find(Boolean);
    if (!app) { skipped.push(name || proc); continue; }
    // The front window of an app is the one that counts.
    if (!items.some(item => item.target === app) && items.length < 8) items.push({ kind: 'app', target: app, position: positionOf(numbers) });
  }
  return { items, skipped: [...new Set(skipped)] };
}

// Acts on the windows an app already has open. Closing only asks, the same as
// the window's X button, so unsaved work still gets its own prompt.
function controlScript({ action, processes, name, selfPid }) {
  return [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    "if (-not ('CompanioWindow' -as [type])) { Add-Type -TypeDefinition @'" + NATIVE + "\n'@ }",
    '$names = @(' + processes.map(data).join(', ') + ')',
    '$name = ' + data(name),
    // Titles must be the app's name or end with it, so a document that only mentions it is left alone.
    'function Get-Mine { foreach ($row in [CompanioWindow]::List()) { $p = $row -split "`t", 3',
    '  if ([int]$p[1] -eq ' + (Number(selfPid) || 0) + ') { continue }',
    '  $proc = (Get-Process -Id ([int]$p[1]) -ErrorAction SilentlyContinue).ProcessName',
    "  if ($proc -eq 'companio') { continue }",
    '  if (($names -contains $proc) -or ($p[2] -eq $name) -or $p[2].EndsWith("- $name", [StringComparison]::OrdinalIgnoreCase)) { [int64]$p[0] } } }',
    '$mine = @(Get-Mine)',
    "if (-not $mine.Count) { 'COMPANIO_NO_WINDOW'; return }",
    ...(action === 'close' ? [
      '$sent = 0; foreach ($h in $mine) { if ([CompanioWindow]::Close([IntPtr]$h)) { $sent++ } }',
      "if (-not $sent) { 'COMPANIO_REFUSED'; return }",
      'for ($i = 0; $i -lt 12; $i++) { Start-Sleep -Milliseconds 250; $left = @(Get-Mine | Where-Object { $mine -contains $_ }); if (-not $left.Count) { break } }',
      "if ($left.Count) { 'COMPANIO_STILL_OPEN' } else { 'COMPANIO_DONE' }"
    ] : action === 'switch' ? [
      "if ([CompanioWindow]::Focus([IntPtr]$mine[0])) { 'COMPANIO_DONE' } else { 'COMPANIO_REFUSED' }"
    ] : [
      '$ok = $true; foreach ($h in ' + (action === 'minimize' ? '$mine' : '@($mine[0])') + ") { if (-not [CompanioWindow]::Place([IntPtr]$h, '" + (action === 'minimize' ? 'minimize' : 'full') + "')) { $ok = $false } }",
      "if ($ok) { 'COMPANIO_DONE' } else { 'COMPANIO_REFUSED' }"
    ])
  ].join('\n');
}

class DesktopSkills {
  constructor({ execute, findApp, openUrl, openInBrowser, search = findOnYouTube, selfPid = process.pid }) {
    Object.assign(this, { execute, findApp, openUrl, openInBrowser, search, selfPid });
    this._browserLocks = new Map();
  }

  _withBrowserLock(browser, fn) {
    const key = String(browser || 'default');
    const prev = this._browserLocks.get(key) || Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.then(() => undefined, () => undefined);
    this._browserLocks.set(key, tail);
    return next.finally(() => {
      if (this._browserLocks.get(key) === tail) this._browserLocks.delete(key);
    });
  }

  async window(options) {
    const { stdout } = await this.execute(windowScript({ selfPid: this.selfPid, ...options }), 28000);
    return String(stdout).trim().split(/\r?\n/).pop();
  }

  async capture(installed) {
    const { stdout } = await this.execute(captureScript({ selfPid: this.selfPid }), 28000);
    return itemsFromWindows(stdout, installed);
  }

  async control({ app, action }) {
    const found = await this.findApp(app);
    if (found.website) return bad(app + ' is a website here, not an installed app. Say “close this tab” while it is in front.');
    const label = found.app?.Name || app;
    const { stdout } = await this.execute(controlScript({ action, selfPid: this.selfPid, processes: windowHints(label).processes, name: label }), 28000);
    const state = String(stdout).trim().split(/\r?\n/).pop();
    const past = { close: 'Closed ', minimize: 'Minimized ', maximize: 'Maximized ', switch: 'Switched to ' }[action];
    if (state === 'COMPANIO_DONE') return done(past + label + '.');
    return bad(state === 'COMPANIO_NO_WINDOW' ? label + ' has no open window.'
      : state === 'COMPANIO_STILL_OPEN' ? label + ' is still open. It may be asking about unsaved work, so check it.'
      : 'Windows would not let me do that to ' + label + '. Apps running as administrator can’t be controlled.');
  }

  async place({ kind, target, position, browser, pick, monitor }) {
    let url = null, label = target, appId = null;
    if (kind === 'video' || kind === 'playlist') {
      url = await this.search(target, kind, undefined, Number(pick) || 1);
      // YouTube could not be read: show the results instead of nothing.
      label = url ? 'the first ' + kind + ' for “' + target + '”' : 'YouTube results for “' + target + '”';
      url = url || searchUrl(target, kind);
    } else if (kind === 'url') {
      url = webAddress(target);
      label = url.replace(/^https?:\/\/(?:www\.)?/, '').split(/[/?#]/)[0];
    } else {
      const found = await this.findApp(target);
      if (found.app) { appId = found.app.AppID; label = found.app.Name; }
      else if (found.website) { url = found.website; }
      else return bad(found.error);
    }
    const where = WHERE[position];
    if (url && position === 'any') {
      const opened = browser === 'default' ? await this.openUrl(url) : await this.openInBrowser(url, browser);
      return opened?.success === false ? opened : done('Opened ' + label + '.', { handoffOnly: true });
    }
    if (position === 'any') {
      await this.execute([
        "$ErrorActionPreference = 'Stop'",
        '$target = ' + data(appId),
        "Start-Process -FilePath 'explorer.exe' -ArgumentList ('\"shell:AppsFolder\\' + $target + '\"')"
      ].join('\n'));
      return done('Opened ' + label + '.', { handoffOnly: true });
    }
    const hints = url ? { processes: [], title: '' } : windowHints(label);
    const runWindow = () => this.window({ appId, url, browser, position, monitor, ...hints });
    const state = url ? await this._withBrowserLock(browser, runWindow) : await runWindow();
    if (state === 'COMPANIO_DONE') return done('Put ' + label + ' ' + where + '.');
    return bad(state === 'COMPANIO_NO_WINDOW'
      ? 'I asked Windows to open ' + label + ' but never saw its window, so I could not move it.'
      : 'Windows would not let me move ' + label + '. Apps running as administrator can’t be moved.');
  }

  async type({ app, text }) {
    const found = await this.findApp(app);
    if (!found.app) return bad(found.error || 'Typing works in installed apps, not websites.');
    if (NO_TYPING.test(found.app.Name)) return bad('I don’t type into terminals or system tools, because the text could run as a command.');
    const state = await this.window({ appId: found.app.AppID, position: 'any', text, ...windowHints(found.app.Name) });
    if (state === 'COMPANIO_DONE') return done('Typed it into ' + found.app.Name + '. I did not press Enter.');
    return bad(state === 'COMPANIO_TERMINAL' ? 'That window is a terminal, so I did not type into it.'
      : state === 'COMPANIO_NO_WINDOW' ? 'I could not find a window for ' + found.app.Name + '.'
      : state === 'COMPANIO_STOPPED' ? 'I stopped typing because ' + found.app.Name + ' was no longer in front. Part of it may be there.'
      : 'I could not bring ' + found.app.Name + ' to the front, so nothing was typed.');
  }

  async run(tool, input) {
    const check = validateSkill(tool, input);
    if (!check?.success) return check || bad('Unsupported action.');
    try {
      if (tool === 'win.window.control') return await this.control(check.params);
      return tool === 'win.type.text' ? await this.type(check.params) : await this.place(check.params);
    } catch (error) { return bad(error?.message || 'Desktop action failed.'); }
  }
}

module.exports = { SKILL_TOOLS, DesktopSkills, captureScript, itemsFromWindows, positionOf, validateSkill, describeSkill, windowScript, controlScript, windowHints };
