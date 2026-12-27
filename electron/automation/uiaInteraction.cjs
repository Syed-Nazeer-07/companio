'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { isSensitiveWindow, sanitizeScreenText } = require('./screenContextController.cjs');
const { NUMBER, PROTECTED, DANGEROUS } = require('./interactionCommands.cjs');
const BLOCKED_PROCESSES = /^(?:msedge|chrome|firefox|brave|opera|vivaldi|iexplore|tor|powershell|pwsh|cmd|windowsterminal|conhost|taskmgr|regedit|msiexec|mmc|control|systemsettings|explorer|electron|wscript|cscript|devenv|code|cursor|wt)$/i;
const clean = (s, n = 120) => sanitizeScreenText(String(s || ''), n).text.replace(/[\r\n]+/g, ' ');
const fail = error => ({ success: false, verified: false, error });
function runUIA(request) {
  if (process.platform !== 'win32') return Promise.reject(Error('Windows UI Automation is only available on Windows.'));
  const script = fs.readFileSync(path.join(__dirname, 'uiaInteraction.ps1'), 'utf8');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile','-NonInteractive','-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      windowsHide: true, timeout: 16000, maxBuffer: 1024 * 1024, encoding: 'utf8',
      env: { ...process.env, COMPANIO_UIA_REQUEST: Buffer.from(JSON.stringify(request), 'utf8').toString('base64') }
    }, (error, stdout) => {
      if (error) return reject(Error('UI Automation did not complete. It may have acted already; inspect the window before retrying.'));
      try { resolve(JSON.parse(stdout.trim())); } catch { reject(Error('UI Automation returned an invalid result. Inspect before retrying.')); }
    });
  });
}
function permittedControl(c) {
  // Tab headers name the person's other open documents, so they are never listed or sent to an AI.
  return c && c.role !== 'TabItem' && typeof c.runtime === 'string' && Array.isArray(c.ops) && c.ops.length &&
    !PROTECTED.test(c.name + ' ' + c.automationId);
}
function choose(controls, query, op) {
  const matches = NUMBER.test(query) ? [controls[Number(query) - 1]].filter(Boolean) : controls.filter(c => clean(c.name || c.label).toLowerCase() === query.toLowerCase());
  if (matches.length !== 1 || !matches[0].ops.includes(op)) throw Error('Control not uniquely available for that action. Inspect again and use its number.');
  if (op === 'click' && DANGEROUS.test((matches[0].name || matches[0].label) + ' ' + (matches[0].automationId || ''))) throw Error('Protected action is not supported.');
  return matches[0];
}
class UIAInteraction {
  constructor({ status, runner = runUIA, now = Date.now } = {}) { this.status = status; this.runner = runner; this.now = now; this.snapshot = null; }
  assertEnabled() { if (!this.status?.().enabled) throw Error('Enable Screen awareness in Settings before inspecting or interacting with Windows apps.'); }
  guard(target) {
    this.assertEnabled();
    const policy = isSensitiveWindow(target, this.status().excludedApps);
    if (policy.sensitive || BLOCKED_PROCESSES.test(target.processName) || PROTECTED.test(target.windowTitle)) throw Error('This window is protected or unsupported for interaction. Browsers require the controlled browser.');
  }
  async request(r) {
    const result = await this.runner(r);
    if (!result || result.error) throw Error(clean(result?.error || 'UI Automation failed.', 220));
    return result;
  }
  async target(window) { this.assertEnabled(); const { target } = await this.request({ mode: 'target', window }); if (!target?.id || !target.handle) throw Error('Window unavailable.'); this.guard(target); return target; }
  async scan(target) {
    this.guard(target);
    const { controls } = await this.request({ mode: 'scan', window: target.windowTitle, target });
    this.guard(target);
    if (!Array.isArray(controls)) throw Error('Could not inspect controls.');
    return controls.filter(permittedControl).slice(0,60); // Calculator's digits come after some 30 other buttons.
  }
  async run(tool, params, confirm) {
    try {
      this.assertEnabled();
      if (tool.endsWith('.inspect')) {
        this.snapshot = null;
        const target = await this.target(params.window);
        if (!await confirm('Inspect this window?', clean(target.windowTitle) + ' — ' + clean(target.processName) + '\nOnly available control labels and roles are returned.')) return fail('Inspection cancelled.');
        const controls = await this.scan(target);
        this.snapshot = { target, controls, expires: this.now() + 120000 };
        return { success: true, verified: true, message: 'Window: ' + clean(target.windowTitle) + '\n' + (controls.length ? controls.map((c,i) => (i+1) + '. ' + (clean(c.name, 45) || 'Unnamed control') + ' [' + clean(c.role) + '; ' + c.ops.join('/') + ']').join('\n') : 'No supported controls were found. This app may not expose UI Automation patterns.') };
      }
      const op = tool.endsWith('.type') ? 'type' : 'click';
      let target, controls;
      if (params.window) { this.snapshot = null; target = await this.target(params.window); controls = await this.scan(target); }
      else {
        const snapshot = this.snapshot; this.snapshot = null;
        if (!snapshot || snapshot.expires <= this.now()) return {...fail('Inspect the window first. Control numbers expire after two minutes or after an action.'),retrySafe:true};
        ({ target, controls } = snapshot); this.guard(target);
      }
      const control = choose(controls, params.control, op);
      if (!await confirm(op === 'type' ? 'Replace text in this field?' : 'Activate this control?', clean(target.windowTitle) + ' — ' + clean(control.name || 'Unnamed control') + ' [' + clean(control.role) + ']' + (op === 'type' ? '\nText to enter:\n' + params.text : ''))) return fail('Action cancelled.');
      this.guard(target);
      const result = await this.request({ mode: 'action', window: target.windowTitle, target, control, operation: op, text: params.text });
      if (!result.performed || !result.verified) return fail('The control action could not be verified. It may have happened; inspect again before continuing.');
      return { success: true, verified: true, message: op === 'type' ? 'Text entered and field value verified in ' + clean(target.windowTitle) + '.' : 'Control activated; an observable UI change was verified in ' + clean(target.windowTitle) + '.' };
    } catch (error) { return {...fail(error.message), ...(error.message === 'Control is no longer uniquely available or its state changed. Inspect again.' ? {retrySafe:true} : {})}; }
  }
}
module.exports = { UIAInteraction, runUIA, choose, clean };
