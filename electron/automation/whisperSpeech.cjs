'use strict';
// Offline speech-to-text using either a verified, installer-bundled whisper.cpp
// runtime or explicitly configured user-owned speech files.
// No speech executable is run until the user activates the microphone.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn, execFile } = require('node:child_process');

const MAX_WAV_BYTES = 16 * 1024 * 1024;
const MAX_TRANSCRIPT = 4000; // two minutes of speech
const MAX_INFERENCE_MS = 90000;
const SERVER_IDLE_MS = 10 * 60 * 1000; // then the model's memory is freed
const WHISPER_INDIAN_ENGLISH_PROMPT = 'Companio, Sparky, Boba, YouTube, Spotify, Notepad, Calculator, CarryMinati, lo-fi, volume, brightness, timer, reminder, arre yaar, bhai, ChatGPT, Claude, Gemini, Chrome, Microsoft Edge.';
const SUPPORTED_WHISPER_LANGUAGES = new Set(['en', 'auto', 'hi', 'ta']);

function isMultilingualModelFile(filePath) {
  if (typeof filePath !== 'string' || !filePath) return false;
  const base = path.basename(filePath).toLowerCase();
  if (/\.en(?:[.-]|$)/.test(base)) return false;
  return /^ggml-[a-z0-9_.-]+\.bin$/.test(base);
}

function computeWhisperThreads(cpuCount) {
  const detected = Number.isFinite(cpuCount) && cpuCount > 0
    ? cpuCount
    : (Array.isArray(os.cpus()) ? os.cpus().length : 4);
  return Math.max(4, Math.min(8, Math.floor((detected || 4) * 0.65)));
}

// whisper.cpp always analyses a 30 second window, and that is most of the wait
// on a processor. Analysing only as much as was said (50 units a second, plus
// room) made short commands about three times faster with the same accuracy on
// the test clips. Longer recordings use the full window.
function audioContext(waveBytes) {
  const seconds = Math.max(0, waveBytes - 44) / 32000;
  return Math.max(512, Math.min(1500, Math.ceil(seconds * 50) + 128));
}

// A port nothing else is using, so the server can't be guessed at a fixed address.
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
}

function transcriptAnswer(value) {
  const transcript = String(value).replace(/\s+/g, ' ').trim();
  // A reply made only of sound labels, such as "(upbeat music)" or "[BLANK_AUDIO]", is not speech.
  if (!transcript.replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|[\s.,!?\u2026\u266a\u266b-]+/g, '')) return { success: true, silence: true, text: '' };
  if (transcript.length > MAX_TRANSCRIPT) throw Error('Whisper returned an unexpectedly long transcript.');
  return { success: true, text: transcript };
}

function validateWave(input) {
  if (!(input instanceof Uint8Array) || input.byteLength < 46 ||
      input.byteLength > MAX_WAV_BYTES) throw Error('Invalid or oversized microphone recording.');
  const data = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (data.toString('ascii',0,4) !== 'RIFF' || data.toString('ascii',8,12) !== 'WAVE' ||
      data.toString('ascii',12,16) !== 'fmt ' || data.readUInt32LE(16) !== 16 ||
      data.readUInt16LE(20) !== 1 || data.readUInt16LE(22) !== 1 ||
      data.readUInt32LE(24) !== 16000 || data.readUInt16LE(34) !== 16 ||
      data.toString('ascii',36,40) !== 'data' ||
      data.readUInt32LE(40) + 44 !== data.byteLength ||
      data.readUInt32LE(4) + 8 !== data.byteLength) {
    throw Error('Speech recording must be mono 16 kHz 16-bit PCM WAV.');
  }
  if (data.readUInt32LE(40) < 3200) throw Error('Recording is too short to transcribe.');
  return data;
}

function safeSelection(kind, file, fileSystem = fs) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || file.length > 1024 ||
      /[\u0000-\u001f]/.test(file)) throw Error('Select an absolute local file.');
  const name = path.basename(file).toLowerCase();
  if (kind === 'binary' && name !== 'whisper-cli.exe') {
    throw Error('Select the official whisper.cpp whisper-cli.exe executable.');
  }
  if (kind === 'model' && !/^ggml-[a-z0-9_.-]+\.bin$/.test(name)) {
    throw Error('Select a whisper.cpp ggml-*.bin speech model.');
  }
  const stat = fileSystem.statSync(file);
  if (!stat.isFile() || (kind === 'model' && (stat.size < 10_000_000 || stat.size > 5_000_000_000)) ||
      (kind === 'binary' && stat.size > 200_000_000)) throw Error('The selected speech file is invalid.');
  return path.resolve(file);
}

class WhisperSpeechController {
  constructor({userData, spawnProcess = spawn, execFileProcess = execFile, fileSystem = fs, platform = process.platform,
    arch = process.arch, timeoutMs = MAX_INFERENCE_MS, bundledRoot = null} = {}) {
    if (typeof userData !== 'string' || !path.isAbsolute(userData)) throw Error('Missing application data directory.');
    this.userData = userData;
    this.spawnProcess = spawnProcess;
    this.execFileProcess = execFileProcess;
    this.fileSystem = fileSystem;
    this.platform = platform;
    this.arch = arch;
    this.timeoutMs = timeoutMs;
    this.configPath = path.join(userData, 'whisper-speech.json');
    this.bundledRoot = typeof bundledRoot === 'string' && path.isAbsolute(bundledRoot) ? bundledRoot : null;
    this.active = null;
    this.server = null;
  }

  // whisper-server keeps the model in memory between commands, which saves
  // loading it every time. Without it, each recording runs whisper-cli once.
  hasServer(config) {
    return this.fileSystem.existsSync(path.join(path.dirname(config.binary), 'whisper-server.exe'));
  }

  async startServer(config, language = 'en') {
    if (!this.hasServer(config)) return null;
    const lang = isMultilingualModelFile(config.model) && SUPPORTED_WHISPER_LANGUAGES.has(language) ? language : 'en';
    const binary = path.join(path.dirname(config.binary), 'whisper-server.exe');
    const key = binary + '|' + config.model + '|' + lang;
    if (this.server?.key === key) return this.server.ready;
    this.stopServer();
    const server = { key, child: null, timer: null };
    this.server = server;
    server.ready = (async () => {
      const port = await freePort();
      server.child = this.spawnProcess(binary,
        ['-m', config.model, '-l', lang, '-ng', '-nt', '-t', String(computeWhisperThreads()), '--host', '127.0.0.1', '--port', String(port)],
        { windowsHide: true, stdio: 'ignore', shell: false, cwd: path.dirname(binary) });
      let ended = false;
      const gone = () => { ended = true; if (this.server === server) this.server = null; };
      server.child.once('error', gone);
      server.child.once('close', gone);
      const url = 'http://127.0.0.1:' + port;
      for (let attempt = 0; attempt < 100 && !ended; attempt++) {
        try { await fetch(url + '/', { signal: AbortSignal.timeout(1000) }); return url; }
        catch { await new Promise(resolve => setTimeout(resolve, 200)); }
      }
      throw Error('The speech server did not start.');
    })().catch(() => { if (this.server === server) this.stopServer(); return null; });
    return server.ready;
  }

  // Loads the model while the user is still talking. Nothing is transcribed.
  warm() {
    const config = this.platform === 'win32' && !this.active ? this.readConfig() : null;
    if (config) void this.startServer(config).then(() => this.idleLater());
    return { success: true };
  }

  idleLater() {
    const server = this.server;
    if (!server) return;
    clearTimeout(server.timer);
    server.timer = setTimeout(() => this.stopServer(), SERVER_IDLE_MS);
    server.timer.unref?.();
  }

  stopServer() {
    const server = this.server;
    this.server = null;
    if (!server) return;
    clearTimeout(server.timer);
    try { server.child?.kill(); } catch {}
  }

  // Returns null when the server can't be used, so whisper-cli takes over.
  async transcribeLoaded(config, data, language = 'en') {
    const lang = isMultilingualModelFile(config.model) && SUPPORTED_WHISPER_LANGUAGES.has(language) ? language : 'en';
    const abort = new AbortController();
    const job = { cancelled: false, cancel: () => { job.cancelled = true; abort.abort(); } };
    this.active = job;
    const cancelled = { success: false, cancelled: true, error: 'Whisper listening cancelled.' };
    try {
      const url = await this.startServer(config, lang);
      if (job.cancelled) return cancelled;
      if (!url) return null;
      const form = new FormData();
      form.set('file', new Blob([data]), 'recording.wav');
      form.set('response_format', 'json');
      form.set('audio_ctx', String(audioContext(data.length)));
      form.set('language', lang);
      if (lang === 'en' || lang === 'auto') {
        form.set('prompt', WHISPER_INDIAN_ENGLISH_PROMPT);
      }
      const reply = await fetch(url + '/inference', { method: 'POST', body: form,
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(this.timeoutMs)]) });
      const body = await reply.json();
      if (!reply.ok || typeof body.text !== 'string') throw Error('Unreadable reply from the speech server.');
      return { ...transcriptAnswer(body.text), language: lang === 'auto' ? 'auto' : lang };
    } catch {
      if (job.cancelled) return cancelled;
      this.stopServer();
      return null;
    } finally {
      if (this.active === job) this.active = null;
      this.idleLater();
    }
  }

  bundledSelections() {
    if (this.platform !== 'win32' || !this.bundledRoot) return {binary:null,model:null};
    try {
      // Both artifacts must be present; a partial installer must never
      // trigger an executable without its matching speech model.
      const binary=safeSelection('binary',path.join(this.bundledRoot,'Release','whisper-cli.exe'),this.fileSystem);
      const model=safeSelection('model',path.join(this.bundledRoot,'ggml-base.en-q5_1.bin'),this.fileSystem);
      return {binary,model};
    } catch{return {binary:null,model:null};}
  }

  selections() {
    let obj = {};
    try {obj=JSON.parse(this.fileSystem.readFileSync(this.configPath,'utf8'));}
    catch { /* No user overrides, use verified bundled runtime if present. */ }
    const bundled=this.bundledSelections();
    const valid=kind=>{
      try{return safeSelection(kind,obj[kind],this.fileSystem);}
      catch{return bundled[kind];}
    };
    return {binary:valid('binary'),model:valid('model')};
  }

  readConfig() {
    const selected=this.selections();
    return selected.binary && selected.model ? selected : null;
  }

  status() {
    const selected=this.selections();
    const configured=!!selected.binary && !!selected.model && this.platform==='win32';
    const multilingual = selected.model ? isMultilingualModelFile(selected.model) : false;
    return {
      supported: this.platform === 'win32',
      arch: this.arch,
      configured,
      multilingual,
      busy: !!this.active,
      executable: selected.binary ? path.basename(selected.binary) : null,
      model: selected.model ? path.basename(selected.model) : null,
      message: configured
        ? (multilingual
            ? 'Offline multilingual voice is ready (English, Hindi, Tamil). Audio stays on this computer.'
            : (this.bundledSelections().binary
                ? 'Offline voice is ready (English). Audio stays on this computer.'
                : 'Local whisper.cpp is configured (English). Audio stays on this computer.'))
        : !selected.binary ? 'Select whisper-cli.exe from the official Windows whisper.cpp release.'
        : 'Choose or download a GGML speech model to finish setup.'
    };
  }

  verifyRuntime() {
    if (this.platform !== 'win32') {
      return Promise.resolve({ success: false, verified: false, error: 'Whisper runtime check is supported on Windows only.' });
    }
    const config = this.readConfig();
    if (!config) {
      return Promise.resolve({ success: false, verified: false, error: 'Set up both whisper-cli.exe and a GGML speech model first.' });
    }
    return new Promise((resolve) => {
      this.execFileProcess(
        config.binary,
        ['--help'],
        { windowsHide: true, shell: false, timeout: 8000, maxBuffer: 256 * 1024, cwd: path.dirname(config.binary) },
        (error, stdout, stderr) => {
          const text = String(stdout || stderr || '').trim();
          if (error) {
            resolve({
              success: false,
              verified: false,
              arch: this.arch,
              error: 'whisper-cli.exe failed runtime check: ' + String(stderr || error.message || '').slice(0, 160)
            });
            return;
          }
          resolve({
            success: true,
            verified: true,
            arch: this.arch,
            executable: path.basename(config.binary),
            model: path.basename(config.model),
            output: text.slice(0, 160)
          });
        }
      );
    });
  }

  choose(kind, selectedPath) {
    if (!['binary','model'].includes(kind)) return {success:false,error:'Unknown speech file type.'};
    try {
      if (this.active) throw Error('Stop listening before changing speech files.');
      if (this.platform !== 'win32') throw Error('Local Whisper setup is available in Windows desktop builds.');
      const file = safeSelection(kind, selectedPath,this.fileSystem);
      this.stopServer();
      const existing = (()=>{try{return JSON.parse(this.fileSystem.readFileSync(this.configPath,'utf8'));}catch{return {};}})();
      const next={...existing,[kind]:file};
      this.fileSystem.mkdirSync(this.userData,{recursive:true});
      const temporary=this.configPath+'.tmp';
      try {
        this.fileSystem.writeFileSync(temporary,JSON.stringify(next),{mode:0o600});
        this.fileSystem.renameSync(temporary,this.configPath);
      } finally {
        try{this.fileSystem.unlinkSync(temporary);}catch{}
      }
      return {success:true,...this.status()};
    } catch(error) {return {success:false,error:error.message||'Could not configure local Whisper.'};}
  }

  async transcribe(wav, language='en') {
    if (this.platform !== 'win32') return {success:false,error:'Local Whisper is supported on Windows only.'};
    if (this.active) return {success:false,error:'Whisper transcription is already running.'};
    const config=this.readConfig();
    if(!config) return {success:false,error:'Set up the whisper.cpp executable and model in Voice Settings first.'};
    const requestedLang = typeof language === 'string' ? language.toLowerCase().trim() : 'en';
    if (!SUPPORTED_WHISPER_LANGUAGES.has(requestedLang)) {
      return {success:false,error:'This speech mode supports English, Hindi, Tamil, and auto-detect only.'};
    }
    const multilingual = isMultilingualModelFile(config.model);
    let effectiveLang = requestedLang;
    let fallbackWarning;
    if (requestedLang !== 'en' && !multilingual) {
      effectiveLang = 'en';
      fallbackWarning = 'Installed Whisper model (' + path.basename(config.model) + ') is English-only; install Multilingual Base in Voice Settings for Hindi, Tamil, or auto-detect.';
    }
    let data;
    try {data=validateWave(wav);}catch(error){return {success:false,error:error.message};}
    if (this.hasServer(config)) {
      const quick = await this.transcribeLoaded(config, data, requestedLang);
      if (quick) return quick.success && fallbackWarning ? { ...quick, warning: fallbackWarning } : quick;
    }
    const folder=this.fileSystem.mkdtempSync(path.join(os.tmpdir(),'companio-whisper-'));
    const audio=path.join(folder,'recording.wav');
    const output=path.join(folder,'transcript');
    try {
      this.fileSystem.writeFileSync(audio,data,{flag:'wx'});
      return await new Promise(resolve=>{
        let child, timer, settled=false, stderr='';
        const finish=(answer)=>{
          if(settled)return;
          settled=true;clearTimeout(timer);
          if(this.active?.child===child)this.active=null;
          try{this.fileSystem.rmSync(folder,{recursive:true,force:true});}catch{}
          resolve(answer);
        };
        try {
          const cliArgs = [
            '-m',config.model,'-f',audio,'-l',effectiveLang,'-ng','-otxt','-of',output,'-t',String(computeWhisperThreads()),
            '-ac',String(audioContext(data.length))
          ];
          if (effectiveLang === 'en' || effectiveLang === 'auto') {
            cliArgs.push('-nt', '--prompt', WHISPER_INDIAN_ENGLISH_PROMPT);
          } else {
            cliArgs.push('-nt');
          }
          child=this.spawnProcess(config.binary, cliArgs,
            {windowsHide:true,stdio:['ignore','pipe','pipe'],shell:false,cwd:path.dirname(config.binary)});
        } catch(error){finish({success:false,error:'Could not start whisper.cpp: '+error.message});return;}
        this.active={child,cancel:()=>{
          try{child.kill();}catch{}
          finish({success:false,cancelled:true,error:'Whisper listening cancelled.'});
        }};
        child.stdout.on('data',()=>{}); // Printed text is not authoritative: read the output file.
        child.stderr.on('data',bytes=>{stderr=(stderr+bytes.toString()).slice(-600);});
        child.once('error',error=>finish({success:false,error:'whisper.cpp could not start: '+error.message}));
        child.once('close',code=>{
          if(settled)return;
          if(code!==0){finish({success:false,error:'whisper.cpp exited with code '+code+'. '+stderr.slice(0,160)});return;}
          try {
            const value=this.fileSystem.readFileSync(output+'.txt','utf8').trim();
            const transcript=value.replace(/\s+/g,' ').trim();
            if(transcriptAnswer(transcript.slice(0,MAX_TRANSCRIPT)).silence){
              finish({success:true,silence:true,text:''});return;
            }
            if(transcript.length>MAX_TRANSCRIPT) throw Error('Whisper returned an unexpectedly long transcript.');
            // Whisper CPP does not report a comparable calibrated confidence.
            // Never invent one to activate hands-free execution.
            const detected = (() => {
              const langLine = stderr.match(/auto-detected language:\s*([a-z]{2})/i);
              if (langLine && effectiveLang === 'auto') return langLine[1].toLowerCase();
              return effectiveLang;
            })();
            finish({
              success:true,
              text:transcript,
              language:detected,
              ...(fallbackWarning ? {warning:fallbackWarning} : {})
            });
          }catch(error){finish({success:false,error:'Could not verify Whisper transcript: '+error.message});}
        });
        timer=setTimeout(()=>{
          try{child.kill();}catch{}
          finish({success:false,error:'Whisper transcription timed out. Try a smaller model or Windows dictation.'});
        },this.timeoutMs);
      });
    } catch(error) {
      try{this.fileSystem.rmSync(folder,{recursive:true,force:true});}catch{}
      return {success:false,error:error.message||'Whisper speech recording failed.'};
    }
  }

  cancel() {
    if (!this.active) return {success:true,cancelled:false};
    this.active.cancel();
    return {success:true,cancelled:true};
  }
}
module.exports={WhisperSpeechController,transcriptAnswer,audioContext,validateWave,safeSelection,computeWhisperThreads,isMultilingualModelFile,MAX_WAV_BYTES};
