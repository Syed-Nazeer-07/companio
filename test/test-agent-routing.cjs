'use strict';
// The planner paths for the prompts that failed the 25 December audit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const offline = require('../electron/automation/localActionPlanner.cjs');

const cache = {};
function load(name) {
  if (name === './desktopBridge') return { desktopBridge: { planOfflineSequence: async (o) => offline.planOfflineSequence({ query: o.query }) } };
  if (name === './dbService') return { dbService: {} };
  if (cache[name]) return cache[name];
  const exportsObject = (cache[name] = {});
  const source = fs.readFileSync(path.join(__dirname, '../src/services', name.slice(2) + '.ts'), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports: exportsObject, require: load, Date, Math, Number, Array, Error, AbortController, Promise, RegExp, Map, Set, Object, JSON, URL, URLSearchParams, encodeURIComponent, setTimeout, clearTimeout, console });
  return exportsObject;
}
const planner = load('./taskPlanner');
const engine = new planner.TaskPlanner();
engine.generateConversationalResponse = async () => 'Turning on Windows Dark Mode.';
const tools = async (query, config) => Array.from((await engine.planTask(query, config)).steps, (step) => step.tool);

test('settings, theme and multi-part prompts reach the right tools', async () => {
  assert.deepEqual(await tools('open bluetooth settings'), ['win.settings.category']);
  assert.deepEqual(await tools('open wifi settings'), ['win.settings.category']);
  assert.deepEqual(await tools('open windows settings'), ['win.settings.open']);
  assert.deepEqual(await tools('turn on windows dark mode'), ['win.theme.set']);
  assert.deepEqual(await tools('open calculator and notepad'), ['win.calculator.launch', 'win.notepad.launch']);
  assert.deepEqual(await tools('open calculator and notepad and set volume to 30'), ['win.calculator.launch', 'win.notepad.launch', 'win.volume.set']);
  assert.deepEqual(await tools('open notepad, search youtube for lofi music and set volume to 25'), ['win.notepad.launch', 'browser.open_url', 'win.volume.set']);
});

test('a harder task goes to the cloud agent only when cloud AI is set', async () => {
  const query = 'open lichess and then study the opening';
  const plan = await engine.planTask(query, { provider: 'openai' });
  assert.equal(plan.steps[0].tool, 'win.agent.cloud');
  assert.equal(plan.steps[0].params.request, query);
  await assert.rejects(engine.planTask(query), /Nothing was run|not fully supported/);
});

test('a reply cannot claim an action when nothing ran', async () => {
  assert.equal(planner.claimsAction('Turning on Windows Dark Mode.'), true);
  assert.equal(planner.claimsAction("Sure, I'm opening it now."), true);
  assert.equal(planner.claimsAction("I can't turn that on."), false);
  assert.equal(planner.claimsAction('RAM is short-term memory.'), false);
});

test('plain search commands run without a model', async () => {
  const plan = async (query) => (await engine.planTask(query)).steps[0];
  assert.equal((await plan('search gaming')).params.query, 'gaming');
  assert.equal((await plan('search jynzi')).tool, 'browser.search_google');
  assert.equal((await plan('google weather today')).params.query, 'weather today');
  assert.match((await plan('open yt and search carryminati')).params.url, /youtube\.com\/results\?search_query=carryminati/);
  assert.match((await plan('search lofi on youtube')).params.url, /youtube\.com/);
  const { searchOnOpenSite, parseWebCommand } = load('./webCommandParser');
  assert.match(searchOnOpenSite(parseWebCommand('search jynzi'), 'search jynzi', 'open yt').params.url, /youtube\.com/);
  assert.equal(searchOnOpenSite(parseWebCommand('search jynzi'), 'search jynzi', 'open notepad').tool, 'browser.search_google');
  assert.equal(parseWebCommand('search cats and then open notepad'), null);
  assert.equal(parseWebCommand('search my files for resume'), null);
  // "play" now opens the first video instead of stopping at the results.
  assert.equal(JSON.stringify((await plan('open youtube and play lofi')).params), JSON.stringify({ kind: 'video', target: 'lofi', position: 'any', browser: 'default' }));
  assert.deepEqual(await tools('open settings and turn on dark mode'), ['win.settings.open', 'win.theme.set']);
  assert.deepEqual(await tools('open notepad and search gaming'), ['win.notepad.launch', 'browser.search_google']);
});

test('apps, Settings pages and latest videos never reach a model', async () => {
  const first = async (query) => { const step = (await engine.planTask(query)).steps[0]; return [step?.tool, JSON.parse(JSON.stringify(step?.params ?? {}))]; };
  assert.deepEqual(await first('open antigravity'), ['win.apps.open_installed', { app: 'antigravity' }]);
  assert.deepEqual(await first('change wallpaper'), ['win.settings.category', { category: 'wallpaper' }]);
  assert.deepEqual(await first('open mouse settings'), ['win.settings.category', { category: 'mouse' }]);
  assert.deepEqual(await first('open mrbeast latest video'), ['browser.youtube.latest_known', { creator: 'MrBeast' }]);
  assert.equal((await first('open youtube'))[0].startsWith('browser.'), true);
  assert.equal((await first('open calculator'))[0], 'win.calculator.launch');
  assert.equal((await first('open amazon'))[0], 'browser.open_url');
});

test('several requests in one message each get their own step', async () => {
  const run = async (query) => (await tools(query)).join(' ');
  assert.equal(await run('open edge and chrome'), 'win.edge.launch win.chrome.launch');
  assert.equal(await run('open settings and notepad'), 'win.settings.open win.notepad.launch');
  assert.equal(await run('open notepad and netflix'), 'win.notepad.launch win.apps.open_installed');
  assert.equal(await run('increase brightness and volume'), 'win.brightness.change win.volume.change');
  assert.equal(await run('set brightness to 30 and volume to 40'), 'win.brightness.set win.volume.set');
  assert.equal(await run('mute and open youtube'), 'win.volume.mute browser.youtube.open');
  assert.equal(await run('open youtube and whatsapp'), 'browser.youtube.open win.apps.open_installed');
  assert.equal(await run('open chrome and search for cats and set volume to 20'), 'browser.search_google win.volume.set');
  assert.equal(await run('search for tom and jerry'), 'browser.search_google');
  assert.equal(await engine.planTask('open notepad and delete all my files').then((plan) => plan.steps.length, () => 0), 0);
  const { splitRequests } = load('./webCommandParser');
  assert.equal(splitRequests('take a note: open the window and close the door').length, 1);
});
