'use strict';
// Reminders, routines, saved screens and radio switches. Nothing on the PC is changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { ScheduleStore } = require('../electron/automation/scheduleStore.cjs');
const { itemsFromWindows, positionOf } = require('../electron/automation/desktopSkills.cjs');
const { validateToolRequest } = require('../electron/automation/requestValidation.cjs');
const offline = require('../electron/automation/localActionPlanner.cjs');

const saved = [];
const cache = {};
const bridge = { desktopBridge: {
  planOfflineSequence: async o => offline.planOfflineSequence({ query: o.query }),
  listWorkspaces: async () => [{ name: 'Study', steps: [{ tool: 'win.layout.place', params: { kind: 'app', target: 'Visual Studio Code', position: 'right', browser: 'default' }, description: 'Open VS Code' }] }],
  listSchedule: async () => ({ reminders: [], routines: saved })
} };
function load(name) {
  if (name === './desktopBridge') return bridge;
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
const { parseDaily } = load('./dailyParser');

// Tuesday 29 December 2026, 2 pm.
const NOW = new Date(2026, 11, 29, 14, 0);
const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();

test('reminder times are read from everyday wording', () => {
  const cases = [
    ['remind me at 6 pm to call mom', 'call mom', at(29, 18), ''],
    ['remind me to call mom at 6:30pm', 'call mom', at(29, 18, 30), ''],
    ['remind me at 7 to take medicine', 'take medicine', at(29, 19), ''],
    ['remind me in ten minutes to stretch', 'stretch', at(29, 14, 10), ''],
    ['remind me tomorrow at 9 to submit the form', 'submit the form', at(30, 9), ''],
    ['every weekday at 7 remind me to exercise', 'exercise', at(30, 7), 'weekdays'],
    ['remind me every day at 10 pm to sleep', 'sleep', at(29, 22), 'daily'],
    ['set a reminder for 5pm to water the plants', 'water the plants', at(29, 17), ''],
    ['remind me on friday at 11 to pay rent', 'pay rent', new Date(2027, 0, 1, 11).getTime(), '']
  ];
  for (const [said, text, when, repeat] of cases) {
    const params = parseDaily(said, NOW)?.steps?.[0].params;
    assert.deepEqual(params && [params.text, params.at, params.repeat], [text, when, repeat], said);
  }
  assert.match(parseDaily('remind me to call mom', NOW).ask, /When/);
  assert.match(parseDaily('remind me at 6 pm', NOW).ask, /What/);
  assert.equal(parseDaily('open notepad', NOW), null);
  assert.equal(parseDaily('can you remind me what a stack is', NOW), null);
  assert.equal(parseDaily('remind me to study after half an hour', NOW).steps[0].params.at, at(29, 14, 30));
});

test('saved reminders ring once, repeats move on, and survive a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-schedule-'));
  let clock = at(29, 14);
  const open = () => new ScheduleStore({ userData: dir, now: () => clock });
  assert.equal(open().addReminder({ text: 'call mom', at: at(29, 18), repeat: '' }).success, true);
  open().addReminder({ text: 'exercise', at: at(30, 7), repeat: 'weekdays' });
  assert.equal(open().takeDue().reminders.length, 0);
  clock = at(29, 18);
  assert.deepEqual(open().takeDue().reminders.map(item => [item.text, item.late]), [['call mom', false]]);
  // Asleep past Friday's alarm: told late, then Monday 4 January.
  clock = new Date(2027, 0, 1, 12).getTime();
  assert.equal(open().takeDue().reminders[0].late, true);
  assert.equal(open().list().reminders[0].at, new Date(2027, 0, 4, 7).getTime());
  assert.equal(open().cancelReminder('exercise').success, true);
  assert.equal(open().list().reminders.length, 0);

  const routine = open().saveRoutine({ name: 'start my day', commands: ['set volume to 30'], time: '09:00', repeat: 'daily' }).routine;
  assert.equal(routine.nextAt, new Date(2027, 0, 2, 9).getTime());
  clock = routine.nextAt;
  assert.deepEqual(open().takeDue().routines, [{ name: 'start my day', late: false }]);
  assert.equal(open().removeRoutine('Start My Day').success, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a routine is saved from a sentence and runs by name', async () => {
  const made = await planner.planTask('create a start my day routine every weekday at 9 am: open study workspace, set volume to 30 and start a 25 minute pomodoro');
  assert.equal(made.steps[0]?.tool, 'utility.routine.save', made.finalMessage);
  const { name, commands, time, repeat } = made.steps[0].params;
  assert.deepEqual([name, Array.from(commands), time, repeat], ['start my day', ['open study workspace', 'set volume to 30', 'start a 25 minute pomodoro'], '09:00', 'weekdays']);
  saved.push({ name, commands, time, repeat });
  for (const said of ['start my day', 'run my start my day routine']) {
    const plan = await planner.planTask(said);
    assert.deepEqual(Array.from(plan.steps, step => step.tool), ['win.layout.place', 'win.volume.set', 'utility.pomodoro.start'], said);
  }
  const unknown = await planner.planTask('create a test routine: defragment the moon');
  assert.equal(unknown.steps.length, 0);
});

test('wi-fi and bluetooth switches, and saving the screen', async () => {
  for (const [said, expected] of [
    ['turn off wifi', 'win.radio.set wifi off'], ['turn bluetooth on', 'win.radio.set bluetooth on'],
    ['disable the wi-fi', 'win.radio.set wifi off'], ['save this as study workspace', 'utility.workspace.capture study false'],
    ['update my study workspace with this screen', 'utility.workspace.capture study true'], ['what are my reminders', 'utility.reminder.list'],
    ['cancel the call mom reminder', 'utility.reminder.cancel call mom']
  ]) {
    const plan = await planner.planTask(said);
    assert.equal(plan.steps.map(step => [step.tool, ...Object.values(step.params || {})].join(' ')).join('; '), expected, said);
  }
  assert.equal(validateToolRequest({ toolName: 'win.radio.set', params: { radio: 'wifi', state: 'off' } }).success, true);
  assert.equal(validateToolRequest({ toolName: 'win.radio.set', params: { radio: 'wifi', state: 'off; calc' } }).success, false);

  assert.equal(positionOf([0, 0, 960, 1040, 1920, 1040]), 'left');
  assert.equal(positionOf([960, 0, 960, 1040, 1920, 1040]), 'right');
  const { items, skipped } = itemsFromWindows('chrome\tGoogle Chrome\t0,0,960,1040,1920,1040\nCode\tVisual Studio Code\t960,0,960,1040,1920,1040\nchrome\tGoogle Chrome\t0,0,1920,1040,1920,1040\nmystery\tMystery Tool\t0,0,100,100,1920,1040\n',
    ['Google Chrome', 'Visual Studio Code']);
  assert.deepEqual(items, [{ kind: 'app', target: 'Google Chrome', position: 'left' }, { kind: 'app', target: 'Visual Studio Code', position: 'right' }]);
  assert.deepEqual(skipped, ['Mystery Tool']);
});

test('routines can be edited, paused, triggered by events, and reminders snoozed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-schedule-v2-'));
  let clock = at(29, 14);
  const store = new ScheduleStore({ userData: dir, now: () => clock });
  try {
    const savedRoutine = store.saveRoutine({ name: 'Morning', commands: ['set volume to 30'], time: '15:00', repeat: 'daily' });
    assert.equal(savedRoutine.success, true);
    assert.equal(store.toggleRoutine('Morning', false).routine.enabled, false);
    clock = at(29, 15);
    assert.equal(store.takeDue().routines.length, 0, 'paused routine must not fire');
    const resumed = store.toggleRoutine('Morning', true);
    assert.equal(resumed.routine.enabled, true);
    assert.equal(resumed.routine.nextAt, at(30, 15));

    const renamed = store.saveRoutine({ name: 'Plugged In', commands: ['set volume to 60'], trigger: 'ac' }, 'Morning');
    assert.equal(renamed.success, true);
    assert.equal(store.list().routines.length, 1);
    assert.deepEqual(store.triggeredRoutines('ac'), ['Plugged In']);
    assert.deepEqual(store.triggeredRoutines('battery'), []);
    store.toggleRoutine('Plugged In', false);
    assert.deepEqual(store.triggeredRoutines('ac'), []);

    const added = store.addReminder({ text: 'drink water', at: at(29, 16), repeat: '' });
    assert.equal(added.success, true);
    const snoozed = store.snoozeReminder(added.reminder.id, 15);
    assert.equal(snoozed.success, true);
    assert.equal(snoozed.reminder.at, clock + 15 * 60000);
    const resnoozed = store.snoozeReminder('missing-id', 30, 'missed call');
    assert.equal(resnoozed.success, true);
    assert.equal(resnoozed.reminder.text, 'missed call');
    assert.equal(resnoozed.reminder.at, clock + 30 * 60000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('positionOf detects quarter and third window layouts accurately', () => {
  assert.equal(positionOf([0, 0, 960, 520, 1920, 1040]), 'top-left');
  assert.equal(positionOf([960, 520, 960, 520, 1920, 1040]), 'bottom-right');
  assert.equal(positionOf([0, 0, 640, 1040, 1920, 1040]), 'left-third');
  assert.equal(positionOf([640, 0, 640, 1040, 1920, 1040]), 'center-third');
  assert.equal(positionOf([640, 0, 1280, 1040, 1920, 1040]), 'right-two-thirds');
});
