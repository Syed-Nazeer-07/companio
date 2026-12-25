'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/services/speechActivity.ts'), 'utf8');
const transpiled = ts.transpileModule(source,{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText;
const moduleExports = {};
vm.runInNewContext(transpiled,{exports:moduleExports,Math,Number});
const { createSpeechActivityTracker } = moduleExports;
test('quiet speech is detected without rejecting low-energy microphones',()=>{
 const sample=createSpeechActivityTracker();
 assert.equal(sample(0.0052,250).detected,false);
 assert.equal(sample(0.0051,340).detected,true);
 assert.equal(sample(0.004,1650).stop,false);
 assert.equal(sample(0.004,2150).stop,true);
});
test('short pauses are permitted rather than truncating speech',()=>{
 const sample=createSpeechActivityTracker();
 sample(0.02,100);sample(0.02,200);
 assert.equal(sample(0.001,1300).stop,false);
 assert.equal(sample(0.01,1400).stop,false);
 assert.equal(sample(0.02,1500).detected,true);
 assert.equal(sample(0.001,3300).stop,true);
});
test('silent recordings end and recordings never run indefinitely',()=>{
 const silent=createSpeechActivityTracker();
 assert.equal(silent(0.001,6499).stop,false);
 assert.equal(silent(0.001,6500).stop,true);
 const long=createSpeechActivityTracker();
 long(0.01,100);long(0.01,200);
 assert.equal(long(0.01,60000).stop,false,'a minute of talking is not cut off');
 assert.equal(long(0.01,120000).stop,true);
 assert.equal(long(Number.NaN,180000).stop,true);
});

test('sparse energetic syllables keep a recognized phrase alive until a real pause', () => {
 const sample = createSpeechActivityTracker();
 assert.equal(sample(0.01, 100).detected, false);
 assert.equal(sample(0.01, 200).detected, true);
 // Each new syllable is just one frame above threshold, separated by quiet.
 // Once speech started, these should refresh the last-voice timestamp even
 // though they do not form a new two-frame detection pair.
 for (const time of [400, 850, 1300, 1750, 2200, 2650]) {
   assert.equal(sample(0.008, time).stop, false, 'speech at ' + time + 'ms');
   assert.equal(sample(0.001, time + 90).stop, false, 'short gap at ' + time + 'ms');
 }
 assert.equal(sample(0.001, 4449).stop, false);
 assert.equal(sample(0.001, 4450).stop, true);
});

test('custom pauseToleranceMs extends speaking headroom and adaptive noise floor ignores quiet steady hum', () => {
  const patient = createSpeechActivityTracker({ pauseToleranceMs: 2800 });
  assert.equal(patient(0.012, 100).detected, false);
  assert.equal(patient(0.012, 200).detected, true);
  // 2.0s mid-sentence thinking pause must not cut off under 2800ms tolerance
  assert.equal(patient(0.001, 2200).stop, false);
  assert.equal(patient(0.001, 2999).stop, false);
  assert.equal(patient(0.001, 3000).stop, true);

  const noisy = createSpeechActivityTracker({ adaptiveNoiseFloor: true });
  for (let t = 50; t <= 400; t += 50) {
    assert.equal(noisy(0.004, t).detected, false);
  }
  const sampleAfterHum = noisy(0.0045, 450);
  assert.equal(sampleAfterHum.detected, false);
  assert.ok(sampleAfterHum.threshold >= 0.005);
});

test('a noisy room does not hold the recording open after speech ends', () => {
  const sample = createSpeechActivityTracker({ pauseToleranceMs: 1500 });
  sample(0.12, 100); sample(0.12, 200);
  assert.equal(sample(0.018, 1000).stop, false);
  assert.equal(sample(0.018, 1699).stop, false);
  assert.equal(sample(0.018, 1700).stop, true);
});

test('soft speech in a quiet room is heard', () => {
  const sample = createSpeechActivityTracker();
  for (let t = 90; t <= 900; t += 90) assert.equal(sample(0.0004, t).detected, false);
  sample(0.0031, 990);
  assert.equal(sample(0.0030, 1080).detected, true);
});

test('steady room noise neither counts as speech nor keeps the recording open', () => {
  const sample = createSpeechActivityTracker({ pauseToleranceMs: 1400 });
  let t = 0;
  const run = (rms, frames) => { let last; for (let i = 0; i < frames; i++) last = sample(rms, t += 90); return last; };
  run(0.008, 3);
  run(0.04, 14);
  const after = run(0.008, 22);
  assert.equal(after.detected, true);
  assert.equal(after.stop, true);

  const noiseOnly = createSpeechActivityTracker();
  let heard;
  for (let i = 1; i <= 40; i++) heard = noiseOnly(0.008, i * 90);
  assert.equal(heard.detected, false);
});

test('long dictation allows a longer pause than a short command',()=>{
 const sample=createSpeechActivityTracker({pauseToleranceMs:1400});
 // Speech rises and falls; a perfectly steady level counts as room noise.
 for(let t=100;t<=20000;t+=100) sample(t%500===0?0.002:0.02,t);
 assert.equal(sample(0.001,21800).stop,false,'a 1.8s thinking pause continues');
 assert.equal(sample(0.001,22700).stop,true);
});
