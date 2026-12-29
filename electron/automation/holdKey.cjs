'use strict';
// Tells a tap of the activation shortcut from holding it. Electron reports only
// the press, so an idle PowerShell helper waits for the release: after a press
// it is asked about that one key, and at other times it reads no keys at all.
const { spawn } = require('node:child_process');

const HELPER = `
Add-Type -Namespace Companio -Name Keys -MemberDefinition '[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);'
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $key = [int]$line
  $limit = [DateTime]::UtcNow.AddSeconds(125)
  while (([Companio.Keys]::GetAsyncKeyState($key) -band 0x8000) -and [DateTime]::UtcNow -lt $limit) { Start-Sleep -Milliseconds 30 }
  [Console]::Out.WriteLine('up')
}
`;

/** Windows virtual-key code of a shortcut's main key (Space, a letter or F1-F12). */
function virtualKey(shortcut) {
  const key = String(shortcut || '').split('+').pop().trim().toUpperCase();
  if (key === 'SPACE') return 0x20;
  if (/^[A-Z]$/.test(key)) return key.charCodeAt(0);
  const f = /^F([1-9]|1[0-2])$/.exec(key);
  return f ? 0x6f + Number(f[1]) : null;
}

class HoldKey {
  constructor({ spawnCommand = spawn, holdMs = 300 } = {}) {
    Object.assign(this, { spawnCommand, holdMs, child: null, ready: false, press_: null });
  }

  start() {
    if (this.child || process.platform !== 'win32') return;
    let child;
    try {
      child = this.spawnCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
        Buffer.from(HELPER, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch { return; }
    this.child = child;
    let buffered = '';
    child.stdout.on('data', data => {
      const lines = (buffered + data).split(/\r?\n/);
      buffered = lines.pop();
      for (const line of lines) {
        if (line === 'ready') this.ready = true;
        if (line === 'up') this.release();
      }
    });
    const gone = () => {
      if (this.child !== child) return;
      this.child = null;
      this.ready = false;
      this.release();
    };
    child.on('error', gone);
    child.on('exit', gone);
    child.stdin.on('error', () => {});
  }

  /**
   * One press of the shortcut. A quick release calls onTap; a longer one calls
   * onHoldStart, then onHoldEnd on release. Without the helper every press taps.
   */
  press(shortcut, handlers) {
    if (this.press_) return; // Windows repeats a held shortcut.
    const key = virtualKey(shortcut);
    if (!this.ready || key === null) {
      this.start();
      handlers.onTap();
      return;
    }
    const press = { handlers, held: false };
    press.timer = setTimeout(() => { press.held = true; handlers.onHoldStart(); }, this.holdMs);
    this.press_ = press;
    this.child.stdin.write(key + '\n');
  }

  release() {
    const press = this.press_;
    if (!press) return;
    this.press_ = null;
    clearTimeout(press.timer);
    if (press.held) press.handlers.onHoldEnd();
    else press.handlers.onTap();
  }

  dispose() {
    const child = this.child;
    this.child = null;
    this.ready = false;
    if (this.press_) clearTimeout(this.press_.timer);
    this.press_ = null;
    child?.stdin.end();
    child?.kill();
  }
}

module.exports = { HoldKey, virtualKey };
