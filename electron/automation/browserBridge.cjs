'use strict';

// Link to the Companio extension in the user's own Chrome or Edge. Loopback only, off by default.
// The extension polls; both sides sign every message with the pairing code, which never crosses the wire.

const http = require('node:http');
const crypto = require('node:crypto');
const { NUMBER, PROTECTED, DANGEROUS } = require('./interactionCommands.cjs');
const { choose, clean } = require('./uiaInteraction.cjs');

const PORT = 47821;
const fail = error => ({ success: false, verified: false, error });
const sign = (code, text) => crypto.createHmac('sha256', code).update(text).digest('hex');
const matches = (expected, given) => typeof given === 'string' && given.length === expected.length
  && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given));

class BrowserBridge {
  constructor({ port = PORT, pollMs = 25000, commandMs = 15000 } = {}) {
    Object.assign(this, { port, pollMs, commandMs });
    this.server = null;
    this.code = '';
    this.waiting = null; // the extension's open poll
    this.pending = null; // the one command in flight
    this.lastSeen = 0;
  }

  status() {
    return { running: Boolean(this.server), connected: Date.now() - this.lastSeen < this.pollMs + 5000, port: this.port };
  }

  async start(code) {
    if (!/^[a-f0-9]{32}$/.test(code)) throw Error('Invalid pairing code.');
    await this.stop();
    this.code = code;
    const server = http.createServer((request, response) => this.handle(request, response));
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.port, '127.0.0.1', resolve);
    });
    this.port = server.address().port;
    this.server = server;
  }

  async stop() {
    const server = this.server;
    this.server = null;
    this.lastSeen = 0;
    this.pending?.reject(Error('The browser connection was closed.'));
    this.waiting?.();
    if (server) await new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); });
  }

  handle(request, response) {
    const reply = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(body ? JSON.stringify(body) : undefined);
    };
    // Web pages send their own origin; a rebound DNS name sends its own host. Neither is the extension.
    const origin = request.headers.origin || '';
    if (request.method !== 'POST' || request.headers.host !== '127.0.0.1:' + this.port
        || !/^(?:chrome|moz)-extension:\/\/[a-z0-9-]+$/i.test(origin)) return reply(403);
    let raw = '';
    request.on('data', chunk => { raw += chunk; if (raw.length > 100000) request.destroy(); });
    request.on('end', () => {
      let body;
      try { body = JSON.parse(raw); } catch { return reply(400); }
      if (request.url === '/poll') return this.poll(body, reply, response);
      if (request.url === '/result') return this.result(body, reply);
      return reply(404);
    });
  }

  poll({ nonce, mac } = {}, reply, response) {
    if (typeof nonce !== 'string' || !/^[a-f0-9]{32}$/.test(nonce) || !matches(sign(this.code, 'poll:' + nonce), mac)) return reply(401);
    this.lastSeen = Date.now();
    this.waiting?.();
    let done = false;
    const finish = (command) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (this.waiting === finish) this.waiting = null;
      if (!command) return reply(204);
      const payload = JSON.stringify(command);
      reply(200, { payload, mac: sign(this.code, 'command:' + nonce + ':' + payload) });
    };
    const timer = setTimeout(finish, this.pollMs);
    response.on('close', () => { if (!done) { done = true; clearTimeout(timer); if (this.waiting === finish) this.waiting = null; } });
    this.waiting = finish;
    this.flush();
  }

  flush() {
    if (!this.pending || this.pending.sent || !this.waiting) return;
    this.pending.sent = true;
    this.waiting(this.pending.command);
  }

  result({ id, payload, mac } = {}, reply) {
    if (typeof id !== 'string' || typeof payload !== 'string' || !matches(sign(this.code, 'result:' + id + ':' + payload), mac)) return reply(401);
    this.lastSeen = Date.now();
    if (this.pending?.command.id === id) {
      try { this.pending.resolve(JSON.parse(payload)); }
      catch { this.pending.reject(Error('The extension sent an unreadable result.')); }
    }
    return reply(204);
  }

  send(action, params = {}) {
    if (!this.server) return Promise.reject(Error('Turn on "Connect my browser" in Settings first.'));
    if (this.pending) return Promise.reject(Error('The browser is still busy with the previous step.'));
    return new Promise((resolve, reject) => {
      const settle = (done) => (value) => { clearTimeout(timer); this.pending = null; done(value); };
      const timer = setTimeout(() => settle(reject)(Error('The browser extension did not answer. Open it and share the tab.')), this.commandMs);
      this.pending = { command: { id: crypto.randomUUID(), action, params }, sent: false, resolve: settle(resolve), reject: settle(reject) };
      this.flush();
    });
  }
}

const safeDecode = value => { try { return decodeURIComponent(value); } catch { return value; } };
const safeAddress = value => { const url = new URL(value); return url.origin + url.pathname; };
const permitted = c => c && typeof c.name === 'string' && Array.isArray(c.ops) && c.ops.length
  && !PROTECTED.test(c.name + ' ' + c.id) && !DANGEROUS.test(c.name + ' ' + c.id);
const SAFE_KEYS = new Set(['Escape', 'Tab', 'Enter', 'PageDown', 'PageUp', 'ArrowDown', 'ArrowUp']);
const SCROLL_DIRECTIONS = new Set(['up', 'down', 'top', 'bottom']);

/** The same rules as the controlled browser, applied to the tab the user shared. */
class TabInteraction {
  constructor({ bridge, status, now = Date.now }) {
    Object.assign(this, { bridge, status, now, snapshot: null });
  }

  async page(action, params) {
    if (!this.status?.().enabled) throw Error('Enable Screen awareness in Settings before using your browser tab.');
    const reply = await this.bridge.send(action, params);
    if (!reply || reply.error) throw Error(clean(reply?.error || 'The extension could not do that.', 200));
    const url = new URL(reply.url);
    if (!['http:', 'https:'].includes(url.protocol) || PROTECTED.test(safeDecode(safeAddress(url))) || PROTECTED.test(String(reply.title || ''))) {
      throw Error('Sensitive or sign-in pages are not supported.');
    }
    return reply;
  }

  async run(tool, params, confirm) {
    const input = params || {};
    try {
      if (tool === 'browser.tabs.list') {
        if (!this.status?.().enabled) throw Error('Enable Screen awareness in Settings before using your browser tab.');
        if (!await confirm('List open tabs in this browser window?', 'Only non-sensitive tab titles and page paths are returned.')) return fail('Tab listing cancelled.');
        const reply = await this.bridge.send('listTabs', {});
        if (!reply || reply.error) throw Error(clean(reply?.error || 'Could not list open tabs.', 200));
        const tabs = (Array.isArray(reply.tabs) ? reply.tabs : [])
          .filter(t => {
            if (!t || !Number.isInteger(t.id) || typeof t.url !== 'string') return false;
            try {
              const u = new URL(t.url);
              if (!['http:', 'https:'].includes(u.protocol)) return false;
              const addr = u.origin + u.pathname;
              return !PROTECTED.test(safeDecode(addr)) && !PROTECTED.test(String(t.title || ''));
            } catch {
              return false;
            }
          })
          .slice(0, 30)
          .map(t => ({
            id: t.id,
            title: clean(String(t.title || ''), 120),
            url: safeAddress(t.url),
            active: Boolean(t.active)
          }));
        const lines = tabs.map((t, i) => (i + 1) + '. ' + (t.active ? '[active] ' : '') + (t.title || 'Untitled tab') + ' — ' + clean(t.url, 120) + ' (id ' + t.id + ')');
        return {
          success: true,
          verified: true,
          tabs,
          message: lines.length ? 'Open tabs:\n' + lines.join('\n') : 'No supported non-sensitive tabs found in this window.'
        };
      }
      if (tool === 'browser.tabs.switch') {
        if (!this.status?.().enabled) throw Error('Enable Screen awareness in Settings before using your browser tab.');
        let payload;
        let label;
        if (Number.isInteger(input.tabId) && input.tabId >= 0) {
          payload = { tabId: input.tabId };
          label = 'Tab ID ' + input.tabId;
        } else {
          const rawQuery = typeof input.query === 'string' ? input.query : (typeof input.title === 'string' ? input.title : '');
          const query = rawQuery.trim();
          if (!query || query.length > 200 || /[\x00-\x1f\x7f]/.test(query)) return fail('Specify a valid tab ID or tab title/domain to switch to.');
          if (PROTECTED.test(query)) return fail('Sensitive or sign-in pages are not supported.');
          payload = { query };
          label = clean(query, 120);
        }
        if (!await confirm('Switch to another tab in this browser window?', label)) return fail('Tab switch cancelled.');
        const reply = await this.bridge.send('switchTab', payload);
        if (!reply || reply.error) throw Error(clean(reply?.error || 'Could not switch tabs.', 200));
        if (!reply.verified) return fail('Could not confirm the tab switch.');
        this.snapshot = null;
        const tabTitle = reply.tab && !PROTECTED.test(String(reply.tab.title || '')) ? clean(reply.tab.title, 80) : 'selected tab';
        return { success: true, verified: true, message: 'Switched to ' + (tabTitle || 'selected tab') + '.' };
      }
      if (tool.endsWith('.inspect')) {
        this.snapshot = null;
        if (!await confirm('Inspect the shared tab?', 'Only the names and types of buttons, links, dropdowns and fields are read.')) return fail('Inspection cancelled.');
        const offset = Number.isInteger(input.offset) && input.offset >= 0 ? input.offset : 0;
        const page = await this.page('inspect', offset ? { offset } : {});
        const controls = (Array.isArray(page.controls) ? page.controls : []).filter(permitted).slice(0, 40);
        this.snapshot = { url: page.url, controls, expires: this.now() + 120000 };
        const more = Number.isInteger(page.totalFound) && page.totalFound > offset + controls.length
          ? '\nShowing ' + (offset + 1) + '-' + (offset + controls.length) + ' of ' + page.totalFound + ' controls.'
          : '';
        return { success: true, verified: true, message: 'Your tab: ' + clean(safeAddress(page.url), 180) + '\n' + (controls.length
          ? controls.map((c, i) => {
              const opts = Array.isArray(c.options) && c.options.length ? '; options: ' + c.options.slice(0, 5).map(o => clean(o, 24)).join(', ') : '';
              return (i + 1) + '. ' + (clean(c.name, 45) || 'Unnamed control') + ' [' + clean(c.role) + '; ' + c.ops.join('/') + opts + ']';
            }).join('\n')
          : 'No supported visible controls found.') + more };
      }
      if (tool === 'browser.tab.read') {
        if (!await confirm('Read visible text from the shared tab?', 'Only visible page text and the page path are read.')) return fail('Reading cancelled.');
        const page = await this.page('read', {});
        const title = clean(String(page.title || ''), 180);
        const text = clean(String(page.text || ''), 12000);
        const header = 'Your tab: ' + clean(safeAddress(page.url), 180) + (title ? ' — ' + title : '');
        return { success: true, verified: true, text, message: header + '\n' + (text || 'No readable text found on this tab.') };
      }
      if (tool === 'browser.tab.scroll') {
        const direction = typeof input.direction === 'string' ? input.direction.trim().toLowerCase() : 'down';
        if (!SCROLL_DIRECTIONS.has(direction)) return fail('Scroll direction must be up, down, top, or bottom.');
        let amount;
        if (input.amount !== undefined) {
          const rawAmount = Number(input.amount);
          if (!Number.isFinite(rawAmount)) return fail('Scroll amount must be a number.');
          amount = Math.max(100, Math.min(2000, Math.round(rawAmount)));
        }
        if (!await confirm('Scroll the shared tab?', 'Direction: ' + direction + (amount !== undefined ? ' (' + amount + 'px)' : ''))) return fail('Scroll cancelled.');
        this.snapshot = null;
        const done = await this.page('scroll', amount !== undefined ? { direction, amount } : { direction });
        if (!done.verified) return fail('Could not confirm the tab scrolled.');
        const scrollY = Number.isFinite(Number(done.scrollY)) ? Math.round(Number(done.scrollY)) : 0;
        return { success: true, verified: true, scrollY, message: 'Scrolled ' + direction + ' (position ' + scrollY + ').' };
      }
      if (tool === 'browser.tab.press_key') {
        const key = typeof input.key === 'string' ? input.key : '';
        if (!SAFE_KEYS.has(key)) return fail('Only safe navigation keys are supported: ' + Array.from(SAFE_KEYS).join(', ') + '.');
        const heading = key === 'Enter' ? 'Press Enter on the shared tab?' : 'Press ' + key + ' on the shared tab?';
        const detail = key === 'Enter'
          ? 'Enter can submit the focused form or activate the focused control.'
          : 'Sends a safe navigation key to the focused element.';
        if (!await confirm(heading, detail)) return fail('Key press cancelled.');
        const done = await this.page('pressKey', { key });
        if (!done.verified) return fail('Could not confirm the key press on your tab.');
        return { success: true, verified: true, message: 'Pressed ' + key + ' on your tab.' };
      }
      if (tool === 'browser.tab.select') {
        const value = typeof input.value === 'string' ? input.value.trim() : '';
        if (!value || value.length > 240 || /[\x00-\x1f\x7f]/.test(value)) return fail('Specify an option value or label to select.');
        const snapshot = this.snapshot;
        this.snapshot = null;
        if (!snapshot || snapshot.expires <= this.now()) return { ...fail('Inspect the tab first. Control numbers expire after two minutes or after an action.'), retrySafe: true };
        const control = NUMBER.test(input.control) ? snapshot.controls[Number(input.control) - 1] : null;
        const target = control ? choose([control], '1', 'select') : choose(snapshot.controls, input.control, 'select');
        if (!await confirm('Choose an option on your tab?',
          clean(safeAddress(snapshot.url), 180) + '\n' + clean(target.name || 'Unnamed dropdown') + ' [' + clean(target.role) + ']\nOption: ' + clean(value, 120))) return fail('Action cancelled.');
        const done = await this.page('select', { key: target.key, fingerprint: target.fingerprint, url: snapshot.url, value });
        if (!done.verified) return fail('The option was attempted but no change was confirmed. Check the tab before retrying.');
        return { success: true, verified: true, message: 'Selected "' + clean(done.selected || value, 80) + '" on your tab.' };
      }
      if (!tool.endsWith('.click') && !tool.endsWith('.type')) return fail('Unknown browser tab action.');
      const op = tool.endsWith('.type') ? 'type' : 'click';
      const snapshot = this.snapshot;
      this.snapshot = null;
      if (!snapshot || snapshot.expires <= this.now()) return { ...fail('Inspect the tab first. Control numbers expire after two minutes or after an action.'), retrySafe: true };
      const control = NUMBER.test(input.control) ? snapshot.controls[Number(input.control) - 1] : null;
      const target = control ? choose([control], '1', op) : choose(snapshot.controls, input.control, op);
      if (!await confirm(op === 'type' ? 'Replace text in this field on your tab?' : 'Press this on your tab?',
        clean(safeAddress(snapshot.url), 180) + '\n' + clean(target.name || 'Unnamed control') + ' [' + clean(target.role) + ']'
        + (target.href ? '\nLink destination: ' + clean(target.href, 180) : '') + (op === 'type' ? '\nText to enter:\n' + input.text : ''))) return fail('Action cancelled.');
      const done = await this.page(op, { key: target.key, fingerprint: target.fingerprint, url: snapshot.url, text: input.text });
      if (!done.verified) return fail('The action was attempted but no change was confirmed. Check the tab before retrying.');
      return { success: true, verified: true, message: op === 'type' ? 'Text entered and checked on your tab.' : 'Pressed, and the tab changed.' };
    } catch (error) {
      return fail(error.message);
    }
  }
}

module.exports = { BrowserBridge, TabInteraction, PORT, sign };
