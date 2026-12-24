'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/services/wakeWord.ts'), 'utf8');
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
  { exports: exportsObject, setTimeout, Promise, Error });
const { parseWakePhrase, startWakeListener } = exportsObject;

test('wake phrase needs a greeting and the name, and returns the rest', () => {
  assert.equal(parseWakePhrase('Hey Companio, open Calculator.').command, 'open Calculator.');
  assert.equal(parseWakePhrase('OK companion take a screenshot').command, 'take a screenshot');
  assert.equal(parseWakePhrase('Hey, Companio.').command, '');
  assert.equal(parseWakePhrase('Hey Companeo, Open Calculator').command, 'Open Calculator'); // as whisper wrote it
  for (const other of ['open Calculator', 'Companio open Calculator', 'hey there', 'I said hey companio to my friend', 'hey company of one']) {
    assert.equal(parseWakePhrase(other), null, other);
  }
});

test('listener wakes on the phrase only and stops cleanly', async () => {
  const heard = ['just chatting', 'hey companio open notepad'];
  const woke = [];
  let stop;
  await new Promise((done) => {
    stop = startWakeListener({
      createRecorder: () => ({ capture: async () => new Uint8Array(1), cancel() {} }),
      transcribe: async () => ({ success: true, text: heard.shift() || '' }),
      cancelTranscribe() {},
      isSpeaking: () => false,
      onWake: (command) => { woke.push(command); stop(); done(); },
      onError: () => {},
      wait: async () => {}
    });
  });
  assert.deepEqual(woke, ['open notepad']);
});

test('a broken microphone reports once instead of looping', async () => {
  let attempts = 0;
  const message = await new Promise((resolve) => {
    startWakeListener({
      createRecorder: () => ({ capture: async () => { attempts++; throw new Error('No microphone'); }, cancel() {} }),
      transcribe: async () => ({ success: false }),
      cancelTranscribe() {},
      isSpeaking: () => false,
      onWake: () => {},
      onError: resolve,
      wait: async () => {}
    });
  });
  assert.equal(message, 'No microphone');
  assert.equal(attempts, 3);
});
