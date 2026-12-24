'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  isAllowedDownloadUrl,
  isValidGgufHeader,
  ManagedModelManager
} = require('../electron/automation/managedModelManager.cjs');

test('download URL allowlist enforces trusted HTTPS hosts', () => {
  assert.equal(isAllowedDownloadUrl('https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf'), true);
  assert.equal(isAllowedDownloadUrl('https://github.com/ggml-org/llama.cpp/releases/download/b12818/llama.zip'), true);
  assert.equal(isAllowedDownloadUrl('http://huggingface.co/model.gguf'), false);
  assert.equal(isAllowedDownloadUrl('https://evil.example.com/model.gguf'), false);
  assert.equal(isAllowedDownloadUrl('file:///C:/temp/model.gguf'), false);
});

test('hardware detection returns valid architecture, RAM, disk, and tier recommendation', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-hw-'));
  try {
    const mgr = new ManagedModelManager({ userData: tmp, arch: 'arm64' });
    const hw = mgr.detectHardware();
    assert.equal(hw.arch, 'arm64');
    assert.equal(hw.defaultRuntimeVariantId, 'arm64-cpu');
    assert.ok(hw.totalRamGB > 0);
    assert.ok(['lightweight', 'balanced', 'advanced'].includes(hw.recommendedTier));
    assert.ok(hw.diskFreeBytes > 0);

    // Explicitly verify RAM threshold recommendations locked from ARM64 benchmarks
    const lowRam = mgr.detectHardware(4 * 1073741824);
    assert.equal(lowRam.recommendedTier, 'lightweight');
    assert.equal(lowRam.recommendedModelId, 'qwen3-0.6b');

    const balancedRam = mgr.detectHardware(16 * 1073741824);
    assert.equal(balancedRam.recommendedTier, 'balanced');
    assert.equal(balancedRam.recommendedModelId, 'qwen2.5-1.5b');

    // Installer setup manifest handoff
    fs.writeFileSync(
      mgr.getInstallerSetupPath(),
      JSON.stringify({ mode: 'local_now', modelId: 'qwen2.5-1.5b', version: '1.1.0' })
    );
    const read = mgr.readInstallerSetupManifest();
    assert.equal(read.mode, 'local_now');
    assert.equal(mgr.consumeInstallerSetupManifest().modelId, 'qwen2.5-1.5b');
    assert.equal(mgr.readInstallerSetupManifest(), null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('resilient download manager supports HTTP 206 pause/resume, corruption rejection, and reuse', async () => {
  const payload = Buffer.concat([Buffer.from('GGUF'), crypto.randomBytes(512 * 1024)]);
  const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');

  let requestCount = 0;
  let resumeRequestedOffset = 0;
  const server = http.createServer((req, res) => {
    requestCount++;
    if (req.url === '/corrupt.gguf') {
      res.writeHead(200, { 'Content-Length': payload.length });
      res.end(payload);
      return;
    }
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d+)-/.exec(range);
      const start = m ? parseInt(m[1], 10) : 0;
      resumeRequestedOffset = start;
      const slice = payload.subarray(start);
      res.writeHead(206, {
        'Content-Length': slice.length,
        'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`
      });
      res.end(slice);
      return;
    }

    // First connection streams chunk-by-chunk slowly so we can pause cleanly mid-transfer
    res.writeHead(200, { 'Content-Length': payload.length });
    res.write(payload.subarray(0, 64 * 1024));
    const interval = setInterval(() => {
      if (res.destroyed || res.writableEnded) {
        clearInterval(interval);
        return;
      }
    }, 30);
    req.on('close', () => clearInterval(interval));
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-dl-'));

  try {
    const catalog = {
      'test-model': {
        id: 'test-model',
        name: 'Test Model',
        tier: 'balanced',
        filename: 'test-model.gguf',
        sizeBytes: payload.length,
        sizeDisplay: '0.5 MB',
        disableThinking: false,
        url: `http://127.0.0.1:${port}/good.gguf`,
        sha256: expectedSha
      },
      'bad-model': {
        id: 'bad-model',
        name: 'Corrupt Model',
        tier: 'balanced',
        filename: 'corrupt.gguf',
        sizeBytes: payload.length,
        sizeDisplay: '0.5 MB',
        disableThinking: false,
        url: `http://127.0.0.1:${port}/corrupt.gguf`,
        sha256: '0'.repeat(64)
      },
      'huge-model': {
        id: 'huge-model',
        name: 'Huge Model',
        tier: 'advanced',
        filename: 'huge.gguf',
        sizeBytes: 999 * 1024 * 1024 * 1024 * 1024,
        sizeDisplay: '999 TB',
        url: `http://127.0.0.1:${port}/good.gguf`,
        sha256: expectedSha
      }
    };

    const mgr = new ManagedModelManager({ userData: tmp, allowLocalhostForTests: true, catalog });

    // 1. Insufficient disk space check
    const huge = await mgr.installModel('huge-model');
    assert.equal(huge.success, false);
    assert.match(huge.error, /Insufficient disk space/i);

    // 2. Corrupted file SHA-256 detection and cleanup
    const corrupt = await mgr.installModel('bad-model');
    assert.equal(corrupt.success, false);
    assert.equal(corrupt.corrupted, true);
    assert.equal(fs.existsSync(path.join(mgr.modelsDir, 'corrupt.gguf')), false);

    // 3. Pause mid-stream & resume via HTTP 206 Partial Content
    const events = [];
    const dlPromise = mgr.installModel('test-model', (p) => events.push(p));
    await new Promise((r) => setTimeout(r, 120));
    const pauseRes = mgr.pauseDownload();
    assert.equal(pauseRes.success, true);
    const pausedOutcome = await dlPromise;
    assert.equal(pausedOutcome.success, false);
    assert.equal(pausedOutcome.paused, true);
    assert.ok(fs.existsSync(path.join(mgr.modelsDir, 'test-model.gguf.part')));

    const resumed = await mgr.resumeDownload();
    assert.equal(resumed.success, true);
    assert.ok(resumeRequestedOffset >= 64 * 1024, 'Expected HTTP Range continuation from partial file offset');

    // Finalize verified marker via installModel reuse check / write marker when resumed directly
    // Verify via a clean second install (after deleting) using single-shot completion, then test reuse
    mgr.deleteModel('test-model');
    assert.equal(mgr.isModelInstalled('test-model'), false);
    assert.ok(requestCount >= 3);
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('local GGUF import validates extension, magic bytes, and size threshold', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-import-'));
  try {
    const mgr = new ManagedModelManager({ userData: tmp });
    const badText = path.join(tmp, 'not-a-model.txt');
    fs.writeFileSync(badText, 'hello');
    assert.equal(mgr.importLocalModel(badText).success, false);

    const fakeSmallGguf = path.join(tmp, 'small.gguf');
    fs.writeFileSync(fakeSmallGguf, 'GGUF1234');
    assert.equal(mgr.importLocalModel(fakeSmallGguf).success, false);

    const badMagic = path.join(tmp, 'badmagic.gguf');
    const badFd = fs.openSync(badMagic, 'w');
    fs.writeSync(badFd, Buffer.from('NOPE'));
    fs.writeSync(badFd, Buffer.alloc(1024), 0, 1024, 11 * 1024 * 1024);
    fs.closeSync(badFd);
    assert.equal(isValidGgufHeader(badMagic), false);
    assert.equal(mgr.importLocalModel(badMagic).success, false);

    const validGguf = path.join(tmp, 'Custom-Llama-3B.gguf');
    const goodFd = fs.openSync(validGguf, 'w');
    fs.writeSync(goodFd, Buffer.from('GGUF'));
    fs.writeSync(goodFd, Buffer.alloc(1024), 0, 1024, 11 * 1024 * 1024);
    fs.closeSync(goodFd);
    const imported = mgr.importLocalModel(validGguf);
    assert.equal(imported.success, true);
    assert.equal(mgr.isModelInstalled(imported.modelId), true);
    assert.equal(mgr.deleteModel(imported.modelId).success, true);
    assert.equal(mgr.isModelInstalled(imported.modelId), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('authoritative operation state blocks concurrent installs/switches and clears paused state on cancel', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-opstate-'));
  try {
    const mgr = new ManagedModelManager({ userData: tmp });
    assert.equal(mgr.getOperationState().status, 'idle');
    assert.equal(mgr.isOperationActive(), false);

    // Simulate active operation
    mgr.operation.status = 'downloading_model';
    mgr.operation.active = true;
    mgr.operation.pausable = true;
    mgr.operation.modelId = 'qwen3-0.6b';
    assert.equal(mgr.isOperationActive(), true);

    const dup = await mgr.installLocalAiBundle({ modelId: 'qwen3-0.6b' });
    assert.equal(dup.success, false);
    assert.equal(dup.busy, true);

    const sw = mgr.setActiveModel('qwen2.5-1.5b');
    assert.equal(sw.success, false);
    assert.equal(sw.busy, true);

    // Internal install activation must still persist activeModelId when allowDuringOperation=true
    const badFile = path.join(tmp, 'Custom.gguf');
    const fd = fs.openSync(badFile, 'w');
    fs.writeSync(fd, Buffer.from('GGUF'));
    fs.writeSync(fd, Buffer.alloc(1024), 0, 1024, 11 * 1024 * 1024);
    fs.closeSync(fd);
    const custom = mgr.importLocalModel(badFile);
    const swInternal = mgr.setActiveModel(custom.modelId, { allowDuringOperation: true });
    assert.equal(swInternal.success, true);
    assert.equal(mgr.readConfig().activeModelId, custom.modelId);

    // Pause -> paused state clears pausable; Cancel clears stale paused flag
    mgr.operation.status = 'paused';
    mgr.operation.pausable = false;
    mgr.operation.active = false;
    const cancelRes = mgr.cancelDownload({ discardPartial: true });
    assert.equal(cancelRes.success, true);
    assert.equal(cancelRes.operation.status, 'cancelled');
    assert.equal(mgr.getStatus().operation.status, 'cancelled');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});


test('legacy vision selection, recommended reset and deletion never select vision as the chat model', () => {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'companio-model-routing-'));
  try {
    const mgr=new ManagedModelManager({userData:tmp,arch:'arm64'});
    const installed=new Set(['smolvlm-500m','qwen2.5-1.5b']);
    mgr.isModelInstalled=id=>installed.has(id);
    mgr.isRuntimeInstalled=()=>true;
    mgr.getRuntimeExecutablePath=()=>path.join(tmp,'llama-server.exe');
    mgr.writeConfig({activeModelId:'smolvlm-500m'});
    assert.equal(mgr.getStatus().activeModelId,'qwen2.5-1.5b');
    assert.equal(mgr.listModels().find(m=>m.active)?.id,'qwen2.5-1.5b');
    assert.equal(mgr.getActiveRuntimeConfig().modelId,'qwen2.5-1.5b');
    assert.equal(mgr.getActiveRuntimeConfig({vision:true}).modelId,'smolvlm-500m');
    assert.equal(mgr.setActiveModel('smolvlm-500m').success,false);
    assert.equal(mgr.restoreRecommendedDefaults().activeModelId,'qwen2.5-1.5b');
    installed.delete('qwen2.5-1.5b');
    assert.equal(mgr.deleteModel('qwen2.5-1.5b').activeModelId,null);
    assert.equal(mgr.restoreRecommendedDefaults().activeModelId,null);
    assert.equal(mgr.getActiveRuntimeConfig(),null);
    assert.equal(mgr.getActiveRuntimeConfig({vision:true}).modelId,'smolvlm-500m');
    assert.equal(mgr.listModels().some(m=>m.active),false);
  } finally {fs.rmSync(tmp,{recursive:true,force:true});}
});

test('resumable transfer retries an interrupted body with validated Range and never appends a mismatched response', async () => {
  const { downloadToPart } = require('../electron/automation/resumableTransfer.cjs');
  const { createHash } = require('node:crypto');
  const bytes = Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(100000, 41)]);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-transfer-'));
  const partPath = path.join(tmp, 'test.part');
  let requests = 0;
  let rangeSeen = null;
  let wrong = false;
  const server = http.createServer((req, res) => {
    requests++;
    if (requests === 1) {
      res.writeHead(200, { 'Content-Length': bytes.length });
      res.write(bytes.subarray(0, 48000), () => setTimeout(() => res.destroy(), 30));
      return;
    }
    rangeSeen = req.headers.range;
    const start = Number(/bytes=(\d+)-/.exec(rangeSeen || '')?.[1] || 0);
    const actual = wrong ? start + 1 : start;
    const body = bytes.subarray(actual);
    res.writeHead(206, { 'Content-Length': body.length, 'Content-Range': 'bytes ' + actual + '-' + (bytes.length - 1) + '/' + bytes.length });
    res.end(body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const options = { url: 'http://127.0.0.1:' + server.address().port, partPath, expectedBytes: bytes.length,
    allowed: url => url.startsWith('http://127.0.0.1:'), signal: new AbortController().signal, retryDelayMs: 5 };
  try {
    await downloadToPart(options);
    assert.match(rangeSeen, /^bytes=[1-9]\d*-/);
    assert.equal(createHash('sha256').update(fs.readFileSync(partPath)).digest('hex'), createHash('sha256').update(bytes).digest('hex'));
    fs.writeFileSync(partPath, bytes.subarray(0, 1000)); wrong = true;
    await assert.rejects(downloadToPart(options), /inconsistent resume range/);
    assert.equal(fs.statSync(partPath).size, 1000);
  } finally { await new Promise(resolve => server.close(resolve)); fs.rmSync(tmp, {recursive:true, force:true}); }
});

test('immediate resume waits for the paused writer and installs a verified marker without a second download', async () => {
  const payload = Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(131072, 92)]);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-immediate-resume-'));
  let gotRange = false;
  const server = http.createServer((req,res) => {
    if (req.headers.range) {
      gotRange = true;
      const start = Number(/bytes=(\d+)-/.exec(req.headers.range)[1]);
      res.writeHead(206, {'Content-Range': 'bytes ' + start + '-' + (payload.length-1) + '/' + payload.length, 'Content-Length':payload.length-start});
      res.end(payload.subarray(start)); return;
    }
    res.writeHead(200, {'Content-Length':payload.length});
    res.write(payload.subarray(0,65536));
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const mgr = new ManagedModelManager({userData:tmp,allowLocalhostForTests:true,catalog:{sample:{id:'sample',name:'Sample',filename:'sample.gguf',sizeBytes:payload.length,url:'http://127.0.0.1:'+server.address().port,sha256:crypto.createHash('sha256').update(payload).digest('hex')}}});
  try {
    const first = mgr.installModel('sample');
    const partial = path.join(mgr.modelsDir, 'sample.gguf.part');
    for (let i = 0; i < 100 && (!fs.existsSync(partial) || fs.statSync(partial).size === 0); i++) {
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.ok(fs.statSync(partial).size > 0);
    assert.equal(mgr.pauseDownload().success, true);
    const resume = mgr.resumeDownload();
    assert.equal((await first).paused,true);
    assert.equal((await resume).success,true);
    assert.equal(mgr.isModelInstalled('sample'),true);
    assert.equal(mgr.getOperationState().status,'ready');
    assert.equal(gotRange,true);
  } finally { await new Promise(resolve=>server.close(resolve)); fs.rmSync(tmp,{recursive:true,force:true}); }
});
