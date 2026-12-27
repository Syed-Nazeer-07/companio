'use strict';
// Folders and files by name, only inside the user's own folders. Nothing is
// overwritten, moved or deleted, and file contents are never read.
const fs = require('node:fs');
const path = require('node:path');

const PLACES = Object.freeze(['desktop', 'documents', 'downloads', 'pictures', 'videos', 'music']);
const SKIP = /^(?:node_modules|\$recycle\.bin|appdata|__pycache__|venv|dist|build)$|^\./i;
const MAX_ENTRIES = 40000, MAX_MS = 6000, MAX_DEPTH = 5;

const bad = error => ({ success: false, verified: false, error });
const done = (message, extra = {}) => ({ success: true, verified: true, message, ...extra });
const label = place => place.charAt(0).toUpperCase() + place.slice(1);

function folderNameProblem(name) {
  if (!name || name.length > 80 || /[\\/:*?"<>|\x00-\x1f]/.test(name) || /[. ]$/.test(name) || /^\.+$/.test(name) ||
      /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) return 'Choose a simple folder name, without slashes or symbols.';
  return null;
}

class FileSkills {
  // getPath gives a known Windows folder, wherever it has been moved to.
  constructor({ getPath, openPath, reveal, fileSystem = fs }) {
    Object.assign(this, { getPath, openPath, reveal, fs: fileSystem });
  }

  roots() {
    return PLACES.map(place => { try { return { place, dir: this.getPath(place) }; } catch { return null; } }).filter(Boolean);
  }

  // Breadth first, so shallow matches are found before the time runs out.
  async walk(visit) {
    const queue = this.roots().map(root => ({ dir: root.dir, place: root.place, depth: 0 }));
    const started = Date.now();
    let seen = 0;
    for (let i = 0; i < queue.length && seen < MAX_ENTRIES && Date.now() - started < MAX_MS; i++) {
      const { dir, place, depth } = queue[i];
      let entries;
      try { entries = await this.fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        seen++;
        const full = path.join(dir, entry.name);
        visit(entry, full, place);
        if (entry.isDirectory() && depth < MAX_DEPTH && !SKIP.test(entry.name)) queue.push({ dir: full, place, depth: depth + 1 });
      }
    }
  }

  createFolder(name, place) {
    const problem = folderNameProblem(name);
    if (problem) return bad(problem);
    const target = path.join(this.getPath(place), name);
    try { this.fs.mkdirSync(target); }
    catch (error) {
      return bad(error.code === 'EEXIST' ? 'There is already something called ' + name + ' in ' + label(place) + '.' : 'Windows would not create that folder.');
    }
    return done('Created the folder ' + name + ' in ' + label(place) + '.', { path: target });
  }

  async openFolder(name) {
    const wanted = name.toLowerCase();
    const exact = [], partial = [];
    await this.walk((entry, full) => {
      if (!entry.isDirectory()) return;
      const have = entry.name.toLowerCase();
      if (have === wanted) exact.push(full);
      else if (wanted.length >= 3 && have.includes(wanted)) partial.push(full);
    });
    const found = exact[0] || partial[0];
    if (!found) return bad('I couldn’t find a folder called ' + name + ' in your folders.');
    const error = await this.openPath(found);
    return error ? bad('Windows could not open that folder.') : done('Opened the folder ' + path.basename(found) + '.', { handoffOnly: true });
  }

  async findFiles(query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return bad('Tell me part of the file name.');
    const hits = [];
    await this.walk((entry, full, place) => {
      if (entry.isFile() && words.every(word => entry.name.toLowerCase().includes(word))) hits.push({ full, place, name: entry.name });
    });
    if (!hits.length) return done('No file with “' + query + '” in its name in your folders.', { count: 0 });
    for (const hit of hits.slice(0, 200)) {
      try { hit.time = (await this.fs.promises.stat(hit.full)).mtimeMs; } catch { hit.time = 0; }
    }
    hits.sort((a, b) => (b.time || 0) - (a.time || 0));
    this.reveal?.(hits[0].full);
    const lines = hits.slice(0, 5).map(hit => hit.name + ' (' + label(hit.place) + ')');
    return done('Found ' + hits.length + '. I highlighted the newest:\n' + lines.join('\n'), { count: hits.length });
  }
}

module.exports = { FileSkills, PLACES, folderNameProblem };
