'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { McpClientManager, validateMcpUrl, MCP_TOOL_TIMEOUT_MS } = require('../electron/automation/mcpClient.cjs');
const { isFullscreenActive, parseNotificationState } = require('../electron/automation/fullscreenDetector.cjs');
const { RELEASE_API, isAllowedDownloadUrl, ReleaseUpdateChecker } = require('../electron/automation/releaseUpdateChecker.cjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeFakeSafeStorage(available = true) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from('ENC:' + plain.split('').reverse().join(''), 'utf8'),
    decryptString: (buf) => {
      const s = Buffer.from(buf).toString('utf8');
      if (!s.startsWith('ENC:')) throw new Error('bad cipher');
      return s.slice(4).split('').reverse().join('');
    }
  };
}

function jsonResponse(body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...(init.headers || {}) },
    ...init
  });
}

function makeReleasePayload(version, arch, bytes, sha256) {
  const name = `Companio-Setup-${version}-${arch}.exe`;
  const root = 'https://github.com/Syed-Nazeer-07/companio/releases';
  return [{
    tag_name: 'v' + version,
    draft: false,
    prerelease: version.includes('-rc.'),
    published_at: '2026-12-20T12:00:00Z',
    assets: [{
      name,
      state: 'uploaded',
      size: bytes.length,
      digest: 'sha256:' + sha256,
      browser_download_url: `${root}/download/v${version}/${name}`
    }]
  }];
}

test('validateMcpUrl enforces HTTPS remote policy, blocks SSRF targets, and gates localhost behind allowLocal', () => {
  assert.equal(MCP_TOOL_TIMEOUT_MS, 20000);
  assert.equal(
    validateMcpUrl('https://actionbridge-api-i8u3.onrender.com/mcp'),
    'https://actionbridge-api-i8u3.onrender.com/mcp'
  );

  // Remote HTTP rejected even when allowLocal is true.
  assert.throws(() => validateMcpUrl('http://example.com/mcp', false));
  assert.throws(() => validateMcpUrl('http://example.com/mcp', true));

  // Embedded credentials rejected.
  assert.throws(() => validateMcpUrl('https://user:pass@example.com/mcp', false));
  assert.throws(() => validateMcpUrl('http://user:pass@localhost:3000/mcp', true));

  // Private, loopback, link-local, mapped IPv6, and intranet hosts rejected.
  for (const blocked of [
    'https://localhost:3000/mcp',
    'https://127.0.0.1:3000/mcp',
    'https://127.0.0.2/mcp',
    'https://10.0.0.5/mcp',
    'https://192.168.1.25/mcp',
    'https://172.16.0.10/mcp',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]:3000/mcp',
    'https://[fc00::1]/mcp',
    'https://[fe80::1]/mcp',
    'https://[::ffff:127.0.0.1]/mcp',
    'https://printer.local/mcp',
    'https://intranet/mcp'
  ]) {
    assert.throws(() => validateMcpUrl(blocked, false), `expected ${blocked} to be rejected`);
  }

  // allowLocal permits ONLY strictly localhost or 127.0.0.1 (http or https).
  assert.equal(validateMcpUrl('http://localhost:3000/mcp', true), 'http://localhost:3000/mcp');
  assert.equal(validateMcpUrl('https://localhost:3000/mcp', true), 'https://localhost:3000/mcp');
  assert.equal(validateMcpUrl('http://127.0.0.1:8787/mcp', true), 'http://127.0.0.1:8787/mcp');
  assert.throws(() => validateMcpUrl('ftp://localhost:3000/mcp', true));
  assert.throws(() => validateMcpUrl('http://192.168.1.10:3000/mcp', true));
  assert.throws(() => validateMcpUrl('https://192.168.1.10:3000/mcp', true));
  assert.throws(() => validateMcpUrl('http://[::1]:3000/mcp', true));
  assert.throws(() => validateMcpUrl('http://127.0.0.2:3000/mcp', true));
});

test('McpClientManager encrypts bearer tokens, never writes plaintext, and fails closed without encryption', async (t) => {
  const dir = makeTempDir('companio-mcp-sec-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const secret = 'super-secret-bearer-token-12345';

  // Unavailable encryption refuses to save token or server config.
  const noEnc = new McpClientManager({
    userData: dir,
    secretStore: { safeStorageImpl: makeFakeSafeStorage(false) }
  });
  assert.throws(() => noEnc.addServer({
    id: 'ab-fail',
    name: 'ActionBridge',
    transport: 'http',
    url: 'https://actionbridge-api-i8u3.onrender.com/mcp',
    token: secret
  }), /encryption is unavailable/i);
  assert.equal(noEnc.listServers().length, 0);
  assert.equal(fs.existsSync(path.join(dir, 'companio_mcp_servers.json')), false);
  assert.equal(fs.existsSync(path.join(dir, 'companio_mcp_tokens.json')), false);

  // Available encryption stores encrypted ciphertext only.
  const withEnc = new McpClientManager({
    userData: dir,
    secretStore: { safeStorageImpl: makeFakeSafeStorage(true) }
  });
  const added = withEnc.addServer({
    id: 'ab-ok',
    name: 'ActionBridge',
    transport: 'http',
    url: 'https://actionbridge-api-i8u3.onrender.com/mcp',
    token: secret
  });
  assert.equal(added.hasToken, true);
  assert.equal('token' in added, false);

  const serversRaw = fs.readFileSync(path.join(dir, 'companio_mcp_servers.json'), 'utf8');
  const tokensRaw = fs.readFileSync(path.join(dir, 'companio_mcp_tokens.json'), 'utf8');
  assert.equal(serversRaw.includes(secret), false);
  assert.equal(tokensRaw.includes(secret), false);
  assert.match(tokensRaw, /cipherBase64/);

  // Removing server cleans up its encrypted token.
  assert.deepEqual(withEnc.removeServer('ab-ok'), { success: true, id: 'ab-ok' });
  const tokensAfter = JSON.parse(fs.readFileSync(path.join(dir, 'companio_mcp_tokens.json'), 'utf8'));
  assert.equal(Object.hasOwn(tokensAfter.tokens, 'ab-ok'), false);
  withEnc.dispose();
});

test('McpClientManager HTTP JSON-RPC supports JSON and SSE, reuses Mcp-Session-Id, and enforces readOnlyHint confirm gating', async (t) => {
  const dir = makeTempDir('companio-mcp-http-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const requests = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url, headers: init.headers, body });

    if (body.method === 'initialize') {
      return jsonResponse(
        { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26', serverInfo: { name: 'mock' } } },
        { headers: { 'mcp-session-id': 'sess-42' } }
      );
    }
    if (body.method === 'notifications/initialized') {
      return new Response(null, { status: 202 });
    }
    if (body.method === 'tools/list') {
      const ssePayload = [
        ': keepalive',
        'event: message',
        `data: ${JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            tools: [
              { name: 'get_status', description: 'Read status', annotations: { readOnlyHint: true } },
              { name: 'delete_item', description: 'Delete item', annotations: { readOnlyHint: false } }
            ]
          }
        })}`,
        ''
      ].join('\n');
      return new Response(ssePayload, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      });
    }
    if (body.method === 'tools/call') {
      return jsonResponse({
        jsonrpc: '2.0',
        id: body.id,
        result: { content: [{ type: 'text', text: `ran:${body.params.name}` }] }
      });
    }
    return new Response('unknown', { status: 404 });
  };

  const manager = new McpClientManager({
    userData: dir,
    secretStore: { safeStorageImpl: makeFakeSafeStorage(true) },
    fetchImpl
  });
  t.after(() => manager.dispose());

  manager.addServer({
    id: 'srv-1',
    name: 'ActionBridge',
    transport: 'http',
    url: 'https://actionbridge-api-i8u3.onrender.com/mcp',
    token: 'tok-abc-xyz'
  });

  const tools = await manager.discoverTools('srv-1');
  assert.equal(tools.length, 2);
  assert.equal(manager.listAllTools().length, 2);
  assert.equal(requests[0].headers.Authorization, 'Bearer tok-abc-xyz');
  assert.equal(requests[2].headers['Mcp-Session-Id'], 'sess-42');

  // Read-only tool bypasses confirmation completely.
  const roResult = await manager.callTool('srv-1', 'get_status', {});
  assert.equal(roResult.content[0].text, 'ran:get_status');

  // Mutating tool refuses when confirm is missing or declines.
  await assert.rejects(() => manager.callTool('srv-1', 'delete_item', { id: 1 }), /Approval is required/);
  let confirmCalls = 0;
  await assert.rejects(
    () => manager.callTool('srv-1', 'delete_item', { id: 1 }, async () => {
      confirmCalls += 1;
      return false;
    }),
    /declined/
  );
  assert.equal(confirmCalls, 1);

  // Confirm approving allows execution.
  const mutResult = await manager.callTool('srv-1', 'delete_item', { id: 1 }, async (ctx) => {
    assert.equal(ctx.toolName, 'delete_item');
    assert.equal(ctx.serverId, 'srv-1');
    return true;
  });
  assert.equal(mutResult.content[0].text, 'ran:delete_item');

  // Disabled server refuses discover and callTool.
  manager.toggleServer('srv-1', false);
  assert.equal(manager.listAllTools().length, 0);
  await assert.rejects(() => manager.discoverTools('srv-1'), /disabled/);
  await assert.rejects(() => manager.callTool('srv-1', 'get_status', {}, async () => true), /disabled/);
});

test('McpClientManager stdio transport completes JSON-RPC round-trip and disposes child cleanly', async (t) => {
  const dir = makeTempDir('companio-mcp-stdio-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const mockScript = [
    "const rl = require('node:readline').createInterface({ input: process.stdin });",
    'rl.on("line", (line) => {',
    '  const msg = JSON.parse(line);',
    '  if (msg.id === undefined) return;',
    '  if (msg.method === "initialize") {',
    '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-03-26" } }) + "\\n");',
    '  } else if (msg.method === "tools/list") {',
    '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "ping", description: "Ping", annotations: { readOnlyHint: true } }] } }) + "\\n");',
    '  } else if (msg.method === "tools/call") {',
    '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { ok: true, echo: msg.params.arguments } }) + "\\n");',
    '  }',
    '});'
  ].join('\n');

  const manager = new McpClientManager({ userData: dir });
  manager.addServer({
    id: 'stdio-1',
    name: 'MockStdio',
    transport: 'stdio',
    command: process.execPath,
    args: ['-e', mockScript]
  });

  const tools = await manager.discoverTools('stdio-1');
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, 'ping');

  const res = await manager.callTool('stdio-1', 'ping', { hello: 'world' });
  assert.deepEqual(res, { ok: true, echo: { hello: 'world' } });

  const session = manager.stdioSessions.get('stdio-1');
  assert.ok(session && session.child);
  manager.dispose();
  assert.equal(manager.stdioSessions.size, 0);
  assert.equal(session.closed, true);
});

test('fullscreenDetector parses states 1-7 and handles errors gracefully', async () => {
  const cases = [
    ['1', false, 'QUNS_NOT_PRESENT'],
    ['2', true, 'QUNS_BUSY'],
    ['3', true, 'QUNS_RUNNING_D3D_FULL_SCREEN'],
    ['4', true, 'QUNS_PRESENTATION_MODE'],
    ['5', false, 'QUNS_ACCEPTS_NOTIFICATIONS'],
    ['6', false, 'QUNS_QUIET_TIME'],
    ['7', false, 'QUNS_APP'],
    ['0', false, 'unknown'],
    ['8', false, 'unknown'],
    ['ERR:-2147467259', false, 'unknown'],
    ['', false, 'unknown'],
    ['not-a-number', false, 'unknown'],
    [null, false, 'unknown']
  ];
  for (const [input, fullscreen, state] of cases) {
    assert.deepEqual(parseNotificationState(input), { fullscreen, state });
  }

  assert.deepEqual(await isFullscreenActive(async () => ({ stdout: '3\r\n' })), {
    fullscreen: true,
    state: 'QUNS_RUNNING_D3D_FULL_SCREEN'
  });
  assert.deepEqual(await isFullscreenActive(async () => '5'), {
    fullscreen: false,
    state: 'QUNS_ACCEPTS_NOTIFICATIONS'
  });
  assert.deepEqual(await isFullscreenActive(async () => { throw new Error('ps failure'); }), {
    fullscreen: false,
    state: 'unknown'
  });
});

test('ReleaseUpdateChecker validates download hosts, verifies SHA-256 & byte count, and launches verified installer', async (t) => {
  const dir = makeTempDir('companio-update-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  assert.equal(isAllowedDownloadUrl('https://github.com/Syed-Nazeer-07/companio/releases/download/v1.1.0/a.exe'), true);
  assert.equal(isAllowedDownloadUrl('https://objects.githubusercontent.com/some/path'), true);
  assert.equal(isAllowedDownloadUrl('https://release-assets.githubusercontent.com/some/path'), true);
  assert.equal(isAllowedDownloadUrl('http://github.com/a'), false);
  assert.equal(isAllowedDownloadUrl('https://evil.example/a.exe'), false);
  assert.equal(isAllowedDownloadUrl('https://githubusercontent.com.evil.example/a.exe'), false);
  assert.equal(isAllowedDownloadUrl('https://user:pass@github.com/a.exe'), false);

  const payload = Buffer.from('companio-installer-payload-bytes-0123456789');
  const validHash = crypto.createHash('sha256').update(payload).digest('hex');
  const releaseData = makeReleasePayload('1.1.0-rc.50', 'arm64', payload, validHash);
  const launched = [];
  const progressEvents = [];

  const checker = new ReleaseUpdateChecker({
    installedVersion: '1.1.0-rc.49',
    architecture: 'arm64',
    platform: 'win32',
    tmpDir: dir,
    browser: { open: async () => ({ success: true }) },
    openPath: async (p) => { launched.push(p); return ''; },
    fetchImpl: async (url, init) => {
      if (url === RELEASE_API) {
        return jsonResponse(releaseData);
      }
      assert.equal(init.redirect, 'manual');
      if (url.startsWith('https://github.com/')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://objects.githubusercontent.com/release/Companio.exe' }
        });
      }
      assert.equal(url, 'https://objects.githubusercontent.com/release/Companio.exe');
      return new Response(payload, {
        status: 200,
        headers: { 'content-length': String(payload.length) }
      });
    }
  });

  const checked = await checker.check();
  assert.equal(checked.status, 'available');

  const dl = await checker.downloadRelease((evt) => progressEvents.push(evt));
  assert.equal(dl.success, true);
  assert.equal(dl.verified, true);
  assert.equal(dl.sha256, validHash);
  assert.equal(dl.sizeBytes, payload.length);
  assert.equal(fs.existsSync(dl.path), true);
  assert.deepEqual(fs.readFileSync(dl.path), payload);
  assert.ok(progressEvents.length >= 1);
  assert.equal(progressEvents.at(-1).percent, 100);

  const launchRes = await checker.launchDownloadedInstaller();
  assert.deepEqual(launchRes, { success: true });
  assert.deepEqual(launched, [dl.path]);
});

test('ReleaseUpdateChecker deletes partial file on SHA-256 mismatch and blocks disallowed redirects', async (t) => {
  const dir = makeTempDir('companio-update-bad-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const expected = Buffer.from('expected-installer-bytes-abcdef');
  const expectedHash = crypto.createHash('sha256').update(expected).digest('hex');
  const tampered = Buffer.from('tampered-installer-bytes-abcdef');
  const releaseData = makeReleasePayload('1.1.0-rc.51', 'x64', expected, expectedHash);

  // Case 1: SHA-256 mismatch deletes temp file and refuses launch.
  let openCalled = false;
  const mismatchChecker = new ReleaseUpdateChecker({
    installedVersion: '1.1.0-rc.50',
    architecture: 'x64',
    platform: 'win32',
    tmpDir: dir,
    browser: { open: async () => ({ success: true }) },
    openPath: async () => { openCalled = true; return ''; },
    fetchImpl: async (url) => {
      if (url === RELEASE_API) return jsonResponse(releaseData);
      return new Response(tampered, { status: 200 });
    }
  });
  await mismatchChecker.check();
  const mismatchRes = await mismatchChecker.downloadRelease();
  assert.equal(mismatchRes.success, false);
  assert.match(mismatchRes.error, /SHA-256 verification failed/);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal((await mismatchChecker.launchDownloadedInstaller()).success, false);
  assert.equal(openCalled, false);

  // Case 2: Disallowed redirect host rejected immediately without fetching target.
  let evilFetched = false;
  const redirectChecker = new ReleaseUpdateChecker({
    installedVersion: '1.1.0-rc.50',
    architecture: 'x64',
    platform: 'win32',
    tmpDir: dir,
    browser: { open: async () => ({ success: true }) },
    fetchImpl: async (url) => {
      if (url === RELEASE_API) return jsonResponse(releaseData);
      if (url.includes('evil.example')) {
        evilFetched = true;
        return new Response(expected, { status: 200 });
      }
      return new Response(null, {
        status: 302,
        headers: { location: 'https://evil.example/Companio.exe' }
      });
    }
  });
  await redirectChecker.check();
  const redirectRes = await redirectChecker.downloadRelease();
  assert.equal(redirectRes.success, false);
  assert.match(redirectRes.error, /redirect target is not allowed/i);
  assert.equal(evilFetched, false);
  assert.deepEqual(fs.readdirSync(dir), []);
});
