'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { DocumentSkills } = require('../electron/automation/documentSkills.cjs');
const { readForSummary, titleCandidates } = require('../electron/automation/summaryReader.cjs');
const { validateToolRequest } = require('../electron/automation/requestValidation.cjs');

function load(file, modules = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src/services', file), 'utf8');
  const exportsObject = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: 1, target: 99 } }).outputText,
    { exports: exportsObject, require: name => modules[name] || {} });
  return exportsObject;
}

test('file summary requests are told apart from other requests', () => {
  const { parseFileAsk, parseSelectionAsk } = load('selectionAsk.ts');
  const ask = text => JSON.parse(JSON.stringify(parseFileAsk(text)));
  assert.deepEqual(ask('summarise this PDF'), { target: 'active', kind: 'pdf' });
  assert.deepEqual(ask('Can you summarize report.pdf please'), { target: 'name', kind: 'pdf', name: 'report.pdf' });
  assert.deepEqual(ask('summarise my resume pdf'), { target: 'name', kind: 'pdf', name: 'resume' });
  assert.deepEqual(ask('what does the file called budget say'), { target: 'name', kind: 'any', name: 'budget' });
  assert.deepEqual(ask('summarise the pdf I downloaded yesterday'), { target: 'latest', kind: 'pdf', when: 'yesterday' });
  assert.deepEqual(ask('summarise my latest download'), { target: 'latest', kind: 'any', when: 'latest' });
  for (const other of ['summarise this', 'summarise this tab', 'summarise the video', 'open my pdf']) assert.equal(parseFileAsk(other), null, other);
  assert.equal(parseSelectionAsk('summarise this PDF'), null);
});

test('download requests become one exact action', () => {
  const { matchCommandRule } = load('commandRules.ts');
  const step = text => { const [first] = matchCommandRule(text)?.steps || []; return first && [first.tool, first.params.when, first.params.kind].join(' '); };
  assert.equal(step('open what I downloaded yesterday'), 'win.downloads.open yesterday any');
  assert.equal(step('open my latest download'), 'win.downloads.open latest any');
  assert.equal(step('open the last pdf I downloaded'), 'win.downloads.open latest pdf');
  assert.equal(step('what did I download today?'), 'win.downloads.recent today ');
  assert.ok(!String(step('open downloads')).startsWith('win.downloads'));
  assert.equal(validateToolRequest({ toolName: 'win.downloads.open', params: { when: 'yesterday', kind: 'pdf' } }).success, true);
  assert.equal(validateToolRequest({ toolName: 'win.downloads.open', params: { when: 'yesterday', kind: 'script' } }).success, false);
});

function downloadsFolder(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-dl-'));
  const now = new Date();
  for (const [name, daysAgo] of files) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, 'x');
    const time = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 0, 0, 5);
    fs.utimesSync(file, time, time);
  }
  const opened = [], revealed = [];
  const skills = new DocumentSkills({ getPath: () => dir, openPath: async file => { opened.push(path.basename(file)); return ''; },
    reveal: file => revealed.push(path.basename(file)) });
  return { skills, opened, revealed, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('yesterday’s download opens, but a program is only highlighted', async () => {
  const folder = downloadsFolder([['today.txt', 0], ['notes.pdf', 1], ['old.txt', 9], ['half.crdownload', 0]]);
  const risky = downloadsFolder([['setup.exe', 0]]);
  try {
    assert.equal((await folder.skills.openDownload('yesterday')).message, 'Opened notes.pdf');
    assert.deepEqual(folder.opened, ['notes.pdf']);
    assert.match(folder.skills.listRecentDownloads(10, 'today').message, /today\.txt/);
    assert.doesNotMatch(folder.skills.listRecentDownloads(10, 'today').message, /notes|crdownload/);
    assert.equal((await folder.skills.openDownload('latest', 'video')).success, false);
    assert.match((await risky.skills.openDownload()).message, /did not run setup\.exe/);
    assert.deepEqual([risky.opened, risky.revealed], [[], ['setup.exe']]);
  } finally {
    folder.done();
    risky.done();
  }
});

test('"this PDF" uses the open window’s file name, and private windows are refused', async () => {
  assert.deepEqual(titleCandidates('report.pdf - Personal - Microsoft Edge'), ['report.pdf']);
  const asked = [];
  const documentSkills = { readDocument: async (name, options) => { asked.push([name, options.ext, options.exact]); return { success: true, name, text: 'password: hunter22' }; } };
  const run = (windowTitle, processName = 'msedge', enabled = true) => readForSummary({ target: 'active', kind: 'pdf' },
    { documentSkills, screenAwareness: { enabled, excludedApps: [] }, topWindow: async () => ({ windowTitle, processName }) });
  const found = await run('report.pdf - Adobe Acrobat Reader');
  assert.deepEqual(asked, [['report.pdf', '.pdf', true]]);
  assert.ok(!found.text.includes('hunter22'));
  assert.equal((await run('Vault', 'keepass')).success, false);
  assert.match((await run('report.pdf', 'msedge', false)).error, /Screen Awareness/);
  assert.equal(asked.length, 1);
});

test('a summary says which file it is and where the text went', async () => {
  const sent = [];
  const desktopBridge = {
    readForSummary: async () => ({ success: true, name: 'plan.pdf', text: 'x'.repeat(9000) }),
    getScreenAwarenessStatus: async () => ({ allowCloudTransmission: true }),
    chatCloudAi: async options => { sent.push(options); return { success: true, reply: 'A plan.' }; }
  };
  const { answerAboutFile } = load('answerSelection.ts', { './desktopBridge': { desktopBridge } });
  const plan = await answerAboutFile({ target: 'name', kind: 'pdf', name: 'plan' }, 'summarise plan.pdf', { provider: 'gemini' });
  assert.match(plan.finalMessage, /^Summary of plan\.pdf:\nA plan\./);
  assert.match(plan.finalMessage, /Sent the text of plan\.pdf to Google Gemini/);
  assert.ok(sent[0].prompt.length > 9000 && sent[0].prompt.length < 14000);
});
