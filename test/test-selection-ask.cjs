'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { readSelection } = require('../electron/automation/selectionReader.cjs');

function load(file, modules = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src/services', file), 'utf8');
  const exportsObject = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: 1, target: 99 } }).outputText,
    { exports: exportsObject, require: name => modules[name] });
  return exportsObject;
}

const { parseSelectionAsk } = load('selectionAsk.ts');

test('questions about a selection are recognised, other requests are not', () => {
  for (const ask of ['explain this', 'Hey Companio, summarise this.', 'can you translate this to Hindi please',
    'translate to tamil', 'what does this mean?', 'proofread the selected text']) assert.ok(parseSelectionAsk(ask), ask);
  assert.match(parseSelectionAsk('translate this into hindi'), /into Hindi/);
  for (const other of ['summarise this PDF', 'explain this page', 'explain recursion', 'explain it',
    'translate hello to hindi', 'open this', 'summarise the video']) assert.equal(parseSelectionAsk(other), null, other);
});

function answerer({ allowCloud = false, enabled = true, text = 'Mitochondria make energy.' } = {}) {
  const sent = [];
  const reply = where => async options => { sent.push([where, options]); return { success: true, reply: 'Done.' }; };
  const desktopBridge = {
    getScreenAwarenessStatus: async () => ({ supported: true, enabled, includeAccessibilityTree: true, allowCloudTransmission: allowCloud }),
    readSelection: async () => ({ success: true, text }),
    chatCloudAi: reply('cloud'), chatManagedAi: reply('pc'), getManagedAiStatus: async () => ({ ready: true })
  };
  const { answerAboutSelection } = load('answerSelection.ts', {
    './desktopBridge': { desktopBridge }, './hybridRouter': { detectScreenContextQuery: () => false }
  });
  return { sent, ask: provider => answerAboutSelection('Explain it.', 'explain this', { provider }) };
}

test('the selection goes to a cloud AI only when sharing is allowed, and says so', async () => {
  const blocked = answerer();
  assert.match((await blocked.ask('gemini')).finalMessage, /Answered on this PC/);
  assert.deepEqual(blocked.sent.map(([where]) => where), ['pc']);

  const allowed = answerer({ allowCloud: true });
  assert.match((await allowed.ask('gemini')).finalMessage, /Sent your selected text to Google Gemini/);
  assert.equal(allowed.sent[0][0], 'cloud');
  assert.match(allowed.sent[0][1].prompt, /<selected_text>\nMitochondria/);
});

test('nothing is read or sent while the setting is off, or with nothing selected', async () => {
  for (const options of [{ enabled: false }, { text: '' }]) {
    const quiet = answerer(options);
    await quiet.ask('auto');
    assert.equal(quiet.sent.length, 0);
  }
});

test('private windows are refused and secrets are removed', async () => {
  const read = data => readSelection({ run: async () => ({ stdout: JSON.stringify({ found: true, ...data }) }) });
  assert.equal((await read({ processName: 'keepass', windowTitle: 'Vault', text: 'abc' })).success, false);
  const cleaned = await read({ processName: 'notepad', windowTitle: 'notes', text: 'password: hunter22 here' });
  assert.ok(!cleaned.text.includes('hunter22'));
});
