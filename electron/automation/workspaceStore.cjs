'use strict';
// Named sets of apps and pages with a place on screen for each, kept on this PC.

const fs = require('node:fs');
const path = require('node:path');
const { writeConfigAtomically } = require('./atomicConfigStore.cjs');
const { validateSkill, describeSkill } = require('./desktopSkills.cjs');

const MAX_WORKSPACES = 20;
const MAX_ITEMS = 8;

const bad = error => ({ success: false, error });
const params = item => ({
  kind: item.kind,
  target: item.target,
  position: item.position,
  browser: 'default',
  ...(item.monitor ? { monitor: item.monitor } : {})
});

function cleanWorkspace(input) {
  const name = typeof input?.name === 'string' ? input.name.replace(/\s+/g, ' ').trim().replace(/\s+workspace$/i, '') : '';
  if (!name || name.length > 40 || /[\x00-\x1f\x7f"“”]/.test(name)) return bad('Give the workspace a short name.');
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > MAX_ITEMS) return bad('Add between 1 and ' + MAX_ITEMS + ' things to open.');
  const items = [];
  for (const item of input.items) {
    let target = typeof item?.target === 'string' ? item.target.trim() : '';
    // "youtube.com/…" typed without a scheme.
    if (item?.kind === 'url' && target && !/^[a-z][a-z0-9+.-]*:/i.test(target)) target = 'https://' + target;
    const monitor = item?.monitor === undefined || item?.monitor === null || item?.monitor === '' ? '' : String(item.monitor).trim();
    const check = validateSkill('win.layout.place', {
      kind: item?.kind,
      target: target || ' ',
      position: item?.position,
      browser: 'default',
      ...(monitor ? { monitor } : {})
    });
    if (!check.success) return bad((target ? target.slice(0, 40) + ': ' : 'Every row needs an app or address. ') + (target ? check.error : ''));
    const entry = { kind: check.params.kind, target: check.params.target, position: check.params.position };
    if (check.params.monitor) entry.monitor = check.params.monitor;
    items.push(entry);
  }
  const workspace = { name, items };
  if (input.minimizeOthers === true) workspace.minimizeOthers = true;
  return { success: true, workspace };
}

// Unplaced things open first, so the placed windows end up in front.
function workspaceSteps(workspace) {
  const lead = workspace.minimizeOthers
    ? [{ tool: 'win.desktop.show', params: {}, description: 'Minimize open windows' }]
    : [];
  return [
    ...lead,
    ...[...workspace.items]
      .sort((a, b) => Number(a.position !== 'any') - Number(b.position !== 'any'))
      .map(item => ({ tool: 'win.layout.place', params: params(item), description: describeSkill('win.layout.place', params(item)) }))
  ];
}

class WorkspaceStore {
  constructor({ userData }) {
    this.file = path.join(userData, 'companio_workspaces.json');
  }

  load() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8')).workspaces;
      return (Array.isArray(saved) ? saved : []).map(cleanWorkspace).filter(result => result.success)
        .map(result => result.workspace).slice(0, MAX_WORKSPACES);
    } catch { return []; }
  }

  list() {
    return this.load().map(workspace => ({ ...workspace, steps: workspaceSteps(workspace) }));
  }

  write(workspaces) {
    try {
      writeConfigAtomically(this.file, { workspaces });
      return { success: true, workspaces: this.list() };
    } catch (error) { return bad('Could not save workspaces: ' + error.message); }
  }

  // previousName is the workspace being edited, which may be getting renamed.
  save(input, previousName) {
    const result = cleanWorkspace(input);
    if (!result.success) return result;
    const same = (a, b) => typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
    const all = this.load();
    const index = all.findIndex(item => same(item.name, previousName));
    if (all.some((item, i) => i !== index && same(item.name, result.workspace.name))) return bad('You already have a workspace with that name.');
    if (index >= 0) all[index] = result.workspace;
    else if (all.length >= MAX_WORKSPACES) return bad('You can keep up to ' + MAX_WORKSPACES + ' workspaces.');
    else all.push(result.workspace);
    return this.write(all);
  }

  remove(name) {
    return this.write(this.load().filter(item => item.name.toLowerCase() !== String(name).toLowerCase()));
  }
}

module.exports = { WorkspaceStore, cleanWorkspace, workspaceSteps };
