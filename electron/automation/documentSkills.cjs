'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { PLACES } = require('./fileSkills.cjs');
const { extractPdf } = require('./pdfText.cjs');

/** "today 14:05", "yesterday 09:12" or "3 Dec". */
function whenLabel(ms, now = new Date()) {
  const date = new Date(ms);
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(date.getFullYear(), date.getMonth(), date.getDate())) / 86400000);
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return days === 0 ? 'today ' + time : days === 1 ? 'yesterday ' + time : date.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

function preview(name, text) {
  return name + ':\n' + (text.length > 1500 ? text.slice(0, 1500) + '…' : text);
}

const SUPPORTED_EXTS = Object.freeze(new Set(['.txt', '.md', '.csv', '.json', '.log', '.docx', '.pdf']));
const TEXT_EXTS = Object.freeze(new Set(['.txt', '.md', '.csv', '.json', '.log']));
const TEMP_DOWNLOAD_EXTS = Object.freeze(new Set(['.tmp', '.crdownload', '.part']));
const SKIP_DIRS = /^(?:node_modules|\$recycle\.bin|appdata|__pycache__|venv|dist|build)$|^\./i;

const MAX_TEXT_CHARS = 12000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_DOCX_XML_BYTES = 10 * 1024 * 1024;
const MAX_WALK_ENTRIES = 40000;
const MAX_WALK_MS = 6000;
const MAX_WALK_DEPTH = 5;

const SCANNED_PDF_MESSAGE = 'This PDF appears to be scanned or image-based; no embedded text could be extracted.';

const CATEGORY_MAP = Object.freeze({
  Documents: new Set(['.pdf', '.doc', '.docx', '.txt', '.md', '.rtf', '.odt', '.csv', '.xls', '.xlsx', '.ods', '.ppt', '.pptx', '.odp', '.epub']),
  Images: new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.ico', '.heic', '.heif', '.tif', '.tiff', '.avif']),
  Installers: new Set(['.exe', '.msi', '.msix', '.appx', '.appxbundle', '.dmg', '.pkg', '.deb', '.rpm', '.cab']),
  Archives: new Set(['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.tgz', '.iso']),
  'Audio & Video': new Set(['.mp3', '.wav', '.flac', '.aac', '.m4a', '.ogg', '.opus', '.wma', '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.webm', '.m4v', '.flv']),
  Code: new Set(['.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx', '.py', '.java', '.c', '.cpp', '.h', '.hpp', '.cs', '.go', '.rs', '.rb', '.php', '.html', '.css', '.scss', '.json', '.yaml', '.yml', '.xml', '.sql', '.sh', '.ps1', '.bat', '.cmd', '.toml', '.ini', '.cfg', '.log'])
});

// Opening one of these only shows it. Anything else in Downloads could run code, so it is highlighted instead.
const OPENABLE = new Set(['.pdf', '.txt', '.md', '.csv', '.json', '.log', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.rtf',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.heic', '.mp3', '.wav', '.m4a', '.flac', '.ogg', '.mp4', '.mkv', '.mov', '.avi', '.webm', '.zip']);
const DOWNLOAD_KINDS = Object.freeze({
  pdf: ['.pdf'], image: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.heic'], video: ['.mp4', '.mkv', '.mov', '.avi', '.webm'],
  music: ['.mp3', '.wav', '.m4a', '.flac', '.ogg'], zip: ['.zip', '.rar', '.7z'], installer: ['.exe', '.msi', '.msix'],
  document: ['.pdf', '.doc', '.docx', '.txt', '.rtf', '.odt', '.ppt', '.pptx', '.xls', '.xlsx'], readable: [...SUPPORTED_EXTS]
});

function categorizeDownload(filename) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (!ext) return 'Other';
  for (const [category, exts] of Object.entries(CATEGORY_MAP)) {
    if (exts.has(ext)) return category;
  }
  return 'Other';
}

function normalizeForCompare(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isPathWithinRoot(targetPath, rootPath) {
  const rel = path.relative(normalizeForCompare(rootPath), normalizeForCompare(targetPath));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function decodeXmlEntities(str) {
  return String(str || '').replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/g, (match, hex, dec, named) => {
    if (hex) {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    if (dec) {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    switch (named) {
      case 'amp': return '&';
      case 'lt': return '<';
      case 'gt': return '>';
      case 'quot': return '"';
      case 'apos': return "'";
      default: return match;
    }
  });
}

function extractZipEntry(buffer, entryPath) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new Error('Invalid or truncated DOCX archive.');
  }
  const target = entryPath.replace(/\\/g, '/').toLowerCase();

  // Locate End of Central Directory (EOCD) record scanning backwards.
  const minEocdOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minEocdOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buffer.readUInt16LE(i + 20);
      if (i + 22 + commentLen <= buffer.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    throw new Error('DOCX archive is missing its central directory record.');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff || cdOffset + cdSize > buffer.length) {
    throw new Error('DOCX archive central directory is out of bounds or unsupported ZIP64.');
  }

  let offset = cdOffset;
  const cdEnd = cdOffset + cdSize;
  for (let i = 0; i < totalEntries && offset + 46 <= cdEnd; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('Corrupt central directory entry in DOCX archive.');
    }
    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const fileNameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);

    const nameEnd = offset + 46 + fileNameLen;
    if (nameEnd > cdEnd) {
      throw new Error('Truncated filename in DOCX central directory.');
    }
    const name = buffer.subarray(offset + 46, nameEnd).toString('utf8').replace(/\\/g, '/').toLowerCase();
    offset = nameEnd + extraLen + commentLen;

    if (name !== target) continue;

    if (uncompressedSize > MAX_DOCX_XML_BYTES) {
      throw new Error('DOCX document XML exceeds safe size limit.');
    }
    if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error('Invalid local file header in DOCX archive.');
    }
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw new Error('Truncated compressed entry in DOCX archive.');
    }

    const compressed = buffer.subarray(dataStart, dataEnd);
    if (compressionMethod === 0) {
      return compressed;
    }
    if (compressionMethod === 8) {
      return zlib.inflateRawSync(compressed, { maxOutputLength: MAX_DOCX_XML_BYTES });
    }
    throw new Error(`Unsupported ZIP compression method (${compressionMethod}) in DOCX archive.`);
  }

  throw new Error(`Entry "${entryPath}" was not found in the DOCX archive.`);
}

function extractDocxText(buffer) {
  const xmlBytes = extractZipEntry(buffer, 'word/document.xml');
  const xml = xmlBytes.toString('utf8');
  const withBreaks = xml
    .replace(/<w:tab\b[^>]*\/?>/gi, '\t')
    .replace(/<w:br\b[^>]*\/?>/gi, '\n')
    .replace(/<w:cr\b[^>]*\/?>/gi, '\n')
    .replace(/<\/w:tc>/gi, '\t')
    .replace(/<\/w:tr>/gi, '\n')
    .replace(/<\/w:p>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  const decoded = decodeXmlEntities(withBreaks);
  return decoded
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[^\S\n]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function clampText(text) {
  if (text.length <= MAX_TEXT_CHARS) {
    return { text, truncated: false };
  }
  return { text: text.slice(0, MAX_TEXT_CHARS), truncated: true };
}

class DocumentSkills {
  constructor({ getPath, fileSystem = fs, openPath, reveal, readPdf = extractPdf } = {}) {
    Object.assign(this, { getPath, fs: fileSystem, openPath, reveal, readPdf });
  }

  /** Finished files in Downloads, newest first; null when the folder cannot be read. */
  downloads(when = 'latest', kind = 'any', now = new Date()) {
    const root = this._getDownloadsRoot();
    if (!root) return null;
    let entries;
    try { entries = this.fs.readdirSync(root.realDir, { withFileTypes: true }); } catch { return null; }
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
    const found = [];
    for (const entry of entries) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!entry.isFile() || entry.isSymbolicLink() || TEMP_DOWNLOAD_EXTS.has(ext) || /^desktop\.ini$/i.test(entry.name)) continue;
      if (DOWNLOAD_KINDS[kind] && !DOWNLOAD_KINDS[kind].includes(ext)) continue;
      const full = path.join(root.realDir, entry.name);
      let time;
      try { time = this.fs.statSync(full).mtimeMs; } catch { continue; }
      if ((when === 'today' && time < today) || (when === 'yesterday' && (time < yesterday || time >= today))) continue;
      found.push({ name: entry.name, full, ext, mtimeMs: time });
    }
    return found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  async openDownload(when = 'latest', kind = 'any') {
    const found = this.downloads(when, kind);
    if (!found) return { success: false, verified: false, error: 'Downloads folder could not be read.' };
    const day = when === 'latest' ? '' : ' from ' + when;
    if (!found.length) return { success: false, verified: false, error: 'I found no ' + (kind === 'any' ? 'download' : kind + ' download') + day + '.' };
    const [newest, ...rest] = found;
    const others = day && rest.length ? '\nAlso' + day + ': ' + rest.slice(0, 4).map(file => file.name).join(', ') : '';
    if (!OPENABLE.has(newest.ext)) {
      this.reveal(newest.full);
      return { success: true, verified: true, message: 'I did not run ' + newest.name + ' because it may be an app or script. I highlighted it in Downloads.' + others };
    }
    const problem = await this.openPath(newest.full);
    if (problem) return { success: false, verified: false, error: 'Windows could not open ' + newest.name + '.' };
    return { success: true, verified: true, message: 'Opened ' + newest.name + others };
  }

  _roots() {
    const out = [];
    for (const place of PLACES) {
      let dir;
      try {
        dir = this.getPath(place);
      } catch {
        continue;
      }
      if (!dir || typeof dir !== 'string') continue;
      let realDir;
      try {
        realDir = this.fs.realpathSync(dir);
      } catch {
        continue;
      }
      out.push({ place, dir: path.resolve(dir), realDir });
    }
    return out;
  }

  _resolveInsideRoots(candidatePath, roots = this._roots()) {
    let realPath;
    try {
      realPath = this.fs.realpathSync(candidatePath);
    } catch {
      return { exists: false, allowed: false, realPath: null };
    }
    const matchingRoot = roots.find((root) => isPathWithinRoot(realPath, root.realDir));
    if (!matchingRoot) {
      return { exists: true, allowed: false, realPath, root: null };
    }
    return { exists: true, allowed: true, realPath, root: matchingRoot };
  }

  _getDownloadsRoot() {
    let dir;
    try {
      dir = this.getPath('downloads');
    } catch {
      return null;
    }
    if (!dir || typeof dir !== 'string') return null;
    let realDir;
    try {
      realDir = this.fs.realpathSync(dir);
    } catch {
      return null;
    }
    return { dir: path.resolve(dir), realDir };
  }

  async _findDocument(queryOrName, roots, options = {}) {
    const trimmed = String(queryOrName || '').trim();
    if (!trimmed) {
      return { error: 'Tell me the document name or file to read.' };
    }

    const hasPathSep = trimmed.includes('/') || trimmed.includes('\\');
    const isTraversal = /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(trimmed);
    if (path.isAbsolute(trimmed) || hasPathSep || isTraversal) {
      const candidate = path.resolve(trimmed);
      const checked = this._resolveInsideRoots(candidate, roots);
      if (!checked.exists) {
        if (isTraversal || path.isAbsolute(trimmed)) {
          const inAnyRoot = roots.some((root) => isPathWithinRoot(candidate, root.realDir) || isPathWithinRoot(candidate, root.dir));
          if (!inAnyRoot) {
            return { error: 'Access denied: path is outside your user folders.' };
          }
        }
        return { error: `I could not find "${trimmed}" in your folders.` };
      }
      if (!checked.allowed) {
        return { error: 'Access denied: path resolves outside your user folders.' };
      }
      const stat = this.fs.statSync(checked.realPath);
      if (!stat.isFile()) {
        return { error: 'That path is not a readable file.' };
      }
      const ext = path.extname(checked.realPath).toLowerCase();
      if (!SUPPORTED_EXTS.has(ext)) {
        return { error: `Unsupported document type "${ext || 'unknown'}". Supported: ${[...SUPPORTED_EXTS].join(', ')}.` };
      }
      return { realPath: checked.realPath, ext, name: path.basename(checked.realPath) };
    }

    const wanted = trimmed.toLowerCase();
    const exact = [];
    const exactStem = [];
    const partial = [];
    let blockedMatch = false;

    const queue = roots.map((root) => ({ dir: root.realDir, depth: 0 }));
    const visitedDirs = new Set(roots.map((root) => normalizeForCompare(root.realDir)));
    const started = Date.now();
    let seen = 0;

    for (let i = 0; i < queue.length && seen < MAX_WALK_ENTRIES && Date.now() - started < MAX_WALK_MS; i++) {
      const { dir, depth } = queue[i];
      let entries;
      try {
        entries = await this.fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        seen++;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (depth < MAX_WALK_DEPTH && !SKIP_DIRS.test(entry.name) && !entry.isSymbolicLink()) {
            const norm = normalizeForCompare(full);
            if (!visitedDirs.has(norm)) {
              visitedDirs.add(norm);
              queue.push({ dir: full, depth: depth + 1 });
            }
          }
          continue;
        }
        if (!entry.isFile() && !entry.isSymbolicLink()) continue;

        const nameLower = entry.name.toLowerCase();
        const ext = path.extname(nameLower);
        if (!SUPPORTED_EXTS.has(ext) || (options.ext && ext !== options.ext)) continue;

        const stemLower = path.basename(nameLower, ext);
        let bucket = null;
        if (nameLower === wanted) bucket = exact;
        else if (stemLower === wanted) bucket = exactStem;
        else if (!options.exact && nameLower.includes(wanted)) bucket = partial;
        if (!bucket) continue;

        const checked = this._resolveInsideRoots(full, roots);
        if (!checked.exists) continue;
        if (!checked.allowed) {
          blockedMatch = true;
          continue;
        }

        let stat;
        try {
          stat = this.fs.statSync(checked.realPath);
        } catch {
          continue;
        }
        if (!stat.isFile()) continue;

        bucket.push({
          realPath: checked.realPath,
          ext: path.extname(checked.realPath).toLowerCase(),
          name: entry.name,
          mtimeMs: stat.mtimeMs || 0
        });
      }
    }

    const byNewest = (a, b) => (b.mtimeMs - a.mtimeMs);
    if (exact.length > 0) {
      exact.sort(byNewest);
      return exact[0];
    }
    if (exactStem.length > 0) {
      exactStem.sort(byNewest);
      return exactStem[0];
    }
    if (partial.length > 0) {
      partial.sort(byNewest);
      return partial[0];
    }
    if (blockedMatch) {
      return { error: 'Access denied: matching file resolves outside your user folders.' };
    }
    return { error: `I could not find a supported document matching "${trimmed}" in your folders.` };
  }

  async readDocument(queryOrName, options = {}) {
    const result = await this._readDocument(queryOrName, options);
    // "Read file X" shows the beginning of the text.
    if (result.success && result.text) result.message = preview(result.name, result.text);
    return result;
  }

  async _readDocument(queryOrName, options) {
    const roots = this._roots();
    if (roots.length === 0) {
      return { success: false, verified: false, error: 'No user folders are accessible.' };
    }
    const found = await this._findDocument(queryOrName, roots, options);
    if (!found.error && options.ext && found.ext !== options.ext) {
      return { success: false, verified: false, error: 'That file is not a ' + options.ext.slice(1).toUpperCase() + '.' };
    }
    if (found.error) {
      return { success: false, verified: false, error: found.error };
    }

    try {
      const stat = this.fs.statSync(found.realPath);
      if (stat.size > MAX_FILE_BYTES) {
        return { success: false, verified: false, error: 'That document is too large to read safely (limit 25 MB).' };
      }

      const buf = this.fs.readFileSync(found.realPath);
      if (TEXT_EXTS.has(found.ext)) {
        let raw = buf.toString('utf8');
        if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
        const { text, truncated } = clampText(raw);
        return {
          success: true,
          verified: true,
          path: found.realPath,
          name: found.name,
          ext: found.ext,
          text,
          length: text.length,
          truncated,
          scannedLikely: false
        };
      }

      if (found.ext === '.docx') {
        const extracted = extractDocxText(buf);
        const { text, truncated } = clampText(extracted);
        return {
          success: true,
          verified: true,
          path: found.realPath,
          name: found.name,
          ext: found.ext,
          text,
          length: text.length,
          truncated,
          scannedLikely: false
        };
      }

      if (found.ext === '.pdf') {
        let result;
        try {
          result = await this.readPdf(buf, MAX_TEXT_CHARS);
        } catch (error) {
          return { success: false, verified: false, error: error?.name === 'PasswordException'
            ? 'That PDF is protected by a password.' : 'I could not read that PDF.' };
        }
        if (!result.text) {
          return {
            success: true,
            verified: true,
            path: found.realPath,
            name: found.name,
            ext: found.ext,
            scannedLikely: true,
            text: '',
            length: 0,
            truncated: false,
            message: SCANNED_PDF_MESSAGE
          };
        }
        const clamped = clampText(result.text);
        const text = clamped.text;
        const truncated = clamped.truncated || result.morePages === true;
        return {
          success: true,
          verified: true,
          path: found.realPath,
          name: found.name,
          ext: found.ext,
          text,
          length: text.length,
          truncated,
          scannedLikely: false
        };
      }

      return { success: false, verified: false, error: `Unsupported document type "${found.ext}".` };
    } catch (err) {
      return {
        success: false,
        verified: false,
        error: err?.message || 'Could not read document.'
      };
    }
  }

  listRecentDownloads(limit = 10, when = 'latest') {
    const result = this._listRecentDownloads(limit, when);
    if (!result.success) return result;
    const day = when === 'latest' ? '' : ' from ' + when;
    result.message = result.files.length
      ? 'Downloads' + day + ':\n' + result.files.map(file => '• ' + file.name + ' (' + whenLabel(Date.parse(file.modifiedAt)) + ')').join('\n')
      : 'Nothing' + day + ' in Downloads.';
    return result;
  }

  _listRecentDownloads(limit, when) {
    const downloads = this._getDownloadsRoot();
    if (!downloads) {
      return { success: false, verified: false, error: 'Downloads folder could not be accessed.' };
    }
    const max = Math.max(1, Math.min(30, Math.floor(Number(limit) || 10)));

    let entries;
    try {
      entries = this.fs.readdirSync(downloads.realDir, { withFileTypes: true });
    } catch {
      return { success: false, verified: false, error: 'Downloads folder could not be read.' };
    }

    const files = [];
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink()) continue;
      const full = path.join(downloads.realDir, entry.name);
      let realFile;
      try {
        realFile = this.fs.realpathSync(full);
      } catch {
        continue;
      }
      if (!isPathWithinRoot(realFile, downloads.realDir)) continue;
      let stat;
      try {
        stat = this.fs.statSync(realFile);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      files.push({
        name: entry.name,
        size: stat.size,
        modifiedAt: new Date(stat.mtimeMs).toISOString(),
        ext: path.extname(entry.name).toLowerCase(),
        _mtimeMs: stat.mtimeMs
      });
    }

    files.sort((a, b) => b._mtimeMs - a._mtimeMs);
    const wanted = when === 'latest' ? null : new Set((this.downloads(when) || []).map(file => file.name));
    const trimmed = files.filter(file => !wanted || wanted.has(file.name)).slice(0, max).map(({ _mtimeMs, ...rest }) => rest);
    return {
      success: true,
      verified: true,
      files: trimmed,
      count: trimmed.length
    };
  }

  planDownloadsOrganization() {
    const downloads = this._getDownloadsRoot();
    if (!downloads) {
      return { success: false, verified: false, error: 'Downloads folder could not be accessed.' };
    }

    let entries;
    try {
      entries = this.fs.readdirSync(downloads.realDir, { withFileTypes: true });
    } catch {
      return { success: false, verified: false, error: 'Downloads folder could not be read.' };
    }

    const moves = [];
    let skippedCount = 0;

    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink()) {
        skippedCount++;
        continue;
      }
      if (entry.name.startsWith('.')) {
        skippedCount++;
        continue;
      }
      const ext = path.extname(entry.name).toLowerCase();
      if (TEMP_DOWNLOAD_EXTS.has(ext)) {
        skippedCount++;
        continue;
      }

      const from = path.join(downloads.realDir, entry.name);
      let realFrom;
      try {
        realFrom = this.fs.realpathSync(from);
      } catch {
        skippedCount++;
        continue;
      }
      if (!isPathWithinRoot(realFrom, downloads.realDir)) {
        skippedCount++;
        continue;
      }

      const category = categorizeDownload(entry.name);
      const to = path.join(downloads.realDir, category, entry.name);
      if (!isPathWithinRoot(to, downloads.realDir)) {
        skippedCount++;
        continue;
      }
      moves.push({ from, to, name: entry.name, category });
    }

    moves.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    return {
      success: true,
      moves,
      skippedCount
    };
  }

  async applyDownloadsOrganization(confirm) {
    const plan = this.planDownloadsOrganization();
    if (!plan.success) {
      return plan;
    }
    if (plan.moves.length === 0) {
      return {
        success: true,
        verified: true,
        moved: 0,
        skippedCollisions: 0,
        undoMoves: [],
        message: 'Downloads is already tidy — no loose files to organize.'
      };
    }

    if (typeof confirm !== 'function') {
      return { success: false, cancelled: true, error: 'Cancelled: confirmation is required.' };
    }

    const counts = new Map();
    for (const move of plan.moves) {
      counts.set(move.category, (counts.get(move.category) || 0) + 1);
    }
    const breakdown = [...counts.entries()].map(([cat, n]) => `${cat}: ${n}`).join(', ');
    const summary = `Move ${plan.moves.length} file${plan.moves.length === 1 ? '' : 's'} into category folders (${breakdown}). Existing files will never be overwritten.`;

    const approved = await confirm('Organize Downloads folder?', summary);
    if (!approved) {
      return { success: false, cancelled: true, error: 'Cancelled.' };
    }

    const downloads = this._getDownloadsRoot();
    if (!downloads) {
      return { success: false, verified: false, error: 'Downloads folder could not be accessed.' };
    }

    let moved = 0;
    let skippedCollisions = 0;
    const undoMoves = [];

    for (const move of plan.moves) {
      try {
        if (!isPathWithinRoot(move.from, downloads.realDir) || !isPathWithinRoot(move.to, downloads.realDir)) {
          continue;
        }
        const srcLstat = this.fs.lstatSync(move.from);
        if (!srcLstat.isFile() || srcLstat.isSymbolicLink()) {
          continue;
        }
        const realSrc = this.fs.realpathSync(move.from);
        if (!isPathWithinRoot(realSrc, downloads.realDir)) {
          continue;
        }

        const destDir = path.dirname(move.to);
        if (this.fs.existsSync(destDir)) {
          const destDirReal = this.fs.realpathSync(destDir);
          if (!isPathWithinRoot(destDirReal, downloads.realDir) || !this.fs.statSync(destDirReal).isDirectory()) {
            skippedCollisions++;
            continue;
          }
        }

        if (this.fs.existsSync(move.to)) {
          skippedCollisions++;
          continue;
        }

        if (!this.fs.existsSync(destDir)) {
          this.fs.mkdirSync(destDir, { recursive: true });
        }

        this.fs.renameSync(move.from, move.to);
        if (this.fs.existsSync(move.to) && !this.fs.existsSync(move.from)) {
          moved++;
          undoMoves.push({ from: move.to, to: move.from, name: move.name, category: move.category });
        }
      } catch (err) {
        if (err && err.code === 'EEXIST') {
          skippedCollisions++;
        }
      }
    }

    const parts = [`Moved ${moved} file${moved === 1 ? '' : 's'} into category folders.`];
    if (skippedCollisions > 0) {
      parts.push(`Skipped ${skippedCollisions} existing filename collision${skippedCollisions === 1 ? '' : 's'}.`);
    }

    return {
      success: true,
      verified: true,
      moved,
      skippedCollisions,
      undoMoves,
      message: parts.join(' ')
    };
  }
}

module.exports = {
  DocumentSkills,
  categorizeDownload,
  extractZipEntry,
  extractDocxText,
  SCANNED_PDF_MESSAGE
};
