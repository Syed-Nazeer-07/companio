'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../website/index.html'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, '../website/script.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../website/styles.css'), 'utf8');

test('website provides discoverable live v1.1.0-rc.41 ARM64/x64 installers and unsigned guidance', () => {
  assert.match(html, /Download ARM64/);
  assert.match(html, /Download x64/);
  assert.match(html, /Snapdragon\/Windows on ARM laptops/);
  assert.match(html, /Intel\/AMD PCs/);
  assert.match(html, /Other versions/);
  assert.match(html, /no ZIP or GitHub sign-in needed/i);
  assert.match(html, /releases\/tag\/v1\.1\.0-rc\.41/);
  assert.match(html, /releases\/download\/v1\.1\.0-rc\.41\/Companio-Setup-1\.1\.0-rc\.41-arm64\.exe/);
  assert.match(html, /releases\/download\/v1\.1\.0-rc\.41\/Companio-Setup-1\.1\.0-rc\.41-x64\.exe/);
});

test('landing page stays a clearly labeled demonstration, and avoids user data collection', () => {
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

test('waveform artwork, social image and brand assets are packaged with the site', () => {
  const root = path.join(__dirname, '../website');
  assert.match(html, /class="bars" aria-hidden="true"/);
  assert.match(css, /\.hero:has\(\.complete\) \.bars i::before \{ height: 40%/);
  for (const [, asset] of css.matchAll(/url\("([^"]+)"\)/g)) assert.ok(fs.existsSync(path.join(root, asset)), asset);
  assert.ok(html.includes('content="https://companio7.vercel.app/assets/social.png"'));
  const social = fs.readFileSync(path.join(root, 'assets/social.png'));
  assert.equal(social.toString('ascii', 1, 4), 'PNG');
  assert.deepEqual([social.readUInt32BE(16), social.readUInt32BE(20)], [1200, 630]);
  assert.ok(social.length < 300 * 1024, 'Keep the social image under 300 KiB');
  assert.equal(fs.readFileSync(path.join(root, 'assets/mark.svg'), 'utf8'),
    fs.readFileSync(path.join(root, '../public/companio-icon.svg'), 'utf8'));
  assert.match(html, /class="theme-toggle"/);
  for (const font of ['Manrope', 'Inter']) {
    for (const name of [font + '.ttf', font + '-OFL.txt']) {
      assert.ok(fs.existsSync(path.join(root, 'assets/fonts', name)), name);
    }
  }
  assert.doesNotMatch(html, /assets\/companions\/|assets\/screens\/|id="companions"/);
  assert.match(html, /aria-label="Control plus Shift plus Space"/);
  assert.match(html, /Customizable in Settings/);
  const settings = fs.readFileSync(path.join(__dirname, '../src/services/defaultSettings.ts'), 'utf8');
  assert.match(settings, /activationShortcut: 'Ctrl\+Shift\+Space'/);
});

test('release copy, checksums link and both installer paths share a single version', () => {
  const version = html.match(/Preview v([\d.]+-rc\.\d+)/)?.[1];
  assert.ok(version);
  assert.doesNotMatch(html, /release preview \d+/i);
  assert.ok(html.includes('/releases/tag/v' + version + '"'));
  for (const arch of ['arm64', 'x64']) {
    assert.ok(html.includes('/releases/download/v' + version + '/Companio-Setup-' + version + '-' + arch + '.exe'));
  }
  assert.match(html, /Unsigned preview/);
});

test('simulated command supports stop, replay, reduced motion and no device access', () => {
  assert.doesNotMatch(js, /getUserMedia|mediaDevices|SpeechRecognition|XMLHttpRequest|sendBeacon|\.play\(/);
  assert.doesNotMatch(html, /data-input-mode|data-voice-command|mode-switch/);
  // The button is named by the words on screen, so "click Play demo" reaches it in every state.
  assert.doesNotMatch(html, /<button class="sample"[^>]*aria-label/);
  assert.doesNotMatch(js, /sample\.setAttribute\('aria-label'/);
  const vm = require('node:vm');
  for (const reduced of [true, false]) {
    let click, next;
    const state = new Set();
    const phrase = {textContent:'Set the volume to 40%'};
    const label = {};
    const sample = {
      querySelector: key => key === '.phrase' ? phrase : label,
      classList:{add: key => state.add(key), remove: key => state.delete(key), contains: key => state.has(key)},
      setAttribute(){}, addEventListener(_, fn){ click = fn; }
    };
    const document = {
      querySelector: key => key === '.sample' ? sample : null,
      querySelectorAll: () => [], getElementById: () => null
    };
    const window = { addEventListener(){}, matchMedia: () => ({matches:reduced}) };
    vm.runInNewContext(js, {window, document, setTimeout: fn => {next=fn;}, clearTimeout: () => {next=null;}});
    click();
    if (!reduced) {
      assert.equal(label.textContent, 'Stop');
      click();
      assert.equal(next, null);
      click();
      next();
      next();
    }
    assert.equal(phrase.textContent, 'Volume set to 40%');
    assert.equal(label.textContent, 'Replay');
    assert.ok(state.has('complete'));
    next();
    assert.equal(phrase.textContent, 'Set the volume to 40%');
    assert.ok(!state.has('complete'));
  }
});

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

test('all command choices update the example and exactly one pressed state', () => {
  const vm = require('node:vm');
  const buttons = [...html.matchAll(/<button class="example-option"[^>]+>/g)].map(([tag]) => ({
    dataset: Object.fromEntries([...tag.matchAll(/data-(\w+)="([^"]+)"/g)].map(([,k,v]) => [k,v])),
    setAttribute(key, value) { this[key] = value; },
    addEventListener(key, fn) { this[key] = fn; }
  }));
  const fields = {'example-command':{}, 'example-result':{}, 'example-detail':{}};
  const stage = {classList: {remove(){}, add(){}}};
  const document = {
    querySelector: key => key === '.workflow-stage' ? stage : null,
    querySelectorAll: key => key === '.example-option' ? buttons : [],
    getElementById: key => fields[key]
  };
  vm.runInNewContext(js, {document, window:{addEventListener(){}}, requestAnimationFrame: fn => fn()});
  assert.equal(buttons.length, 4);
  for (const button of buttons) {
    button.click();
    assert.deepEqual(buttons.filter(b => b['aria-pressed'] === 'true'), [button]);
    for (const key of ['command', 'result', 'detail']) {
      assert.ok(button.dataset[key]);
      assert.equal(fields['example-' + key].textContent, button.dataset[key]);
    }
  }
});
