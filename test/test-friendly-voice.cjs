'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { validateToolRequest } = require('../electron/automation/requestValidation.cjs');

function load(name) {
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, '../src/services/' + name + '.ts'), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: 1, target: 99 } }).outputText,
    { exports, require: () => ({}), encodeURIComponent, URL });
  return exports;
}
const plain = value => JSON.parse(JSON.stringify(value));

test('each site opens in the browser the user named', () => {
  const { parseNamedBrowserOpen } = load('webCommandParser');
  assert.deepEqual(plain(parseNamedBrowserOpen('open ChatGPT on Chrome and Claude on Microsoft Edge').map(c => c.params)), [
    { url: 'https://chatgpt.com', browser: 'chrome' }, { url: 'https://claude.ai', browser: 'edge' }
  ]);
  for (const other of ['open notepad and set volume to 30', 'open my notes on chrome', 'search cats on chrome', 'open youtube']) {
    assert.equal(parseNamedBrowserOpen(other), null, other);
  }
  assert.equal(validateToolRequest({ toolName: 'browser.open_url', params: { url: 'https://claude.ai', browser: 'edge' } }).success, true);
  assert.equal(validateToolRequest({ toolName: 'browser.open_url', params: { url: 'https://claude.ai', browser: 'calc.exe' } }).success, false);
});

test('replies are short, and never claim a failed step worked', () => {
  const { friendlyReply, spokenText } = load('friendlyReply');
  const step = (tool, status, params = {}, result, description = 'Do it', error) => ({ tool, status, params, result, description, error });
  assert.equal(friendlyReply({ status: 'completed', steps: [step('win.brightness.change', 'success', {}, { message: 'Brightness changed to 27%' })] }), 'Brightness is at 27% ☀️');
  assert.equal(friendlyReply({ status: 'completed', steps: [step('browser.open_url', 'success', { url: 'https://chatgpt.com', browser: 'chrome' })] }), 'Opening ChatGPT in Chrome! ✨');
  const failed = friendlyReply({ status: 'failed', steps: [
    step('win.brightness.change', 'failed', {}, { success: false }, 'Decrease display brightness by 15%', 'Execution failed.'),
    step('win.volume.change', 'cancelled')
  ] });
  assert.equal(failed, 'Oops, I couldn’t decrease display brightness by 15%. I skipped the rest.');
  assert.equal(spokenText('Snap! Screenshot saved 📸'), 'Snap! Screenshot saved');
});
