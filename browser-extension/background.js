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
  const describe = el => {
    const style = getComputedStyle(el);
    if (!el.isConnected || !el.getClientRects().length || style.visibility !== 'visible' || el.matches(':disabled,[aria-disabled=true]') || el.closest('[inert],[aria-hidden=true]')) return null;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    const labels = Array.from(el.labels || []).map(label => label.innerText).join(' ');
    const name = (el.getAttribute('aria-label') || labels || (tag === 'input' || tag === 'textarea' ? el.getAttribute('placeholder') : el.innerText) || el.getAttribute('title') || el.getAttribute('name') || '').trim().slice(0, 240);
    const id = [el.getAttribute('id'), el.getAttribute('name'), el.getAttribute('autocomplete')].filter(Boolean).join(' ').slice(0, 240);
    const role = el.getAttribute('role') || tag + (tag === 'input' ? ':' + type : '');
    const writable = (tag === 'textarea' || (tag === 'input' && ['text', 'search'].includes(type))) && !el.readOnly;
    const clickable = ['a', 'button'].includes(tag) || (tag === 'input' && ['checkbox', 'radio'].includes(type)) || ['button', 'link'].includes(el.getAttribute('role'));
    const href = tag === 'a' ? el.href.split(/[?#]/)[0] : '';
    if (el.hasAttribute('download')) return null;
    const ops = [...(writable ? ['type'] : []), ...(clickable ? ['click'] : [])];
    return { name, id, role, href, ops, fingerprint: JSON.stringify([name, role, id, href]) };
  };
  const page = { url: location.href, title: document.title };
  if (action === 'inspect') {
    const found = [];
    const controls = [];
    const all = document.querySelectorAll('a[href],button,input,textarea,[role=button],[role=link]');
    for (const el of all) {
      if (controls.length >= 24) break;
      const info = describe(el);
      if (!info || !info.ops.length) continue;
      controls.push({ ...info, key: found.push(el) - 1 });
    }
    window.__companio = found;
    return { ...page, controls };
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
  if (action === 'click') {
    const snapshot = () => location.href + '|' + document.body.innerText.slice(0, 12000) + '|' +
      Array.from(document.querySelectorAll('input,[aria-expanded],[aria-pressed]'), n => [n.checked, n.getAttribute('aria-expanded'), n.getAttribute('aria-pressed')]).join();
    const before = snapshot();
    el.click();
    return new Promise(resolve => setTimeout(() => resolve({ url: location.href, title: document.title, verified: snapshot() !== before }), 350));
  }
  return { error: 'Unknown action.' };
}

async function perform(command) {
  const { tabId } = await chrome.storage.session.get('tabId');
  if (!tabId) return { error: 'No tab is shared.' };
  try {
    const [injected] = await chrome.scripting.executeScript({ target: { tabId }, func: inPage, args: [command.action, command.params || {}] });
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
