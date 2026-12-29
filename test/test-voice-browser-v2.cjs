'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const ts = require('typescript');
const { WhisperSpeechController } = require('../electron/automation/whisperSpeech.cjs');
const { TabInteraction } = require('../electron/automation/browserBridge.cjs');

// Load wakeWord.ts the same way test-wake-word.cjs does (without passing Uint8Array, verifying cross-realm safety).
function loadWakeWord() {
  const source = fs.readFileSync(path.join(__dirname, '../src/services/wakeWord.ts'), 'utf8');
  const exportsObject = {};
  vm.runInNewContext(
    ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports: exportsObject, setTimeout, Promise, Error }
  );
  return exportsObject;
}

function makeWav(seconds = 0.5, amplitude = 0, freqHz = 440) {
  const sampleRate = 16000;
  const sampleCount = Math.floor(seconds * sampleRate);
  const dataBytes = sampleCount * 2;
  const buf = new Uint8Array(44 + dataBytes);
  const view = new DataView(buf.buffer);
  const writeAscii = (offset, str) => {
    for (let i = 0; i < str.length; i++) buf[offset + i] = str.charCodeAt(i);
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < sampleCount; i++) {
    const sample = amplitude > 0 ? Math.round(Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amplitude * 32767) : 0;
    view.setInt16(44 + i * 2, sample, true);
  }
  return buf;
}

test('hasSpeechEnergy distinguishes silence, loud tone, tiny mock buffers, and subarrays', () => {
  const { hasSpeechEnergy } = loadWakeWord();
  assert.equal(hasSpeechEnergy(makeWav(0.25, 0)), false);
  assert.equal(hasSpeechEnergy(makeWav(0.25, 0.005)), false);
  assert.equal(hasSpeechEnergy(makeWav(0.25, 0.25)), true);
  assert.equal(hasSpeechEnergy(makeWav(0.25, 0.005), 0.002), true);

  // Tiny mock buffers and invalid inputs pass through cleanly.
  assert.equal(hasSpeechEnergy(new Uint8Array(1)), true);
  assert.equal(hasSpeechEnergy(new Uint8Array(44)), true);
  assert.equal(hasSpeechEnergy(new Uint8Array(45)), true);
  assert.equal(hasSpeechEnergy(null), true);

  // Respects byteOffset on a subarray view.
  const padded = new Uint8Array(10 + 44 + 200);
  const loud = makeWav(100 / 16000, 0.4);
  padded.set(loud, 10);
  assert.equal(hasSpeechEnergy(padded.subarray(10)), true);
});

test('startWakeListener skips silent PCM without calling transcribe unless skipEnergyGate is set', async () => {
  const { startWakeListener } = loadWakeWord();
  const silent = makeWav(0.25, 0);
  const loud = makeWav(0.25, 0.3);

  const captures = [silent, silent, loud];
  let transcribed = 0;
  let stop;
  await new Promise((resolve) => {
    stop = startWakeListener({
      createRecorder: () => ({ capture: async () => captures.shift() || loud, cancel() {} }),
      transcribe: async () => {
        transcribed++;
        return { success: true, text: 'Hey Companio open notepad' };
      },
      cancelTranscribe() {},
      isSpeaking: () => false,
      onWake: () => { stop(); resolve(); },
      onError: (err) => { stop(); resolve(assert.fail(err)); },
      wait: async () => {}
    });
  });
  assert.equal(transcribed, 1);

  let gatedCalls = 0;
  let stop2;
  await new Promise((resolve) => {
    stop2 = startWakeListener({
      skipEnergyGate: true,
      createRecorder: () => ({ capture: async () => silent, cancel() {} }),
      transcribe: async () => {
        gatedCalls++;
        return { success: true, text: 'Hey Companio pause' };
      },
      cancelTranscribe() {},
      isSpeaking: () => false,
      onWake: () => { stop2(); resolve(); },
      onError: (err) => { stop2(); resolve(assert.fail(err)); },
      wait: async () => {}
    });
  });
  assert.equal(gatedCalls, 1);
});

test('WhisperSpeechController uses language-aware server key and form field with English-only fallback', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-whisper-server-v2-'));
  const cli = path.join(dir, 'whisper-cli.exe');
  const serverBin = path.join(dir, 'whisper-server.exe');
  const multiModel = path.join(dir, 'ggml-base-q5_1.bin');
  const enModel = path.join(dir, 'ggml-base.en-q5_1.bin');
  fs.writeFileSync(cli, 'stub');
  fs.writeFileSync(serverBin, 'stub');
  fs.writeFileSync(multiModel, Buffer.alloc(10_000_001));
  fs.writeFileSync(enModel, Buffer.alloc(10_000_001));

  const spawned = [];
  const servers = [];
  const requests = [];

  const spawnProcess = (bin, args) => {
    const port = Number(args[args.indexOf('--port') + 1]);
    const record = { bin, args, port, killed: false };
    spawned.push(record);
    const child = new EventEmitter();
    const httpServer = http.createServer((req, res) => {
      if (req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('ok');
        return;
      }
      if (req.url === '/inference') {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          const langMatch = raw.match(/name="language"\r\n\r\n([^\r\n]+)/);
          const hasPrompt = /name="prompt"/.test(raw);
          requests.push({ port, language: langMatch?.[1] || null, hasPrompt });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ text: 'Hello Companio' }));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    httpServer.listen(port, '127.0.0.1');
    servers.push(httpServer);
    child.kill = () => {
      record.killed = true;
      httpServer.close();
      httpServer.closeAllConnections?.();
      child.emit('close', 0);
    };
    return child;
  };

  const controller = new WhisperSpeechController({ userData: dir, platform: 'win32', spawnProcess });
  try {
    assert.equal(controller.choose('binary', cli).success, true);
    assert.equal(controller.choose('model', multiModel).success, true);
    const wavBytes = makeWav(1, 0.2);

    const hiRes = await controller.transcribe(wavBytes, 'hi');
    assert.equal(hiRes.success, true);
    assert.equal(hiRes.language, 'hi');
    assert.equal(spawned[0].args[spawned[0].args.indexOf('-l') + 1], 'hi');
    assert.equal(controller.server.key, serverBin + '|' + multiModel + '|hi');
    assert.equal(requests[0].language, 'hi');
    assert.equal(requests[0].hasPrompt, false);

    // Same language reuses the existing warm server process.
    const hiRes2 = await controller.transcribe(wavBytes, 'hi');
    assert.equal(hiRes2.success, true);
    assert.equal(spawned.length, 1);

    // Switching language restarts whisper-server with the new language key.
    const autoRes = await controller.transcribe(wavBytes, 'auto');
    assert.equal(autoRes.success, true);
    assert.equal(autoRes.language, 'auto');
    assert.equal(spawned.length, 2);
    assert.equal(spawned[0].killed, true);
    assert.equal(spawned[1].args[spawned[1].args.indexOf('-l') + 1], 'auto');
    assert.equal(controller.server.key, serverBin + '|' + multiModel + '|auto');
    assert.equal(requests[2].language, 'auto');
    assert.equal(requests[2].hasPrompt, true);

    // English-only model falls back to 'en' on server and includes an honest warning.
    assert.equal(controller.choose('model', enModel).success, true);
    const fallbackRes = await controller.transcribe(wavBytes, 'hi');
    assert.equal(fallbackRes.success, true);
    assert.equal(fallbackRes.language, 'en');
    assert.match(fallbackRes.warning, /English-only/);
    assert.equal(spawned[2].args[spawned[2].args.indexOf('-l') + 1], 'en');
    assert.equal(controller.server.key, serverBin + '|' + enModel + '|en');
    assert.equal(requests[3].language, 'en');
  } finally {
    controller.stopServer();
    for (const s of servers) {
      try { s.close(); s.closeAllConnections?.(); } catch {}
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('TabInteraction supports read, scroll, select, press_key, tabs.list, tabs.switch and blocks unsafe inputs', async () => {
  const sent = [];
  const bridge = {
    async send(action, params) {
      sent.push({ action, params });
      if (action === 'read') {
        return { url: 'https://example.com/article?token=secret', title: 'News Article', text: 'Hello world. api_key=sk-1234567890abcdef' };
      }
      if (action === 'scroll') {
        return { url: 'https://example.com/article', title: 'News Article', verified: true, scrollY: params.amount || 600 };
      }
      if (action === 'inspect') {
        return {
          url: 'https://example.com/form',
          title: 'Settings Form',
          totalFound: 42,
          offset: params.offset || 0,
          controls: [
            { name: 'Theme', id: 'theme', role: 'select', ops: ['select'], options: ['Light', 'Dark'], key: 0, fingerprint: '["Theme","select","theme",""]' },
            { name: 'Save', id: 'save', role: 'button', ops: ['click'], key: 1, fingerprint: '["Save","button","save",""]' }
          ]
        };
      }
      if (action === 'select') {
        return { url: 'https://example.com/form', title: 'Settings Form', verified: true, selected: 'Dark' };
      }
      if (action === 'pressKey') {
        return { url: 'https://example.com/form', title: 'Settings Form', verified: true, key: params.key };
      }
      if (action === 'listTabs') {
        return {
          tabs: [
            { id: 1, title: 'Docs', url: 'https://docs.example.com/guide?sid=1', active: true },
            { id: 2, title: 'Online Banking Sign In', url: 'https://bank.example.com/login', active: false },
            { id: 3, title: 'Extensions', url: 'chrome://extensions', active: false },
            { id: 4, title: 'Videos', url: 'https://example.com/watch', active: false }
          ]
        };
      }
      if (action === 'switchTab') {
        return { switched: true, verified: true, tab: { id: params.tabId || 4, title: 'Videos', url: 'https://example.com/watch', active: true } };
      }
      return { error: 'Unexpected action' };
    }
  };

  let enabled = true;
  const tab = new TabInteraction({ bridge, status: () => ({ enabled }) });
  const confirms = [];
  const confirm = async (heading, detail) => { confirms.push({ heading, detail }); return true; };

  // read
  const readRes = await tab.run('browser.tab.read', {}, confirm);
  assert.equal(readRes.success, true);
  assert.match(confirms[0].heading, /Read visible text from the shared tab\?/);
  assert.match(readRes.message, /Hello world/);
  assert.doesNotMatch(readRes.message, /sk-1234567890abcdef|token=secret/);

  // read blocks PROTECTED URL/title (including percent-encoded paths)
  const protectedTab = new TabInteraction({
    bridge: { send: async () => ({ url: 'https://example.com/sign%20in', title: 'Welcome', text: 'hidden' }) },
    status: () => ({ enabled: true })
  });
  const blockedRead = await protectedTab.run('browser.tab.read', {}, confirm);
  assert.equal(blockedRead.success, false);
  assert.match(blockedRead.error, /Sensitive or sign-in/);

  const checkoutTab = new TabInteraction({
    bridge: { send: async () => ({ url: 'https://example.com/checkout', title: 'Welcome', text: 'hidden' }) },
    status: () => ({ enabled: true })
  });
  const blockedCheckout = await checkoutTab.run('browser.tab.read', {}, confirm);
  assert.equal(blockedCheckout.success, false);
  assert.match(blockedCheckout.error, /Sensitive or sign-in/);

  const protectedTitleTab = new TabInteraction({
    bridge: { send: async () => ({ url: 'https://example.com/page', title: 'Credit Card Checkout', text: 'hidden' }) },
    status: () => ({ enabled: true })
  });
  const blockedTitleRead = await protectedTitleTab.run('browser.tab.read', {}, confirm);
  assert.equal(blockedTitleRead.success, false);
  assert.match(blockedTitleRead.error, /Sensitive or sign-in/);

  // scroll clamps amount and rejects invalid direction
  const badScroll = await tab.run('browser.tab.scroll', { direction: 'sideways' }, confirm);
  assert.equal(badScroll.success, false);
  const clampedScroll = await tab.run('browser.tab.scroll', { direction: 'down', amount: 9999 }, confirm);
  assert.equal(clampedScroll.success, true);
  assert.equal(sent.at(-1).params.amount, 2000);
  const lowScroll = await tab.run('browser.tab.scroll', { direction: 'up', amount: 10 }, confirm);
  assert.equal(lowScroll.success, true);
  assert.equal(sent.at(-1).params.amount, 100);

  // select requires snapshot first
  const noSnap = await tab.run('browser.tab.select', { control: '1', value: 'Dark' }, confirm);
  assert.equal(noSnap.success, false);
  assert.equal(noSnap.retrySafe, true);

  // inspect -> select
  const inspectRes = await tab.run('browser.tab.inspect', {}, confirm);
  assert.equal(inspectRes.success, true);
  assert.match(inspectRes.message, /options: Light, Dark/);
  assert.match(inspectRes.message, /Showing 1-2 of 42 controls/);
  const selectRes = await tab.run('browser.tab.select', { control: '1', value: 'Dark' }, confirm);
  assert.equal(selectRes.success, true);
  assert.equal(sent.at(-1).action, 'select');
  assert.equal(sent.at(-1).params.value, 'Dark');

  // press_key allowlist & Enter confirm
  const badKey = await tab.run('browser.tab.press_key', { key: 'Control+C' }, confirm);
  assert.equal(badKey.success, false);
  const declinedEnter = await tab.run('browser.tab.press_key', { key: 'Enter' }, async (h) => {
    assert.match(h, /Enter/);
    return false;
  });
  assert.equal(declinedEnter.success, false);
  const okKey = await tab.run('browser.tab.press_key', { key: 'Escape' }, confirm);
  assert.equal(okKey.success, true);
  assert.equal(sent.at(-1).action, 'pressKey');
  assert.equal(sent.at(-1).params.key, 'Escape');

  // tabs.list & tabs.switch bypass page() URL check and still require enabled + confirm
  const listRes = await tab.run('browser.tabs.list', {}, confirm);
  assert.equal(listRes.success, true);
  assert.equal(listRes.tabs.length, 2);
  assert.match(listRes.message, /1\. \[active\] Docs/);
  assert.doesNotMatch(listRes.message, /Banking|Extensions|sid=1/);

  const badSwitch = await tab.run('browser.tabs.switch', { tabId: 1.5 }, confirm);
  assert.equal(badSwitch.success, false);
  const protectedSwitch = await tab.run('browser.tabs.switch', { query: 'banking login' }, confirm);
  assert.equal(protectedSwitch.success, false);
  const switchRes = await tab.run('browser.tabs.switch', { tabId: 4 }, confirm);
  assert.equal(switchRes.success, true);
  assert.match(switchRes.message, /Videos/);

  enabled = false;
  assert.equal((await tab.run('browser.tabs.list', {}, confirm)).success, false);
  assert.equal((await tab.run('browser.tabs.switch', { tabId: 4 }, confirm)).success, false);
});

test('browser-extension background.js handles inspect viewport order, read, scroll, select, pressKey, listTabs, switchTab', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../browser-extension/background.js'), 'utf8');
  const events = [];
  const scrollCalls = [];

  const offscreenBtn = {
    tagName: 'BUTTON', isConnected: true, labels: [], innerText: 'Later',
    getClientRects: () => [{}], getBoundingClientRect: () => ({ top: 1500, bottom: 1540, left: 0, right: 80, width: 80, height: 40 }),
    getAttribute: (k) => (k === 'id' ? 'later' : null), hasAttribute: () => false, matches: () => false, closest: () => null
  };
  const visibleOpt1 = { value: 'en', textContent: 'English', disabled: false, selected: true };
  const visibleOpt2 = { value: 'hi', textContent: 'Hindi', disabled: false, selected: false };
  const selectEl = {
    tagName: 'SELECT', isConnected: true, labels: [{ innerText: 'Language' }], innerText: 'English Hindi',
    options: [visibleOpt1, visibleOpt2], selectedIndex: 0, value: 'en',
    getClientRects: () => [{}], getBoundingClientRect: () => ({ top: 20, bottom: 50, left: 10, right: 120, width: 110, height: 30 }),
    getAttribute: (k) => (k === 'id' ? 'lang' : null), hasAttribute: () => false, matches: () => false, closest: () => null,
    focus() {},
    dispatchEvent(evt) {
      events.push(evt.type);
      if (evt.type === 'change') {
        this.selectedIndex = this.options.findIndex((o) => o.value === this.value);
      }
    }
  };

  let inPasswordForm = false;
  const activeEl = {
    tagName: 'INPUT',
    matches: () => false,
    closest: (sel) => (sel === 'form' && inPasswordForm ? { querySelector: () => ({}) } : null),
    dispatchEvent: (evt) => events.push(evt.type + ':' + evt.key)
  };

  const sandboxWindow = {
    innerWidth: 1000,
    innerHeight: 800,
    scrollY: 0,
    scrollTo(opts) { scrollCalls.push({ kind: 'to', ...opts }); this.scrollY = opts.top; },
    scrollBy(opts) { scrollCalls.push({ kind: 'by', ...opts }); this.scrollY += opts.top; }
  };
  const mainNode = { innerText: 'Video body   with\n\nextra   spaces. ' + 'x'.repeat(13000) };
  const sandboxDocument = {
    title: 'Sample Video',
    activeElement: activeEl,
    documentElement: { clientWidth: 1000, clientHeight: 800, scrollHeight: 5000 },
    body: { innerText: '', scrollHeight: 5000, dispatchEvent: (evt) => events.push('body:' + evt.type) },
    querySelector(sel) {
      if (sel.includes('type=password')) return null;
      if (sel.includes('ytd-watch-metadata')) return { innerText: 'Demo Talk' };
      if (sel.includes('channel-name')) return { innerText: 'Companio Channel' };
      if (sel.includes('main, article')) return mainNode;
      return null;
    },
    querySelectorAll(sel) {
      if (sel.includes('select')) return [offscreenBtn, selectEl];
      return [];
    }
  };

  const updatedTabs = [];
  const fakeChrome = {
    runtime: { id: 'ext', onMessage: { addListener() {} } },
    storage: {
      session: { get: async () => ({ tabId: 10 }), set: async () => {}, remove: async () => {} },
      local: { get: async () => ({}) }
    },
    tabs: {
      onRemoved: { addListener() {} },
      query: async () => [
        { id: 10, title: 'YouTube', url: 'https://www.youtube.com/watch?v=abc&token=1', active: true },
        { id: 11, title: 'Settings', url: 'chrome://settings', active: false },
        { id: 12, title: 'Edge', url: 'edge://extensions', active: false },
        { id: 13, title: 'About', url: 'about:blank', active: false },
        { id: 14, title: 'Ext', url: 'chrome-extension://abc/popup.html', active: false },
        { id: 15, title: 'Docs', url: 'https://example.org/docs?foo=bar', active: false }
      ],
      update: async (id, opts) => { updatedTabs.push({ id, opts }); return { id }; }
    },
    scripting: {
      executeScript: async ({ func, args }) => [{ result: func(...args) }]
    }
  };

  const ctx = {
    chrome: fakeChrome,
    window: sandboxWindow,
    document: sandboxDocument,
    location: { href: 'https://www.youtube.com/watch?v=abc' },
    getComputedStyle: () => ({ visibility: 'visible' }),
    Event: class Event { constructor(type) { this.type = type; } },
    KeyboardEvent: class KeyboardEvent { constructor(type, init) { this.type = type; this.key = init.key; } },
    URL,
    fetch: async () => ({ status: 204 }),
    crypto: require('node:crypto').webcrypto,
    TextEncoder,
    setTimeout,
    clearTimeout
  };

  vm.runInNewContext(src, ctx);
  const { inPage, perform } = ctx;

  // inspect puts viewport-visible select BEFORE offscreen button
  const inspected = inPage('inspect', { offset: 0 });
  assert.equal(inspected.totalFound, 2);
  assert.equal(inspected.offset, 0);
  assert.equal(inspected.controls[0].role, 'select');
  assert.deepEqual(Array.from(inspected.controls[0].ops), ['select']);
  assert.deepEqual(Array.from(inspected.controls[0].options), ['English', 'Hindi']);
  assert.equal(inspected.controls[1].name, 'Later');

  // select by visible text (case-insensitive)
  const selected = inPage('select', {
    key: 0,
    url: inspected.url,
    fingerprint: inspected.controls[0].fingerprint,
    value: 'hindi'
  });
  assert.equal(selected.verified, true);
  assert.equal(selected.selected, 'Hindi');
  assert.ok(events.includes('input') && events.includes('change'));

  // read includes YouTube metadata and caps at 12000 chars
  const readRes = inPage('read', {});
  assert.equal(readRes.url, 'https://www.youtube.com/watch');
  assert.match(readRes.text, /Video: Demo Talk/);
  assert.match(readRes.text, /Channel: Companio Channel/);
  assert.equal(readRes.text.length, 12000);

  // scroll clamps amount and defaults to 600
  assert.equal(inPage('scroll', { direction: 'down' }).scrollY, 600);
  assert.equal(scrollCalls[0].top, 600);
  inPage('scroll', { direction: 'down', amount: 5000 });
  assert.equal(scrollCalls[1].top, 2000);
  assert.equal(inPage('scroll', { direction: 'top' }).scrollY, 0);
  assert.equal(inPage('scroll', { direction: 'invalid' }).error, 'Invalid scroll direction.');

  // pressKey allowlist and password-form Enter protection
  assert.equal(inPage('pressKey', { key: 'KeyA' }).error, 'That key is not permitted.');
  assert.equal(inPage('pressKey', { key: 'ArrowDown' }).verified, true);
  inPasswordForm = true;
  assert.match(inPage('pressKey', { key: 'Enter' }).error, /sign-in or payment/);

  // listTabs & switchTab
  const listRes = await perform({ action: 'listTabs', params: {} });
  assert.equal(listRes.tabs.length, 2);
  assert.equal(listRes.tabs[0].url, 'https://www.youtube.com/watch');
  assert.equal(listRes.tabs[1].url, 'https://example.org/docs');

  const internalSwitch = await perform({ action: 'switchTab', params: { tabId: 11 } });
  assert.match(internalSwitch.error, /internal/);
  const switched = await perform({ action: 'switchTab', params: { tabId: 15 } });
  assert.equal(switched.verified, true);
  assert.equal(updatedTabs.length, 1);
  assert.equal(updatedTabs[0].id, 15);
  assert.equal(updatedTabs[0].opts.active, true);
  const byDomain = await perform({ action: 'switchTab', params: { query: 'example.org' } });
  assert.equal(byDomain.verified, true);
  assert.equal(updatedTabs[1].id, 15);
  assert.equal(updatedTabs[1].opts.active, true);
});
