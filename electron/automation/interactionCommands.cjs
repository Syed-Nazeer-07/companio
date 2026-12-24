'use strict';

const INTERACTION_TOOLS = Object.freeze({
  'win.uia.inspect': ['window'],
  'win.uia.click': ['window', 'control'],
  'win.uia.type': ['window', 'control', 'text'],
  'browser.interact.open': ['url'],
  'browser.interact.inspect': [],
  'browser.interact.click': ['control'],
  'browser.interact.type': ['control', 'text'],
  'browser.tab.inspect': [],
  'browser.tab.click': ['control'],
  'browser.tab.type': ['control', 'text']
});
const NUMBER = /^[1-9]\d?$/;
const PROTECTED = /\b(?:password|passcode|pin|otp|secret|credential|recovery phrase|seed phrase|api[ _-]?key|access token|credit card|card number|cvv|banking|sign in|log in|checkout|payment)\b/i;
const DANGEROUS = /\b(?:delete|erase|wipe|uninstall|reset|purchase|buy|pay|transfer money|authorize|grant permission|allow access|install|execute|run command|send money)\b/i;
function httpUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https?:\/\//i.test(value) || /[\s\x00-\x1f\x7f]/.test(value)) throw Error('Provide an absolute HTTP(S) URL.');
  const url = new URL(value);
  if (url.username || url.password || !url.hostname || !['http:', 'https:'].includes(url.protocol)) throw Error('Invalid browser address.');
  return url.href;
}
function validateInteraction(toolName, input) {
  if (!Object.hasOwn(INTERACTION_TOOLS, toolName)) return null;
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !INTERACTION_TOOLS[toolName].includes(k))) throw Error('Unexpected interaction parameter.');
    const params = {};
    for (const key of INTERACTION_TOOLS[toolName]) {
      const value = input[key];
      if (key === 'window' && toolName !== 'win.uia.inspect' && value === undefined) continue;
      if (key === 'url') { params.url = httpUrl(value); continue; }
      if (typeof value !== 'string' || value.length > (key === 'text' ? 1000 : 240) || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) || (key !== 'text' && (!value.trim() || /[\r\n\t]/.test(value)))) throw Error('Invalid interaction ' + key + '.');
      params[key] = key === 'text' ? value : value.trim();
    }
    if (toolName.startsWith('win.uia.') && params.control && !params.window && !NUMBER.test(params.control)) throw Error('Inspect an exact window and use its numbered control, or specify the exact window title and control name.');
    if (params.window && params.control && NUMBER.test(params.control)) throw Error('Use a numbered control without a window title, or specify an exact control label.');
    return { success: true, toolName, params };
  } catch (error) { return { success: false, error: error.message }; }
}
const Q = '"(?:[^"\\\\]|\\\\.)*"';
const C = '(' + Q + '|[1-9]\\d?)';
function parseInteraction(raw) {
  const s = raw.trim().replace(/^please\s+/i, '');
  const decode = x => x.startsWith('"') ? JSON.parse(x) : x;
  let m;
  if ((m = s.match(new RegExp('^inspect window (' + Q + ')$', 'i')))) return { tool: 'win.uia.inspect', params: { window: decode(m[1]) } };
  if ((m = s.match(/^open controlled browser (https?:\/\/\S+)$/i))) return { tool: 'browser.interact.open', params: { url: m[1] } };
  if (/^inspect (?:my )?tab[.!]?$/i.test(s)) return { tool: 'browser.tab.inspect', params: {} };
  if ((m = s.match(new RegExp('^click tab control ' + C + '$', 'i')))) return { tool: 'browser.tab.click', params: { control: decode(m[1]) } };
  if ((m = s.match(new RegExp('^type into tab control ' + C + '\\s*:\\s*(' + Q + ')$', 'i')))) return { tool: 'browser.tab.type', params: { control: decode(m[1]), text: decode(m[2]) } };
  if (/^inspect browser[.!]?$/i.test(s)) return { tool: 'browser.interact.inspect', params: {} };
  if ((m = s.match(new RegExp('^click browser control ' + C + '$', 'i')))) return { tool: 'browser.interact.click', params: { control: decode(m[1]) } };
  if ((m = s.match(new RegExp('^type into browser control ' + C + '\\s*:\\s*(' + Q + ')$', 'i')))) return { tool: 'browser.interact.type', params: { control: decode(m[1]), text: decode(m[2]) } };
  if ((m = s.match(/^click control ([1-9]\d?)$/i))) return { tool: 'win.uia.click', params: { control: m[1] } };
  if ((m = s.match(new RegExp('^type into control ([1-9]\\d?)\\s*:\\s*(' + Q + ')$', 'i')))) return { tool: 'win.uia.type', params: { control: m[1], text: decode(m[2]) } };
  if ((m = s.match(new RegExp('^click (' + Q + ') in window (' + Q + ')$', 'i')))) return { tool: 'win.uia.click', params: { control: decode(m[1]), window: decode(m[2]) } };
  if ((m = s.match(new RegExp('^type into (' + Q + ') in window (' + Q + ')\\s*:\\s*(' + Q + ')$', 'i')))) return { tool: 'win.uia.type', params: { control: decode(m[1]), window: decode(m[2]), text: decode(m[3]) } };
  return null;
}
function describeInteraction(tool, p) {
  if (tool.startsWith('browser.tab.')) {
    if (tool.endsWith('.inspect')) return 'Inspect your shared browser tab';
    return (tool.endsWith('.type') ? 'Enter literal text into control ' : 'Press control ') + p.control + ' on your shared tab';
  }
  if (tool.endsWith('.open')) return 'Open controlled browser: ' + p.url;
  if (tool.endsWith('.inspect')) return 'Inspect ' + (p.window || 'controlled browser') + ' for available controls';
  return (tool.endsWith('.type') ? 'Enter literal text into ' : 'Activate ') + (NUMBER.test(p.control) ? 'control #' : 'control ') + p.control + (p.window ? ' in ' + p.window : ' in the inspected ' + (tool.startsWith('win.') ? 'window' : 'browser'));
}
module.exports = { INTERACTION_TOOLS, NUMBER, PROTECTED, DANGEROUS, httpUrl, validateInteraction, parseInteraction, describeInteraction };
