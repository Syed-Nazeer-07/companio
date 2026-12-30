'use strict';
// Native Windows acceptance tests using real pinned offline engines, never the
// mock servers or a microphone. Temporary model/profile files are removed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const zlib = require('node:zlib');
const { performance } = require('node:perf_hooks');
const { WhisperSpeechController, validateWave } = require('../electron/automation/whisperSpeech.cjs');
const { ManagedLlmRuntime } = require('../electron/automation/managedLlmRuntime.cjs');
const { ManagedModelManager } = require('../electron/automation/managedModelManager.cjs');

const root = path.resolve(__dirname, '..');
const norm = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function report(result) {
  console.log(JSON.stringify(result, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      '\n### Offline inference acceptance\n\n```json\n' + JSON.stringify(result, null, 2) + '\n```\n');
  }
}

async function voice(userData) {
  const fixture = fs.readFileSync(path.join(root, 'test', 'fixtures', 'offline-speech.wav.gz.b64'), 'utf8');
  const wav = zlib.gunzipSync(Buffer.from(fixture, 'base64'));
  assert.equal(crypto.createHash('sha256').update(wav).digest('hex'),
    'e6e65e92fe224ff234e3fabe5cfd9263ec06aa28ed5ff1ed2312000fe59a6b36', 'synthetic voice fixture was changed');
  validateWave(wav);
  const controller = new WhisperSpeechController({ userData, bundledRoot: path.join(root, 'build', 'bundled-voice', process.arch) });
  assert.equal(controller.status().configured, true, 'bundled offline speech engine and model must be available');
  const start = performance.now();
  try {
    const result = await controller.transcribe(wav, 'en');
    assert.equal(result.success, true, result.error);
    assert.equal(result.language, 'en');
    assert.match(norm(result.text), /\bopen\b.*\bcalculator\b/, 'must recognize the synthetic command: ' + result.text);
    report({ engine: 'whisper.cpp', architecture: process.arch, fixture: 'synthetic English command', transcript: result.text,
      durationMs: Math.round(performance.now() - start), result: 'passed' });
  } finally {
    controller.cancel();
    controller.stopServer(); // the model stays loaded otherwise, and the script never exits
  }
}

async function exerciseManagedComputerTask(runtime,config) {
  const {chromium}=require('playwright-core');
  const {BrowserInteraction}=require('../electron/automation/browserInteraction.cjs');
  const {UIAInteraction}=require('../electron/automation/uiaInteraction.cjs');
  const {createComputerAdapter,parseComputerTask,runComputerTask}=require('../electron/automation/computerTask.cjs');
  const server=http.createServer((_req,res)=>{
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end('<label for="q">Search</label><input id="q"><button id="go" onclick="document.getElementById(\'result\').textContent=document.getElementById(\'q\').value">Go</button><p id="result">Waiting</p>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let edge;
  try {
    edge=await chromium.launch({channel:'msedge',headless:true,timeout:30000});
    const page=await edge.newPage();
    await page.goto('http://127.0.0.1:'+server.address().port);
    const status=()=>({enabled:true,excludedApps:[]});
    const browser=new BrowserInteraction({controller:{activePage:page},status});
    const adapter=createComputerAdapter({uia:new UIAInteraction({status}),browser});
    const task=parseComputerTask('Computer task in browser: Enter "study session" in the Search field, then click Go.');
    const abort=new AbortController(), timeout=setTimeout(()=>abort.abort(),240000);
    try{
      const outcome=await runComputerTask(task,{adapter,signal:abort.signal,
        confirm:async message=>message!=='Is this task complete?'||await page.locator('#result').innerText()==='study session',
        decide:async options=>{
          const r=await runtime.chat({...options,runtimeConfig:config,temperature:0,maxTokens:240,stream:false,timeoutMs:45000});
          if(!r.success)throw Error(r.error);
          return r.reply;
        }
      });
      assert.equal(outcome.verified,true,JSON.stringify(outcome));
      assert.deepEqual(outcome.receipts.map(r=>r.action),['type','click']);
      assert.equal(await page.locator('#result').innerText(),'study session');
      return 'real local model planned and verified two real Edge actions';
    } finally{clearTimeout(timeout);}
  } finally{if(edge)await edge.close();server.close();}
}

async function model(userData) {
  const runtime = new ManagedLlmRuntime({ startupTimeoutMs: 90000, requestTimeoutMs: 120000 });
  const manager = new ManagedModelManager({ userData, runtime });
  const start = performance.now();
  let lastStage;
  try {
    // Test the actual recommended conversational model and native CPU worker.
    const installed = await manager.installLocalAiBundle({
      modelId: manager.defaultModelId, variantId: process.arch + '-cpu'
    }, state => {
      if (state.stage !== lastStage) {
        lastStage = state.stage;
        console.log('Managed AI stage: ' + state.stage);
      }
    });
    assert.equal(installed.success, true, installed.error || 'managed AI setup failed');
    assert.equal(installed.health?.ok, true, installed.health?.error);
    const config = manager.getActiveRuntimeConfig();
    assert.equal(config?.modelId, manager.defaultModelId);
    assert.equal(config.backend, 'cpu');
    const setupMs = Math.round(performance.now() - start);
    const promptBase = { runtimeConfig: config, systemPrompt: 'Answer directly and accurately.', temperature: 0, maxTokens: 32 };
    const math = await runtime.chat({ ...promptBase, prompt: 'What is 2 plus 2? Reply with only the number.', stream: false });
    assert.equal(math.success, true, math.error);
    assert.match(norm(math.reply), /\b4\b|\bfour\b/, 'model did not answer the simple question: ' + math.reply);
    const pieces = [];
    const streamed = await runtime.chat({ ...promptBase, prompt: 'What color is a ripe banana? Reply with one word.', stream: true },
      chunk => pieces.push(chunk));
    assert.equal(streamed.success, true, streamed.error);
    assert.match(norm(streamed.reply), /\byellow\b/, 'model did not answer the factual question: ' + streamed.reply);
    assert.ok(pieces.length > 0, 'streaming must deliver actual visible text');
    assert.equal(pieces.join('').trim(), streamed.reply.trim(), 'stream and final answer disagree');
    // Interrupt real inference and demonstrate the next request remains usable.
    let requestedCancel = false;
    const stopped = await runtime.chat({ ...promptBase, prompt: 'Write a long explanation of how rainfall forms.', maxTokens: 240, stream: true },
      () => { if (!requestedCancel) requestedCancel = runtime.cancelActiveRequest(); });
    assert.ok(requestedCancel, 'real inference did not emit a cancellable token');
    assert.equal(stopped.cancelled, true, 'cancelled inference must not be reported as successful');
    assert.equal(stopped.success, false);
    const recovered = await runtime.chat({ ...promptBase, prompt: 'What is 3 plus 3? Reply with only the number.', stream: false });
    assert.equal(recovered.success, true, recovered.error);
    assert.match(norm(recovered.reply), /\b6\b|\bsix\b/);
    const computerTask = await exerciseManagedComputerTask(runtime,config);
    report({ engine: 'llama.cpp', architecture: process.arch, backend: config.backend, model: config.modelId,
      setupAndHealthMs: setupMs, nonStreamingMs: math.totalMs, streamingMs: streamed.totalMs,
      firstVisibleTokenMs: streamed.ttftMs, measuredGenerationTokensPerSecond: streamed.tokensPerSec,
      cancellationAndRecovery: 'passed', computerTask, result: 'passed' });
  } finally {
    await runtime.dispose();
  }
}

async function main() {
  const mode = process.argv[2];
  if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch) || !['voice', 'model'].includes(mode)) {
    throw Error('Run on native Windows x64 or ARM64: node scripts/test-offline-inference.cjs voice|model');
  }
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-inference-acceptance-'));
  try { await (mode === 'voice' ? voice(userData) : model(userData)); }
  finally { fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
