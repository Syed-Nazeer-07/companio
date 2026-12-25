'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { DesktopSkills, validateSkill, windowScript } = require('../electron/automation/desktopSkills.cjs');
const { DesktopWorkflow } = require('../electron/automation/desktopWorkflow.cjs');
const { firstResult } = require('../electron/automation/youtubeSearch.cjs');
const { WorkspaceStore } = require('../electron/automation/workspaceStore.cjs');

const source = fs.readFileSync(path.join(__dirname, '../src/services/webCommandParser.ts'), 'utf8');
const parser = {};
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
  { exports: parser, encodeURIComponent });
const steps = text => (parser.parseSkillRequest(text) || []).map(step => Object.values(step.params).filter(value => value !== 'default' && value !== 'any').join('|'));
const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));

test('layout requests place each thing on the side asked for', () => {
  same(steps('Can you open VS Code and code with the Harry Python full course on your youtube in a split screen window so that VS Code is on my right side and that'.replace(/^Can you /, '')),
    ['app|VS Code|right', 'video|code with the Harry Python full course|left']);
  same(steps('open claude and chatgpt side by side'), ['app|claude|left', 'app|chatgpt|right']);
  same(steps('put chrome on the left and vs code on the right'), ['app|chrome|left', 'app|vs code|right']);
  same(steps('snap notepad to the left'), ['app|notepad|left']);
  same(steps('maximize vs code'), ['app|vs code|full']);
});

test('playing and first results open the video, typing keeps the words', () => {
  same(steps('search for code with Harry, Python full course on YouTube and open the first video?'), ['video|code with Harry, Python full course']);
  same(steps('open youtube and play tom and jerry'), ['video|tom and jerry']);
  same(steps('play a python playlist'), ['playlist|python']);
  same(steps('type hello world in notepad'), ['notepad|hello world']);
  same(steps('open notepad and type meeting at 5, bring snacks'), ['notepad|meeting at 5, bring snacks']);
  same(steps('search for laptops in chrome'), ['https://www.google.com/search?q=laptops|chrome']);
});

test('ordinary requests are left to the existing rules', () => {
  for (const text of ['search for tom and jerry', 'open edge and chrome', 'open mrbeast latest video', 'play the next song',
    'what is on the left of the number line', 'open chatgpt on chrome', 'set volume to 40', 'open youtube']) {
    assert.equal(parser.parseSkillRequest(text), null, text);
  }
  assert.equal(parser.parseWorkspaceLaunch('launch my study workspace'), 'study');
  assert.equal(parser.parseWorkspaceLaunch('open notepad'), null);
});

test('skills refuse terminals, unsafe addresses and unknown values', () => {
  assert.equal(validateSkill('win.type.text', { app: 'powershell', text: 'dir' }).success, false);
  assert.equal(validateSkill('win.type.text', { app: 'notepad', text: 'a\nb' }).params.text, 'a b');
  const place = { kind: 'url', target: 'file:///c:/x', position: 'left', browser: 'default' };
  assert.equal(validateSkill('win.layout.place', place).success, false);
  assert.equal(validateSkill('win.layout.place', { ...place, target: 'https://claude.ai', position: 'middle' }).success, false);
  assert.equal(validateSkill('win.layout.place', { ...place, target: 'https://claude.ai' }).success, true);
});

test('typed words and addresses reach PowerShell only as data', () => {
  const script = windowScript({ appId: "x'; Remove-Item C:\\ #", processes: ['notepad'], title: '', position: 'any', text: "'; Stop-Computer #" });
  assert.equal(script.includes('Remove-Item C:'), false);
  assert.equal(script.includes('Stop-Computer'), false);
  assert.ok(Buffer.from(script, 'utf16le').toString('base64').length < 30000, 'fits a Windows command line');
});

test('a placed app is verified, a missing window is reported, a terminal is never typed into', async () => {
  let reply = 'COMPANIO_DONE';
  const skills = new DesktopSkills({ execute: async () => ({ stdout: reply }), findApp: async name => ({ app: { Name: name, AppID: 'id' } }) });
  assert.equal((await skills.run('win.layout.place', { kind: 'app', target: 'Notepad', position: 'left', browser: 'default' })).message, 'Put Notepad on the left.');
  reply = 'COMPANIO_NO_WINDOW';
  assert.equal((await skills.run('win.layout.place', { kind: 'app', target: 'Notepad', position: 'left', browser: 'default' })).success, false);
  reply = 'COMPANIO_TERMINAL';
  assert.match((await skills.run('win.type.text', { app: 'Notepad', text: 'hi' })).error, /terminal/);
});

test('app names resolve to the installed app, or to its website', async () => {
  const workflow = new DesktopWorkflow({ execute: async () => ({ stdout: JSON.stringify([
    { Name: 'Visual Studio Code', AppID: 'code' }, { Name: 'Google Chrome', AppID: 'chrome' }]) }) });
  assert.equal((await workflow.findApp('vs code')).app.AppID, 'code');
  assert.equal((await workflow.findApp('chrome')).app.AppID, 'chrome');
  assert.equal((await workflow.findApp('claude')).website, 'https://claude.ai');
  assert.ok((await workflow.findApp('nothing here')).error);
});

test('the first real video or playlist is picked from a results page', () => {
  const page = data => '<script>var ytInitialData = ' + JSON.stringify(data) + ';</script>';
  assert.equal(firstResult(page({ contents: [{ adSlotRenderer: { videoRenderer: { videoId: 'advertising' } } },
    { videoRenderer: { videoId: 'abcdefghijk' } }, { videoRenderer: { videoId: 'zzzzzzzzzzz' } }] }), 'video'), 'https://www.youtube.com/watch?v=abcdefghijk');
  assert.equal(firstResult(page({ a: { lockupViewModel: { contentType: 'LOCKUP_CONTENT_TYPE_PLAYLIST', contentId: 'PL1234567890abcdef' } } }), 'playlist'),
    'https://www.youtube.com/playlist?list=PL1234567890abcdef');
  assert.equal(firstResult('<html>consent page</html>', 'video'), null);
});

test('workspaces are saved, renamed and turned into steps with placed windows last', () => {
  const store = new WorkspaceStore({ userData: fs.mkdtempSync(path.join(os.tmpdir(), 'companio-ws-')) });
  const items = [{ kind: 'app', target: 'Visual Studio Code', position: 'right' }, { kind: 'url', target: 'claude.ai', position: 'any' }];
  assert.equal(store.save({ name: 'Study workspace', items }).success, true);
  const [saved] = store.list();
  assert.equal(saved.name, 'Study');
  assert.equal(saved.steps[0].params.target, 'https://claude.ai');
  assert.equal(saved.steps[1].params.position, 'right');
  assert.equal(store.save({ name: 'study', items }).success, false, 'duplicate name');
  assert.equal(store.save({ name: 'Code', items }, 'Study').workspaces.length, 1);
  assert.equal(store.save({ name: 'Bad', items: [{ kind: 'url', target: 'file:///c:/', position: 'left' }] }).success, false);
  assert.equal(store.remove('code').workspaces.length, 0);
});

test('speech analysis is sized to the recording and never exceeds the full window', () => {
  const { audioContext } = require('../electron/automation/whisperSpeech.cjs');
  assert.equal(audioContext(44 + 32000 * 2), 512);
  assert.equal(audioContext(44 + 32000 * 12), 728);
  assert.equal(audioContext(44 + 32000 * 120), 1500);
});
