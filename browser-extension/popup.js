'use strict';
const code = document.getElementById('code');
const note = document.getElementById('note');

chrome.storage.local.get('code').then(saved => { if (saved.code) code.value = saved.code; });
chrome.storage.session?.get('tabId').then(async saved => {
  if (!saved?.tabId) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id === saved.tabId) {
    note.textContent = 'This tab is shared. Supports reading, scrolling, controls, dropdowns, and tab switching.';
  }
}).catch(() => {});

document.getElementById('share').addEventListener('click', async () => {
  const value = code.value.trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(value)) { note.textContent = 'Paste the pairing code from Companio Settings.'; return; }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.storage.local.set({ code: value });
  const result = await chrome.runtime.sendMessage({ type: 'share', tabId: tab.id });
  note.textContent = result?.message || 'Could not share this tab.';
});

document.getElementById('stop').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'stop' });
  note.textContent = 'Stopped sharing.';
});
