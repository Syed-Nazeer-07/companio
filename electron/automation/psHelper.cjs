const { spawn } = require('child_process');
const { StringDecoder } = require('node:string_decoder');

const MAX_STDOUT_BYTES = 1024 * 1024;
const MAX_STDERR_BYTES = 64 * 1024;
const DEFAULT_MAX_WORKERS = 3;
const DEFAULT_IDLE_MS = 5 * 60 * 1000;
const RESPONSE_PREFIX = '__COMPANIO_RES__:';

const WORKER_BOOTSTRAP = [
  "$ProgressPreference = 'SilentlyContinue'",
  '[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)',
  '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)',
  '$OutputEncoding = [Console]::OutputEncoding',
  'while ($true) {',
  '  $line = [Console]::In.ReadLine()',
  '  if ($null -eq $line) { break }',
  '  if ($line.Length -eq 0) { continue }',
  '  $req = $null',
  '  try { $req = $line | ConvertFrom-Json } catch { continue }',
  '  $id = [string]$req.id',
  '  $ok = $true',
  '  $outParts = New-Object System.Collections.Generic.List[string]',
  '  $errParts = New-Object System.Collections.Generic.List[string]',
  '  try {',
  '    $code = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([string]$req.script))',
  '    $sb = [scriptblock]::Create($code)',
  '    $items = & {',
  "      $ErrorActionPreference = 'Continue'",
  "      $ProgressPreference = 'SilentlyContinue'",
  '      & $sb',
  '    } 2>&1',
  '    foreach ($item in $items) {',
  '      if ($item -is [System.Management.Automation.ErrorRecord]) {',
  '        $errParts.Add([string]$item.ToString())',
  '      } elseif ($item -is [string]) {',
  '        $outParts.Add($item)',
  '      } elseif ($null -ne $item) {',
  "        $formatted = ($item | Out-String -Width 4096).TrimEnd(\"`r\", \"`n\")",
  '        $outParts.Add($formatted)',
  '      }',
  '    }',
  '  } catch {',
  '    $ok = $false',
  '    $errParts.Add([string]$_.Exception.Message)',
  '  }',
  '  $resObj = [pscustomobject]@{',
  '    id = $id',
  '    ok = $ok',
  "    stdout = ($outParts -join \"`n\")",
  "    stderr = ($errParts -join \"`n\")",
  '  }',
  '  $json = $resObj | ConvertTo-Json -Compress -Depth 2',
  '  $b64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($json))',
  `  [Console]::Out.WriteLine('${RESPONSE_PREFIX}' + $b64)`,
  '  [Console]::Out.Flush()',
  '}'
].join('\n');

function encodeUtf16Base64(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function formatPowerShellError(stderr, fallbackCode) {
  const trimmedErr = String(stderr || '').trim().slice(0, MAX_STDERR_BYTES);
  const isOnlyProgressClixml = trimmedErr.startsWith('#< CLIXML') && !/<S S="Error">/i.test(trimmedErr);
  return (!trimmedErr || isOnlyProgressClixml)
    ? `PowerShell exited with code ${fallbackCode}`
    : trimmedErr;
}

function runPowerShellOneShot(script, timeoutMs = 30000, spawnCommand = spawn) {
  return new Promise((resolve, reject) => {
    // UTF-16LE encoding for PowerShell -EncodedCommand
    const base64Script = encodeUtf16Base64(script);

    const ps = spawnCommand('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand', base64Script
    ], { windowsHide: true });

    const decoder = new StringDecoder('utf8');
    let stdout = '';
    let stderr = '';
    let finished = false;
    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        ps.kill();
        reject(new Error('PowerShell command timed out'));
      }
    }, timeoutMs);

    ps.stdout.on('data', (data) => {
      stdout += decoder.write(data);
      if (stdout.length > MAX_STDOUT_BYTES) ps.kill();
    });

    ps.stderr.on('data', (data) => {
      if (stderr.length < MAX_STDERR_BYTES) {
        stderr = (stderr + data.toString()).slice(0, MAX_STDERR_BYTES);
      }
    });

    ps.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      stdout += decoder.end();
      if (stdout.length > MAX_STDOUT_BYTES) return reject(new Error('PowerShell output exceeded safe limit'));
      if (code !== 0) {
        return reject(new Error(formatPowerShellError(stderr, code)));
      }
      resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
    });

    ps.on('error', (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(err);
    });
  });
}

class PowerShellWorker {
  constructor({
    spawnCommand = spawn,
    bootstrap = WORKER_BOOTSTRAP,
    idleMs = DEFAULT_IDLE_MS,
    maxStdoutBytes = MAX_STDOUT_BYTES,
    maxStderrBytes = MAX_STDERR_BYTES,
    onExit = () => {}
  } = {}) {
    this.spawnCommand = spawnCommand;
    this.bootstrap = bootstrap;
    this.idleMs = idleMs;
    this.maxStdoutBytes = maxStdoutBytes;
    this.maxStderrBytes = maxStderrBytes;
    this.maxLineLength = Math.ceil(maxStdoutBytes * 1.5) + maxStderrBytes * 2 + 4096;
    this.onExit = onExit;

    this.child = null;
    this.decoder = new StringDecoder('utf8');
    this.lineBuffer = '';
    this.rawStderr = '';
    this.current = null;
    this.idleTimer = null;
    this.dead = false;
    this.nextSeq = 0;

    this._start();
  }

  _start() {
    const child = this.spawnCommand('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand', encodeUtf16Base64(this.bootstrap)
    ], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    this.child = child;

    child.stdout.on('data', (chunk) => this._handleStdout(chunk));
    child.stderr.on('data', (chunk) => {
      if (this.rawStderr.length < this.maxStderrBytes) {
        this.rawStderr = (this.rawStderr + chunk.toString('utf8')).slice(0, this.maxStderrBytes);
      }
    });
    if (child.stdin && typeof child.stdin.on === 'function') {
      child.stdin.on('error', (err) => {
        if (this.current) {
          this._failAndKill(err || new Error('PowerShell worker stdin error'));
        }
      });
    }
    child.on('error', (err) => this._handleExit(null, err));
    child.on('close', (code) => this._handleExit(code, null));

    this._setIdleRef(false);
    this._scheduleIdle();
  }

  _setIdleRef(active) {
    const method = active ? 'ref' : 'unref';
    try { this.child?.[method]?.(); } catch {}
    try { this.child?.stdin?.[method]?.(); } catch {}
    try { this.child?.stdout?.[method]?.(); } catch {}
    try { this.child?.stderr?.[method]?.(); } catch {}
  }

  _clearIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  _scheduleIdle() {
    this._clearIdleTimer();
    if (this.dead || this.current || this.idleMs <= 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.current && !this.dead) {
        this.dispose();
      }
    }, this.idleMs);
    if (typeof this.idleTimer.unref === 'function') this.idleTimer.unref();
  }

  _handleStdout(chunk) {
    if (this.dead) return;
    this.lineBuffer += this.decoder.write(chunk);
    if (this.lineBuffer.length > this.maxLineLength) {
      this._failAndKill(new Error('PowerShell output exceeded safe limit'));
      return;
    }
    let newlineIdx;
    while ((newlineIdx = this.lineBuffer.indexOf('\n')) !== -1) {
      const line = this.lineBuffer.slice(0, newlineIdx).replace(/\r$/, '');
      this.lineBuffer = this.lineBuffer.slice(newlineIdx + 1);
      if (!line.startsWith(RESPONSE_PREFIX)) continue;
      this._handleFrame(line.slice(RESPONSE_PREFIX.length));
    }
  }

  _handleFrame(b64) {
    const pending = this.current;
    if (!pending) return;
    let payload;
    try {
      payload = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    } catch {
      this._failAndKill(new Error('PowerShell worker returned an unreadable response'));
      return;
    }
    if (String(payload?.id ?? '') !== pending.id) return;

    this._clearPending();
    const stdout = typeof payload.stdout === 'string' ? payload.stdout : '';
    const stderr = typeof payload.stderr === 'string' ? payload.stderr : '';
    this.rawStderr = '';

    if (stdout.length > this.maxStdoutBytes) {
      pending.reject(new Error('PowerShell output exceeded safe limit'));
    } else if (payload.ok === false) {
      pending.reject(new Error(formatPowerShellError(stderr, 1)));
    } else {
      pending.resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
    }
    this._setIdleRef(false);
    this._scheduleIdle();
  }

  _clearPending() {
    const pending = this.current;
    if (!pending) return null;
    this.current = null;
    if (pending.timer) clearTimeout(pending.timer);
    return pending;
  }

  _failAndKill(err) {
    const pending = this._clearPending();
    this.dispose();
    if (pending) pending.reject(err);
  }

  _handleExit(code, err) {
    if (this.dead) return;
    this.dead = true;
    this._clearIdleTimer();
    const pending = this._clearPending();
    try { this.decoder.end(); } catch {}
    this.onExit(this);
    if (pending) {
      if (err) {
        pending.reject(err);
      } else {
        const message = this.rawStderr.trim()
          ? formatPowerShellError(this.rawStderr, code ?? 1)
          : `PowerShell worker exited unexpectedly (code ${code ?? 'unknown'})`;
        pending.reject(new Error(message));
      }
    }
  }

  isBusy() {
    return Boolean(this.current);
  }

  isAlive() {
    return !this.dead;
  }

  run(script, timeoutMs = 30000) {
    if (this.dead) return Promise.reject(new Error('PowerShell worker is no longer running'));
    if (this.current) return Promise.reject(new Error('PowerShell worker is busy'));

    this._clearIdleTimer();
    this._setIdleRef(true);
    this.rawStderr = '';

    const id = String(++this.nextSeq);
    const frame = JSON.stringify({
      id,
      script: Buffer.from(String(script), 'utf8').toString('base64')
    }) + '\n';

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.current?.id === id) {
          this._failAndKill(new Error('PowerShell command timed out'));
        }
      }, timeoutMs);
      this.current = { id, resolve, reject, timer };
      try {
        this.child.stdin.write(frame, 'utf8');
      } catch (err) {
        if (this.current?.id === id) {
          this._failAndKill(err instanceof Error ? err : new Error(String(err)));
        }
      }
    });
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    this._clearIdleTimer();
    const pending = this._clearPending();
    const child = this.child;
    this.child = null;
    this.onExit(this);
    try { child?.stdin?.end?.(); } catch {}
    try { child?.kill?.(); } catch {}
    if (pending) pending.reject(new Error('PowerShell worker disposed'));
  }
}

class PowerShellWorkerPool {
  constructor({
    maxWorkers = DEFAULT_MAX_WORKERS,
    idleMs = DEFAULT_IDLE_MS,
    spawnCommand = spawn,
    bootstrap = WORKER_BOOTSTRAP,
    maxStdoutBytes = MAX_STDOUT_BYTES,
    maxStderrBytes = MAX_STDERR_BYTES
  } = {}) {
    this.maxWorkers = maxWorkers;
    this.idleMs = idleMs;
    this.spawnCommand = spawnCommand;
    this.bootstrap = bootstrap;
    this.maxStdoutBytes = maxStdoutBytes;
    this.maxStderrBytes = maxStderrBytes;
    this.workers = [];
    this.queue = [];
    this.disposed = false;
  }

  _removeWorker(worker) {
    const idx = this.workers.indexOf(worker);
    if (idx !== -1) this.workers.splice(idx, 1);
    this._drainQueue();
  }

  _spawnWorker() {
    const worker = new PowerShellWorker({
      spawnCommand: this.spawnCommand,
      bootstrap: this.bootstrap,
      idleMs: this.idleMs,
      maxStdoutBytes: this.maxStdoutBytes,
      maxStderrBytes: this.maxStderrBytes,
      onExit: (exited) => this._removeWorker(exited)
    });
    this.workers.push(worker);
    return worker;
  }

  _drainQueue() {
    if (this.disposed) return;
    while (this.queue.length > 0) {
      let worker = this.workers.find((w) => w.isAlive() && !w.isBusy());
      if (!worker && this.workers.length < this.maxWorkers) {
        worker = this._spawnWorker();
      }
      if (!worker) break;
      const task = this.queue.shift();
      this._dispatch(worker, task);
    }
  }

  _dispatch(worker, task) {
    worker.run(task.script, task.timeoutMs)
      .then(task.resolve, task.reject)
      .finally(() => this._drainQueue());
  }

  warm() {
    if (this.disposed) return;
    if (this.workers.length === 0) {
      this._spawnWorker();
    }
  }

  run(script, timeoutMs = 30000) {
    if (this.disposed) return Promise.reject(new Error('PowerShell worker pool has been disposed'));
    let worker = this.workers.find((w) => w.isAlive() && !w.isBusy());
    if (!worker && this.workers.length < this.maxWorkers) {
      worker = this._spawnWorker();
    }
    if (worker) {
      return new Promise((resolve, reject) => {
        this._dispatch(worker, { script, timeoutMs, resolve, reject });
      });
    }
    return new Promise((resolve, reject) => {
      this.queue.push({ script, timeoutMs, resolve, reject });
    });
  }

  size() {
    return this.workers.length;
  }

  dispose() {
    this.disposed = true;
    const queued = this.queue.splice(0, this.queue.length);
    for (const task of queued) {
      task.reject(new Error('PowerShell worker pool disposed'));
    }
    const copy = [...this.workers];
    this.workers.length = 0;
    for (const worker of copy) {
      worker.dispose();
    }
  }
}

let defaultPool = null;
let exitHookRegistered = false;

function getDefaultPool() {
  if (!defaultPool || defaultPool.disposed) {
    defaultPool = new PowerShellWorkerPool();
  }
  if (!exitHookRegistered) {
    exitHookRegistered = true;
    process.once('exit', () => disposePowerShellWorkers());
  }
  return defaultPool;
}

function warmPowerShellWorker() {
  if (process.platform !== 'win32' || process.env.COMPANIO_PS_ONESHOT === '1') return;
  getDefaultPool().warm();
}

function disposePowerShellWorkers() {
  if (!defaultPool) return;
  const pool = defaultPool;
  defaultPool = null;
  pool.dispose();
}

function runPowerShell(script, timeoutMs = 30000, spawnCommand = spawn) {
  if (spawnCommand !== spawn || process.platform !== 'win32' || process.env.COMPANIO_PS_ONESHOT === '1') {
    return runPowerShellOneShot(script, timeoutMs, spawnCommand);
  }
  return getDefaultPool().run(script, timeoutMs);
}

module.exports = {
  runPowerShell,
  runPowerShellOneShot,
  PowerShellWorker,
  PowerShellWorkerPool,
  warmPowerShellWorker,
  disposePowerShellWorkers
};
