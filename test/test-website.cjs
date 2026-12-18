'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../website/index.html'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, '../website/script.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../website/styles.css'), 'utf8');

test('website provides discoverable live v1.1.0-rc.36 ARM64/x64 installers and unsigned guidance', () => {
  assert.match(html, /Download ARM64/);
  assert.match(html, /Download x64/);
  assert.match(html, /Snapdragon\/Windows on ARM laptops/);
  assert.match(html, /Intel\/AMD PCs/);
  assert.match(html, /Other versions/);
  assert.match(html, /no ZIP or GitHub sign-in needed/i);
  assert.match(html, /releases\/tag\/v1\.1\.0-rc\.36/);
  assert.match(html, /releases\/download\/v1\.1\.0-rc\.36\/Companio-Setup-1\.1\.0-rc\.36-arm64\.exe/);
  assert.match(html, /releases\/download\/v1\.1\.0-rc\.36\/Companio-Setup-1\.1\.0-rc\.36-x64\.exe/);
});

test('landing page stays a clearly labeled demonstration, uses Studio design system, and avoids user data collection', () => {
  assert.match(html, /Interactive illustration/);
  assert.match(html, /Doesn't operate your computer/);
  assert.doesNotMatch(js, /localStorage|sessionStorage|eval\(/);
  assert.doesNotMatch(css, /#17291e|#f1efe8|#146a59/i);
  assert.match(html, /class="skip-link"/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.match(html, /id="preview-guide"/);
  assert.match(html, /Verify the published SHA-256 digest/);
  assert.match(html, /Control Center → Voice Settings/);
  assert.match(html, /Companio_Captures/);
});

test('all internal navigation targets exist, command switcher works cleanly, and reduced motion is supported', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(id), 'Missing anchor ' + id);
  for (const [, asset] of html.matchAll(/src="(assets\/[^"]+)"/g)) assert.ok(fs.existsSync(path.join(__dirname, '../website', asset)), asset);
  assert.equal([...html.matchAll(/class="example-option"/g)].length, 4);
  assert.equal([...html.matchAll(/class="mode-option"/g)].length, 0);
  assert.equal([...html.matchAll(/class="screen-tab"/g)].length, 0);
  assert.equal([...html.matchAll(/class="profile-number"/g)].length, 0);

  assert.match(html, /aria-controls="mobile-nav"/);
  assert.match(css, /prefers-reduced-motion/);
  assert.doesNotMatch(js, /innerHTML|fetch\(/);
  assert.match(js, /(?:activeExample|option)\.dataset\.command/);
  assert.doesNotMatch(js, /dataset\.screenSrc/);
});

test('Editorial site preserves release links and locally bundled typography',()=>{assert.match(html,/class="hero-visual"/);assert.doesNotMatch(html,/class="hero-device"|After Hours|Pixelify/);assert.match(html,/id="shortcut-title"/);assert.match(html,/class="theme-toggle"/);assert.match(css,/shortcutPress/);for(const font of ['Manrope','Inter']){for(const name of [font+'.ttf',font+'-OFL.txt'])assert.ok(fs.existsSync(path.join(__dirname,'../website/assets/fonts',name)),name);}assert.match(js,/prefers-reduced-motion/);assert.match(js,/requestAnimationFrame/);});

test('landing page does not display character artwork or character gallery',()=>{assert.doesNotMatch(html,/assets\/companions\/|assets\/screens\/(?:overlay-live-ai|character-studio)\.png|id="companions"|class="profile-option"/);assert.match(html,/class="editorial-type"/);assert.doesNotMatch(js,/profileButtons|opticButtons/);});

test('shortcut section replaces screenshot gallery and matches the default application shortcut',()=>{assert.doesNotMatch(html,/See what is actually inside|class="capture-frame"|data-screen-src/);assert.match(html,/Always a<br><em>shortcut away\./);assert.match(html,/aria-label="Control plus Shift plus Space"/);assert.match(html,/Customizable in Settings/);const settings=fs.readFileSync(path.join(__dirname,'../src/services/defaultSettings.ts'),'utf8');assert.match(settings,/activationShortcut: 'Ctrl\+Shift\+Space'/);});

test('workflow examples have no simulated voice/text toggle or forced dark preview box',()=>{assert.doesNotMatch(html,/data-input-mode|data-voice-command|example-mode-label|class="mode-switch"/);assert.doesNotMatch(js,/currentInputMode|modeButtons|dataset\.voiceCommand/);assert.match(css,/\.demo-section \.workflow-stage\{background:transparent;color:var\(--ink\)/);assert.match(html,/Choose an example/);});

test('scrollspy follows actual section bounds on desktop and mobile, in both scroll directions',()=>{
  const vm=require('node:vm');
  const ids=['desktop-views','demo','intelligence','preview-guide','download'];
  const sections=Object.fromEntries(ids.map((id,i)=>[id,{top:500+i*800,bottom:1300+i*800}]));
  let offset=0;
  const makeLink=id=>{const attrs=new Map([['href','#'+id]]);return {getAttribute:k=>attrs.get(k),setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k),hasAttribute:k=>attrs.has(k)};};
  const desktop=ids.slice(0,4).map(makeLink),mobile=ids.map(makeLink),links=[...desktop,...mobile];
  const events={};
  const window={innerHeight:800,innerWidth:1400,get scrollY(){return offset},matchMedia:()=>({matches:false}),addEventListener:(name,fn)=>{(events[name]??=[]).push(fn)}};
  const document={documentElement:{scrollHeight:5000},getElementById:id=>sections[id]?{getBoundingClientRect:()=>({top:sections[id].top-offset,bottom:sections[id].bottom-offset})}:null,querySelector:sel=>sel==='.nav'?{getBoundingClientRect:()=>({bottom:76})}:null,querySelectorAll:sel=>sel==='.nav-links a, .mobile-nav a'?links:[]};
  vm.runInNewContext(js,{window,document,requestAnimationFrame:fn=>fn()});
  const active=group=>group.filter(l=>l.getAttribute('aria-current')==='location').map(l=>l.getAttribute('href'));
  const scroll=(y,expected)=>{offset=y;for(const fn of events.scroll)fn();assert.deepEqual(active(desktop),expected&&expected!=='download'?['#'+expected]:[]);assert.deepEqual(active(mobile),expected?['#'+expected]:[]);};
  scroll(0,null);scroll(650,'desktop-views');scroll(1450,'demo');scroll(2250,'intelligence');scroll(3050,'preview-guide');scroll(3850,'download');scroll(2250,'intelligence');scroll(1450,'demo');scroll(0,null);
  // The section begins below the header, but above the reading line.
  scroll(1910,'intelligence');
  assert.match(css,/\.nav-links a\[aria-current="location"\]::after/);
});


test('README, user guide and landing page expose the same release installer URLs', () => {
  const readme = fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8');
  const guide = fs.readFileSync(path.join(__dirname, '../docs/user-guide.md'), 'utf8');
  const urls = [...html.matchAll(/href="(https:\/\/github\.com\/Syed-Nazeer-07\/companio\/releases\/download\/[^" ]+\.exe)"/g)].map(m => m[1]);
  assert.equal(urls.length, 2);
  for (const url of urls) { assert.ok(readme.includes(url)); assert.ok(guide.includes(url)); }
});
