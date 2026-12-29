'use strict';
const BASE = 'http://127.0.0.1:47821';
let running = false;

const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
async function sign(code, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
}
const post = (path, body) => fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// Runs inside the shared tab. It must be self-contained.
function inPage(action, params) {
  const privateField = 'input[type=password],input[autocomplete*=password],input[autocomplete="one-time-code"],input[autocomplete^=cc-]';
  if (document.querySelector(privateField)) return { error: 'Sign-in and payment pages are not supported.' };
  const safeAddress = raw => {
    try { const u = new URL(raw); return u.origin + u.pathname; }
    catch { return ''; }
  };
  const describe = el => {
    const style = getComputedStyle(el);
    if (!el.isConnected || !el.getClientRects().length || style.visibility !== 'visible' || el.matches(':disabled,[aria-disabled=true]') || el.closest('[inert],[aria-hidden=true]')) return null;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    const labels = Array.from(el.labels || []).map(label => label.innerText).join(' ');
    const name = (el.getAttribute('aria-label') || labels || (tag === 'input' || tag === 'textarea' ? el.getAttribute('placeholder') : tag === 'select' ? '' : el.innerText) || el.getAttribute('title') || el.getAttribute('name') || '').trim().slice(0, 240);
    const id = [el.getAttribute('id'), el.getAttribute('name'), el.getAttribute('autocomplete')].filter(Boolean).join(' ').slice(0, 240);
    const role = el.getAttribute('role') || tag + (tag === 'input' ? ':' + type : '');
    const writable = (tag === 'textarea' || (tag === 'input' && ['text', 'search'].includes(type))) && !el.readOnly;
    const clickable = ['a', 'button'].includes(tag) || (tag === 'input' && ['checkbox', 'radio'].includes(type)) || ['button', 'link'].includes(el.getAttribute('role'));
    const selectable = tag === 'select';
    const href = tag === 'a' ? el.href.split(/[?#]/)[0] : '';
    if (el.hasAttribute('download')) return null;
    const ops = [...(writable ? ['type'] : []), ...(clickable ? ['click'] : []), ...(selectable ? ['select'] : [])];
    const info = { name, id, role, href, ops, fingerprint: JSON.stringify([name, role, id, href]) };
    if (selectable) {
      info.options = Array.from(el.options || []).filter(o => !o.disabled).slice(0, 12).map(o => (o.textContent || o.value || '').trim().slice(0, 60));
    }
    return info;
  };
  const page = { url: location.href, title: document.title };
  if (action === 'inspect') {
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    const inViewport = el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
    };
    const visible = [];
    const offscreen = [];
    const all = document.querySelectorAll('a[href],button,input,textarea,select,[role=button],[role=link]');
    for (const el of all) {
      const info = describe(el);
      if (!info || !info.ops.length) continue;
      (inViewport(el) ? visible : offscreen).push({ el, info });
    }
    const ordered = visible.concat(offscreen);
    const totalFound = ordered.length;
    const offset = params && Number.isInteger(params.offset) && params.offset >= 0 ? params.offset : 0;
    const slice = ordered.slice(offset, offset + 40);
    window.__companio = slice.map(item => item.el);
    return { ...page, controls: slice.map((item, key) => ({ ...item.info, key })), totalFound, offset };
  }
  if (action === 'read') {
    const parts = [];
    let isYouTubeWatch = false;
    try {
      const parsed = new URL(location.href);
      isYouTubeWatch = /(?:^|\.)youtube\.com$/i.test(parsed.hostname) && parsed.pathname.startsWith('/watch');
    } catch {}
    if (isYouTubeWatch) {
      const ytTitle = document.querySelector('h1.ytd-watch-metadata, ytd-watch-metadata h1, #title h1')?.innerText?.trim();
      const ytChannel = document.querySelector('#owner #channel-name a, ytd-channel-name a')?.innerText?.trim();
      if (ytTitle) parts.push('Video: ' + ytTitle);
      if (ytChannel) parts.push('Channel: ' + ytChannel);
    }
    const main = document.querySelector('main, article, [role="main"]');
    const mainText = main && getComputedStyle(main).visibility === 'visible' ? String(main.innerText || '').trim() : '';
    if (mainText) {
      parts.push(mainText);
    } else {
      const blocks = document.querySelectorAll('h1,h2,h3,h4,p,li,pre');
      for (const node of blocks) {
        if (!node.getClientRects().length || getComputedStyle(node).visibility !== 'visible') continue;
        if (node.closest('[aria-hidden=true],[inert],nav,footer,script,style')) continue;
        const text = String(node.innerText || node.textContent || '').trim();
        if (text) parts.push(text);
        if (parts.join(' ').length > 14000) break;
      }
    }
    const text = parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 12000);
    return { url: safeAddress(location.href) || page.url, title: String(document.title || '').trim(), text };
  }
  if (action === 'scroll') {
    const direction = params?.direction;
    if (!['up', 'down', 'top', 'bottom'].includes(direction)) return { error: 'Invalid scroll direction.' };
    const rawAmount = Number(params?.amount);
    const amount = Number.isFinite(rawAmount) ? Math.max(100, Math.min(2000, Math.round(rawAmount))) : 600;
    window.__companio = null;
    if (direction === 'top') window.scrollTo({ top: 0, behavior: 'instant' });
    else if (direction === 'bottom') window.scrollTo({ top: Math.max(0, document.documentElement.scrollHeight || document.body.scrollHeight || 0), behavior: 'instant' });
    else if (direction === 'up') window.scrollBy({ top: -amount, behavior: 'instant' });
    else window.scrollBy({ top: amount, behavior: 'instant' });
    return { ...page, verified: true, scrollY: Math.round(window.scrollY || 0) };
  }
  if (action === 'pressKey') {
    const keyMap = {
      Escape: { code: 'Escape', keyCode: 27 },
      Tab: { code: 'Tab', keyCode: 9 },
      Enter: { code: 'Enter', keyCode: 13 },
      PageDown: { code: 'PageDown', keyCode: 34 },
      PageUp: { code: 'PageUp', keyCode: 33 },
      ArrowDown: { code: 'ArrowDown', keyCode: 40 },
      ArrowUp: { code: 'ArrowUp', keyCode: 38 }
    };
    const key = typeof params?.key === 'string' && Object.prototype.hasOwnProperty.call(keyMap, params.key) ? params.key : '';
    if (!key) return { error: 'That key is not permitted.' };
    const target = document.activeElement || document.body;
    if (key === 'Enter' && target && target.closest) {
      const form = target.closest('form');
      if ((form && form.querySelector(privateField)) || target.matches?.(privateField)) {
        return { error: 'Enter is blocked inside sign-in or payment forms.' };
      }
    }
    const meta = keyMap[key];
    const init = { key, code: meta.code, keyCode: meta.keyCode, which: meta.keyCode, bubbles: true, cancelable: true };
    target.dispatchEvent(new KeyboardEvent('keydown', init));
    target.dispatchEvent(new KeyboardEvent('keyup', init));
    return { ...page, verified: true, key };
  }
  const el = window.__companio?.[params.key];
  window.__companio = null;
  if (!el || location.href !== params.url || describe(el)?.fingerprint !== params.fingerprint) return { error: 'The page changed. Inspect again.' };
  if (action === 'type') {
    if (!describe(el).ops.includes('type')) return { error: 'That is not a text field.' };
    el.focus();
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, params.text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ...page, verified: el.value === params.text };
  }
  if (action === 'select') {
    if (el.tagName.toLowerCase() !== 'select' || !describe(el).ops.includes('select')) return { error: 'That is not a dropdown field.' };
    const wanted = typeof params.value === 'string' ? params.value.trim().toLowerCase() : '';
    if (!wanted) return { error: 'Specify an option value or label.' };
    const options = Array.from(el.options || []).filter(o => !o.disabled);
    const match = options.find(o => String(o.value || '').trim().toLowerCase() === wanted)
      || options.find(o => String(o.textContent || '').trim().toLowerCase() === wanted);
    if (!match) return { error: 'Option not found in that dropdown.' };
    el.focus();
    el.value = match.value;
    match.selected = true;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    const selectedOpt = el.options[el.selectedIndex];
    const verified = Boolean(selectedOpt && selectedOpt.value === match.value);
    return { ...page, verified, selected: selectedOpt ? String(selectedOpt.textContent || selectedOpt.value || '').trim().slice(0, 120) : '' };
  }
  if (action === 'click') {
    const snapshot = () => location.href + '|' + document.body.innerText.slice(0, 12000) + '|' +
      Array.from(document.querySelectorAll('input,[aria-expanded],[aria-pressed]'), n => [n.checked, n.getAttribute('aria-expanded'), n.getAttribute('aria-pressed')]).join();
    const before = snapshot();
    el.click();
    return new Promise(resolve => setTimeout(() => resolve({ url: location.href, title: document.title, verified: snapshot() !== before }), 350));
  }
  return { error: 'Unknown action.' };
}

const isSupportedTabUrl = url => typeof url === 'string' && /^https?:\/\//i.test(url);
const safeTabUrl = raw => {
  try { const u = new URL(raw); return u.origin + u.pathname; }
  catch { return ''; }
};

async function perform(command) {
  const { tabId } = await chrome.storage.session.get('tabId');
  if (!tabId) return { error: 'No tab is shared.' };
  const params = command.params || {};
  if (command.action === 'listTabs') {
    try {
      const all = await chrome.tabs.query({ currentWindow: true });
      const tabs = all
        .filter(t => Number.isInteger(t.id) && isSupportedTabUrl(t.url))
        .slice(0, 30)
        .map(t => ({
          id: t.id,
          title: String(t.title || '').slice(0, 200),
          url: safeTabUrl(t.url),
          active: Boolean(t.active)
        }));
      return { tabs };
    } catch {
      return { error: 'Could not list open tabs in this window.' };
    }
  }
  if (command.action === 'switchTab') {
    try {
      const all = await chrome.tabs.query({ currentWindow: true });
      const supported = all.filter(t => Number.isInteger(t.id) && isSupportedTabUrl(t.url));
      let target = null;
      if (Number.isInteger(params.tabId)) {
        const found = all.find(t => t.id === params.tabId);
        if (!found) return { error: 'Tab not found in this window.' };
        if (!isSupportedTabUrl(found.url)) return { error: 'Cannot switch to an internal browser page.' };
        target = found;
      } else {
        const rawQuery = typeof params.query === 'string' ? params.query : (typeof params.title === 'string' ? params.title : '');
        const needle = rawQuery.trim().toLowerCase();
        if (!needle || needle.length > 200) return { error: 'Provide a valid tab ID or tab title/domain.' };
        const hostnameOf = raw => { try { return new URL(raw).hostname.toLowerCase(); } catch { return ''; } };
        const exact = supported.filter(t => String(t.title || '').trim().toLowerCase() === needle || hostnameOf(t.url) === needle);
        const matches = exact.length ? exact : supported.filter(t => String(t.title || '').toLowerCase().includes(needle) || hostnameOf(t.url).includes(needle));
        if (matches.length !== 1) return { error: matches.length ? 'Multiple tabs match that name. Use a tab ID.' : 'No matching tab found in this window.' };
        target = matches[0];
      }
      await chrome.tabs.update(target.id, { active: true });
      return {
        switched: true,
        verified: true,
        tab: {
          id: target.id,
          title: String(target.title || '').slice(0, 200),
          url: safeTabUrl(target.url),
          active: true
        }
      };
    } catch {
      return { error: 'Could not switch tabs in this window.' };
    }
  }
  try {
    const [injected] = await chrome.scripting.executeScript({ target: { tabId }, func: inPage, args: [command.action, params] });
    return injected?.result || { error: 'The page changed while acting. Check the tab.' };
  } catch {
    return { error: 'This tab is no longer shared. Open the extension on it and share it again.' };
  }
}

async function loop() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const { tabId } = await chrome.storage.session.get('tabId');
      const { code } = await chrome.storage.local.get('code');
      if (!tabId || !code) break;
      try {
        const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
        const response = await post('/poll', { nonce, mac: await sign(code, 'poll:' + nonce) });
        if (response.status === 204) continue;
        if (!response.ok) throw Error('refused');
        const { payload, mac } = await response.json();
        // Something else listening on this port cannot produce this signature.
        if (mac !== await sign(code, 'command:' + nonce + ':' + payload)) throw Error('unsigned');
        const command = JSON.parse(payload);
        const result = JSON.stringify(await perform(command));
        await post('/result', { id: command.id, payload: result, mac: await sign(code, 'result:' + command.id + ':' + result) });
      } catch {
        await new Promise(resolve => setTimeout(resolve, 3000));
      }
    }
  } finally {
    running = false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.type === 'share') {
    chrome.storage.session.set({ tabId: message.tabId }).then(() => { loop(); respond({ message: 'This tab is shared.' }); });
    return true;
  }
  if (message.type === 'stop') {
    chrome.storage.session.remove('tabId').then(() => respond({ message: 'Stopped.' }));
    return true;
  }
});
chrome.tabs.onRemoved.addListener(async closed => {
  const { tabId } = await chrome.storage.session.get('tabId');
  if (closed === tabId) await chrome.storage.session.remove('tabId');
});
loop();
