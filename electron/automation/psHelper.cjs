const { spawn } = require('child_process');
const { StringDecoder } = require('node:string_decoder');

function runPowerShell(script, timeoutMs = 30000, spawnCommand = spawn) {
  return new Promise((resolve, reject) => {
    // UTF-16LE encoding for PowerShell -EncodedCommand
    const buffer = Buffer.from(script, 'utf16le');
    const base64Script = buffer.toString('base64');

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
      if (stdout.length > 1024 * 1024) ps.kill();
    });

    ps.stderr.on('data', (data) => {
      if (stderr.length < 64 * 1024) {
        stderr = (stderr + data.toString()).slice(0, 64 * 1024);
      }
    });

    ps.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      stdout += decoder.end();
      if (stdout.length > 1024 * 1024) return reject(new Error('PowerShell output exceeded safe limit'));
      if (code !== 0) {
        const trimmedErr = stderr.trim();
        const isOnlyProgressClixml = trimmedErr.startsWith('#< CLIXML') && !/<S S="Error">/i.test(trimmedErr);
        return reject(new Error((!trimmedErr || isOnlyProgressClixml) ? `PowerShell exited with code ${code}` : trimmedErr));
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

module.exports = { runPowerShell };
