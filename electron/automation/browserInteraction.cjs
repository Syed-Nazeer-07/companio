'use strict';
const crypto = require('node:crypto');
const { NUMBER, PROTECTED, DANGEROUS, httpUrl } = require('./interactionCommands.cjs');
const { choose, clean } = require('./uiaInteraction.cjs');
const fail = error => ({ success: false, verified: false, error });
const SELECTOR = 'a[href],button,input:not([type]),input[type=text],input[type=search],input[type=checkbox],input[type=radio],textarea,[role=button],[role=link]';
const PRIVATE_FIELD = 'input[type=password],input[autocomplete*=password],input[autocomplete="one-time-code"],input[autocomplete^=cc-]';
const safeAddress = value => { const url = new URL(httpUrl(value)); return url.origin + url.pathname; };
const fingerprint = c => JSON.stringify([c.name, c.role, c.kind, c.id, c.href, c.ops, c.state]);
async function metadata(handle) {
  return handle.evaluate(el => {
    if (!el.isConnected) return null;
    const style = getComputedStyle(el);
    if (!el.getClientRects().length || style.visibility !== 'visible' || style.display === 'none' || el.matches(':disabled,[aria-disabled=true]') || el.closest('[inert],[aria-hidden=true]')) return null;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    const labels = Array.from(el.labels || []).map(label => label.innerText).join(' ');
    const name = (el.getAttribute('aria-label') || labels || (tag === 'input' || tag === 'textarea' ? el.getAttribute('placeholder') : el.innerText) || el.getAttribute('title') || el.getAttribute('name') || '').trim().slice(0,240);
    const id = [el.getAttribute('id'), el.getAttribute('name'), el.getAttribute('autocomplete')].filter(Boolean).join(' ').slice(0,240);
    const role = el.getAttribute('role') || tag + (tag === 'input' ? ':' + type : '');
    const writable = (tag === 'textarea' || (tag === 'input' && ['text','search'].includes(type))) && !el.readOnly;
    const clickable = ['a','button'].includes(tag) || (tag === 'input' && ['checkbox','radio'].includes(type)) || ['button','link'].includes(el.getAttribute('role'));
    return { name, automationId: id, id, role, kind: tag + ':' + type, href: tag === 'a' ? el.href : '', download: el.hasAttribute('download'), ops: [...(writable ? ['type'] : []), ...(clickable ? ['click'] : [])], state: [el.checked === true, el.getAttribute('aria-expanded'), el.getAttribute('aria-pressed'), el.getAttribute('aria-selected')].join('|') };
  });
}
function allowed(c) {
  if (!c || !c.ops.length || PROTECTED.test(c.name + ' ' + c.id) || c.download) return false;
  if (c.href) { try { if (PROTECTED.test(decodeURIComponent(safeAddress(c.href)))) return false; } catch { return false; } }
  return !DANGEROUS.test(c.name + ' ' + c.id);
}
async function dispose(items) { await Promise.allSettled(items.map(c => c.handle.dispose())); }
class BrowserInteraction {
  constructor({ controller, status, now = Date.now } = {}) { this.controller = controller; this.status = status; this.now = now; this.snapshot = null; }
  assertEnabled() {
    const config = this.status?.();
    if (!config?.enabled || (config.excludedApps || []).some(x => /^(?:msedge|edge|browser|microsoft edge)(?:\.exe)?$/i.test(x))) throw Error('Enable Screen awareness and allow the controlled browser in Settings.');
  }
  async clear() { const previous = this.snapshot; this.snapshot = null; if (previous) await dispose(previous.controls); }
  page() {
    this.assertEnabled();
    const page = this.controller.activePage;
    if (!page || page.isClosed()) throw Error('Open a website using "Open controlled browser https://example.com" first.');
    return page;
  }
  async guard(page, expectedUrl) {
    if (this.page() !== page || (expectedUrl !== undefined && page.url() !== expectedUrl)) throw Error('The controlled tab or page changed. Inspect again.');
    if (await page.evaluate(() => document.visibilityState) !== 'visible') throw Error('The controlled tab is not visible. Select it in Companio’s browser first.');
    if (PROTECTED.test(decodeURIComponent(safeAddress(page.url()))) || PROTECTED.test(await page.title()) || await page.locator(PRIVATE_FIELD).count()) throw Error('Sensitive or authentication pages are not supported for browser interaction.');
  }
  async scan(page) {
    const result = [];
    // Obtain a bounded set of element identities; never accept page-supplied selectors.
    const list = await page.evaluateHandle(selector => Array.from(document.querySelectorAll(selector)).filter(el => el.getClientRects().length).slice(0,120), SELECTOR);
    let properties;
    try { properties = await list.getProperties(); } finally { await list.dispose(); }
    const handles = [...properties.values()];
    try {
      for (const handle of handles) {
        if (!handle.asElement() || result.length >= 24) continue;
        const c = await metadata(handle);
        if (allowed(c)) result.push({ ...c, handle });
      }
      return result;
    } catch (error) { await dispose(result); throw error; }
    finally { await Promise.allSettled(handles.filter(h => !result.some(c => c.handle === h)).map(h => h.dispose())); }
  }
  async visibleSignature(page) {
    // A bounded fingerprint stays in the main process; no page text is sent to an AI.
    const state = await page.evaluate(() => [document.body?.innerText.slice(0,12000) || '', Array.from(document.querySelectorAll('input[type=checkbox],input[type=radio],[aria-expanded],[aria-pressed]')).slice(0,120).map(el => [el.checked,el.getAttribute('aria-expanded'),el.getAttribute('aria-pressed')])]);
    return crypto.createHash('sha256').update(JSON.stringify(state)).digest('hex');
  }
  async run(tool, params, confirm) {
    let controls = [];
    try {
      this.assertEnabled();
      if (tool.endsWith('.open')) {
        await this.clear();
        if (!await confirm('Open controlled browser?', safeAddress(params.url) + '\nCompanio uses a separate browser profile.')) return fail('Navigation cancelled.');
        this.assertEnabled();
        const page = await this.controller.ensureBrowser();
        const response = await page.goto(params.url, { waitUntil: 'domcontentloaded', timeout: 25000 });
        if (!response || !response.ok()) return fail('Navigation was not verified. Inspect or open the page again manually.');
        return { success: true, verified: true, message: 'Controlled browser loaded ' + clean(safeAddress(page.url()), 180) + '.' };
      }
      const page = this.page(), url = page.url();
      await this.guard(page, url);
      if (tool.endsWith('.inspect')) {
        await this.clear();
        if (!await confirm('Inspect this browser page?', safeAddress(url) + '\nOnly available control labels and roles are returned.')) return fail('Inspection cancelled.');
        await this.guard(page, url);
        controls = await this.scan(page);
        await this.guard(page, url);
        this.snapshot = { page, url, controls, expires: this.now() + 120000 };
        controls = [];
        return { success: true, verified: true, message: 'Controlled browser: ' + clean(safeAddress(url),180) + '\n' + (this.snapshot.controls.length ? this.snapshot.controls.map((c,i) => (i+1) + '. ' + (clean(c.name,45) || 'Unnamed control') + ' [' + clean(c.role) + '; ' + c.ops.join('/') + ']').join('\n') : 'No supported visible controls found.') };
      }
      const op = tool.endsWith('.type') ? 'type' : 'click';
      if (NUMBER.test(params.control)) {
        const snapshot = this.snapshot;
        if (!snapshot || snapshot.page !== page || snapshot.url !== url || snapshot.expires <= this.now()) { await this.clear(); return fail('Inspect the browser again. Control numbers expire after two minutes or after an action.'); }
        controls = snapshot.controls; this.snapshot = null;
      } else { await this.clear(); controls = await this.scan(page); }
      const c = choose(controls, params.control, op);
      if (!await confirm(op === 'type' ? 'Replace text in this browser field?' : 'Activate this browser control?', safeAddress(url) + '\n' + clean(c.name || 'Unnamed control') + ' [' + clean(c.role) + ']' + (c.href ? '\nLink destination: ' + clean(safeAddress(c.href),180) : '') + (op === 'type' ? '\nText to enter:\n' + params.text : ''))) return fail('Action cancelled.');
      await this.guard(page, url);
      const fresh = await metadata(c.handle);
      if (!allowed(fresh) || fingerprint(fresh) !== fingerprint(c) || !fresh.ops.includes(op)) return {...fail('The browser control changed before activation. Inspect again.'),retrySafe:true};
      if (op === 'type') {
        // Playwright fills the exact observed element, not the foreground window.
        await c.handle.fill(params.text, { timeout: 5000 });
        await this.guard(page, url);
        const verified = await c.handle.evaluate((el, expected) => el.isConnected && el.value === expected, params.text);
        if (!verified) return fail('The field value could not be verified. Inspect again before continuing.');
        return { success: true, verified: true, message: 'Text entered and field value verified on the controlled page.' };
      }
      const before = await this.visibleSignature(page);
      await c.handle.click({ timeout: 5000 });
      await new Promise(resolve => setTimeout(resolve, 350));
      if (page.isClosed() || this.controller.activePage !== page) return fail('The tab changed during activation. Inspect the active controlled tab before continuing.');
      if (page.url() !== url) {
        await this.guard(page);
        return { success: true, verified: true, message: 'Control activated; navigation to ' + clean(safeAddress(page.url()),180) + ' was observed.' };
      }
      await this.guard(page, url);
      if (await this.visibleSignature(page) === before) return fail('Activation was attempted but no observable change was verified. Inspect before retrying.');
      return { success: true, verified: true, message: 'Control activated; an observable page change was verified.' };
    } catch (error) {
      // Never return raw Playwright error logs: they can contain page content and text.
      return fail(error.message?.startsWith('The controlled tab') || error.message?.startsWith('Sensitive or') || error.message?.startsWith('Enable Screen') || error.message?.startsWith('Open a website') || error.message?.startsWith('Control not') || error.message?.startsWith('Protected action') ? error.message : 'Browser interaction could not be verified. Inspect the page before retrying.');
    } finally { await dispose(controls); }
  }
}
module.exports = { BrowserInteraction };
