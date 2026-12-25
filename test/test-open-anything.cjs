'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { planOfflineSequence, linkWasNamed, validateProposal } = require('../electron/automation/localActionPlanner.cjs');
const { validateStructuredModelOutput } = require('../electron/automation/actionRegistry.cjs');
const { DesktopWorkflow } = require('../electron/automation/desktopWorkflow.cjs');
const { latestFeedVideo } = require('../electron/automation/youtubeFeedController.cjs');

const steps = query => planOfflineSequence({ query }).steps.map(step => [step.tool, step.params]);

test('any app, Settings page or latest video works without a model', () => {
  assert.deepEqual(steps('open antigravity'), [['win.apps.open_installed', { app: 'antigravity' }]]);
  assert.deepEqual(steps('change wallpaper'), [['win.settings.category', { category: 'wallpaper' }]]);
  assert.deepEqual(steps('open mouse settings'), [['win.settings.category', { category: 'mouse' }]]);
  assert.deepEqual(steps('open mrbeast latest video'), [['browser.youtube.latest_known', { creator: 'MrBeast' }]]);
  assert.equal(steps("play veritasium's newest video")[0][1].url, 'https://www.youtube.com/results?search_query=veritasium%20latest%20video');
  assert.deepEqual(steps('open antigravity and spotify').map(step => step[0]), ['win.apps.open_installed', 'win.spotify.launch']);
  assert.deepEqual(steps('open calculator and set volume to 30').map(step => step[0]), ['win.calculator.launch', 'win.volume.set']);
  for (const query of ['open something', 'open the file', 'open antigravity and delete my documents']) {
    assert.equal(planOfflineSequence({ query }).success, false, query);
  }
});

test('an address the model made up becomes a search', () => {
  const invented = 'https://www.youtube.com/watch?v=latestMrBea';
  assert.equal(linkWasNamed(invented, 'open mrbeast latest video'), false);
  assert.equal(linkWasNamed('https://www.amazon.com/', 'open amazon'), true);
  assert.equal(linkWasNamed('https://example.com/docs', 'open example.com/docs'), true);
  const [step] = validateProposal(JSON.stringify({ steps: [{ tool: 'browser.open_url', params: { url: invented } }] }));
  assert.equal(step.tool, 'browser.open_url');
  const managed = validateStructuredModelOutput({ request_type: 'action', reaction_id: 'happy', conversation_response: 'Opening.', clarification: null,
    actions: [{ tool: 'browser.open_url', params: { url: invented } }] }, 'open mrbeast clips');
  assert.equal(managed.actions[0].tool, 'browser.search_google');
});

test('Start menu names are matched the way people say them', async () => {
  const apps = [['Antigravity IDE', 'Google.AntigravityIDE'], ['Antigravity', 'electron.app.Antigravity'],
    ['Google Chrome', 'Chrome'], ['Tool Uninstall', 'x.uninstall'], ['Old App', '{6D809377}\\Vendor\\old app.exe']];
  const launched = [];
  const workflow = new DesktopWorkflow({ execute: async script => {
    if (script.includes('Get-StartApps')) return { stdout: JSON.stringify(apps.map(([Name, AppID]) => ({ Name, AppID }))) };
    launched.push(script);
    return { stdout: '' };
  } });
  for (const [said, opened] of [['antigravity', 'Antigravity.'], ['anti gravity', 'Antigravity.'], ['chrome', 'Google Chrome.'], ['old app', 'Old App.']]) {
    const result = await workflow.run('win.apps.open_installed', { app: said });
    assert.match(result.message, new RegExp('open ' + opened.replace('.', '\\.')), said);
  }
  assert.equal((await workflow.run('win.apps.open_installed', { app: 'photoshop' })).success, false);
});

test('the latest video is a full video, not a Short', () => {
  const channel = 'UCX6OQ3DkcsbYNE6H8uQQuVA';
  const entry = (id, date, kind) => `<entry><yt:videoId>${id}</yt:videoId><title>t</title><link rel="alternate" href="https://www.youtube.com/${kind}${id}"/><published>${date}</published></entry>`;
  const xml = `<yt:channelId>${channel}</yt:channelId>` + entry('shortclip01', '2026-12-20T00:00:00Z', 'shorts/') + entry('fullvideo01', '2026-12-01T00:00:00Z', 'watch?v=');
  assert.equal(latestFeedVideo(xml, channel, Date.parse('2026-12-25')).videoId, 'fullvideo01');
});
