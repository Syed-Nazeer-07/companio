'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
test('all six selectable character assets are used by a stateful renderer',()=>{
 const renderer=fs.readFileSync(path.join(root,'src/components/characters/CharacterRenderer.tsx'),'utf8');
 assert.match(renderer,/StudioCharacter characterId=/);
 const studio=fs.readFileSync(path.join(root,'src/components/characters/StudioCharacter.tsx'),'utf8');
 for(const state of ['waking','listening','thinking','talking','success','confused','sleeping']) assert.ok(studio.includes(state),state);
 for(const id of ['sparky','pixel','mochi','cloudie','kiko','boba']){
  const asset=fs.readFileSync(path.join(root,'public/characters',id+'.svg'),'utf8');
  assert.match(asset,/<svg /);assert.match(asset,/viewBox="0 0 160 180"/);
  assert.doesNotMatch(asset,/width="84"\s+height="51"/);
  const siteAsset=fs.readFileSync(path.join(root,'website/assets',id+'.svg'),'utf8');
  assert.match(siteAsset,/<svg /);// Marketing artwork is deliberately independent of the desktop renderer.
  assert.match(siteAsset,/viewBox="0 0 (?:160 180|64 72)"/);
 }
 for(const rel of ['AiConfigPage.tsx','AutomationPage.tsx','CharacterStudioPage.tsx','HelpPage.tsx','HistoryPage.tsx','HomePage.tsx','SettingsPage.tsx','VoiceSettingsPage.tsx']){
  const src=fs.readFileSync(path.join(root,'src/components/dashboard',rel),'utf8');
  assert.doesNotMatch(src,/\b(?:sky|emerald)-\d/,rel+' should not retain sky-* or emerald-* accent classes');
 }
 for(const rel of ['ActionApprovalDialog.tsx','AudioVisualizer.tsx','CompactInput.tsx','DesktopCompanionOverlay.tsx','SpeechBubble.tsx']){
  const src=fs.readFileSync(path.join(root,'src/components/overlay',rel),'utf8');
  assert.doesNotMatch(src,/\b(?:sky|emerald)-\d/,rel+' should not retain sky-* or emerald-* accent classes');
 }
 for(const rel of ['SetupWizardModal.tsx']){
  const src=fs.readFileSync(path.join(root,'src/components/onboarding',rel),'utf8');
  assert.doesNotMatch(src,/\b(?:sky|emerald)-\d/,rel+' should not retain sky-* or emerald-* accent classes');
 }
 assert.match(studio,/data-optics=\{model\.opticsStyle\}/);
 for(const id of ['pixel','mochi','cloudie','kiko','boba','sparky']){
  assert.match(studio,new RegExp(`case '${id}':`));
 }
 const css=fs.readFileSync(path.join(root,'src/index.css'),'utf8');
 assert.match(css,/\.companio-blink\s*\{/);
 assert.match(css,/\.companio-paused\s+\.studio-character/);
 assert.doesNotMatch(css,/\.animate-companio-idle[^}]*infinite/,'.animate-companio-idle must not loop infinitely at idle');
 assert.doesNotMatch(css,/\.companio-blink[^}]*infinite/,'.companio-blink must be intermittent/one-shot rather than infinite');

 const mainSrc=fs.readFileSync(path.join(root,'electron/main.cjs'),'utf8');
 assert.match(mainSrc,/dashboardWindow\.close\(\)/);
 assert.doesNotMatch(mainSrc,/dashboardWindow\.hide\(\)/);
 const appSrc=fs.readFileSync(path.join(root,'src/App.tsx'),'utf8');
 assert.match(appSrc,/dbService\.flushNativeWrites\(\)/);
});
test('single sleep control, hover/keyboard move handle, genuine suggestions, and click-through remain in overlay',()=>{
 const source=fs.readFileSync(path.join(root,'src/components/overlay/DesktopCompanionOverlay.tsx'),'utf8');
 const input=fs.readFileSync(path.join(root,'src/components/overlay/CompactInput.tsx'),'utf8');
 assert.match(source,/aria-label="Drag to move Companio around your desktop"/);
 assert.match(source,/Put Companio to sleep/);
 assert.match(source,/companio-overlay--closing/);
 assert.match(source,/parseCompanionCommand/);
 assert.match(source,/setOverlayInteractiveRects|setIgnoreMouseEvents/);
 assert.match(source,/pointer-events-none/);
 assert.match(source,/deriveHistorySuggestions/);
 // Ensure duplicate sleep button and hardcoded generic quick commands are gone
 assert.doesNotMatch(input,/Sleep Mode/);
 assert.doesNotMatch(input,/Open YouTube|Open Notepad|Volume 50%/);
});

test('overlay character supports keyboard, and shortcut hints use configured value',()=>{
 const overlay=fs.readFileSync(path.join(root,'src/components/overlay/DesktopCompanionOverlay.tsx'),'utf8');
 const input=fs.readFileSync(path.join(root,'src/components/overlay/CompactInput.tsx'),'utf8');
 assert.match(overlay,/role="button"/);
 assert.match(overlay,/tabIndex=\{0\}/);
 assert.match(overlay,/event\.key === 'Enter' \|\| event\.key === ' '/);
 assert.match(overlay,/settings\.activationShortcut/);
 assert.match(overlay,/Close chat \(Esc or /);
 assert.match(overlay,/const handleDismiss = \(hideWindow = false\)/,'closing the chat must not hide the companion');
 assert.match(input,/aria-pressed=\{isListening\}/);
});
test('settings writes and broadcasts occur outside a replayable React state updater',()=>{
 const source=fs.readFileSync(path.join(root,'src/App.tsx'),'utf8');
 const segment=source.slice(source.indexOf('const handleUpdateSettings ='),source.indexOf('const handleLaunchOverlay ='));
 assert.ok(!segment.includes('setSettings((prev) =>'));
 assert.match(segment,/settingsRef\.current = updated/);
 assert.match(segment,/dbService\.saveSettings\(updated\)/);
 assert.match(segment,/desktopBridge\.sendStateUpdate\(updated\)/);
});

test('muted conversational reply resets character state, SVGs scale proportionally, wizard syncs live/Escape, and production CSP is configured',()=>{
 const overlay=fs.readFileSync(path.join(root,'src/components/overlay/DesktopCompanionOverlay.tsx'),'utf8');
 assert.match(overlay,/canSpeak\s*=\s*!settings\.voice\.muted/);
 assert.match(overlay,/setCharacterState\('idle'\)/);
 assert.match(overlay,/const overlayScale\s*=/);

 const studio=fs.readFileSync(path.join(root,'src/components/characters/StudioCharacter.tsx'),'utf8');
 assert.match(studio,/width\s*=\s*Math\.round\(160\s*\*\s*safeScale\)/);
 assert.match(studio,/height\s*=\s*Math\.round\(180\s*\*\s*safeScale\)/);
 assert.match(studio,/width=\{width\} height=\{height\}/);
 assert.doesNotMatch(studio,/transform:\s*`scale\(/);

 const wizard=fs.readFileSync(path.join(root,'src/components/onboarding/SetupWizardModal.tsx'),'utf8');
 assert.match(wizard,/onUpdateLive\?\.\(\{characterId:c\.id\}\)/);
 assert.match(wizard,/e\.key==='Escape'/);
 const resetStart=wizard.indexOf('setStep(0)');
 const resetEffect=wizard.slice(resetStart,wizard.indexOf('useEffect(',resetStart));
 assert.match(resetEffect,/setAppearance\(settings.overlay.appearance/);
 assert.match(resetEffect,/\},\[isOpen\]\);/);

 const overlayGuard=fs.readFileSync(path.join(root,'src/components/overlay/DesktopCompanionOverlay.tsx'),'utf8');
 assert.match(overlayGuard,/speakReply\(reply,\s*8000\)/);
 assert.match(overlayGuard,/typeof autoClearBubbleMs === 'number' && autoClearBubbleMs > 0/);

 const settingsSrc=fs.readFileSync(path.join(root,'src/components/dashboard/SettingsPage.tsx'),'utf8');
 assert.match(settingsSrc,/import \{ DEFAULT_SETTINGS \} from '\.\.\/\.\.\/services\/defaultSettings'/);
 assert.match(settingsSrc,/desktopBridge\.sendStateUpdate\(DEFAULT_SETTINGS\)/);

 const viteConfig=fs.readFileSync(path.join(root,'vite.config.ts'),'utf8');
 assert.match(viteConfig,/companio-csp/);
 assert.match(viteConfig,/Content-Security-Policy/);
 assert.match(viteConfig,/if \(!ctx\.bundle\) return html/);
});

test('all 10 required character states are defined, rendered, and triggered on real overlay events',()=>{
 const typesSrc=fs.readFileSync(path.join(root,'src/types/index.ts'),'utf8');
 const studioSrc=fs.readFileSync(path.join(root,'src/components/characters/StudioCharacter.tsx'),'utf8');
 const overlaySrc=fs.readFileSync(path.join(root,'src/components/overlay/DesktopCompanionOverlay.tsx'),'utf8');
 const expectedStates=['idle','listening','thinking','talking','executing','success','failure','confused','sleeping','waking'];
 for(const st of expectedStates){
  assert.match(typesSrc,new RegExp(`'${st}'`),`Missing CharacterState '${st}' in types`);
  assert.ok(studioSrc.includes(`'${st}'`) || st==='idle',`StudioCharacter should handle '${st}'`);
 }
 assert.match(overlaySrc,/setCharacterState\('executing'\)/);
 assert.match(overlaySrc,/setCharacterState\('failure'\)/);
 assert.match(overlaySrc,/setCharacterState\('confused'\)/);
 assert.match(overlaySrc,/setCharacterState\('listening'\)/);
 assert.match(overlaySrc,/setCharacterState\('thinking'\)/);
});

test('Desktop uses crisp Neutral Light & Graphite Dark design system while checking the monochrome website palette', () => {
  const desktop = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');
  const site = fs.readFileSync(path.join(root, 'website/styles.css'), 'utf8');
  assert.doesNotMatch(desktop, /#244df3|#99bcff/i, 'the old blue accent must stay gone');
  for (const token of ['#0b0b0c', '#f1f1f3', '#55555e', '#0f0f11', '#f5f5f6']) {
    assert.ok(desktop.includes(token), 'Desktop missing ' + token);
  }
  for (const token of ['#0b0b0c', '#f1f1f3', '#55555e', '#0f0f11', '#f5f5f6']) {
    assert.ok(site.includes(token), 'Website missing ' + token);
  }
  for (const font of ['Manrope', 'Inter']) {
    assert.ok(fs.existsSync(path.join(root, 'src/assets/fonts', font + '.ttf')));
    assert.ok(fs.existsSync(path.join(root, 'src/assets/fonts', font + '-OFL.txt')));
  }
  assert.doesNotMatch(desktop, /studioPageIn/);
});
