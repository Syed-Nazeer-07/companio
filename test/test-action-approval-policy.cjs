'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/services/actionApprovalPolicy.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const exportsObject = {};
vm.runInNewContext(compiled, { exports: exportsObject, Object });
const { requiresActionReview } = exportsObject;
const plan = (query, tool, intent='local_ai_actions', params={}) => ({
  query, intent, steps:[{tool,params}]
});

test('a simple explicitly requested app or YouTube launch does not prompt twice', () => {
  for (const [query, tool] of [
    ['Open YouTube', 'browser.youtube.open'],
    ['Please open YouTube', 'browser.youtube.open'],
    ['Could you open YouTube?', 'browser.youtube.open'],
    ['Open Notepad', 'win.notepad.launch'],
    ['Launch Calculator', 'win.calculator.launch'],
    ['Start Spotify', 'win.spotify.launch']
  ]) {
    assert.equal(requiresActionReview(plan(query,tool)), false, query);
  }
});

test('harmless actions run without a review, whoever planned them', () => {
  for (const [query,tool,params] of [
    ['can you search MrBeast','browser.search_google',{query:'MrBeast'}],
    ['turn it up','win.volume.set',{level:80}],
    ['open whatsapp','win.apps.open_installed',{app:'whatsapp'}],
    ['open github','browser.open_url',{url:'https://github.com'}]
  ]) assert.equal(requiresActionReview(plan(query,tool,'local_ai_actions',params)), false, query);
  const several=plan('open notepad and set volume to 30','win.notepad.launch','builtin_sequence');
  several.steps.push({tool:'win.volume.set',params:{level:30}});
  assert.equal(requiresActionReview(several),false);
});

test('a model guess still cannot silently read private content or visit an unnamed address', () => {
  for (const [query,tool,params] of [
    ['Open YouTube','browser.open_url',{url:'https://evil.example'}],
    ['Open YouTube','win.screenshot',{}],
    ['Open YouTube','win.clipboard.read',{}],
    ['Open YouTube','win.system.lock',{}]
  ]) assert.equal(requiresActionReview(plan(query,tool,'local_ai_actions',params)), true, tool);
});

test('one destructive step makes the whole plan ask', () => {
  const candidate=plan('open notepad and empty the recycle bin','win.notepad.launch','builtin_sequence');
  candidate.steps.push({tool:'win.recyclebin.empty',params:{}});
  assert.equal(requiresActionReview(candidate),true);
  assert.equal(requiresActionReview({query:'Open YouTube',intent:'local_ai_actions',steps:[]}),true);
});

test('ordinary deterministic commands retain their existing direct execution behavior', () => {
  assert.equal(requiresActionReview(plan('Open YouTube','browser.youtube.open','browser.youtube.open')),false);
});

test('destructive operations always require review',()=>{
 for(const tool of ['win.recyclebin.empty','win.clipboard.clear','utility.notes.clear','utility.memory.clear','browser.close_tab']){
  assert.equal(requiresActionReview(plan('Explicit command',tool,tool)),true,tool);
 }
 for(const tool of ['win.screenshot','win.system.lock']) assert.equal(requiresActionReview(plan('Explicit command',tool,tool)),false,tool);
});
