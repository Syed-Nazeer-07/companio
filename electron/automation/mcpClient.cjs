'use strict';

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');
const { writeConfigAtomically } = require('./atomicConfigStore.cjs');

const MCP_TOOL_TIMEOUT_MS = 20_000;
const MAX_HTTP_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_STDIO_BUFFER_BYTES = 2 * 1024 * 1024;
const MAX_STDERR_TAIL_BYTES = 8 * 1024;
const MAX_SERVERS = 32;
const MAX_TOOLS_PER_SERVER = 256;
const MCP_PROTOCOL_VERSION = '2025-03-26';
const SERVERS_FILE = 'companio_mcp_servers.json';
const TOKENS_FILE = 'companio_mcp_tokens.json';
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const SERVER_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function isPlainObject(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

function isPrivateOrLoopbackIpv4(a, b, c) {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  return false;
}

function parseMappedIpv4(host) {
  const dotted = /^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i.exec(host);
  if (dotted) {
    return dotted.slice(1, 5).map(Number);
  }
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(host);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
  }
  return null;
}

function isPrivateOrLoopbackHost(rawHost) {
  const host = String(rawHost || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === 'ip6-localhost' ||
    host === 'ip6-loopback' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);
    return isPrivateOrLoopbackIpv4(parts[0], parts[1], parts[2]);
  }
  if (ipVersion === 6 || host.includes(':')) {
    if (host === '::' || host === '::1' || /^0+(?::0+)*$/.test(host) || /^0+(?::0+)*:0*1$/.test(host)) {
      return true;
    }
    const mapped = parseMappedIpv4(host);
    if (mapped) {
      return isPrivateOrLoopbackIpv4(mapped[0], mapped[1], mapped[2]);
    }
    if (/^(?:0*:)*0?:(?:0*:)*ffff:/i.test(host)) return true;
    if (/^(?:fc|fd|fe[89ab]|ff)/i.test(host)) return true;
    if (/^64:ff9b::/i.test(host)) return true;
    return false;
  }

  // Block single-label intranet hostnames without a dot for remote endpoints.
  if (!host.includes('.')) return true;
  return false;
}

/**
 * Validates an MCP Streamable HTTP endpoint URL.
 * Remote endpoints must use HTTPS without embedded credentials and cannot target private/loopback/link-local hosts.
 * HTTP or HTTPS is allowed only when allowLocal === true AND the host is strictly localhost or 127.0.0.1.
 */
function validateMcpUrl(raw, allowLocal = false) {
  if (typeof raw !== 'string') {
    throw new Error('MCP server URL must be a string.');
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || CONTROL_CHARS_RE.test(trimmed) || /\s/.test(trimmed)) {
    throw new Error('Invalid MCP server URL.');
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('MCP server URL is malformed.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('MCP server URL must not contain embedded credentials.');
  }
  const bareHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!bareHost) {
    throw new Error('MCP server URL must include a hostname.');
  }

  const isStrictLocal = bareHost === 'localhost' || bareHost === '127.0.0.1';
  if (allowLocal === true && isStrictLocal) {
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Local MCP server URL must use http:// or https://.');
    }
    return parsed.href;
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Remote MCP server URLs must use HTTPS.');
  }
  if (isPrivateOrLoopbackHost(bareHost)) {
    throw new Error('MCP server URL cannot target localhost or private network addresses.');
  }
  return parsed.href;
}

function sanitizeServerName(name) {
  if (typeof name !== 'string') throw new Error('MCP server name is required.');
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 80 || CONTROL_CHARS_RE.test(trimmed)) {
    throw new Error('Enter a valid MCP server name (1-80 characters).');
  }
  return trimmed;
}

function sanitizeCommand(command) {
  if (typeof command !== 'string') throw new Error('Stdio command is required.');
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > 512 || CONTROL_CHARS_RE.test(trimmed)) {
    throw new Error('Enter a valid stdio command.');
  }
  return trimmed;
}

function sanitizeArgs(args) {
  if (args === undefined || args === null) return [];
  if (!Array.isArray(args) || args.length > 64) {
    throw new Error('Stdio args must be an array of up to 64 strings.');
  }
  return args.map((item) => {
    if (typeof item !== 'string' || item.length > 1024 || /\u0000/.test(item)) {
      throw new Error('Each stdio argument must be a string without null bytes.');
    }
    return item;
  });
}

function sanitizeToken(token) {
  if (token === undefined || token === null || token === '') return '';
  if (typeof token !== 'string') throw new Error('Bearer token must be a string.');
  const trimmed = token.trim();
  if (!trimmed) return '';
  if (trimmed.length > 2048 || CONTROL_CHARS_RE.test(trimmed)) {
    throw new Error('Invalid MCP bearer token.');
  }
  return trimmed;
}

function sanitizeAnnotations(raw) {
  if (!isPlainObject(raw)) return {};
  const out = {};
  for (const key of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']) {
    if (typeof raw[key] === 'boolean') out[key] = raw[key];
  }
  if (typeof raw.title === 'string' && raw.title.length <= 120) {
    out.title = raw.title;
  }
  return out;
}

function sanitizeTool(server, raw) {
  if (!isPlainObject(raw) || typeof raw.name !== 'string') return null;
  const name = raw.name.trim();
  if (!name || name.length > 128 || CONTROL_CHARS_RE.test(name)) return null;
  return {
    serverId: server.id,
    serverName: server.name,
    name,
    description: typeof raw.description === 'string' ? raw.description.slice(0, 1024) : '',
    inputSchema: isPlainObject(raw.inputSchema) ? raw.inputSchema : { type: 'object', properties: {} },
    annotations: sanitizeAnnotations(raw.annotations)
  };
}

function parseSseJsonRpc(bodyText, expectedId) {
  const lines = String(bodyText || '').split(/\r?\n/);
  let dataLines = [];
  let fallback = null;

  const flush = () => {
    if (dataLines.length === 0) return null;
    const raw = dataLines.join('\n').trim();
    dataLines = [];
    if (!raw || raw === '[DONE]') return null;
    try {
      const parsed = JSON.parse(raw);
      if (!isPlainObject(parsed)) return null;
      if (expectedId !== undefined && parsed.id === expectedId) return parsed;
      if (fallback === null && (Object.hasOwn(parsed, 'result') || Object.hasOwn(parsed, 'error'))) {
        fallback = parsed;
      }
    } catch {
      // Ignore non-JSON SSE event payloads.
    }
    return null;
  };

  for (const line of lines) {
    if (line === '') {
      const match = flush();
      if (match) return match;
      continue;
    }
    if (line.startsWith(':')) continue;
    if (line.startsWith('data:')) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
    }
  }

  const trailing = flush();
  if (trailing) return trailing;
  if (fallback && expectedId === undefined) return fallback;
  throw new Error('MCP SSE response did not contain a matching JSON-RPC result.');
}

async function readBoundedBody(response, maxBytes = MAX_HTTP_RESPONSE_BYTES) {
  const declared = Number(response.headers?.get?.('content-length') || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error('MCP HTTP response exceeded safe size limit.');
  }
  if (response.body && typeof response.body[Symbol.asyncIterator] === 'function') {
    const chunks = [];
    let total = 0;
    for await (const chunk of response.body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        throw new Error('MCP HTTP response exceeded safe size limit.');
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new Error('MCP HTTP response exceeded safe size limit.');
  }
  return text;
}

class McpClientManager {
  constructor({
    userData,
    secretStore = null,
    fetchImpl = globalThis.fetch,
    spawnImpl = spawn,
    timeoutMs = MCP_TOOL_TIMEOUT_MS
  } = {}) {
    if (typeof userData !== 'string' || !userData.trim()) {
      throw new Error('McpClientManager requires a userData directory.');
    }
    this.userData = userData;
    this.secretStore = secretStore;
    this.fetchImpl = fetchImpl;
    this.spawnImpl = spawnImpl;
    this.timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : MCP_TOOL_TIMEOUT_MS;
    this.serversFile = path.join(userData, SERVERS_FILE);
    this.tokensFile = path.join(userData, TOKENS_FILE);

    this.servers = this._loadServers();
    this.discoveredTools = new Map();
    this.httpSessions = new Map();
    this.httpInitialized = new Set();
    this.stdioSessions = new Map();
    this.nextHttpId = 1;
  }

  _hasGenericSecretStore() {
    return Boolean(
      this.secretStore &&
      typeof this.secretStore.setSecret === 'function' &&
      typeof this.secretStore.getSecret === 'function' &&
      typeof this.secretStore.clearSecret === 'function'
    );
  }

  _getSafeStorage() {
    return this.secretStore?.safeStorageImpl || this.secretStore?.safeStorage || null;
  }

  _isSafeStorageAvailable() {
    const safeStorage = this._getSafeStorage();
    try {
      return Boolean(
        safeStorage &&
        typeof safeStorage.isEncryptionAvailable === 'function' &&
        safeStorage.isEncryptionAvailable() &&
        typeof safeStorage.encryptString === 'function' &&
        typeof safeStorage.decryptString === 'function'
      );
    } catch {
      return false;
    }
  }

  _readTokenStore() {
    if (!fs.existsSync(this.tokensFile)) {
      return { format: 'companio-mcp-tokens', schemaVersion: 1, tokens: {} };
    }
    const stat = fs.statSync(this.tokensFile);
    if (!stat.isFile() || stat.size > 512 * 1024) {
      throw new Error('Encrypted MCP token store is invalid or too large.');
    }
    const parsed = JSON.parse(fs.readFileSync(this.tokensFile, 'utf8'));
    if (
      !isPlainObject(parsed) ||
      parsed.format !== 'companio-mcp-tokens' ||
      parsed.schemaVersion !== 1 ||
      !isPlainObject(parsed.tokens)
    ) {
      throw new Error('Encrypted MCP token store format is invalid.');
    }
    return parsed;
  }

  _writeToken(id, token) {
    if (this._hasGenericSecretStore()) {
      const result = this.secretStore.setSecret(`mcp:${id}`, token);
      if (isPlainObject(result) && result.success === false) {
        throw new Error(result.error || 'Could not securely store MCP bearer token.');
      }
      return;
    }
    if (!this._isSafeStorageAvailable()) {
      throw new Error('OS encryption is unavailable. Refusing to store MCP bearer token in plaintext.');
    }
    const safeStorage = this._getSafeStorage();
    const encrypted = safeStorage.encryptString(token);
    const store = this._readTokenStore();
    store.tokens[id] = {
      cipherBase64: Buffer.from(encrypted).toString('base64'),
      updatedAt: new Date().toISOString()
    };
    writeConfigAtomically(this.tokensFile, store);
  }

  _readToken(id) {
    if (this._hasGenericSecretStore()) {
      const value = this.secretStore.getSecret(`mcp:${id}`);
      return typeof value === 'string' && value.length > 0 ? value : null;
    }
    if (!this._isSafeStorageAvailable()) return null;
    try {
      const store = this._readTokenStore();
      const entry = store.tokens[id];
      if (!isPlainObject(entry) || typeof entry.cipherBase64 !== 'string' || !entry.cipherBase64) {
        return null;
      }
      const decrypted = this._getSafeStorage().decryptString(Buffer.from(entry.cipherBase64, 'base64'));
      return typeof decrypted === 'string' && decrypted.length > 0 ? decrypted : null;
    } catch {
      return null;
    }
  }

  _deleteToken(id) {
    if (this._hasGenericSecretStore()) {
      this.secretStore.clearSecret(`mcp:${id}`);
      return;
    }
    try {
      if (!fs.existsSync(this.tokensFile)) return;
      const store = this._readTokenStore();
      if (!Object.hasOwn(store.tokens, id)) return;
      delete store.tokens[id];
      writeConfigAtomically(this.tokensFile, store);
    } catch {
      // Do not block server removal if token store is already corrupted or absent.
    }
  }

  _publicServer(server) {
    if (server.transport === 'http') {
      return {
        id: server.id,
        name: server.name,
        transport: 'http',
        url: server.url,
        allowLocal: Boolean(server.allowLocal),
        enabled: Boolean(server.enabled),
        hasToken: Boolean(server.hasToken)
      };
    }
    return {
      id: server.id,
      name: server.name,
      transport: 'stdio',
      command: server.command,
      args: [...server.args],
      enabled: Boolean(server.enabled),
      hasToken: false
    };
  }

  _loadServers() {
    try {
      if (!fs.existsSync(this.serversFile)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.serversFile, 'utf8'));
      const rawList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.servers) ? parsed.servers : []);
      const valid = [];
      for (const item of rawList) {
        if (!isPlainObject(item) || typeof item.id !== 'string' || !SERVER_ID_RE.test(item.id)) continue;
        try {
          const name = sanitizeServerName(item.name);
          const enabled = item.enabled !== false;
          if (item.transport === 'http') {
            const allowLocal = item.allowLocal === true;
            const url = validateMcpUrl(item.url, allowLocal);
            valid.push({
              id: item.id,
              name,
              transport: 'http',
              url,
              allowLocal,
              enabled,
              hasToken: Boolean(item.hasToken)
            });
          } else if (item.transport === 'stdio') {
            const command = sanitizeCommand(item.command);
            const args = sanitizeArgs(item.args);
            valid.push({
              id: item.id,
              name,
              transport: 'stdio',
              command,
              args,
              enabled,
              hasToken: false
            });
          }
        } catch {
          // Skip malformed entries on load.
        }
        if (valid.length >= MAX_SERVERS) break;
      }
      return valid;
    } catch {
      return [];
    }
  }

  _persistServers() {
    writeConfigAtomically(this.serversFile, {
      schemaVersion: 1,
      servers: this.servers.map((server) => this._publicServer(server))
    });
  }

  _findServer(id) {
    return this.servers.find((server) => server.id === id) || null;
  }

  listServers() {
    return this.servers.map((server) => this._publicServer(server));
  }

  addServer(config) {
    if (!isPlainObject(config)) {
      throw new Error('MCP server configuration must be an object.');
    }
    if (this.servers.length >= MAX_SERVERS) {
      throw new Error(`Maximum of ${MAX_SERVERS} MCP servers reached.`);
    }
    const id = config.id !== undefined ? String(config.id).trim() : randomUUID();
    if (!SERVER_ID_RE.test(id)) {
      throw new Error('MCP server id must contain only letters, numbers, dashes, or underscores.');
    }
    if (this._findServer(id)) {
      throw new Error('An MCP server with that id already exists.');
    }

    const name = sanitizeServerName(config.name);
    const transport = config.transport;
    const enabled = config.enabled !== false;
    const token = sanitizeToken(config.token ?? config.bearerToken);

    let record;
    if (transport === 'http') {
      const allowLocal = config.allowLocal === true;
      const url = validateMcpUrl(config.url, allowLocal);
      // Persist token encrypted BEFORE committing server config (fail closed if encryption unavailable).
      if (token) {
        this._writeToken(id, token);
      }
      record = {
        id,
        name,
        transport: 'http',
        url,
        allowLocal,
        enabled,
        hasToken: Boolean(token)
      };
    } else if (transport === 'stdio') {
      if (token) {
        throw new Error('Bearer tokens are only supported for HTTP MCP servers.');
      }
      const command = sanitizeCommand(config.command);
      const args = sanitizeArgs(config.args);
      record = {
        id,
        name,
        transport: 'stdio',
        command,
        args,
        enabled,
        hasToken: false
      };
    } else {
      throw new Error("MCP transport must be 'http' or 'stdio'.");
    }

    this.servers.push(record);
    try {
      this._persistServers();
    } catch (error) {
      this.servers = this.servers.filter((server) => server.id !== id);
      if (token) this._deleteToken(id);
      throw error;
    }
    return this._publicServer(record);
  }

  removeServer(id) {
    const server = this._findServer(id);
    if (!server) {
      return { success: false, error: 'MCP server not found.' };
    }
    this._killStdioSession(id);
    this.httpSessions.delete(id);
    this.httpInitialized.delete(id);
    this.discoveredTools.delete(id);
    this.servers = this.servers.filter((item) => item.id !== id);
    this._persistServers();
    if (server.hasToken) {
      this._deleteToken(id);
    }
    return { success: true, id };
  }

  toggleServer(id, enabled) {
    const server = this._findServer(id);
    if (!server) {
      throw new Error('MCP server not found.');
    }
    server.enabled = Boolean(enabled);
    if (!server.enabled) {
      this._killStdioSession(id);
      this.httpSessions.delete(id);
      this.httpInitialized.delete(id);
      this.discoveredTools.delete(id);
    }
    this._persistServers();
    return this._publicServer(server);
  }

  async _httpRpc(server, method, params, { isNotification = false } = {}) {
    if (typeof this.fetchImpl !== 'function') {
      throw new Error('Fetch implementation is unavailable.');
    }
    const url = validateMcpUrl(server.url, server.allowLocal);
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream'
    };
    if (server.hasToken) {
      const token = this._readToken(server.id);
      if (!token) {
        throw new Error('Encrypted MCP bearer token could not be decrypted.');
      }
      headers.Authorization = `Bearer ${token}`;
    }
    const existingSessionId = this.httpSessions.get(server.id);
    if (existingSessionId) {
      headers['Mcp-Session-Id'] = existingSessionId;
    }

    const requestId = isNotification ? undefined : this.nextHttpId++;
    const payload = {
      jsonrpc: '2.0',
      method,
      ...(params !== undefined ? { params } : {}),
      ...(isNotification ? {} : { id: requestId })
    };

    const controller = new AbortController();
    let timer;
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`MCP request timed out after ${this.timeoutMs}ms.`));
        }, this.timeoutMs);
      });
      const response = await Promise.race([
        this.fetchImpl(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          redirect: 'error',
          signal: controller.signal
        }),
        timeoutPromise
      ]);

      const nextSessionId = response.headers?.get?.('mcp-session-id');
      if (typeof nextSessionId === 'string') {
        const cleanSession = nextSessionId.trim();
        if (cleanSession && cleanSession.length <= 256 && !CONTROL_CHARS_RE.test(cleanSession)) {
          this.httpSessions.set(server.id, cleanSession);
        }
      }

      if (isNotification && (response.status === 202 || response.status === 204 || response.status === 404 || response.status === 405)) {
        return null;
      }
      if (!response.ok) {
        throw new Error(`MCP server returned HTTP ${response.status}.`);
      }
      if (isNotification && response.status === 200) {
        return null;
      }

      const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
      const bodyText = await readBoundedBody(response, MAX_HTTP_RESPONSE_BYTES);
      if (!bodyText.trim()) {
        if (isNotification) return null;
        throw new Error('MCP server returned an empty response.');
      }

      let message;
      if (contentType.includes('text/event-stream')) {
        message = parseSseJsonRpc(bodyText, requestId);
      } else {
        try {
          message = JSON.parse(bodyText);
        } catch {
          throw new Error('MCP server returned invalid JSON.');
        }
      }

      if (!isPlainObject(message)) {
        throw new Error('MCP server returned an invalid JSON-RPC envelope.');
      }
      if (isPlainObject(message.error)) {
        throw new Error(typeof message.error.message === 'string' ? message.error.message : 'MCP RPC error.');
      }
      return message.result;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async _ensureHttpInitialized(server) {
    if (this.httpInitialized.has(server.id)) return;
    await this._httpRpc(server, 'initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'Companio', version: '1.0.0' }
    });
    try {
      await this._httpRpc(server, 'notifications/initialized', undefined, { isNotification: true });
    } catch {
      // Some minimal HTTP MCP servers omit notification handling.
    }
    this.httpInitialized.add(server.id);
  }

  _rejectPending(session, error) {
    for (const [, entry] of session.pending) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    session.pending.clear();
  }

  _killStdioSession(serverId) {
    const session = this.stdioSessions.get(serverId);
    if (!session) return;
    this.stdioSessions.delete(serverId);
    session.closed = true;
    this._rejectPending(session, new Error('MCP stdio session closed.'));
    try { session.child?.stdin?.end?.(); } catch {}
    try { session.child?.kill?.(); } catch {}
  }

  _handleStdioStdout(serverId, session, chunk) {
    if (session.closed) return;
    session.buffer += session.decoder.write(chunk);
    if (Buffer.byteLength(session.buffer, 'utf8') > MAX_STDIO_BUFFER_BYTES) {
      this._killStdioSession(serverId);
      return;
    }
    let newlineIndex;
    while ((newlineIndex = session.buffer.indexOf('\n')) !== -1) {
      const line = session.buffer.slice(0, newlineIndex).replace(/\r$/, '').trim();
      session.buffer = session.buffer.slice(newlineIndex + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isPlainObject(msg) || !Object.hasOwn(msg, 'id')) continue;
      const pending = session.pending.get(msg.id);
      if (!pending) continue;
      session.pending.delete(msg.id);
      clearTimeout(pending.timer);
      if (isPlainObject(msg.error)) {
        pending.reject(new Error(typeof msg.error.message === 'string' ? msg.error.message : 'MCP RPC error.'));
      } else {
        pending.resolve(msg.result);
      }
    }
  }

  _stdioRpc(serverId, session, method, params, { isNotification = false } = {}) {
    if (session.closed || !session.child?.stdin) {
      return Promise.reject(new Error('MCP stdio process is not running.'));
    }
    const id = isNotification ? undefined : session.nextId++;
    const message = {
      jsonrpc: '2.0',
      method,
      ...(params !== undefined ? { params } : {}),
      ...(isNotification ? {} : { id })
    };
    const encoded = JSON.stringify(message) + '\n';

    if (isNotification) {
      try {
        session.child.stdin.write(encoded, 'utf8');
      } catch {
        // Ignore notification write errors during shutdown.
      }
      return Promise.resolve(null);
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!session.pending.has(id)) return;
        session.pending.delete(id);
        this._killStdioSession(serverId);
        reject(new Error(`MCP stdio request timed out after ${this.timeoutMs}ms.`));
      }, this.timeoutMs);

      session.pending.set(id, { resolve, reject, timer });
      try {
        session.child.stdin.write(encoded, 'utf8');
      } catch (error) {
        session.pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  async _ensureStdioSession(server) {
    const existing = this.stdioSessions.get(server.id);
    if (existing && !existing.closed && existing.initialized) {
      return existing;
    }
    if (existing) {
      this._killStdioSession(server.id);
    }

    const child = this.spawnImpl(server.command, [...server.args], {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    const session = {
      child,
      decoder: new StringDecoder('utf8'),
      buffer: '',
      stderrTail: '',
      pending: new Map(),
      nextId: 1,
      initialized: false,
      closed: false
    };
    this.stdioSessions.set(server.id, session);

    child.stdout?.on?.('data', (chunk) => this._handleStdioStdout(server.id, session, chunk));
    child.stderr?.on?.('data', (chunk) => {
      if (session.stderrTail.length < MAX_STDERR_TAIL_BYTES) {
        session.stderrTail = (session.stderrTail + String(chunk)).slice(-MAX_STDERR_TAIL_BYTES);
      }
    });
    child.stdin?.on?.('error', () => {
      if (!session.closed) this._killStdioSession(server.id);
    });
    child.on?.('error', (err) => {
      if (session.closed) return;
      session.closed = true;
      this.stdioSessions.delete(server.id);
      this._rejectPending(session, err instanceof Error ? err : new Error('MCP stdio process error.'));
    });
    child.on?.('close', (code) => {
      if (session.closed) return;
      session.closed = true;
      this.stdioSessions.delete(server.id);
      this._rejectPending(session, new Error(`MCP stdio process exited (code ${code ?? 'unknown'}).`));
    });

    await this._stdioRpc(server.id, session, 'initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'Companio', version: '1.0.0' }
    });
    await this._stdioRpc(server.id, session, 'notifications/initialized', undefined, { isNotification: true });
    session.initialized = true;
    return session;
  }

  async _rpc(server, method, params) {
    if (server.transport === 'http') {
      await this._ensureHttpInitialized(server);
      return this._httpRpc(server, method, params);
    }
    const session = await this._ensureStdioSession(server);
    return this._stdioRpc(server.id, session, method, params);
  }

  async discoverTools(id) {
    const server = this._findServer(id);
    if (!server) throw new Error('MCP server not found.');
    if (!server.enabled) throw new Error('MCP server is disabled.');
    const result = await this._rpc(server, 'tools/list', {});
    const rawTools = Array.isArray(result?.tools) ? result.tools : [];
    const tools = [];
    for (const rawTool of rawTools) {
      const sanitized = sanitizeTool(server, rawTool);
      if (sanitized) tools.push(sanitized);
      if (tools.length >= MAX_TOOLS_PER_SERVER) break;
    }
    this.discoveredTools.set(server.id, tools);
    return tools.map((tool) => ({ ...tool }));
  }

  listAllTools() {
    const all = [];
    for (const server of this.servers) {
      if (!server.enabled) continue;
      const tools = this.discoveredTools.get(server.id);
      if (!tools) continue;
      for (const tool of tools) {
        all.push({ ...tool });
      }
    }
    return all;
  }

  async callTool(serverId, toolName, args = {}, confirm) {
    const server = this._findServer(serverId);
    if (!server) throw new Error('MCP server not found.');
    if (!server.enabled) throw new Error('MCP server is disabled.');
    if (typeof toolName !== 'string' || !toolName.trim() || toolName.length > 128) {
      throw new Error('Invalid MCP tool name.');
    }
    const cleanName = toolName.trim();
    const safeArgs = args === undefined || args === null ? {} : args;
    if (!isPlainObject(safeArgs)) {
      throw new Error('MCP tool arguments must be an object.');
    }

    const cached = this.discoveredTools.get(server.id) || [];
    const toolMeta = cached.find((tool) => tool.name === cleanName) || null;
    const isReadOnly = toolMeta?.annotations?.readOnlyHint === true;

    if (!isReadOnly) {
      if (typeof confirm !== 'function') {
        throw new Error('Approval is required before running a non-read-only MCP tool.');
      }
      const approved = await confirm({
        serverId: server.id,
        serverName: server.name,
        toolName: cleanName,
        args: safeArgs,
        description: toolMeta?.description || ''
      });
      if (approved !== true) {
        throw new Error('MCP tool execution was declined by the user.');
      }
    }

    return this._rpc(server, 'tools/call', {
      name: cleanName,
      arguments: safeArgs
    });
  }

  dispose() {
    for (const serverId of [...this.stdioSessions.keys()]) {
      this._killStdioSession(serverId);
    }
    this.httpSessions.clear();
    this.httpInitialized.clear();
    this.discoveredTools.clear();
  }
}

module.exports = {
  McpClientManager,
  validateMcpUrl,
  MCP_TOOL_TIMEOUT_MS
};
