'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../website/index.html'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, '../website/script.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../website/styles.css'), 'utf8');

test('website provides discoverable live v1.1.0-rc.28 ARM64/x64 installers and unsigned guidance', () => {
  assert.match(html, /Download ARM64/);
  assert.match(html, /Download x64/);
  assert.match(html, /Snapdragon\/Windows on ARM laptops/);
  assert.match(html, /Intel\/AMD PCs/);
  assert.match(html, /Other versions/);
  assert.match(html, /no ZIP or GitHub sign-in needed/i);
  assert.match(html, /releases\/tag\/v1\.1\.0-rc\.28/);
  assert.match(html, /releases\/download\/v1\.1\.0-rc\.28\/Companio-Setup-1\.1\.0-rc\.28-arm64\.exe/);
  assert.match(html, /releases\/download\/v1\.1\.0-rc\.28\/Companio-Setup-1\.1\.0-rc\.28-x64\.exe/);
});

test('landing page stays a clearly labeled demonstration and avoids user data collection', () => {
  assert.match(html, /Interactive illustration/);
  assert.match(html, /Doesn't operate your computer/);
  assert.doesNotMatch(js, /localStorage|sessionStorage|eval\(/);
  assert.match(html, /class="skip-link"/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.match(html, /id="preview-guide"/);
  assert.match(html, /Verify the published SHA-256 digest/);
  assert.match(html, /Control Center → Voice Settings/);
  assert.match(html, /Companio_Captures/);
});

test('all internal navigation targets exist, command & screenshot switchers work cleanly, and reduced motion is supported', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(id), 'Missing anchor ' + id);
  for (const [, asset] of html.matchAll(/src="(assets\/[^"]+)"/g)) assert.ok(fs.existsSync(path.join(__dirname, '../website', asset)), asset);
  assert.equal([...html.matchAll(/class="example-option"/g)].length, 4);
  assert.equal([...html.matchAll(/class="mode-option"/g)].length, 2);
  assert.equal([...html.matchAll(/class="screen-tab"/g)].length, 3);
  assert.equal([...html.matchAll(/class="profile-number"/g)].length, 6);
  for (const screen of ['overlay-live-ai.png', 'ai-hub.png', 'character-studio.png']) {
    assert.ok(fs.existsSync(path.join(__dirname, '../website/assets/screens', screen)), screen);
    assert.ok(html.includes('assets/screens/' + screen), screen);
  }
  assert.match(html, /aria-controls="mobile-nav"/);
  assert.match(css, /prefers-reduced-motion/);
  assert.doesNotMatch(js, /innerHTML|fetch\(/);
  assert.match(js, /option\.dataset\.command/);
  assert.match(js, /dataset\.screenSrc/);
});

 test('release gallery showcases the real app without a fake workspace', () => {
   assert.match(html, /class="hero-preview" id="desktop-views"/);
   assert.match(html, /assets\/after-hours\.svg/);
   assert.match(html, /id="screen-image" src="assets\/screens\/ai-hub.png"/);
   assert.doesNotMatch(html, /class="hero-device"|class="device-command"/);
   assert.match(html, /id="example-safety-tag"/);
   assert.match(css, /prefers-reduced-motion/);
   assert.match(js, /flow-run/);
 });

test('After Hours typography is bundled and licensed',()=>{
 assert.match(css,/Pixelify Sans/);
 for(const file of ['assets/fonts/PixelifySans.ttf','assets/fonts/OFL.txt','assets/after-hours.svg']) assert.ok(fs.existsSync(path.join(__dirname,'../website',file)),file);
 assert.match(css,/object-fit:contain/);
});
