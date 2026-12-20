'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { validateToolRequest } = require('../electron/automation/requestValidation.cjs');
const { ACTION_REGISTRY } = require('../electron/automation/actionRegistry.cjs');
const { validateProposal } = require('../electron/automation/localActionPlanner.cjs');

function load(file, modules = {}) {
  const text = fs.readFileSync(path.join(__dirname, '..', 'src/services', file + '.ts'), 'utf8');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText, { exports, require: name => {
    if (name in modules) return modules[name];
    throw Error('Unexpected dependency: ' + name);
  }, Error, Set, Number, Object, String, Array, Promise });
  return exports;
}

const { TOOL_CATALOG } = load('toolCatalog');
const get = id => TOOL_CATALOG.find(tool => tool.id === id);
const plain = obj => JSON.parse(JSON.stringify(obj));

test('dashboard forms use explicit user inputs, including false and zero, and leave optional fields absent', () => {
  const { buildDashboardParams } = load('dashboardToolRunner', { './desktopBridge': {} });
  assert.deepEqual(plain(buildDashboardParams(get('win.volume.set'), { level: '0' })), { level: 0 });
  assert.throws(() => buildDashboardParams(get('win.volume.set'), {}), /Enter level/);
  assert.throws(() => buildDashboardParams(get('win.volume.set'), { level: '101' }), /between 0 and 100/);
  assert.throws(() => buildDashboardParams(get('win.volume.change'), { delta: '-101' }), /between -100 and 100/);
  assert.deepEqual(plain(buildDashboardParams(get('win.volume.mute'), { mute: 'false' })), { mute: false });
  assert.throws(() => buildDashboardParams(get('win.volume.mute'), { mute: 'no' }), /Choose Yes or No/);
  assert.deepEqual(plain(buildDashboardParams(get('browser.youtube.search_and_play'), { creator: 'Veritasium' })), { creator: 'Veritasium' });
  assert.deepEqual(plain(buildDashboardParams(get('browser.open_tabs'), { urls: 'example.com\n\nhttps://github.com' })), { urls: ['example.com', 'https://github.com'] });
  assert.throws(() => buildDashboardParams(get('browser.youtube.control'), { action: 'delete' }), /valid action/);
});

test('dashboard result reports are honest and search includes prompt examples', () => {
  const { dashboardOutcome, toolMatches } = load('dashboardToolRunner', { './desktopBridge': {} });
  assert.equal(dashboardOutcome({ success: true, verified: false, message: 'Browser handoff' }, 'Open').kind, 'unverified');
  assert.equal(dashboardOutcome({ success: true, verified: true, handoffOnly: true, message: 'Windows accepted request' }, 'Open').kind, 'unverified');
  assert.equal(dashboardOutcome({ success: true, verified: true, message: 'Volume set' }, 'Volume').kind, 'verified');
  assert.equal(dashboardOutcome({ success: false, verified: true, error: 'Denied' }, 'Open').kind, 'error');
  assert.equal(toolMatches(get('browser.youtube.search_and_play'), 'Veritasium latest'), true);
  assert.equal(toolMatches(get('browser.youtube.search_and_play'), 'Outlook'), false);
});

test('dashboard lock prevents overlapping IPC and routes sensitive and utility actions to companion chat', async () => {
  let resolve;
  let calls = 0;
  const { runDashboardTool, isChatOnly } = load('dashboardToolRunner', {
    './desktopBridge': { desktopBridge: { executeTool: async () => { calls++; return new Promise(r => { resolve = r; }); } } }
  });
  for (const id of ['win.screenshot', 'win.clipboard.read', 'win.clipboard.clear', 'win.recyclebin.empty', 'win.system.lock', 'browser.close_tab', 'win.calculator.close', 'utility.notes.add']) {
    assert.equal(isChatOnly(id), true);
    assert.equal((await runDashboardTool(id, {}, id)).kind, 'error');
  }
  assert.equal(calls, 0);
  const request = runDashboardTool('browser.youtube.open', {}, 'YouTube');
  assert.match((await runDashboardTool('win.calculator.launch', {}, 'Calculator')).message, /still running/);
  assert.equal(calls, 1);
  resolve({ success: true, verified: false });
  assert.equal((await request).kind, 'unverified');
  const next = runDashboardTool('win.calculator.launch', {}, 'Calculator');
  resolve({ success: true, verified: true });
  assert.equal((await next).kind, 'verified');
  assert.equal(calls, 2);
});

test('new named websites are present in catalog, native dispatch and both model validation layers', () => {
  const source = fs.readFileSync(path.join(__dirname, '../electron/main.cjs'), 'utf8').replace(/\r\n/g, '\n');
  for (const [key, url] of Object.entries({
    drive: 'https://drive.google.com', docs: 'https://docs.google.com',
    calendar: 'https://calendar.google.com', outlook: 'https://outlook.live.com/mail',
    onedrive: 'https://onedrive.live.com'
  })) {
    const id = 'browser.' + key + '.open';
    assert.ok(get(id));
    assert.ok(ACTION_REGISTRY[id]);
    assert.ok(source.includes("case '" + id + "':\n      return await defaultBrowser.open('" + url + "'"));
    assert.equal(validateToolRequest({ toolName: id, params: {} }).success, true);
    assert.equal(validateToolRequest({ toolName: id, params: { url: 'https://other.example' } }).success, false);
    assert.equal(validateProposal(JSON.stringify({ steps: [{ tool: id, params: {} }] }))[0].tool, id);
  }
});
