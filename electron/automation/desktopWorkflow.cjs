'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { runPowerShell } = require('./psHelper.cjs');
const { SKILL_TOOLS, DesktopSkills, validateSkill, describeSkill } = require('./desktopSkills.cjs');
const { FileSkills, PLACES, folderNameProblem } = require('./fileSkills.cjs');

const LIMITS = { app: 120, title: 240, name: 100, text: 8000, place: 20, query: 120 };
const bad = error => ({ success: false, verified: false, error });
const verified = (message, data = {}) => ({ success: true, verified: true, message, ...data });
const handoff = message => verified(message, { handoffOnly: true, verificationScope: 'windows-launch-handoff' });
const normalized = value => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const dataExpression = value => "[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + Buffer.from(value, 'utf8').toString('base64') + "'))";
const decodeJson = result => JSON.parse(result.stdout || '[]');
const arrayify = value => Array.isArray(value) ? value : value ? [value] : [];

const NEW_TOOLS = Object.freeze({
  'win.apps.list': [],
  'win.apps.open_installed': ['app'],
  'win.windows.list': [],
  'win.windows.focus': ['title'],
  'win.clipboard.write': ['text'],
  'win.textfile.create': ['name', 'text'],
  'win.textfile.open': ['name'],
  'win.folder.create': ['name', 'place'],
  'win.folder.open': ['name'],
  'win.files.find': ['query'],
  ...SKILL_TOOLS
});

function validateDesktopWorkflow(tool, input) {
  if (!Object.hasOwn(NEW_TOOLS, tool)) return null;
  if (Object.hasOwn(SKILL_TOOLS, tool)) return validateSkill(tool, input);
  if (!input || typeof input !== 'object' || Array.isArray(input)) return bad('Invalid parameters.');
  const keys = NEW_TOOLS[tool];
  if (Object.keys(input).length !== keys.length || keys.some(key => !Object.hasOwn(input, key))) return bad('Missing or unexpected parameters.');
  const params = {};
  for (const key of keys) {
    const value = input[key];
    if (typeof value !== 'string' || !value.trim() || value.length > LIMITS[key] ||
        (key === 'text' ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/).test(value)) {
      return bad('Invalid ' + key + '.');
    }
    params[key] = key === 'text' ? value : value.trim();
  }
  if (tool === 'win.folder.create' || tool === 'win.folder.open') {
    const problem = folderNameProblem(params.name);
    if (problem) return bad(problem);
    if (params.place && !PLACES.includes(params.place)) return bad('Folders can be made in ' + PLACES.join(', ') + '.');
    return { success: true, toolName: tool, params };
  }
  if (params.name && (!/^[a-z0-9][a-z0-9 _.-]{0,94}\.txt$/i.test(params.name) ||
      /\.\.|[. ]\.txt$/i.test(params.name) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(params.name))) {
    return bad('Choose a simple .txt filename, for example study-plan.txt. Paths and reserved Windows names are not allowed.');
  }
  return { success: true, toolName: tool, params };
}

// Quoted values are data; the grammar never interprets them as commands.
const QUOTED = '"(?:[^"\\\\]|\\\\.)*"';
function unquote(value) {
  if (!value.startsWith('"')) return value;
  try { return JSON.parse(value); } catch { throw Error('Invalid quoted text. Use double quotes and escape embedded quotes.'); }
}
function parseDesktopWorkflow(raw) {
  const text = raw.trim().replace(/^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/i, '');
  let match, tool, params = {};
  if (/^(?:(?:list|show)\s+(?:my\s+|all\s+)?(?:installed apps|installed applications))[.!?]?$/i.test(text)) tool = 'win.apps.list';
  else if (/^(?:list|show)\s+(?:my\s+|all\s+)?(?:open|running)\s+(?:windows|apps)[.!?]?$/i.test(text)) tool = 'win.windows.list';
  else if ((match = text.match(/^(?:open|launch)\s+(?:installed\s+)?app\s+(.+?)\s*$/i))) {
    tool = 'win.apps.open_installed'; params = { app: unquote(match[1]) };
  } else if ((match = text.match(/^(?:open|launch|start)\s+(?:microsoft\s+)?(word|excel|powerpoint|onenote|teams)[.!?]?$/i))) {
    tool = 'win.apps.open_installed'; params = { app: match[1] };
  } else if ((match = text.match(/^(?:switch\s+to|focus|activate)\s+(?:the\s+)?window\s+(.+?)\s*$/i))) {
    tool = 'win.windows.focus'; params = { title: unquote(match[1]) };
  } else if ((match = text.match(/^copy\s+(?:text\s+)?to\s+(?:the\s+)?clipboard\s*:\s*([\s\S]+)$/i))) {
    tool = 'win.clipboard.write'; params = { text: unquote(match[1]) };
  } else if ((match = text.match(new RegExp('^create\\s+(?:a\\s+)?text\\s+file\\s+(' + QUOTED + '|[^\\s:]+)\\s*(?:with\\s+|:\\s*)([\\s\\S]+)$','i')))) {
    tool = 'win.textfile.create'; params = { name: unquote(match[1]), text: unquote(match[2]) };
  } else if ((match = text.match(new RegExp('^open\\s+(?:the\\s+)?text\\s+file\\s+(' + QUOTED + '|[^\\s]+)$','i')))) {
    tool = 'win.textfile.open'; params = { name: unquote(match[1]) };
  } else return null;
  return { tool, params };
}

function describeDesktopWorkflow(tool, p) {
  if (Object.hasOwn(SKILL_TOOLS, tool)) return describeSkill(tool, p);
  switch (tool) {
    case 'win.apps.list': return 'List installed Start menu apps';
    case 'win.apps.open_installed': return 'Open installed app: ' + p.app;
    case 'win.folder.create': return 'Create the folder ' + p.name + ' in ' + p.place;
    case 'win.folder.open': return 'Open the folder ' + p.name;
    case 'win.files.find': return 'Find files named ' + p.query;
    case 'win.windows.list': return 'List open application windows';
    case 'win.windows.focus': return 'Switch to window: ' + p.title;
    case 'win.clipboard.write': return 'Replace clipboard with ' + p.text.length + ' characters';
    case 'win.textfile.create': return 'Create Documents/Companio/' + p.name + ' (' + p.text.length + ' characters, no overwrite)';
    case 'win.textfile.open': return 'Open Documents/Companio/' + p.name;
  }
}

const WEBSITES = Object.freeze({
  netflix: 'https://www.netflix.com', whatsapp: 'https://web.whatsapp.com', instagram: 'https://www.instagram.com',
  chatgpt: 'https://chatgpt.com', claude: 'https://claude.ai', telegram: 'https://web.telegram.org', discord: 'https://discord.com/app',
  linkedin: 'https://www.linkedin.com', facebook: 'https://www.facebook.com', primevideo: 'https://www.primevideo.com',
  youtube: 'https://www.youtube.com', gmail: 'https://mail.google.com', spotify: 'https://open.spotify.com'
});

class DesktopWorkflow {
  constructor({ execute = runPowerShell, clipboard, documents, openPath, openUrl, openInBrowser, search, getPath, reveal, selfPid = process.pid, appCacheTtlMs = 5 * 60 * 1000, now = Date.now } = {}) {
    this.files = new FileSkills({ getPath, openPath, reveal });
    this.openUrl = openUrl;
    this.skills = new DesktopSkills({ execute, openUrl, openInBrowser, search, selfPid, findApp: name => this.findApp(name) });
    this.execute = execute;
    this.clipboard = clipboard;
    this.documents = documents;
    this.openPath = openPath;
    this.selfPid = selfPid;
    this.appCacheTtlMs = appCacheTtlMs;
    this.now = now;
    this._appsCache = null;
    this._appsCacheAt = 0;
    this._appsInFlight = null;
  }

  invalidateAppsCache() {
    this._appsCache = null;
    this._appsCacheAt = 0;
  }

  async apps({ forceRefresh = false } = {}) {
    if (!forceRefresh && this.appCacheTtlMs > 0 && this._appsCache && (this.now() - this._appsCacheAt) < this.appCacheTtlMs) {
      return this._appsCache;
    }
    if (!forceRefresh && this._appsInFlight) {
      return this._appsInFlight;
    }
    const fetchPromise = (async () => {
      const result = await this.execute([
        "$ErrorActionPreference = 'Stop'",
        '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
        '@(Get-StartApps | Select-Object Name, AppID) | ConvertTo-Json -Compress'
      ].join('\n'));
      const list = arrayify(decodeJson(result)).filter(row => typeof row.Name === 'string' && row.Name.trim() &&
        typeof row.AppID === 'string' && /^[^"<>|?*\u0000-\u001f]{1,240}$/.test(row.AppID))
        .sort((a,b) => a.Name.localeCompare(b.Name));
      if (this.appCacheTtlMs > 0 && list.length > 0) {
        this._appsCache = list;
        this._appsCacheAt = this.now();
      }
      return list;
    })();
    if (!forceRefresh) {
      this._appsInFlight = fetchPromise;
      try {
        return await fetchPromise;
      } finally {
        if (this._appsInFlight === fetchPromise) this._appsInFlight = null;
      }
    }
    return fetchPromise;
  }

  async listApps() {
    const apps = await this.apps();
    if (!apps.length) return bad('Windows did not return any supported installed Start menu apps.');
    const names = [...new Set(apps.map(a => a.Name))];
    const shown = names.slice(0, 35);
    return verified('Installed Start menu apps (' + names.length + '):\n' + shown.join('\n') +
      (names.length > shown.length ? '\n… ' + (names.length - shown.length) + ' more. Use the exact Start menu app name to open one.' : ''), { count: names.length });
  }

  _matchApp(apps, name) {
    const key = normalized(name);
    let candidates = apps.filter(a => normalized(a.Name) === key);
    if (!candidates.length && /^(?:microsoft )?(?:word|excel|powerpoint|onenote|teams)$/.test(key)) {
      const base = key.replace(/^microsoft /, '');
      candidates = apps.filter(a => [base, 'microsoft ' + base].includes(normalized(a.Name)));
    }
    // Speech and typing add or drop spaces: "anti gravity", "whats app", "chrome".
    const squash = value => normalized(value).replace(/[^a-z0-9]+/g, '');
    const nicknames = { chrome: 'googlechrome', edge: 'microsoftedge', cmd: 'commandprompt', vscode: 'visualstudiocode', code: 'visualstudiocode', explorer: 'fileexplorer' };
    const wanted = nicknames[squash(name)] || squash(name);
    if (!candidates.length) candidates = apps.filter(a => squash(a.Name) === wanted);
    if (!candidates.length && wanted.length >= 4) {
      // Otherwise the shortest app whose name starts with it, or has it as a word.
      candidates = apps.filter(a => !/uninstall|remove|readme|help|documentation|website|license|repair|setup/i.test(a.Name) &&
        (squash(a.Name).startsWith(wanted) || (' ' + normalized(a.Name) + ' ').includes(' ' + key + ' ')))
        .sort((a, b) => a.Name.length - b.Name.length).slice(0, 1);
    }
    const distinct = [...new Map(candidates.map(a => [a.AppID, a])).values()];
    if (distinct.length === 1) return { app: distinct[0] };
    if (distinct.length > 1) return { error: 'More than one installed app has this name. Open it from Start instead.' };
    return null;
  }

  // The one app a spoken or typed name means, or why there is none.
  async findApp(name) {
    const wasCached = Boolean(this.appCacheTtlMs > 0 && this._appsCache && (this.now() - this._appsCacheAt) < this.appCacheTtlMs);
    let match = this._matchApp(await this.apps(), name);
    if (!match && wasCached) {
      match = this._matchApp(await this.apps({ forceRefresh: true }), name);
    }
    if (match) return match;
    const squash = value => normalized(value).replace(/[^a-z0-9]+/g, '');
    // Not installed, but it has a website.
    if (Object.hasOwn(WEBSITES, squash(name))) return { website: WEBSITES[squash(name)] };
    return { error: 'No exact installed Start menu app named "' + name + '". Say "list installed apps" or use the exact name.' };
  }

  async openInstalled(name, confirm) {
    const found = await this.findApp(name);
    if (found.website && this.openUrl) return this.openUrl(found.website);
    const target = found.app;
    if (!target) return bad(found.error || 'No exact installed Start menu app named "' + name + '".');
    // Opening an app just happens. Removing or resetting one still asks.
    if (/uninstall|remove|reset|format/i.test(target.Name) && !await confirm('Run this Windows tool?', target.Name + '\n' + target.AppID)) return bad('Action cancelled.');
    await this.execute([
      "$ErrorActionPreference = 'Stop'",
      '$target = ' + dataExpression(target.AppID),
      "Start-Process -FilePath 'explorer.exe' -ArgumentList ('\"shell:AppsFolder\\' + $target + '\"') -ErrorAction Stop"
    ].join('\n'));
    return handoff('Windows accepted the request to open ' + target.Name + '. Its window was not independently verified.');
  }

  async windows() {
    const result = await this.execute([
      "$ErrorActionPreference = 'Stop'",
      '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
      '@(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -and $_.Id -ne ' + this.selfPid + ' } |',
      'Select-Object Id, ProcessName, MainWindowTitle) | ConvertTo-Json -Compress'
    ].join('\n'));
    return arrayify(decodeJson(result)).filter(w => Number.isInteger(w.Id) && w.Id > 0 && w.Id !== this.selfPid &&
      typeof w.ProcessName === 'string' && w.ProcessName.toLowerCase() !== 'companio' &&
      typeof w.MainWindowTitle === 'string' && w.MainWindowTitle.trim());
  }

  async listWindows() {
    const windows = await this.windows();
    return verified(windows.length ? 'Open application windows:\n' + windows.slice(0, 18).map(w => w.MainWindowTitle.slice(0,240) + ' (' + w.ProcessName + ')').join('\n') : 'No other application windows were found.', { count: windows.length });
  }

  async focusWindow(title) {
    const matches = (await this.windows()).filter(w => normalized(w.MainWindowTitle) === normalized(title));
    if (matches.length !== 1) return bad(matches.length ? 'Several windows share this title. Choose a uniquely titled window.' : 'No matching window. Say "list open windows" for current titles.');
    // Confirm PID and exact title again immediately before focusing. A closing
    // app, stale title or PID reuse must not target a different window.
    const { stdout } = await this.execute([
      "$ErrorActionPreference = 'Stop'",
      '$title = ' + dataExpression(matches[0].MainWindowTitle),
      '$p = Get-Process -Id ' + matches[0].Id + ' -ErrorAction Stop',
      "if ($p.MainWindowHandle -eq 0 -or $p.MainWindowTitle -cne $title) { throw 'Window changed; no action taken.' }",
      "if (-not ('Companio.WindowApi' -as [type])) {",
      "Add-Type -Namespace Companio -Name WindowApi -MemberDefinition @'",
      '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
      '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
      '[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);',
      '[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);',
      "'@",
      '}',
      '$handle = $p.MainWindowHandle',
      'if ([Companio.WindowApi]::IsIconic($handle)) { [void][Companio.WindowApi]::ShowWindowAsync($handle, 9) }',
      '[void][Companio.WindowApi]::SetForegroundWindow($handle)',
      'for ($i=0; $i -lt 10; $i++) {',
      "  if ([Companio.WindowApi]::GetForegroundWindow() -eq $handle) { 'COMPANIO_FOCUSED'; return }",
      '  Start-Sleep -Milliseconds 100',
      '}',
      "'COMPANIO_NOT_FOCUSED'"
    ].join('\n'));
    return stdout.trim() === 'COMPANIO_FOCUSED' ? verified('Focused window: ' + title) :
      bad('Windows did not confirm the requested window became active. Select it manually.');
  }

  workspace(name, create) {
    const documents = fs.realpathSync(this.documents());
    const dir = path.join(documents, 'Companio');
    if (create) fs.mkdirSync(dir, { recursive: true });
    const info = fs.lstatSync(dir);
    if (!info.isDirectory() || info.isSymbolicLink() || path.relative(documents, fs.realpathSync(dir)).toLowerCase() !== 'companio') throw Error('The Companio documents folder is not a regular directory.');
    return path.join(dir, name);
  }

  async createText(name, text) {
    const target = this.workspace(name, true);
    // Exclusive create, no overwrite even if the path appeared after review.
    const fd = fs.openSync(target, 'wx');
    try { fs.writeFileSync(fd, text, 'utf8'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    if (fs.readFileSync(target, 'utf8') !== text) return bad('Text was written but readback failed. Check the file before retrying.');
    return verified('Created ' + target, { path: target });
  }

  async openText(name) {
    const target = this.workspace(name, false);
    const info = fs.lstatSync(target);
    if (!info.isFile() || info.isSymbolicLink() || path.relative(path.dirname(target), fs.realpathSync(target)).toLowerCase() !== name.toLowerCase()) return bad('Not a regular file in the Companio documents folder.');
    const error = await this.openPath(target);
    return error ? bad('Windows could not open the text file: ' + error) :
      handoff('Opened a request for ' + name + ' in your default text editor. Editor state was not verified.');
  }

  async run(tool, input, confirm = async () => false) {
    const check = validateDesktopWorkflow(tool, input);
    if (!check?.success) return check || bad('Unsupported workflow action.');
    const p = check.params;
    try {
      switch (tool) {
        case 'win.folder.create': return this.files.createFolder(p.name, p.place);
        case 'win.folder.open': return await this.files.openFolder(p.name);
        case 'win.files.find': return await this.files.findFiles(p.query);
        case 'win.window.control':
        case 'win.layout.place':
        case 'win.type.text': return await this.skills.run(tool, p);
        case 'win.apps.list': return await this.listApps();
        case 'win.apps.open_installed': return await this.openInstalled(p.app, confirm);
        case 'win.windows.list': return await this.listWindows();
        case 'win.windows.focus': return await this.focusWindow(p.title);
        case 'win.clipboard.write':
          this.clipboard.writeText(p.text);
          return this.clipboard.readText() === p.text ? verified('Copied ' + p.text.length + ' characters to the Windows clipboard. Paste them into the target app.') : bad('Clipboard write could not be verified.');
        case 'win.textfile.create': return await this.createText(p.name, p.text);
        case 'win.textfile.open': return await this.openText(p.name);
      }
    } catch (err) {
      return bad(err?.code === 'EEXIST' ? 'A file with this name already exists. Choose a different filename; nothing was overwritten.' : err?.message || 'Desktop action failed.');
    }
  }
}

module.exports = { NEW_TOOLS, DesktopWorkflow, validateDesktopWorkflow, parseDesktopWorkflow, describeDesktopWorkflow };
