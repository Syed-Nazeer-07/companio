'use strict';
const { validateComputerTask } = require('./computerTask.cjs');
const { validateInteraction } = require('./interactionCommands.cjs');
const { validateDesktopWorkflow } = require('./desktopWorkflow.cjs');
// Validates all renderer-supplied data before invoking native Windows commands.
const texts = {
  'browser.youtube.search_and_play': ['creator', 'topic'],
  'browser.search_google': ['query'],
  'browser.wikipedia.search': ['query'],
  'browser.amazon.search': ['query'],
  'browser.maps.search': ['query', 'location'],
  'win.explorer.open': ['folder'],
  'win.vscode.launch': ['path'],
  'win.spotify.play_track': ['query'],
  'win.settings.category': ['category'],
  'browser.youtube.latest_known': ['creator'],
  'win.audio.switch': ['device'],
  'win.doc.read': ['query'],
  'win.message.draft': ['to', 'subject', 'body'],
  'win.agent.local': ['request', 'runId']
};
const numbers = {
  'win.volume.set': { level: [0, 100] },
  'win.volume.change': { delta: [-100, 100] },
  'win.brightness.set': { level: [0, 100] },
  'win.brightness.change': { delta: [-100, 100] },
  'win.downloads.recent': { limit: [1, 30] }
};
const choices = {
  'browser.youtube.control': { action: ['pause','play','toggle','fullscreen','mute'] },
  'win.media.control': { action: ['play','pause','toggle','next','previous'] },
  'win.theme.set': { mode: ['dark','light'] },
  'win.message.draft': { channel: ['whatsapp','email','gmail'] },
  'win.downloads.recent': { when: ['latest','today','yesterday'] },
  'win.downloads.open': { when: ['latest','today','yesterday'], kind: ['any','pdf','image','video','music','zip','document','installer'] },
  'win.radio.set': { radio: ['wifi','bluetooth'], state: ['on','off'] },
  'win.focusassist.set': { mode: ['off','priority','alarms'] },
  'win.power.action': { action: ['sleep','hibernate','restart','shutdown'] }
};
const required = {
  'browser.youtube.search_and_play':['creator'], 'browser.search_google':['query'],
  'browser.wikipedia.search':['query'], 'browser.amazon.search':['query'],
  'win.spotify.play_track':['query'], 'browser.youtube.control':['action'],
  'win.media.control':['action'], 'win.theme.set':['mode'], 'win.radio.set':['radio','state'],
  'win.nightlight.set':['enabled'], 'win.focusassist.set':['mode'], 'win.mic.mute':['mute'],
  'win.audio.switch':['device'], 'win.power.action':['action'], 'win.doc.read':['query'],
  'win.agent.local':['request'], 'win.message.draft':['channel'],
  'browser.open_url':['url'], 'browser.open_tabs':['urls'],
  'win.volume.set':['level'], 'win.volume.change':['delta'], 'win.volume.mute':['mute'],
  'win.brightness.set':['level'], 'win.brightness.change':['delta']
};
const error = (message) => ({ success: false, error: message });

function safeHttpUrl(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > 2048 || /[\u0000-\u001f\u007f]/.test(input)) throw Error('Invalid URL');
  const value = input.trim();
  if (/^[a-zA-Z][\w+.-]*:/.test(value) && !/^https?:\/\//i.test(value)) throw Error('Only HTTP and HTTPS URLs are supported');
  const parsed = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value);
  if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) throw Error('Invalid website address');
  return parsed.href;
}

function validateToolRequest(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || typeof payload.toolName !== 'string' || !/^(browser|win|mcp)\.[a-z0-9_.]+$/.test(payload.toolName)) return error('Invalid tool request');
  const toolName = payload.toolName;
  if (toolName === 'mcp.call') {
    const input = payload.params;
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['serverId', 'toolName', 'args'].includes(k))) {
      return error('Invalid MCP tool request');
    }
    if (typeof input.serverId !== 'string' || !input.serverId.trim() || input.serverId.length > 80) return error('Invalid MCP server ID');
    if (typeof input.toolName !== 'string' || !input.toolName.trim() || input.toolName.length > 120) return error('Invalid MCP tool name');
    const args = input.args === undefined ? {} : input.args;
    if (!args || typeof args !== 'object' || Array.isArray(args)) return error('MCP arguments must be an object');
    if (JSON.stringify(args).length > 32768) return error('MCP arguments are too large');
    return { success: true, toolName, params: { serverId: input.serverId.trim(), toolName: input.toolName.trim(), args } };
  }
  // Required here, not at the top: agentLoop uses this validator for every step it takes.
  const agent = require('./agentLoop.cjs').validateAgentRequest(toolName, payload.params ?? {});
  if (agent) return agent;
  const computerTask = validateComputerTask(toolName, payload.params ?? {});
  if (computerTask) return computerTask;
  const special = validateDesktopWorkflow(toolName, payload.params ?? {});
  if (special) return special;
  const interaction = validateInteraction(toolName, payload.params ?? {});
  if (interaction) return interaction;
  const input = payload.params == null ? {} : payload.params;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return error('Invalid tool parameters');
  const allowed = new Set([...(texts[toolName] || []), ...Object.keys(numbers[toolName] || {}), ...Object.keys(choices[toolName] || {})]);
  if (toolName === 'browser.open_url') { allowed.add('url'); allowed.add('browser'); }
  if (toolName === 'browser.open_tabs') allowed.add('urls');
  if (toolName === 'win.chrome.launch') allowed.add('profile');
  if (toolName === 'win.terminal.launch') allowed.add('program');
  if (toolName === 'win.volume.mute') allowed.add('mute');
  if (toolName === 'win.mic.mute') allowed.add('mute');
  if (toolName === 'win.nightlight.set') allowed.add('enabled');
  if (toolName === 'win.downloads.organize') allowed.add('apply');
  if (toolName === 'browser.youtube.search_and_play') allowed.add('latest');
  const params = {};
  try {
    for (const [key, value] of Object.entries(input)) {
      if (!allowed.has(key)) return error('Unexpected parameter: ' + key);
      // A message body keeps its line breaks; it is only ever placed in a draft.
      if (toolName === 'win.message.draft' && key === 'body') {
        if (typeof value !== 'string' || value.length > 1200 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) return error('Invalid message text');
        params.body = value.trim();
      } else if ((texts[toolName] || []).includes(key)) {
        if (typeof value !== 'string' || value.length > 1024 || /[\u0000-\u001f\u007f]/.test(value)) return error('Invalid text parameter: ' + key);
        params[key] = value.trim();
      } else if (Object.hasOwn(numbers[toolName] || {}, key)) {
        const [lo, hi] = numbers[toolName][key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < lo || value > hi) return error('Invalid numeric parameter: ' + key);
        params[key] = value;
      } else if (Object.hasOwn(choices[toolName] || {}, key)) {
        if (!choices[toolName][key].includes(value)) return error('Invalid action: ' + key);
        params[key] = value;
      } else if (key === 'latest') {
        if (typeof value !== 'boolean') return error('Latest must be true or false');
        params.latest = value;
      } else if (key === 'mute') {
        if (typeof value !== 'boolean') return error('Mute must be true or false');
        params[key] = value;
      } else if (key === 'enabled') {
        if (typeof value !== 'boolean') return error('Enabled must be true or false');
        params.enabled = value;
      } else if (key === 'apply') {
        if (typeof value !== 'boolean') return error('Apply must be true or false');
        params.apply = value;
      } else if (key === 'browser') {
        if (value !== 'chrome' && value !== 'edge') return error('Browser must be Chrome or Edge');
        params.browser = value;
      } else if (key === 'program') {
        if (!['agy', 'claude', 'codex', 'gemini'].includes(value)) return error('Unsupported terminal program');
        params.program = value;
      } else if (key === 'profile') {
        if (typeof value !== 'string' || !value.trim() || value.length > 40 || /[\u0000-\u001f\u007f]/.test(value)) return error('Invalid profile name');
        params.profile = value.trim();
      } else if (key === 'url') params[key] = safeHttpUrl(value);
      else if (key === 'urls') {
        if (!Array.isArray(value) || value.length < 1 || value.length > 10) return error('Only 1–10 URLs may be opened');
        params[key] = value.map(safeHttpUrl);
      }
    }
    for (const key of required[toolName] || []) if (!Object.hasOwn(params, key) || params[key] === '') return error('Missing parameter: ' + key);
    if (toolName === 'browser.maps.search' && !params.query && !params.location) return error('Missing location');
    return { success: true, toolName, params };
  } catch (err) { return error(err.message); }
}

function validateShortcut(value) {
  if (typeof value !== 'string' || value.length > 50) return error('Invalid shortcut');
  const parts = value.replace(/\s/g, '').split('+');
  const modifiers = new Set();
  let key = null;
  for (const part of parts) {
    const token = part.toLowerCase();
    if (['ctrl', 'control', 'commandorcontrol'].includes(token)) modifiers.add('CommandOrControl');
    else if (token === 'alt') modifiers.add('Alt');
    else if (token === 'shift') modifiers.add('Shift');
    else if (/^(?:[a-z]|space|f(?:[1-9]|1[0-2]))$/.test(token) && key === null) key = token === 'space' ? 'Space' : token.toUpperCase();
    else return error('Shortcut must contain modifiers and one letter, F1–F12 or Space');
  }
  if (modifiers.size === 0 || !key) return error('Shortcut needs a modifier and a key');
  return { success: true, shortcut: [...['CommandOrControl', 'Alt', 'Shift'].filter((x) => modifiers.has(x)), key].join('+') };
}
module.exports = { safeHttpUrl, validateToolRequest, validateShortcut };
