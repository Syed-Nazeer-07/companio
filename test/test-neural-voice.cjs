'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { NeuralVoice, speakable } = require('../electron/automation/neuralVoice.cjs');

test('replies are cleaned for the English voice', () => {
  assert.equal(speakable('**Done!** 🎉 37 * 24 = 888'), 'Done! 37 times 24 = 888');
  assert.equal(speakable('It’s ready — see https://example.com/a?b=1'), "It's ready, see the link");
  assert.equal(speakable('-h'), 'h');
  assert.equal(speakable('क्रोम खोल दिया'), '');
});

test('speech is generated into a temporary file that is removed', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-tts-test-'));
  try {
    let args;
    const voice = new NeuralVoice({
      root, temp: root,
      run: (file, given, options, done) => {
        args = given;
        fs.writeFileSync(given.find(a => a.startsWith('--output-filename=')).split('=')[1], 'RIFF');
        done(null);
      }
    });
    assert.equal((await voice.synthesize('Hello')).success, false); // not installed
    fs.mkdirSync(path.join(root, 'voice'));
    fs.writeFileSync(path.join(root, 'sherpa-onnx-offline-tts.exe'), '');
    fs.writeFileSync(path.join(root, 'voice', 'en_US-joe-medium.onnx'), '');
    const result = await voice.synthesize('Hello there.', 2);
    assert.equal(String(result.audio), 'RIFF');
    assert.equal(args.at(-1), 'Hello there.');
    assert.ok(args.includes('--vits-length-scale=0.63'));
    assert.equal(fs.readdirSync(root).filter(f => f.endsWith('.wav')).length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
