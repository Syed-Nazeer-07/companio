'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DesktopWorkflow, validateDesktopWorkflow } = require('../electron/automation/desktopWorkflow.cjs');
const { planOfflineSequence, validateProposal } = require('../electron/automation/localActionPlanner.cjs');
const { validateToolRequest } = require('../electron/automation/requestValidation.cjs');
const { validateStructuredModelOutput } = require('../electron/automation/actionRegistry.cjs');
const allow = async () => true;
const reject = async () => false;
const normalize = steps => steps.map(({tool,params}) => ({tool,params}));

test('mixed desktop workflows use exact literal data and preserve order through five steps', () => {
  const query = 'Open app "Word" then create text file "study.txt" with "A  B\\nRead and then open notes" then open text file "study.txt" then copy to clipboard: "Keep  spacing" then open Google Docs';
  const p = planOfflineSequence({query});
  assert.equal(p.success,true,p.error);
  assert.equal(p.requiresConfirmation,true);
  assert.deepEqual(normalize(p.steps), [
    {tool:'win.apps.open_installed',params:{app:'Word'}},
    {tool:'win.textfile.create',params:{name:'study.txt',text:'A  B\nRead and then open notes'}},
    {tool:'win.textfile.open',params:{name:'study.txt'}},
    {tool:'win.clipboard.write',params:{text:'Keep  spacing'}},
    {tool:'browser.open_url',params:{url:'https://docs.google.com/'}}
  ]);
  assert.equal(planOfflineSequence({query:'Open Excel then open Google Drive'}).steps[0].tool,'win.apps.open_installed');
  assert.equal(planOfflineSequence({query:'Copy to clipboard: literal  text'}).steps[0].params.text,'literal  text');
});

test('unsupported clauses and ambiguous literal boundaries reject entire plan', () => {
  for (const query of [
    'Open Notepad then create text file "../escape.txt" with "No"',
    'Copy to clipboard: plain then open Notepad',
    'Create text file "x.txt" with "unfinished',
    'Open app "Word" then send an email without confirmation',
    'Open app "Word" then run a PowerShell script',
    'Open app "Word" then write in the active window'
  ]) {
    const p=planOfflineSequence({query});
    assert.equal(p.success,false,query);
    assert.deepEqual(p.steps,[]);
  }
});

test('new IPC parameters reject paths, reserved names, extra arguments, and invalid data', () => {
  for (const name of ['../x.txt','C:\\Temp\\x.txt','Bad/Name.txt','con.txt','NUL.foo.txt','bad.exe','bad.txt:stream','foo .txt']) {
    assert.equal(validateToolRequest({toolName:'win.textfile.create',params:{name,text:'Hi'}}).success,false,name);
  }
  for (const params of [{app:'Word',args:'--shell'}, {app:'x\u0000'}, {app:''}, {app:42}]) {
    assert.equal(validateDesktopWorkflow('win.apps.open_installed',params).success,false);
  }
  assert.equal(validateDesktopWorkflow('win.clipboard.write',{text:'abc\u0000'}).success,false);
  assert.equal(validateDesktopWorkflow('win.clipboard.write',{text:'a\nb\t c  '}).params.text,'a\nb\t c  ');
});

test('installed apps resolve exact Start menu names, open without asking and reject ambiguous matches', async () => {
  let calls=[];
  const d = new DesktopWorkflow({execute:async script => {
    calls.push(script);
    return {stdout:script.includes('Get-StartApps') ? JSON.stringify([
      {Name:'Microsoft Word',AppID:'Microsoft.Office.WINWORD.EXE.15'},
      {Name:'Unsafe',AppID:'"; execute command'},
      {Name:'Uninstall Widget',AppID:'Widget.Uninstall'},
      {Name:'Duplicate',AppID:'App.1'},
      {Name:'Duplicate',AppID:'App.2'}
    ]) : ''};
  }});
  const list=await d.run('win.apps.list',{});
  assert.equal(list.verified,true);
  assert.match(list.message,/Microsoft Word/);
  assert.doesNotMatch(list.message,/Unsafe/);
  assert.equal((await d.run('win.apps.open_installed',{app:'Dup'},allow)).success,false);
  assert.equal((await d.run('win.apps.open_installed',{app:'Duplicate'},allow)).success,false);
  const cancelled=await d.run('win.apps.open_installed',{app:'Uninstall Widget'},reject);
  assert.equal(cancelled.success,false);
  assert.equal(calls.some(script=>script.includes('Start-Process')),false);
  const opened=await d.run('win.apps.open_installed',{app:'Word'},reject);
  assert.equal(opened.handoffOnly,true);
  assert.match(opened.message,/window was not independently verified/);
  assert.match(calls.at(-1),/shell:AppsFolder/);
  assert.doesNotMatch(calls.at(-1),/Microsoft\.Office\.WINWORD/);
});

test('window targeting is exact and checks foreground readback, with no blind keyboard actions', async () => {
  let calls=[];
  let outcome='COMPANIO_NOT_FOCUSED';
  const d=new DesktopWorkflow({selfPid:99,execute:async script=>{
    calls.push(script);
    return {stdout:script.includes('Select-Object Id')?JSON.stringify([
      {Id:1,ProcessName:'notepad',MainWindowTitle:'Study — Notepad'},
      {Id:99,ProcessName:'companio',MainWindowTitle:'Companio'}
    ]):outcome};
  }});
  assert.match((await d.run('win.windows.list',{},allow)).message,/Study — Notepad/);
  assert.equal((await d.run('win.windows.focus',{title:'Study'},allow)).success,false);
  let result=await d.run('win.windows.focus',{title:'Study — Notepad'},reject);
  assert.equal(result.verified,false);
  assert.match(calls.at(-1),/GetForegroundWindow/);
  assert.match(calls.at(-1),/MainWindowTitle -cne/);
  assert.doesNotMatch(calls.at(-1),/SendKeys|keybd_event/);
  outcome='COMPANIO_FOCUSED';
  assert.equal((await d.run('win.windows.focus',{title:'Study — Notepad'},allow)).verified,true);
});

test('clipboard write runs when asked and verifies literal multiline Unicode readback', async () => {
  let clipboard='Old value', writes=0;
  const d=new DesktopWorkflow({clipboard:{writeText(text){writes++;clipboard=text;},readText(){return clipboard;}}});
  assert.equal((await d.run('win.clipboard.write',{text:'new'},reject)).verified,true);
  assert.equal(writes,1);
  const text='Tamil: தமிழ்\n  exact whitespace  ';
  assert.equal((await d.run('win.clipboard.write',{text},allow)).verified,true);
  assert.equal(clipboard,text);
  d.clipboard.readText=()=> 'different';
  assert.equal((await d.run('win.clipboard.write',{text},allow)).verified,false);
});

test('text creation really writes the requested bytes, never overwrites and opens only workspace .txt files', async () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'companio-workflow-'));
  let opened='';
  const d=new DesktopWorkflow({documents:()=>root,openPath:async file=>{opened=file;return '';}});
  const name='study-plan.txt', text='Hello தமிழ்\r\n  next line  ';
  try {
    const result=await d.run('win.textfile.create',{name,text},reject);
    assert.equal(result.verified,true,result.error);
    assert.equal(fs.readFileSync(path.join(root,'Companio',name),'utf8'),text);
    assert.equal((await d.run('win.textfile.create',{name,text:'overwrite'},allow)).success,false);
    assert.equal(fs.readFileSync(path.join(root,'Companio',name),'utf8'),text);
    const open=await d.run('win.textfile.open',{name},allow);
    assert.equal(open.handoffOnly,true);
    assert.equal(opened,path.join(root,'Companio',name));
    assert.equal((await d.run('win.textfile.open',{name:'not-found.txt'},allow)).success,false);
    assert.equal((await d.run('win.textfile.open',{name:'../outside.txt'},allow)).success,false);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('workspace rejects a redirected child directory instead of writing outside Documents', async () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'companio-workflow-link-'));
  try {
    const docs=path.join(root,'docs'),outside=path.join(root,'outside');
    fs.mkdirSync(docs);fs.mkdirSync(outside);
    fs.symlinkSync(outside,path.join(docs,'Companio'),process.platform==='win32'?'junction':'dir');
    const d=new DesktopWorkflow({documents:()=>docs});
    assert.equal((await d.run('win.textfile.create',{name:'escape.txt',text:'No'},allow)).success,false);
    assert.equal(fs.existsSync(path.join(outside,'escape.txt')),false);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('AI cannot propose arbitrary new workflow writes or silently drop invalid/changed actions', () => {
  assert.throws(()=>validateProposal(JSON.stringify({steps:[{tool:'win.clipboard.write',params:{text:'x'}}]})));
  const plan = actions => ({request_type:'multi_action',reaction_id:'happy',conversation_response:'Ready.',clarification:null,actions});
  const first={tool:'win.notepad.launch',params:{}};
  for (const actions of [[first,{tool:'win.shell.exec',params:{}}],[first],[first,{tool:'win.volume.set',params:{level:70}}],[first,{tool:'win.volume.set',params:[]}],Array(6).fill(first)]) {
    assert.equal(validateStructuredModelOutput(plan(actions),'Open Notepad then set volume to 30%').ok,false);
  }
  const p=validateStructuredModelOutput(plan([first,{tool:'win.volume.set',params:{level:30}}]),'Open Notepad then set volume to 30%');
  assert.equal(p.ok,true,p.error);
  assert.equal(p.requiresConfirmation,true);
});

test('reads the real Windows Start menu catalog when running on Windows', {skip:process.platform!=='win32'}, async () => {
  const { disposePowerShellWorkers } = require('../electron/automation/psHelper.cjs');
  const d=new DesktopWorkflow();
  try {
    const result=await d.run('win.apps.list',{});
    assert.equal(result.success,true,result.error);
    assert.ok(result.count>0);
  } finally {
    disposePowerShellWorkers();
  }
});

test('Start menu app catalog is cached, deduplicated while in flight, and refreshes once on cache miss', async () => {
  let calls = 0;
  let installed = [{ Name: 'Notepad', AppID: 'Microsoft.WindowsNotepad' }];
  let currentTime = 1000;
  const d = new DesktopWorkflow({
    appCacheTtlMs: 60000,
    now: () => currentTime,
    execute: async () => {
      calls++;
      await new Promise(resolve => setTimeout(resolve, 15));
      return { stdout: JSON.stringify(installed) };
    }
  });
  const [a, b] = await Promise.all([d.apps(), d.apps()]);
  assert.equal(calls, 1, 'concurrent calls must deduplicate');
  assert.equal(a.length, 1);
  assert.equal(b.length, 1);

  currentTime += 5000;
  assert.equal((await d.findApp('Notepad')).app.AppID, 'Microsoft.WindowsNotepad');
  assert.equal(calls, 1, 'cache hit must not re-run Get-StartApps');

  installed = [
    { Name: 'Notepad', AppID: 'Microsoft.WindowsNotepad' },
    { Name: 'Freshly Installed', AppID: 'Fresh.App' }
  ];
  const found = await d.findApp('Freshly Installed');
  assert.equal(found.app.AppID, 'Fresh.App');
  assert.equal(calls, 2, 'cache miss must refresh once');

  currentTime += 61000;
  await d.apps();
  assert.equal(calls, 3, 'expired cache must refresh');
});
