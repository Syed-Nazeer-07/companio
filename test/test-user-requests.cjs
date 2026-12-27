'use strict';
// The everyday requests Companio is meant to handle, taken from real use.
// This checks what would run; nothing is opened or changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const offline = require('../electron/automation/localActionPlanner.cjs');

const study = [{ tool: 'win.layout.place', params: { kind: 'app', target: 'Visual Studio Code', position: 'right', browser: 'default' }, description: 'Open VS Code on the right' }];
const cache = {};
const bridgeModule = { desktopBridge: { planOfflineSequence: async o => offline.planOfflineSequence({ query: o.query }), listWorkspaces: async () => [{ name: 'Study', steps: study }] } };
function load(name) {
  if (name === './desktopBridge') return bridgeModule;
  if (name === './dbService') return { dbService: {} };
  if (cache[name]) return cache[name];
  const exportsObject = (cache[name] = {});
  const source = fs.readFileSync(path.join(__dirname, '../src/services', name.slice(2) + '.ts'), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports: exportsObject, require: load, Date, Math, Number, Array, Error, AbortController, Promise, RegExp, Map, Set, Object, JSON, URL, URLSearchParams, encodeURIComponent, setTimeout, clearTimeout, console });
  return exportsObject;
}
const planner = new (load('./taskPlanner').TaskPlanner)();
planner.generateConversationalResponse = async () => '(chat)';
const show = step => [step.tool, ...Object.values(step.params || {}).filter(v => typeof v !== 'object' && v !== '' && v !== 'default' && v !== 'any')].join(' ');

const REQUESTS = [
  ['open camera and calculator and settings', 'win.camera.launch; win.calculator.launch; win.settings.open'],
  ['open notepad', 'win.notepad.launch'],
  ['open vs code', 'win.vscode.launch'],
  ['open chrome', 'win.chrome.launch'],
  ['open edge and chrome', 'win.edge.launch; win.chrome.launch'],
  ['open netflix', 'win.apps.open_installed netflix'],
  ['open whatsapp app', 'win.apps.open_installed whatsapp'],
  ['open chatgpt on chrome and claude on edge', 'browser.open_url https://chatgpt.com chrome; browser.open_url https://claude.ai edge'],
  ['set brightness to 30 and volume to 40', 'win.brightness.set 30; win.volume.set 40'],
  ['turn on dark mode', 'win.theme.set dark'],
  ['change wallpaper', 'win.settings.category wallpaper'],
  ['open bluetooth settings', 'win.settings.category bluetooth'],
  ['what is 25 times 48', /= 1200/],
  ['what is 18% of 2400?', /432/],
  ['what time is it', /^It’s \d{1,2}:\d\d/],
  ['search for tom and jerry', 'browser.search_google tom and jerry'],
  ['search for laptops in chrome', 'browser.open_url https://www.google.com/search?q=laptops chrome'],
  ['search amazon for headphones', 'browser.open_url https://www.amazon.com/s?k=headphones'],
  ['open youtube and search for carry minati', 'browser.open_url https://www.youtube.com/results?search_query=carry%20minati'],
  ['open youtube on chrome and search for lofi', 'browser.open_url https://www.youtube.com/results?search_query=lofi chrome'],
  ['open mrbeast latest video', 'browser.youtube.latest_known MrBeast'],
  ['play lofi music on youtube', 'win.layout.place video lofi music'],
  ['put on some lofi music', 'win.layout.place video lofi music'],
  ['open a python playlist on youtube', 'win.layout.place playlist python'],
  ['can you search for code with harry python full course on youtube and open the first video?', 'win.layout.place video code with harry python full course'],
  ['open vs code on the right and code with harry python course on youtube on the left', 'win.layout.place app vs code right; win.layout.place video code with harry python course left'],
  ['open claude and chatgpt side by side', 'win.layout.place app claude left; win.layout.place app chatgpt right'],
  ['open vs code and split screen it with chrome', 'win.layout.place app vs code left; win.layout.place app chrome right'],
  ['create a study workspace with vs code on the right, a python course on the left, and claude and chatgpt', 'utility.workspace.save study'],
  ['launch my study workspace', 'win.layout.place app Visual Studio Code right'],
  ['type hello world in notepad', 'win.type.text notepad hello world'],
  ['open notepad and type hello', 'win.type.text notepad hello'],
  ['take a screenshot', 'win.screenshot'],
  ['mute the volume', 'win.volume.mute true'],
  ['set a timer for 5 minutes', 'utility.timer.create 5 Reminder'],
  ['remind me in ten minutes to stretch', 'utility.timer.create 10 Stretch'],
  ['close the calculator', 'win.calculator.close'],
  ['open file explorer and downloads', 'win.explorer.open; win.explorer.open downloads'],
  ['open the camera and take a photo', 'win.camera.launch'],
  ['can you open youtube and play some music', 'win.layout.place video some music'],
  ['open vs code and cpde with harry yt course split screen', 'win.layout.place app vs code left; win.layout.place video code with harry course right'],
  ['open new claude chat', 'browser.open_url https://claude.ai/new'],
  ['open agy in terminal', 'win.terminal.launch agy'],
  ['make my screen a bit brihgter', 'win.brightness.change 15']
];

test('every example request plans the expected actions', async () => {
  const misses = [];
  for (const [request, expected] of REQUESTS) {
    const plan = await planner.planTask(request);
    const actual = plan.steps.map(show).join('; ') || String(plan.finalMessage);
    if (expected instanceof RegExp ? !expected.test(actual) : actual !== expected) misses.push(request + ' => ' + actual);
  }
  assert.equal(misses.join('\n'), '');
});

test('a spoken workspace keeps each thing and its side', () => {
  const draft = load('./webCommandParser').parseWorkspaceCreate('create a workspace consisting of VS Code on the right side, a CS50 course on the left side, and Claude open and ChatGPT open');
  assert.equal(draft.name, '');
  assert.equal(JSON.stringify(draft.items.map(item => [item.kind, item.target, item.position])),
    JSON.stringify([['app', 'VS Code', 'right'], ['video', 'CS50 course', 'left'], ['app', 'Claude', 'any'], ['app', 'ChatGPT', 'any']]));
});

test('loose wording is rewritten by the local model and planned by the same rules', async () => {
  const bridge = load('./desktopBridge').desktopBridge;
  let reply = '';
  bridge.getManagedAiStatus = async () => ({ ready: true });
  bridge.chatManagedAi = async () => ({ success: true, reply });
  try {
    reply = 'play relaxing music on youtube';
    const plan = await planner.planTask('can u put sum relaxing musik', { provider: 'auto' });
    assert.equal(plan.steps.map(show).join('; '), 'win.layout.place video relaxing music');
    assert.equal(plan.understood, 'play relaxing music on youtube');
    reply = 'CHAT';
    assert.equal((await planner.planTask('that video was nice', { provider: 'auto' })).steps.length, 0);
    // A reply the rules can't read runs nothing.
    reply = 'format the whole drive';
    assert.equal((await planner.planTask('pls tidy my pc somehow', { provider: 'auto' })).steps.length, 0);
  } finally {
    delete bridge.getManagedAiStatus;
    delete bridge.chatManagedAi;
  }
});

test('retrying a longer task runs only what has not succeeded', () => {
  const { remainingSteps } = load('./failureRecovery');
  const step = (tool, status) => ({ tool, status, error: status === 'failed' ? 'Could not find that process.' : undefined });
  const plan = steps => ({ status: 'failed', steps });
  assert.equal(remainingSteps(plan([step('win.edge.launch', 'success'), step('win.chrome.launch', 'failed'), step('win.paint.launch', 'cancelled')]))
    .map(item => item.tool).join(), 'win.chrome.launch,win.paint.launch');
  assert.equal(remainingSteps(plan([step('win.chrome.launch', 'failed'), step('win.type.text', 'cancelled')])).length, 0);
});
