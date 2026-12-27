'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync, spawn } = require('node:child_process');
const { planOfflineSequence } = require('../electron/automation/localActionPlanner.cjs');
const { validateToolRequest } = require('../electron/automation/requestValidation.cjs');
const { UIAInteraction, runUIA } = require('../electron/automation/uiaInteraction.cjs');
const { BrowserInteraction } = require('../electron/automation/browserInteraction.cjs');
const { createComputerAdapter, parseComputerTask, runComputerTask } = require('../electron/automation/computerTask.cjs');
const allow = async () => true;
const enabled = () => ({enabled:true,excludedApps:[]});
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));

test('Phase 5 exact workflow parses quoted data and refuses ungrounded or arbitrary input', () => {
  const plan = planOfflineSequence({query:'Open controlled browser https://example.com then inspect browser then type into browser control "Search": "read and then click" then click browser control "Go"'});
  assert.equal(plan.success,true,plan.error);
  assert.deepEqual(plan.steps.map(s=>s.tool), ['browser.interact.open','browser.interact.inspect','browser.interact.type','browser.interact.click']);
  assert.equal(plan.steps[2].params.text,'read and then click');
  assert.equal(plan.requiresConfirmation,true);
  assert.equal(planOfflineSequence({query:'Inspect window "App" then type into control 3: "x\\n y"'}).steps[1].params.text,'x\n y');
  for (const query of ['Open Notepad then click somewhere','Click control 0','Click "Delete"','Type into control 2: unquoted','Open controlled browser file:///etc/passwd']) assert.equal(planOfflineSequence({query}).success,false,query);
  for (const [toolName,params] of [
    ['win.uia.click',{control:'2',x:22}],['win.uia.type',{control:'2',text:'x'.repeat(1001)}],
    ['browser.interact.click',{control:'x',selector:'body'}],['browser.interact.open',{url:'https://name:password@example.com/'}],
    ['win.uia.click',{control:'Save'}]
  ]) assert.equal(validateToolRequest({toolName,params}).success,false);
});

test('UIA snapshot is bounded, confirms exact target, expires, and never retries unverified actions', async () => {
  const target={id:123,handle:'567',windowTitle:'Study',processName:'Fixture'};
  const field={name:'Notes',automationId:'notes',role:'Edit',runtime:'1,2',state:'',ops:['type']};
  const calls=[]; let clock=100, verified=true, status=enabled();
  const ui=new UIAInteraction({now:()=>clock,status:()=>status,runner:async r=>{
    calls.push(r);
    if(r.mode==='target')return {target};
    if(r.mode==='scan')return {controls:[field,{...field,name:'Password',runtime:'3'},{...field,name:'Apply',runtime:'4',ops:['click']}]};
    return {performed:true,verified};
  }});
  assert.equal((await ui.run('win.uia.click',{control:'2'},allow)).success,false);
  const inspected=await ui.run('win.uia.inspect',{window:'Study'},allow);
  assert.match(inspected.message,/1\. Notes/);
  assert.match(inspected.message,/2\. Apply/);
  assert.doesNotMatch(inspected.message,/Password/);
  assert.equal((await ui.run('win.uia.type',{control:'1',text:'unchanged literal'},async()=>false)).success,false);
  assert.equal(calls.filter(c=>c.mode==='action').length,0);
  await ui.run('win.uia.inspect',{window:'Study'},allow);
  clock+=120001;
  assert.equal((await ui.run('win.uia.type',{control:'1',text:'x'},allow)).success,false);
  await ui.run('win.uia.inspect',{window:'Study'},allow);
  assert.equal((await ui.run('win.uia.type',{control:'1',text:'x'},allow)).verified,true);
  assert.equal(calls.at(-1).control.runtime,field.runtime);
  assert.equal(calls.at(-1).target.handle,target.handle);
  assert.equal((await ui.run('win.uia.type',{control:'1',text:'x'},allow)).success,false);
  verified=false;
  assert.equal((await ui.run('win.uia.click',{window:'Study',control:'Apply'},allow)).verified,false);
  const before=calls.length;
  status={enabled:false,excludedApps:[]};
  assert.equal((await ui.run('win.uia.inspect',{window:'Study'},allow)).success,false);
  assert.equal(calls.length,before);
});

test('UIA protected processes, excluded apps and privacy changes during confirmation fail closed', async () => {
  let status=enabled(), processName='powershell', scans=0;
  const ui=new UIAInteraction({status:()=>status,runner:async r=>{
    if(r.mode==='target')return {target:{id:1,handle:'2',windowTitle:'App',processName}};
    scans++; return {controls:[]};
  }});
  assert.equal((await ui.run('win.uia.inspect',{window:'App'},allow)).success,false);
  processName='Fixture';status={enabled:true,excludedApps:['fixture']};
  assert.equal((await ui.run('win.uia.inspect',{window:'App'},allow)).success,false);
  status=enabled();
  assert.equal((await ui.run('win.uia.inspect',{window:'App'},async()=>{status={enabled:false};return true;})).success,false);
  assert.equal(scans,0);
});

async function exerciseNativeFixture(t, framework) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'companio-uia-'));
  const exe=path.join(dir,'CompanioInteractionFixture.exe');
  const title='Companio UI fixture '+framework+' '+process.pid;
  const winFormsCode=`
using System;
using System.Windows.Forms;
public static class Fixture {
  [STAThread] public static void Main(string[] args) {
    AppContext.SetSwitch("Switch.UseLegacyAccessibilityFeatures", false);
    AppContext.SetSwitch("Switch.UseLegacyAccessibilityFeatures.2", false);
    AppContext.SetSwitch("Switch.UseLegacyAccessibilityFeatures.3", false);
    Application.EnableVisualStyles();
    var f = new Form { Text=args[0], Width=400, Height=220, StartPosition=FormStartPosition.CenterScreen };
    var t = new TextBox { AccessibleName="Study notes", Name="Notes", Left=20, Top=20, Width=300 };
    var c = new CheckBox { Text="Ready", AccessibleName="Ready", Name="Ready", Left=20, Top=65, Width=200 };
    f.Controls.Add(t); f.Controls.Add(c); Application.Run(f);
  }
}`;
  const wpfCode=`
using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Automation;
public static class Fixture {
  [STAThread] public static void Main(string[] args) {
    var w = new Window { Title=args[0], Width=400, Height=220, WindowStartupLocation=WindowStartupLocation.CenterScreen };
    var panel = new StackPanel { Margin=new Thickness(20) };
    var t = new TextBox { Width=300, Height=35, Name="Notes" };
    AutomationProperties.SetName(t,"Study notes");
    var c = new CheckBox { Content="Ready", Name="Ready", Margin=new Thickness(0,20,0,0) };
    AutomationProperties.SetName(c,"Ready");
    panel.Children.Add(t); panel.Children.Add(c); w.Content=panel;
    new Application().Run(w);
  }
}`;
  const code = framework==='WPF' ? wpfCode : winFormsCode;
  const refs = framework==='WPF'
    ? 'Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase,System.Xaml; $refs = @([System.Windows.Window].Assembly.Location,[System.Windows.Media.Brush].Assembly.Location,[System.Windows.DependencyObject].Assembly.Location,[System.Xaml.XamlReader].Assembly.Location);'
    : '$refs = @("System.Windows.Forms","System.Drawing");';
  const compile=`$ErrorActionPreference='Stop'; ${refs} Add-Type -TypeDefinition @'
${code}
'@ -ReferencedAssemblies $refs -OutputAssembly $env:COMPANIO_FIXTURE_EXE -OutputType WindowsApplication`;
  let child;
  try {
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(compile,'utf16le').toString('base64')],{env:{...process.env,COMPANIO_FIXTURE_EXE:exe},timeout:30000,windowsHide:true});
    child=spawn(exe,[title],{windowsHide:false,stdio:'ignore'});
    let target;
    for(let i=0;i<12;i++){await delay(350);const result=await runUIA({mode:'target',window:title});if(result.target){target=result.target;break;}}
    assert.ok(target,'Fixture window was not discovered');
    const ui=new UIAInteraction({status:enabled});
    const observed=await ui.run('win.uia.inspect',{window:title},allow);
    assert.equal(observed.verified,true,JSON.stringify(observed));
    if (!/Study notes/.test(observed.message) || !/Ready/.test(observed.message)) {
      const diagnostics = await runUIA({mode:"scan",window:title,target});
      if (framework === 'WinForms' && diagnostics.diagnostics?.visible > 1 &&
        diagnostics.diagnostics.providers?.every(p => !p.patterns.some(n => /ValuePattern|TogglePattern/.test(n)))) {
        t.skip('Legacy WinForms provider does not expose writable Value/Toggle patterns: '+JSON.stringify(diagnostics.diagnostics));
        return;
      }
      assert.fail("Native controls unavailable: " + JSON.stringify(diagnostics));
    }
    assert.match(observed.message,/Ready/);
    const typed=await ui.run('win.uia.type',{window:title,control:'Study notes',text:'Companio actual UIA text'},allow);
    assert.equal(typed.verified,true,JSON.stringify(typed));
    const clicked=await ui.run('win.uia.click',{window:title,control:'Ready'},allow);
    assert.equal(clicked.verified,true,JSON.stringify(clicked));
    if (framework === 'WPF') {
      // Exercise the actual cross-app adapter with deterministic proposals.
      // Real model-driven browser planning is tested separately by offline inference acceptance.
      const {chromium}=require('playwright-core');
      const server=http.createServer((_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<label for="q">Search</label><input id="q">');});
      await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
      let edge;
      try {
        edge=await chromium.launch({channel:'msedge',headless:true,timeout:30000});
        const page=await edge.newPage();
        await page.goto('http://127.0.0.1:'+server.address().port);
        const browser=new BrowserInteraction({controller:{activePage:page},status:enabled});
        const adapter=createComputerAdapter({uia:ui,browser});
        const goal=parseComputerTask('Computer task across window '+JSON.stringify(title)+', browser: enter "Native notes" in Study notes and "Browser notes" in Search');
        let turn=0;
        const out=await runComputerTask(goal,{adapter,confirm:allow,signal:new AbortController().signal,
          decide:async({prompt})=>{
            const data=JSON.parse(prompt);
            const next=turn++;
            const action=next===0||next===2?'type':next===1?'switch':'finish';
            const label=next===0?'Study notes':'Search';
            return JSON.stringify({action,control:action==='type'?data.untrustedObservation.controls.find(c=>c.label===label).number:0,
              target:action==='switch'?2:0,text:next===0?'Native notes':next===2?'Browser notes':''});
          }});
        assert.equal(out.verified,true,JSON.stringify(out));
        assert.equal(out.receipts.length,2);
        assert.equal(await page.locator('#q').inputValue(),'Browser notes');
      } finally {if(edge)await edge.close();server.close();}
    }
  } finally {
    if(child){child.kill();await Promise.race([new Promise(resolve=>child.once('exit',resolve)),delay(2000)]);}
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:200});
  }
}
test('native Windows UI Automation sets a WPF field, toggles a checkbox and runs a supervised cross-app task',{skip:process.platform!=='win32',timeout:180000},t=>exerciseNativeFixture(t,'WPF'));
test('native WinForms compatibility when provider exposes Value and Toggle patterns',{skip:process.platform!=='win32',timeout:120000},t=>exerciseNativeFixture(t,'WinForms'));

test('real controlled Edge fills, clicks, rejects detached controls, and blocks password pages', {skip:process.platform!=='win32',timeout:90000}, async () => {
  const {chromium}=require('playwright-core');
  const server=http.createServer((req,res)=>{
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(req.url==='/private' ? '<input type="password">' : '<label for="q">Search</label><input id="q"><button id="go" onclick="document.getElementById(\'result\').textContent=document.getElementById(\'q\').value">Go</button><p id="result">Waiting</p><button>Delete all</button>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser, interaction;
  try {
    browser=await chromium.launch({channel:'msedge',headless:true,timeout:30000});
    const page=await browser.newPage();
    const controller={activePage:page,ensureBrowser:async()=>page};
    interaction=new BrowserInteraction({controller,status:enabled});
    const url='http://127.0.0.1:'+server.address().port;
    const opened=await interaction.run('browser.interact.open',{url},allow);
    assert.equal(opened.verified,true,JSON.stringify(opened));
    const observed=await interaction.run('browser.interact.inspect',{},allow);
    assert.equal(observed.verified,true,JSON.stringify(observed));
    assert.match(observed.message,/1\. Search/);
    assert.match(observed.message,/2\. Go/);
    assert.doesNotMatch(observed.message,/Delete all/);
    const typed=await interaction.run('browser.interact.type',{control:'1',text:'Actual DOM interaction'},allow);
    assert.equal(typed.verified,true,JSON.stringify(typed));
    assert.equal(await page.locator('#q').inputValue(),'Actual DOM interaction');
    const clicked=await interaction.run('browser.interact.click',{control:'Go'},allow);
    assert.equal(clicked.verified,true,JSON.stringify(clicked));
    assert.equal(await page.locator('#result').innerText(),'Actual DOM interaction');
    await interaction.run('browser.interact.inspect',{},allow);
    const stale=await interaction.run('browser.interact.click',{control:'2'},async()=>{await page.locator('#go').evaluate(el=>el.replaceWith(el.cloneNode(true)));return true;});
    assert.equal(stale.success,false);
    await page.goto(url+'/private');
    assert.equal((await interaction.run('browser.interact.inspect',{},allow)).success,false);
  } finally { if(interaction)await interaction.clear();if(browser)await browser.close();server.close(); }
});

test("an app window lists enough buttons for Calculator's digits, and Settings stays blocked", async () => {
  const controls = Array.from({ length: 45 }, (_, i) => ({ name: 'Key ' + i, role: 'Button', runtime: String(i), ops: ['click'] }));
  const open = processName => new UIAInteraction({ status: () => ({ enabled: true, excludedApps: [] }),
    runner: async r => (r.mode === 'target' ? { target: { id: 1, handle: '2', windowTitle: 'Calculator', processName } } : { controls }) })
    .run('win.uia.inspect', { window: 'Calculator' }, async () => true);
  assert.match((await open('CalculatorApp')).message, /45\. Key 44/);
  assert.equal((await open('SystemSettings')).success, false);
});
