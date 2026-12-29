'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { EventEmitter } = require('node:events');
const { HoldKey, virtualKey } = require('../electron/automation/holdKey.cjs');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function helper() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdin = Object.assign(new EventEmitter(), { written: '', write(text) { this.written += text; }, end() {} });
  child.kill = () => {};
  return child;
}

test('a tap opens or closes, holding talks until release', { skip: process.platform !== 'win32' }, async () => {
  const child = helper();
  const hold = new HoldKey({ spawnCommand: () => child, holdMs: 20 });
  const seen = [];
  const handlers = { onTap: () => seen.push('tap'), onHoldStart: () => seen.push('start'), onHoldEnd: () => seen.push('end') };
  hold.press('CommandOrControl+Shift+Space', handlers); // helper not ready yet
  assert.deepEqual(seen.splice(0), ['tap']);
  child.stdout.emit('data', 'ready\r\n');
  hold.press('CommandOrControl+Shift+Space', handlers);
  child.stdout.emit('data', 'up\r\n');
  assert.deepEqual(seen.splice(0), ['tap']);
  hold.press('CommandOrControl+Shift+Space', handlers);
  hold.press('CommandOrControl+Shift+Space', handlers); // key repeat
  await wait(40);
  child.stdout.emit('data', 'up\r\n');
  assert.deepEqual(seen.splice(0), ['start', 'end']);
  assert.equal(child.stdin.written, '32\n32\n');
  // A helper that dies mid-hold still ends the recording.
  hold.press('Alt+F5', handlers);
  await wait(40);
  child.emit('exit');
  assert.deepEqual(seen, ['start', 'end']);
  hold.dispose();
});

test('the watched key is the shortcut main key', () => {
  assert.equal(virtualKey('CommandOrControl+Shift+Space'), 32);
  assert.equal(virtualKey('Alt+K'), 75);
  assert.equal(virtualKey('Alt+F9'), 120);
  assert.equal(virtualKey('Alt'), null);
});

test('a held recording does not stop at pauses or silence', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/services/speechActivity.ts'), 'utf8');
  const exportsObject = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: 1, target: 99 } }).outputText, { exports: exportsObject });
  const track = exportsObject.createSpeechActivityTracker({ manualStop: true });
  assert.equal(track(0, 30000).stop, false);
  track(0.05, 30090); track(0.05, 30180);
  assert.equal(track(0, 60000).stop, false);
  assert.equal(track(0, 120000).stop, true);
});
