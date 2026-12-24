'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { BrowserBridge, TabInteraction, sign } = require('../electron/automation/browserBridge.cjs');

const code = 'a'.repeat(32);
const nonce = 'b'.repeat(32);
function post(bridge, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: bridge.port, path, method: 'POST',
      headers: { origin: 'chrome-extension://abcdefgh', 'content-type': 'application/json', ...headers } }, response => {
      let raw = '';
      response.on('data', chunk => { raw += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body: raw ? JSON.parse(raw) : null }));
    });
    request.on('error', reject);
    request.end(JSON.stringify(body));
  });
}
const poll = (bridge, headers, key = code) => post(bridge, '/poll', { nonce, mac: sign(key, 'poll:' + nonce) }, headers);

test('only the paired extension is answered', async () => {
  const bridge = new BrowserBridge({ port: 0, pollMs: 50 });
  await bridge.start(code);
  try {
    assert.equal((await poll(bridge, { origin: 'https://evil.test' })).status, 403);
    assert.equal((await poll(bridge, { host: 'evil.test' })).status, 403);
    assert.equal((await poll(bridge, {}, 'c'.repeat(32))).status, 401);
    assert.equal((await post(bridge, '/result', { id: 'x', payload: '{}', mac: 'nope' })).status, 401);
    assert.equal((await poll(bridge)).status, 204);
    assert.equal(bridge.status().connected, true);
  } finally { await bridge.stop(); }
});

test('a signed command goes out and its signed result comes back', async () => {
  const bridge = new BrowserBridge({ port: 0, pollMs: 500 });
  await bridge.start(code);
  try {
    const tab = new TabInteraction({ bridge, status: () => ({ enabled: true }) });
    const asked = [];
    const inspecting = tab.run('browser.tab.inspect', {}, async (message) => { asked.push(message); return true; });
    const sent = await poll(bridge);
    assert.equal(sent.body.mac, sign(code, 'command:' + nonce + ':' + sent.body.payload));
    const command = JSON.parse(sent.body.payload);
    const payload = JSON.stringify({ url: 'https://example.com/a?token=1', title: 'Example', controls: [
      { name: 'Next', role: 'button', ops: ['click'], key: 0 }, { name: 'Delete account', role: 'button', ops: ['click'], key: 1 }] });
    await post(bridge, '/result', { id: command.id, payload, mac: sign(code, 'result:' + command.id + ':' + payload) });
    const result = await inspecting;
    assert.equal(result.success, true);
    assert.match(result.message, /1\. Next/);
    assert.doesNotMatch(result.message, /Delete account|token=1/);
    const declined = await tab.run('browser.tab.click', { control: '1' }, async () => false);
    assert.equal(declined.success, false);
  } finally { await bridge.stop(); }
});

test('nothing is sent when off or screen awareness is disabled', async () => {
  const off = new BrowserBridge({ port: 0 });
  await assert.rejects(off.send('inspect'), /Turn on/);
  const tab = new TabInteraction({ bridge: off, status: () => ({ enabled: false }) });
  assert.match((await tab.run('browser.tab.inspect', {}, async () => true)).error, /Screen awareness/);
});
