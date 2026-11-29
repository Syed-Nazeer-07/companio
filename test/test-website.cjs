'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../website/index.html'),'utf8');
const js=fs.readFileSync(path.join(__dirname,'../website/script.js'),'utf8');
test('website provides discoverable current ARM64/x64 preview without hiding the stable release',()=>{
 assert.match(html,/Download ARM64/);
 assert.match(html,/Download x64/);
 assert.match(html,/Snapdragon\/Windows on ARM laptops/);
 assert.match(html,/Intel\/AMD PCs/);
 assert.match(html,/Other versions/);
 assert.match(html,/no ZIP or GitHub sign-in needed/i);
 assert.match(html,/releases\/tag\/v1\.1\.0-rc\.27/);
 assert.match(html,/releases\/download\/v1\.1\.0-rc\.27\/Companio-Setup-1\.1\.0-rc\.27-arm64\.exe/);
 assert.match(html,/releases\/download\/v1\.1\.0-rc\.27\/Companio-Setup-1\.1\.0-rc\.27-x64\.exe/);
});
test('landing page stays a clearly labeled demonstration and avoids user data collection',()=>{
 assert.match(html,/Interactive illustration/);
 assert.match(html,/Doesn't operate your computer/);
 assert.doesNotMatch(js,/localStorage|sessionStorage|eval\(/);
 assert.match(html,/class="skip-link"/);
 assert.match(html,/rel="noopener noreferrer"/);
 assert.match(html,/id="preview-guide"/);
 assert.match(html,/Verify the published SHA-256 digest/);
 assert.match(html,/Control Center → Voice Settings/);
 assert.match(html,/Companio_Captures/);
});

test('all internal navigation targets exist, command examples are available, and reduced motion is supported',()=>{
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
 for(const [,id] of html.matchAll(/href="#([^"]+)"/g))assert.ok(ids.includes(id),'Missing anchor '+id);
 for(const [,asset] of html.matchAll(/src="(assets\/[^"]+)"/g))assert.ok(fs.existsSync(path.join(__dirname,'../website',asset)),asset);
 assert.equal([...html.matchAll(/class="example-option"/g)].length,4);
 assert.equal([...html.matchAll(/class="profile-number"/g)].length,6);
 assert.match(html,/aria-controls="mobile-nav"/);
 assert.match(fs.readFileSync(path.join(__dirname,'../website/styles.css'),'utf8'),/prefers-reduced-motion/);
 assert.doesNotMatch(js,/innerHTML|fetch\(/);
});

test('upcoming RC.28 features remain explicitly separated from the published download',()=>{
 assert.match(html,/RC\.28 · IN DEVELOPMENT/);
 assert.match(html,/not included in the RC\.27 download/);
 assert.match(html,/Downloads below are RC\.27/);
 assert.doesNotMatch(html,/releases\/download\/v1\.1\.0-rc\.28/);
 for(const id of ['sparky','pixel','mochi','cloudie','kiko','boba']) assert.ok(fs.existsSync(path.join(__dirname,'../website/assets/rc28-'+id+'.svg')));
 assert.doesNotMatch(html,/src="assets\/rc28-/);
 assert.match(js,/option\.dataset\.command/);
});
