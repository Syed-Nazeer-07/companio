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
