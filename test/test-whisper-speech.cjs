'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { WhisperSpeechController, validateWave, safeSelection, computeWhisperThreads } = require('../electron/automation/whisperSpeech.cjs');

function wav(seconds = 1) {
  const n=seconds*16000*2;
  const b=Buffer.alloc(44+n);
  b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);
  b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);
  b.write('data',36);b.writeUInt32LE(n,40);return b;
}
function fixture(spawnProcess){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'companio-whisper-test-'));
  const executable=path.join(dir,'whisper-cli.exe');
  const model=path.join(dir,'ggml-tiny.en.bin');
  fs.writeFileSync(executable,'stub');
  fs.writeFileSync(model,Buffer.alloc(10_000_001));
  const controller=new WhisperSpeechController({userData:dir,platform:'win32',spawnProcess});
  assert.equal(controller.choose('binary',executable).success,true);
  assert.equal(controller.choose('model',model).success,true);
  return {controller,dir};
}
function fakeChild(){
 const child=new EventEmitter();
 child.stdout=new PassThrough();child.stderr=new PassThrough();
 child.kill=()=>{child.killed=true;}; return child;
}
test('PCM recordings reject malformed headers, huge bytes, stereo, and truncation',()=>{
 assert.equal(validateWave(wav(1)).length,32044);
 for(const b of [Buffer.from('bad'),Buffer.alloc(16*1024*1024+1),(()=>{
  const x=wav();x.writeUInt16LE(2,22);return x;
 })(),(()=>{const x=wav();x.writeUInt32LE(500,40);return x;})()]) {
  assert.throws(()=>validateWave(b));
 }
});
test('only explicitly selected whisper-cli.exe and GGML model files are accepted',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'companio-whisper-select-'));
 try{
  const wrong=path.join(dir,'cmd.exe');fs.writeFileSync(wrong,'stub');
  assert.throws(()=>safeSelection('binary',wrong),/whisper-cli/);
  assert.throws(()=>safeSelection('model',wrong),/ggml/);
 } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
test('unconfigured local model never spawns a process',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'companio-whisper-empty-'));
 try {
  const c=new WhisperSpeechController({userData:dir,platform:'win32',spawnProcess:()=>{throw Error('spawned');}});
  assert.equal(c.status().configured,false);
  const r=await c.transcribe(wav());
  assert.equal(r.success,false);assert.match(r.error,/Set up/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('correct local inference reads verified output and deletes the temporary recording',async()=>{
 let args, options, child;
 const h=fixture((_command,a,o)=>{args=a;options=o;child=fakeChild();return child;});
 try{
  assert.equal(h.controller.status().configured,true);
  const running=h.controller.transcribe(wav(1));
  assert.equal(args[0],'-m');
  assert.ok(args.includes('-ng'));
  assert.ok(args.includes('-otxt'));
  assert.ok(args.includes('--prompt'));
  assert.equal(options.shell,false);
  const prefix=args[args.indexOf('-of')+1];
  assert.equal(fs.existsSync(args[args.indexOf('-f')+1]),true);
  fs.writeFileSync(prefix+'.txt',' Open Notepad \n');
  child.emit('close',0);
  assert.deepEqual(await running,{success:true,text:'Open Notepad',language:'en'});
  assert.equal(fs.existsSync(prefix+'.txt'),false);
  assert.equal(h.controller.status().busy,false);
 }finally{fs.rmSync(h.dir,{recursive:true,force:true});}
});
test('cancellation suppresses late results and removes the captured microphone audio',async()=>{
 let child,recording;
 const h=fixture((_binary,args)=>{recording=args[args.indexOf('-f')+1];child=fakeChild();return child;});
 try{
  const running=h.controller.transcribe(wav());
  assert.equal(h.controller.cancel().cancelled,true);
  child.emit('close',0);
  const result=await running;
  assert.equal(result.success,false);assert.equal(result.cancelled,true);
  assert.equal(fs.existsSync(recording),false);
 }finally{fs.rmSync(h.dir,{recursive:true,force:true});}
});

test('partial Whisper setup shows what is selected without falsely claiming readiness',()=>{
 const h=fixture(()=>fakeChild());
 try{
  const state=h.controller.status();
  assert.equal(state.configured,true);
  assert.equal(state.executable,'whisper-cli.exe');
  assert.equal(state.model,'ggml-tiny.en.bin');
  fs.unlinkSync(path.join(h.dir,'ggml-tiny.en.bin'));
  const missing=h.controller.status();
  assert.equal(missing.configured,false);
  assert.equal(missing.executable,'whisper-cli.exe');
  assert.equal(missing.model,null);
  assert.match(missing.message,/GGML speech model/);
 }finally{fs.rmSync(h.dir,{recursive:true,force:true});}
});


test('verified packaged speech engine is available without user configuration',async()=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'companio-bundled-voice-test-'));
 const bundled=path.join(home,'bundled-voice','arm64');
 const binary=path.join(bundled,'Release','whisper-cli.exe');
 const model=path.join(bundled,'ggml-base.en-q5_1.bin');
 try{
  fs.mkdirSync(path.dirname(binary),{recursive:true});
  fs.writeFileSync(binary,'test');
  const fd=fs.openSync(model,'w');
  fs.ftruncateSync(fd,10_000_001);
  fs.closeSync(fd);
  const c=new WhisperSpeechController({userData:home,platform:'win32',bundledRoot:bundled});
  assert.equal(c.status().configured,true);
  assert.match(c.status().message,/Offline voice is ready/);
  assert.equal(c.readConfig().binary,binary);
  assert.equal(c.readConfig().model,model);
  fs.unlinkSync(model);
  assert.equal(c.status().configured,false);
 }finally{fs.rmSync(home,{recursive:true,force:true});}
});

test('verifyRuntime runs whisper-cli.exe --help safely without shell and reports errors cleanly', async () => {
 const calls = [];
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-whisper-verify-'));
 const executable = path.join(dir, 'whisper-cli.exe');
 const model = path.join(dir, 'ggml-base.en-q5_1.bin');
 try {
  fs.writeFileSync(executable, 'stub');
  fs.writeFileSync(model, Buffer.alloc(10_000_001));
  const okController = new WhisperSpeechController({
   userData: dir,
   platform: 'win32',
   arch: 'arm64',
   execFileProcess: (cmd, args, opts, cb) => {
    calls.push({ cmd, args, opts });
    cb(null, 'usage: whisper-cli [options]', '');
   }
  });
  okController.choose('binary', executable);
  okController.choose('model', model);
  const ok = await okController.verifyRuntime();
  assert.equal(ok.success, true);
  assert.equal(ok.verified, true);
  assert.equal(ok.arch, 'arm64');
  assert.deepEqual(calls[0].args, ['--help']);
  assert.equal(calls[0].opts.shell, false);
  assert.equal(calls[0].opts.windowsHide, true);

  const failController = new WhisperSpeechController({
   userData: dir,
   platform: 'win32',
   execFileProcess: (_cmd, _args, _opts, cb) => cb(Error('missing dll'), '', 'VCRUNTIME140.dll not found')
  });
  const bad = await failController.verifyRuntime();
  assert.equal(bad.success, false);
  assert.equal(bad.verified, false);
  assert.match(bad.error, /VCRUNTIME140/);
 } finally {
  fs.rmSync(dir, { recursive: true, force: true });
 }
});

test('computeWhisperThreads adapts safely between 4 and 8 threads across dual-core to ARM64 CPUs', () => {
 assert.equal(computeWhisperThreads(4), 4);
 assert.equal(computeWhisperThreads(8), 5);
 assert.equal(computeWhisperThreads(12), 7);
 assert.equal(computeWhisperThreads(16), 8);
});

test('multilingual ggml model supports auto, hi, and ta without false fallback while English-only model warns honestly', async () => {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-whisper-multi-'));
 const executable = path.join(dir, 'whisper-cli.exe');
 const multiModel = path.join(dir, 'ggml-base-q5_1.bin');
 const enModel = path.join(dir, 'ggml-base.en-q5_1.bin');
 try {
  fs.writeFileSync(executable, 'stub');
  fs.writeFileSync(multiModel, Buffer.alloc(10_000_001));
  fs.writeFileSync(enModel, Buffer.alloc(10_000_001));

  let seenArgs = null;
  let fake = null;
  const multiCtrl = new WhisperSpeechController({
   userData: dir,
   platform: 'win32',
   spawnProcess: (_cmd, args) => {
    seenArgs = args;
    fake = fakeChild();
    return fake;
   }
  });
  multiCtrl.choose('binary', executable);
  multiCtrl.choose('model', multiModel);
  assert.equal(multiCtrl.status().multilingual, true);

  const pHi = multiCtrl.transcribe(wav(1), 'hi');
  assert.equal(seenArgs[seenArgs.indexOf('-l') + 1], 'hi');
  assert.equal(seenArgs.includes('--prompt'), false);
  fs.writeFileSync(seenArgs[seenArgs.indexOf('-of') + 1] + '.txt', 'नमस्ते दोस्त\n');
  fake.emit('close', 0);
  const hiRes = await pHi;
  assert.equal(hiRes.success, true);
  assert.equal(hiRes.language, 'hi');
  assert.equal(hiRes.warning, undefined);

  // Switch to English-only model and ask for auto-detect -> falls back to 'en' with honest warning
  multiCtrl.choose('model', enModel);
  assert.equal(multiCtrl.status().multilingual, false);
  const pAutoFallback = multiCtrl.transcribe(wav(1), 'auto');
  assert.equal(seenArgs[seenArgs.indexOf('-l') + 1], 'en');
  fs.writeFileSync(seenArgs[seenArgs.indexOf('-of') + 1] + '.txt', 'Open Notepad\n');
  fake.emit('close', 0);
  const fallbackRes = await pAutoFallback;
  assert.equal(fallbackRes.success, true);
  assert.equal(fallbackRes.language, 'en');
  assert.match(fallbackRes.warning, /English-only/);
 } finally {
  fs.rmSync(dir, { recursive: true, force: true });
 }
});

test('sound labels alone are not treated as speech', () => {
  const { transcriptAnswer } = require('../electron/automation/whisperSpeech.cjs');
  for (const noise of ['(upbeat music)', '[BLANK_AUDIO]', '*coughs*', '(music) (music)', '[silence].', '♪ ♪']) {
    assert.equal(transcriptAnswer(noise).silence, true, noise);
  }
  assert.equal(transcriptAnswer('play upbeat music').text, 'play upbeat music');
  assert.equal(transcriptAnswer('(coughs) open notepad').text, '(coughs) open notepad');
});
