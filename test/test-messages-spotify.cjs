'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { createDraft, draftLink } = require('../electron/automation/messageDraft.cjs');
const { playOnSpotify, playScript } = require('../electron/automation/spotifyPlayer.cjs');
const { validateToolRequest } = require('../electron/automation/requestValidation.cjs');

function load(file) {
  const exportsObject = {};
  const source = fs.readFileSync(path.join(__dirname, '../src/services', file), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: 1, target: 99 } }).outputText, { exports: exportsObject });
  return exportsObject;
}

test('message requests become drafts and keep the user’s words', () => {
  const { parseMessageAsk } = load('messageAsk.ts');
  const ask = text => { const found = parseMessageAsk(text); return found && [found.channel, found.to, found.subject, found.body, found.topic].join('|'); };
  assert.equal(ask('message Mom on WhatsApp saying I’ll be late and delete nothing'), 'whatsapp|Mom||I’ll be late and delete nothing|');
  assert.equal(ask('email priya@example.com about the meeting saying I will join late'), 'email|priya@example.com|the meeting|I will join late|');
  assert.equal(ask('draft an email to my manager asking for Friday off'), 'email|manager|||asking for Friday off');
  assert.equal(ask('write a gmail to sam@example.com that says thanks'), 'gmail|sam@example.com||thanks|');
  for (const other of ['send an email to my manager', 'open whatsapp', 'open gmail', 'email the report', 'message me when done']) assert.equal(ask(other), null, other);
});

test('a draft link only opens a compose screen', async () => {
  assert.equal(draftLink({ channel: 'whatsapp', to: '+91 90000 00000', body: 'hi & bye' }), 'whatsapp://send?phone=919000000000&text=hi%20%26%20bye');
  assert.equal(draftLink({ channel: 'whatsapp', to: 'Mom', body: 'hi' }, () => false), 'https://wa.me/?text=hi');
  assert.equal(draftLink({ channel: 'email', to: 'a@example.com', subject: 'x&bcc=b@example.com', body: 'one\ntwo' }),
    'mailto:a@example.com?subject=x%26bcc%3Db%40example.com&body=one%0D%0Atwo');
  const opened = [];
  const result = await createDraft({ channel: 'email', to: 'manager', body: 'hello' }, { open: async url => opened.push(url), hasApp: () => true });
  assert.match(result.message, /Add manager’s address.*Nothing was sent/);
  assert.equal(result.handoffOnly, true);
  assert.equal(opened.length, 1);
  assert.equal((await createDraft({ channel: 'email', body: 'x'.repeat(1200).replace(/x/g, '€') }, { open: async () => {}, hasApp: () => true })).success, false);
  assert.equal(validateToolRequest({ toolName: 'win.message.draft', params: { channel: 'email', body: 'one\ntwo' } }).params.body, 'one\ntwo');
  assert.equal(validateToolRequest({ toolName: 'win.message.draft', params: { channel: 'sms' } }).success, false);
});

test('a named song searches Spotify, and only a playing title counts as played', async () => {
  const { matchCommandRule } = load('commandRules.ts');
  const step = text => { const [first] = matchCommandRule(text)?.steps || []; return first && `${first.tool} ${first.params.query || ''}`; };
  assert.equal(step('play Bohemian Rhapsody by Queen on Spotify'), 'win.spotify.play_track Bohemian Rhapsody by Queen');
  assert.equal(step('open spotify and play Believer'), 'win.spotify.play_track Believer');
  assert.notEqual(step('play music on spotify'), 'win.spotify.play_track music');
  assert.match(playScript("Don't Stop'; calc"), /@\('don','t','stop','calc'\)/);
  const run = result => async () => ({ stdout: JSON.stringify(result) });
  const playing = await playOnSpotify('believer', run({ found: true, button: 'Play Believer by Imagine Dragons', title: 'Believer • Imagine Dragons' }));
  assert.equal(playing.message, 'Playing Believer by Imagine Dragons on Spotify 🎵');
  const silent = await playOnSpotify('believer', run({ found: true, button: 'Play Believer', title: 'Search for believer | Spotify' }));
  assert.match(silent.message, /If nothing starts/);
  assert.match((await playOnSpotify('believer', run({ found: false }))).message, /Press Play/);
});
