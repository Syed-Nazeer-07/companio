'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createActivationGate,validAssistantDraft}=require('../electron/automation/activationGate.cjs');
test('shortcut requests before renderer ready are delivered once after hydration',()=>{
 let count=0;const gate=createActivationGate(()=>{count++;});
 gate.activate();gate.activate();gate.activate();
 assert.equal(count,0);assert.equal(gate.isReady(),false);
 gate.markReady();assert.equal(count,1);assert.equal(gate.isReady(),true);
 gate.activate();assert.equal(count,2);
});
test('recreating the overlay discards wake requests from its old renderer',()=>{
 let count=0;const gate=createActivationGate(()=>{count++;});
 gate.activate();gate.reset();gate.markReady();assert.equal(count,0);
 gate.reset();gate.activate();gate.markReady();assert.equal(count,1);
 gate.markReady();assert.equal(count,1);
});
test('preload, React readiness and native IPC are integrated',()=>{
 const root=path.join(__dirname,'..');
 const app=fs.readFileSync(path.join(root,'src/App.tsx'),'utf8');
 const bridge=fs.readFileSync(path.join(root,'src/services/desktopBridge.ts'),'utf8');
 const preload=fs.readFileSync(path.join(root,'electron/preload.cjs'),'utf8');
 const main=fs.readFileSync(path.join(root,'electron/main.cjs'),'utf8');
 assert.match(app,/desktopBridge\.notifyOverlayReady\(\)/);
 assert.match(preload,/ipcRenderer\.invoke\('overlay-ready'\)/);
 assert.match(bridge,/notifyOverlayReady/);
 assert.match(main,/secureHandle\('overlay-ready'/);
 assert.match(main,/overlayActivation\.activate\(\)/);
});

test('dashboard draft stays transient, coalesces before readiness and is discarded on recreate',()=>{
 const values=[];const gate=createActivationGate(value=>values.push(value));
 gate.activate('first');gate.activate('latest');gate.activate();
 gate.markReady();gate.markReady();
 assert.deepEqual(values,['latest']);
 gate.activate('');gate.activate();
 assert.deepEqual(values,['latest','',undefined]);
 gate.reset();gate.activate('discarded');gate.reset();gate.markReady();
 assert.deepEqual(values,['latest','',undefined]);
});
test('draft IPC accepts only bounded plain text, including multiline and empty open requests',()=>{
 for(const value of ['', 'Open Downloads', 'line 1\nline 2', 'x'.repeat(4000)]) assert.equal(validAssistantDraft(value),true);
 for(const value of [null, {}, 1, undefined, 'x'.repeat(4001), String.fromCharCode(0), String.fromCharCode(127)]) assert.equal(validAssistantDraft(value),false);
});
test('dashboard draft route is restricted to the dashboard sender and the UI requires submission',()=>{
 const root=path.join(__dirname,'..');
 const main=fs.readFileSync(path.join(root,'electron/main.cjs'),'utf8');
 const input=fs.readFileSync(path.join(root,'src/components/overlay/CompactInput.tsx'),'utf8');
 const overlay=fs.readFileSync(path.join(root,'src/components/overlay/DesktopCompanionOverlay.tsx'),'utf8');
 assert.match(main,/event.sender !== dashboardWindow\?\.webContents \|\| !validAssistantDraft/);
 assert.match(input,/setText\(incomingDraft.text\)/);
 assert.match(input,/onSend\(text.trim\(\)\)/);
 assert.match(overlay,/settings.overlay.appearance === 'character'/);
 assert.match(overlay,/if \(typeof draft === 'string'\) return; \/\/ Dashboard opens never auto-start/);
});
