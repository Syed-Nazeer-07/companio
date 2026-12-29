'use strict';

const { runPowerShell } = require('./psHelper.cjs');

const NOTIFICATION_STATES = Object.freeze({
  1: { fullscreen: false, state: 'QUNS_NOT_PRESENT' },
  2: { fullscreen: true, state: 'QUNS_BUSY' },
  3: { fullscreen: true, state: 'QUNS_RUNNING_D3D_FULL_SCREEN' },
  4: { fullscreen: true, state: 'QUNS_PRESENTATION_MODE' },
  5: { fullscreen: false, state: 'QUNS_ACCEPTS_NOTIFICATIONS' },
  6: { fullscreen: false, state: 'QUNS_QUIET_TIME' },
  7: { fullscreen: false, state: 'QUNS_APP' }
});

const QUERY_SCRIPT = [
  "if (-not ('CompanioShellNotify' -as [type])) {",
  '  Add-Type -TypeDefinition @"',
  'using System;',
  'using System.Runtime.InteropServices;',
  'public static class CompanioShellNotify {',
  '    [DllImport("shell32.dll")]',
  '    public static extern int SHQueryUserNotificationState(out int pquns);',
  '}',
  '"@',
  '}',
  '$state = 0',
  '$hr = [CompanioShellNotify]::SHQueryUserNotificationState([ref]$state)',
  'if ($hr -ne 0) { Write-Output "ERR:$hr" } else { Write-Output $state }'
].join('\n');

function parseNotificationState(output) {
  const trimmed = String(output ?? '').trim();
  if (!/^[1-7]$/.test(trimmed)) {
    return { fullscreen: false, state: 'unknown' };
  }
  const mapped = NOTIFICATION_STATES[Number(trimmed)];
  return mapped ? { ...mapped } : { fullscreen: false, state: 'unknown' };
}

async function isFullscreenActive(execute = runPowerShell) {
  if (execute === runPowerShell && process.platform !== 'win32') {
    return { fullscreen: false, state: 'unknown' };
  }
  try {
    const result = await execute(QUERY_SCRIPT, 5000);
    const stdout = typeof result === 'string' ? result : result?.stdout;
    return parseNotificationState(stdout);
  } catch {
    return { fullscreen: false, state: 'unknown' };
  }
}

module.exports = {
  isFullscreenActive,
  parseNotificationState
};
