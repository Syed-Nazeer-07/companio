'use strict';
const { spawn } = require('node:child_process');

/** Runs a downloaded Companio installer with no wizard; it reopens the app when done. */
function runSilentInstaller(file, spawnProcess = spawn) {
  return new Promise((resolve, reject) => {
    const child = spawnProcess(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

module.exports = { runSilentInstaller };
