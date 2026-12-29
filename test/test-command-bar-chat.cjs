'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function transpile(relPath, jsx = false) {
  const fullPath = path.join(__dirname, '..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      ...(jsx ? { jsx: ts.JsxEmit.React } : {})
    }
  }).outputText;
  return { source, output, fullPath };
}

function loadQuickPreview() {
  const cache = new Map();
  const load = (relPath) => {
    if (cache.has(relPath)) return cache.get(relPath);
    const { output, fullPath } = transpile(relPath);
    const mod = { exports: {} };
    cache.set(relPath, mod.exports);
    const context = {
      exports: mod.exports,
      module: mod,
      require: (id) => {
        if (id === './arithmetic') return load('src/services/arithmetic.ts');
        throw new Error(`Unexpected require: ${id}`);
      },
      Date, Math, Number, Array, Object, String, RegExp, Set, Map, Error, JSON
    };
    vm.runInNewContext(output, context, { filename: fullPath });
    cache.set(relPath, mod.exports);
    return mod.exports;
  };
  return load('src/services/quickPreview.ts');
}

function loadMarkdown() {
  const { source, output, fullPath } = transpile('src/components/chat/MarkdownText.tsx', true);
  assert.doesNotMatch(source, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(source, /\b(?:eval|Function)\s*\(/);
  const mod = { exports: {} };
  const reactStub = {
    Fragment: Symbol('Fragment'),
    createElement: () => null,
    useState: (v) => [v, () => {}],
    useRef: (v) => ({ current: v }),
    useEffect: () => {}
  };
  const context = {
    exports: mod.exports,
    module: mod,
    require: (id) => {
      if (id === 'react') return { __esModule: true, default: reactStub, ...reactStub };
      if (id === 'lucide-react') return { Check: () => null, Copy: () => null };
      throw new Error(`Unexpected require: ${id}`);
    },
    URL, RegExp, String, Number, Array, Object, console
  };
  vm.runInNewContext(output, context, { filename: fullPath });
  return mod.exports;
}

function createDbHarness({ native = false, mutate = async () => ({ success: true }) } = {}) {
  const { output, fullPath } = transpile('src/services/dbService.ts');
  const data = new Map();
  const events = [];
  const storage = {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key)
  };
  const mod = { exports: {} };
  const context = {
    exports: mod.exports,
    module: mod,
    require: (id) => {
      if (id === './desktopBridge') {
        return {
          desktopBridge: {
            loadHistoryStore: async () => ({ success: true, exists: false, backup: null }),
            mutateHistoryStore: mutate
          },
          isNativeDesktop: () => native
        };
      }
      throw new Error(`Unexpected require: ${id}`);
    },
    localStorage: storage,
    window: {
      dispatchEvent: (event) => events.push(event.type)
    },
    Event: class Event {
      constructor(type) { this.type = type; }
    },
    console: { log() {}, warn() {}, error() {} },
    Date, JSON, Math, String, Number, Object, Array, Promise, Error
  };
  vm.runInNewContext(output, context, { filename: fullPath });
  return { service: mod.exports.dbService, data, events };
}

const plain = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const { evaluateQuickPreview, buildCommandSuggestions } = loadQuickPreview();
const { parseMarkdownBlocks, parseInlineTokens, isSafeHttpUrl } = loadMarkdown();

test('quickPreview source avoids eval and new Function', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/services/quickPreview.ts'), 'utf8');
  assert.doesNotMatch(source, /\b(?:eval|Function)\s*\(/);
});

test('evaluateQuickPreview computes math and percentages and rejects bare numbers', () => {
  assert.deepEqual(plain(evaluateQuickPreview('18% of 2400')), {
    kind: 'math',
    label: '18% of 2400',
    value: '432'
  });
  assert.equal(evaluateQuickPreview('(45 + 15) * 3')?.value, '180');
  assert.equal(evaluateQuickPreview('120 * 0.15')?.value, '18');
  assert.equal(evaluateQuickPreview('-4 / 2 + 6')?.value, '4');
  assert.equal(evaluateQuickPreview('100 + 18%')?.value, '118');
  assert.equal(evaluateQuickPreview('200 - 15%')?.value, '170');
  assert.equal(evaluateQuickPreview('18 percent of (200 + 400)')?.value, '108');
  assert.equal(evaluateQuickPreview('2,400 / 8')?.value, '300');

  for (const rejected of [
    '', '   ', '42', '-42', '+42', '3.14', '(42)', '1/0',
    '2+2;process.exit()', 'open downloads', 'set volume to 50%'
  ]) {
    assert.equal(evaluateQuickPreview(rejected), null, `expected null for "${rejected}"`);
  }
});

test('evaluateQuickPreview converts supported units and rejects invalid inputs', () => {
  assert.deepEqual(plain(evaluateQuickPreview('15 km to miles')), {
    kind: 'unit',
    label: '15 km → mi',
    value: '9.32 mi'
  });
  assert.deepEqual(plain(evaluateQuickPreview('72 f in c')), {
    kind: 'unit',
    label: '72 °F → °C',
    value: '22.22 °C'
  });
  assert.deepEqual(plain(evaluateQuickPreview('5120 mb to gb')), {
    kind: 'unit',
    label: '5120 MB → GB',
    value: '5 GB'
  });
  assert.equal(evaluateQuickPreview('0 celsius to fahrenheit')?.value, '32 °F');
  assert.equal(evaluateQuickPreview('-40 c to f')?.value, '-40 °F');
  assert.equal(evaluateQuickPreview('100 meters to feet')?.value, '328.08 ft');
  assert.equal(evaluateQuickPreview('10 inches to cm')?.value, '25.4 cm');
  assert.equal(evaluateQuickPreview('10 kg to pounds')?.value, '22.05 lb');
  assert.equal(evaluateQuickPreview('100 grams to ounces')?.value, '3.53 oz');
  assert.equal(evaluateQuickPreview('2 gallons to liters')?.value, '7.57 L');
  assert.equal(evaluateQuickPreview('2 tb to gb')?.value, '2048 GB');

  assert.equal(evaluateQuickPreview('-5 km to miles'), null);
  assert.equal(evaluateQuickPreview('-10 mb to gb'), null);
  assert.equal(evaluateQuickPreview('10 km to kg'), null);
  assert.equal(evaluateQuickPreview('10 km to km'), null);
});

test('evaluateQuickPreview converts timezones with day rollover', () => {
  const estToIst = evaluateQuickPreview('3pm EST in IST');
  assert.equal(estToIst?.kind, 'timezone');
  assert.equal(estToIst?.value, '1:30 AM IST (+1 day)');

  const utcToPst = evaluateQuickPreview('14:30 UTC to PST');
  assert.equal(utcToPst?.kind, 'timezone');
  assert.equal(utcToPst?.value, '6:30 AM PST');

  const prevDay = evaluateQuickPreview('02:00 UTC to PST');
  assert.equal(prevDay?.value, '6:00 PM PST (-1 day)');

  const nowUtc = evaluateQuickPreview('now in UTC');
  assert.equal(nowUtc?.kind, 'timezone');
  assert.match(nowUtc?.value || '', /^\d{1,2}:\d{2} (AM|PM) UTC( \([+-]1 day\))?$/);

  assert.equal(evaluateQuickPreview('25:00 UTC to IST'), null);
  assert.equal(evaluateQuickPreview('13pm EST to IST'), null);
  assert.equal(evaluateQuickPreview('3pm XYZ to UTC'), null);
});

test('buildCommandSuggestions supports slash, workspace, routine, app and caps at 6', () => {
  const items = {
    workspaces: ['Study', 'Deep Work', 'Gaming', 'study'],
    routines: ['Morning Start', 'Evening Wind Down'],
    apps: ['Visual Studio Code', 'Spotify', 'Slack', 'Discord', 'Notion', 'Chrome']
  };

  assert.deepEqual(plain(buildCommandSuggestions('   ', items)), []);

  const slashAll = buildCommandSuggestions('/', items);
  assert.equal(slashAll.length, 6);
  assert.equal(slashAll[0].label, '/workspace');
  assert.ok(slashAll.every(entry => entry.kind === 'slash'));

  assert.ok(buildCommandSuggestions('/dark', items).some(e => e.label === '/dark'));
  assert.ok(buildCommandSuggestions('/snip', items).some(e => e.label === '/snip'));
  assert.ok(buildCommandSuggestions('/clip', items).some(e => e.label === '/clip'));
  assert.ok(buildCommandSuggestions('/light', items).some(e => e.label === '/light'));
  assert.ok(buildCommandSuggestions('/mute', items).some(e => e.label === '/mute'));
  assert.ok(buildCommandSuggestions('/focus', items).some(e => e.label === '/focus'));
  assert.ok(buildCommandSuggestions('/remind', items).some(e => e.label === '/remind'));

  const ws = buildCommandSuggestions('Study', items);
  assert.equal(ws[0].kind, 'workspace');
  assert.equal(ws[0].command, 'launch my Study workspace');

  const wsSlash = buildCommandSuggestions('/workspace deep', items);
  assert.equal(wsSlash[0].command, 'launch my Deep Work workspace');

  const rt = buildCommandSuggestions('Morning', items);
  assert.equal(rt[0].kind, 'routine');
  assert.equal(rt[0].command, 'run Morning Start routine');

  const app = buildCommandSuggestions('vsc', items);
  assert.equal(app[0].kind, 'app');
  assert.equal(app[0].command, 'open Visual Studio Code');

  const capped = buildCommandSuggestions('s', items);
  assert.equal(capped.length, 6);
});

test('parseMarkdownBlocks parses headings, lists, code blocks and paragraphs', () => {
  const sample = [
    '# Heading 1',
    '## Heading 2',
    '### Heading 3',
    '',
    'First line',
    'Second line',
    '',
    '- alpha',
    '* beta',
    '',
    '1. one',
    '2. two',
    '',
    '```js',
    'const x = 1;',
    'console.log(x);',
    '```'
  ].join('\n');

  assert.deepEqual(plain(parseMarkdownBlocks(sample)), [
    { type: 'heading', level: 1, text: 'Heading 1' },
    { type: 'heading', level: 2, text: 'Heading 2' },
    { type: 'heading', level: 3, text: 'Heading 3' },
    { type: 'paragraph', text: 'First line\nSecond line' },
    { type: 'list', ordered: false, items: ['alpha', 'beta'] },
    { type: 'list', ordered: true, items: ['one', 'two'] },
    { type: 'code', language: 'js', code: 'const x = 1;\nconsole.log(x);' }
  ]);
});

test('parseInlineTokens validates links safely and handles inline formatting', () => {
  assert.equal(isSafeHttpUrl('https://example.com/path'), 'https://example.com/path');
  assert.equal(isSafeHttpUrl('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(isSafeHttpUrl('vbscript:msgbox(1)'), null);
  assert.equal(isSafeHttpUrl('file:///C:/Windows'), null);

  assert.deepEqual(
    plain(parseInlineTokens('Use `npm test` for **fast** and *safe* [docs](https://example.com) and [bad](javascript:alert(1))')),
    [
      { type: 'text', value: 'Use ' },
      { type: 'code', value: 'npm test' },
      { type: 'text', value: ' for ' },
      { type: 'bold', value: 'fast' },
      { type: 'text', value: ' and ' },
      { type: 'italic', value: 'safe' },
      { type: 'text', value: ' ' },
      { type: 'link', label: 'docs', href: 'https://example.com' },
      { type: 'text', value: ' and ' },
      { type: 'text', value: 'bad' }
    ]
  );

  // Bare math multiplication must not be treated as italic.
  assert.deepEqual(plain(parseInlineTokens('2 * 3 * 4')), [
    { type: 'text', value: '2 * 3 * 4' }
  ]);
});

test('dbService manages thread rename, pin, delete and native sync', async () => {
  const nativeCalls = [];
  const h = createDbHarness({
    native: true,
    mutate: async (op) => {
      nativeCalls.push(op);
      return { success: true };
    }
  });

  // Corrupted meta JSON falls back cleanly.
  h.data.set('companio_thread_meta', '{bad json');
  assert.deepEqual(plain(h.service.getThreadMeta()), {});

  const messages = [
    { id: '1', sender: 'user', content: 'First default', timestamp: 100 },
    { id: '2', sender: 'companio', content: 'Reply default', timestamp: 101 },
    { id: '3', sender: 'user', content: 'Work chat', timestamp: 200, threadId: 't1' },
    { id: '4', sender: 'companio', content: 'Work reply', timestamp: 201, threadId: 't1' }
  ];
  h.data.set('companio_chat_history', JSON.stringify(messages));
  h.service.selectThread('t1');

  h.service.renameThread('t1', '  Sprint Planning  ');
  assert.equal(h.service.getThreadMeta().t1.title, 'Sprint Planning');

  assert.equal(h.service.togglePinThread('t1'), true);
  assert.equal(h.service.getThreadMeta().t1.pinned, true);
  assert.equal(h.service.togglePinThread('t1'), false);
  assert.equal(h.service.getThreadMeta().t1.pinned, false);
  assert.equal(h.service.getThreadMeta().t1.title, 'Sprint Planning');

  // Clearing rename removes title while keeping no dangling entry when unpinned.
  h.service.renameThread('t1', '   ');
  assert.equal(h.service.getThreadMeta().t1, undefined);

  h.service.renameThread('t1', 'Keep then delete');
  const eventCountBeforeDelete = h.events.length;
  h.service.deleteThread('t1');
  await h.service.flushNativeWrites();

  assert.deepEqual(plain(h.service.getMessages().map(m => m.id)), ['1', '2']);
  assert.equal(h.service.getThreadMeta().t1, undefined);
  assert.equal(h.service.currentThreadId(), '');
  assert.ok(h.events.length > eventCountBeforeDelete);
  assert.equal(nativeCalls.length, 1);
  assert.equal(nativeCalls[0].kind, 'replace');
  assert.deepEqual(plain(nativeCalls[0].backup.conversations.map(m => m.id)), ['1', '2']);
});
