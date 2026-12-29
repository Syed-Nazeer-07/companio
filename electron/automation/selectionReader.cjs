'use strict';
// Reads the text selected in the window the user was in before Companio, only
// when they ask about it. It uses Windows UI Automation: no keys are sent, the
// clipboard is untouched and no other window is brought forward.
const { runPowerShell } = require('./psHelper.cjs');
const { isSensitiveWindow, sanitizeScreenText } = require('./screenContextController.cjs');

const MAX_CHARS = 3500;

const FINDER = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class CompanioTop {
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attribute, out int value, int size);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, Each each, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageTimeoutW")] static extern IntPtr ReadText(IntPtr h, uint msg, IntPtr w, StringBuilder l, uint flags, uint ms, out IntPtr result);
  // Classic Windows edit boxes offer no text pattern here. Password boxes are skipped.
  public static string EditSelection(IntPtr window) {
    string found = "";
    EnumChildWindows(window, delegate(IntPtr h, IntPtr l) {
      var name = new StringBuilder(256); GetClassName(h, name, 256);
      string kind = name.ToString();
      if ((kind != "Edit" && !kind.StartsWith("WindowsForms10.EDIT.")) || !IsWindowVisible(h) || (GetWindowLong(h, -16) & 0x20) != 0) return true;
      IntPtr range, length, copied;
      if (SendMessageTimeout(h, 0xB0, IntPtr.Zero, IntPtr.Zero, 2, 500, out range) == IntPtr.Zero) return true;
      int start = (int)(range.ToInt64() & 0xFFFF), end = (int)((range.ToInt64() >> 16) & 0xFFFF);
      if (end <= start) return true;
      if (SendMessageTimeout(h, 0x0E, IntPtr.Zero, IntPtr.Zero, 2, 500, out length) == IntPtr.Zero || length.ToInt64() > 65535) return true;
      var text = new StringBuilder((int)length.ToInt64() + 1);
      ReadText(h, 0x0D, (IntPtr)text.Capacity, text, 2, 500, out copied);
      if (end <= text.Length) found = text.ToString(start, end - start);
      return found.Length == 0;
    }, IntPtr.Zero);
    return found;
  }
  public static string Title = "";
  public static uint Owner;
  // Windows lists top to bottom, so the first real window is the one in use.
  public static IntPtr Find(uint skip) {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == skip || !IsWindowVisible(h) || IsIconic(h) || (GetWindowLong(h, -20) & 0x88) != 0) return true;
      int cloaked = 0; DwmGetWindowAttribute(h, 14, out cloaked, 4);
      var text = new StringBuilder(512); GetWindowText(h, text, 512);
      if (cloaked != 0 || text.Length == 0 || text.ToString() == "Program Manager") return true;
      found = h; Title = text.ToString(); Owner = pid; return false;
    }, IntPtr.Zero);
    return found;
  }
}
"@
`;

const script = skipProcessId => `${FINDER}$window = [CompanioTop]::Find(${Number(skipProcessId) || 0})
$text = ''
$process = ''
if ($window -ne [IntPtr]::Zero) {
  $process = try { (Get-Process -Id ([CompanioTop]::Owner) -ErrorAction Stop).ProcessName } catch { '' }
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($window)
  $readable = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::IsTextPatternAvailableProperty, $true)
  $text = [CompanioTop]::EditSelection($window)
  # Browsers build their accessibility tree on first use, so look twice.
  foreach ($attempt in 1..2) {
    if ($text) { break }
    $found = $root.FindAll([System.Windows.Automation.TreeScope]::Subtree, $readable)
    for ($i = 0; $i -lt [Math]::Min($found.Count, 40) -and -not $text; $i++) {
      try {
        if ($found[$i].Current.IsPassword) { continue }
        foreach ($range in $found[$i].GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern).GetSelection()) {
          $part = $range.GetText(${MAX_CHARS + 1})
          if ($part.Trim()) { $text = $part; break }
        }
      } catch {}
    }
    if ($text) { break }
    Start-Sleep -Milliseconds 500
  }
}
@{ found = ($window -ne [IntPtr]::Zero); processName = $process; windowTitle = [CompanioTop]::Title; text = $text } | ConvertTo-Json -Compress
`;

const topScript = skipProcessId => `${FINDER}$window = [CompanioTop]::Find(${Number(skipProcessId) || 0})
$process = ''
if ($window -ne [IntPtr]::Zero) { $process = try { (Get-Process -Id ([CompanioTop]::Owner) -ErrorAction Stop).ProcessName } catch { '' } }
@{ found = ($window -ne [IntPtr]::Zero); processName = $process; windowTitle = [CompanioTop]::Title } | ConvertTo-Json -Compress
`;

/** Title and program of the window the user was in before Companio. */
async function readTopWindow({ skipProcessId, run = runPowerShell } = {}) {
  try {
    const result = await run(topScript(skipProcessId), 12000);
    const output = String(result?.stdout ?? result);
    const data = JSON.parse(output.slice(output.indexOf('{')));
    return data.found ? { processName: data.processName, windowTitle: data.windowTitle } : null;
  } catch {
    return null;
  }
}

async function readSelection({ skipProcessId, excludedApps = [], run = runPowerShell } = {}) {
  let data;
  try {
    const result = await run(script(skipProcessId), 12000);
    const output = String(result?.stdout ?? result?.output ?? result);
    data = JSON.parse(output.slice(output.indexOf('{')));
  } catch {
    return { success: false, error: 'I could not read the selected text in that window.' };
  }
  if (!data.found) return { success: true, text: '' };
  if (isSensitiveWindow({ processName: data.processName, windowTitle: data.windowTitle, title: data.windowTitle }, excludedApps).sensitive) {
    return { success: false, error: 'That window is private, so I don’t read it.' };
  }
  const raw = String(data.text || '').trim();
  return {
    success: true,
    text: raw ? sanitizeScreenText(raw, MAX_CHARS).text : '',
    truncated: raw.length > MAX_CHARS,
    app: String(data.processName || '')
  };
}

module.exports = { readSelection, readTopWindow };
