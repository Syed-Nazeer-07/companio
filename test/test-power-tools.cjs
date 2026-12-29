'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const { ClipboardHistoryStore } = require('../electron/automation/clipboardHistory.cjs');
const {
  DocumentSkills,
  categorizeDownload,
  SCANNED_PDF_MESSAGE
} = require('../electron/automation/documentSkills.cjs');
const { SystemToggles } = require('../electron/automation/systemToggles.cjs');

// Minimal CRC-32 for building spec-valid synthetic ZIP/.docx buffers in tests.
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildMinimalZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const { name, data, method = 8 } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const compBuf = method === 8 ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const crc = crc32(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compBuf);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(0, 8);
    cdHeader.writeUInt16LE(method, 10);
    cdHeader.writeUInt16LE(0, 12);
    cdHeader.writeUInt16LE(0, 14);
    cdHeader.writeUInt32LE(crc, 16);
    cdHeader.writeUInt32LE(compBuf.length, 20);
    cdHeader.writeUInt32LE(rawBuf.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt16LE(0, 30);
    cdHeader.writeUInt16LE(0, 32);
    cdHeader.writeUInt16LE(0, 34);
    cdHeader.writeUInt16LE(0, 36);
    cdHeader.writeUInt32LE(0, 38);
    cdHeader.writeUInt32LE(offset, 42);

    cdParts.push(cdHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function buildMinimalPdf(contentStream, { compress = true, subtype = null } = {}) {
  const raw = Buffer.isBuffer(contentStream) ? contentStream : Buffer.from(contentStream, 'latin1');
  const body = compress ? zlib.deflateSync(raw) : raw;
  // An image stream is drawn by no text operator, like a scanned page.
  const content = subtype ? Buffer.from('q Q', 'latin1') : body;
  const filter = compress && !subtype ? '/Filter /FlateDecode ' : '';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    Buffer.concat([Buffer.from(`<< ${filter}/Length ${content.length} >>\nstream\n`, 'latin1'), content, Buffer.from('\nendstream', 'latin1')])
  ];
  const parts = [Buffer.from('%PDF-1.4\n', 'latin1')];
  const offsets = [];
  let length = parts[0].length;
  objects.forEach((object, index) => {
    const part = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), Buffer.from(object), Buffer.from('\nendobj\n')]);
    offsets.push(length);
    length += part.length;
    parts.push(part);
  });
  const table = offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  parts.push(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${table}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(parts);
}

function createFakeClipboard(initial = '') {
  let value = initial;
  let reads = 0;
  let writes = 0;
  return {
    readText() {
      reads++;
      return value;
    },
    writeText(next) {
      writes++;
      value = String(next);
    },
    setValue(next) {
      value = next;
    },
    getStats() {
      return { reads, writes, value };
    }
  };
}

function createTempPlaces() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-power-tools-'));
  const places = {
    desktop: path.join(base, 'Desktop'),
    documents: path.join(base, 'Documents'),
    downloads: path.join(base, 'Downloads'),
    pictures: path.join(base, 'Pictures'),
    videos: path.join(base, 'Videos'),
    music: path.join(base, 'Music'),
    outside: path.join(base, 'OutsideSecret')
  };
  for (const dir of Object.values(places)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return {
    base,
    places,
    getPath: (name) => {
      if (!Object.prototype.hasOwnProperty.call(places, name)) {
        throw new Error(`Unknown place: ${name}`);
      }
      return places[name];
    },
    cleanup: () => fs.rmSync(base, { recursive: true, force: true })
  };
}

// ---------- ClipboardHistoryStore ----------

test('ClipboardHistoryStore is opt-in and disabled by default', () => {
  const clipboard = createFakeClipboard('secret draft');
  const store = new ClipboardHistoryStore({ clipboard, pollMs: 5000 });
  try {
    assert.equal(store.getStatus().enabled, false);
    assert.equal(store.getStatus().polling, false);

    const res = store.captureOnce();
    assert.equal(res.captured, false);
    assert.equal(res.reason, 'disabled');
    assert.equal(clipboard.getStats().reads, 0);
    assert.deepEqual(store.list(), []);

    const enabled = store.setEnabled(true);
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.polling, true);

    const disabled = store.setEnabled(false);
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.polling, false);
  } finally {
    store.dispose();
  }
});

test('ClipboardHistoryStore skips sensitive windows, empty, non-string, and overlong values', () => {
  const clipboard = createFakeClipboard('copied from vault');
  let activeWindow = { processName: '1Password.exe', windowTitle: 'Personal Vault' };
  const store = new ClipboardHistoryStore({
    clipboard,
    getForegroundWindow: () => activeWindow,
    maxChars: 20
  });
  store.setEnabled(true);
  try {
    assert.equal(store.captureOnce().reason, 'sensitive-window');
    assert.equal(store.list().length, 0);

    activeWindow = { processName: 'msedge.exe', windowTitle: 'Bank - InPrivate' };
    clipboard.setValue('routing number');
    assert.equal(store.captureOnce().reason, 'sensitive-window');
    assert.equal(store.list().length, 0);

    activeWindow = { processName: 'notepad.exe', windowTitle: 'notes.txt' };
    clipboard.setValue('   \n\t  ');
    assert.equal(store.captureOnce().reason, 'empty');

    clipboard.setValue(null);
    assert.equal(store.captureOnce().reason, 'non-string');

    clipboard.setValue('x'.repeat(21));
    assert.equal(store.captureOnce().reason, 'overlong');
    assert.equal(store.list().length, 0);
  } finally {
    store.dispose();
  }
});

test('ClipboardHistoryStore redacts secrets and never stores raw secret text', () => {
  const clipboard = createFakeClipboard('Token sk-1234567890abcdef123456 and password=hunter2');
  const store = new ClipboardHistoryStore({ clipboard });
  store.setEnabled(true);
  try {
    const res = store.captureOnce();
    assert.equal(res.captured, true);
    assert.equal(res.item.redacted, true);
    assert.ok(res.item.redactionCount >= 2);
    assert.ok(!res.item.text.includes('sk-1234567890abcdef123456'));
    assert.ok(!res.item.text.includes('hunter2'));
    assert.ok(res.item.text.includes('[REDACTED]'));
  } finally {
    store.dispose();
  }
});

test('ClipboardHistoryStore deduplicates, moves match to top, and refreshes timestamp', () => {
  let clock = 1000;
  const clipboard = createFakeClipboard('alpha');
  const store = new ClipboardHistoryStore({ clipboard, now: () => clock });
  store.setEnabled(true);
  try {
    store.captureOnce();
    clock = 2000;
    clipboard.setValue('beta');
    store.captureOnce();

    clock = 3000;
    clipboard.setValue('alpha');
    const dup = store.captureOnce();
    assert.equal(dup.captured, true);
    assert.equal(dup.deduplicated, true);

    const list = store.list();
    assert.equal(list.length, 2);
    assert.equal(list[0].text, 'alpha');
    assert.equal(list[0].updatedAt, 3000);
    assert.equal(list[1].text, 'beta');
  } finally {
    store.dispose();
  }
});

test('ClipboardHistoryStore protects pinned entries during eviction and clear({ keepPinned })', () => {
  const clipboard = createFakeClipboard('pin-me');
  const store = new ClipboardHistoryStore({ clipboard, maxItems: 3 });
  store.setEnabled(true);
  try {
    const first = store.captureOnce();
    store.pin(first.item.id, true);

    clipboard.setValue('item-2');
    const second = store.captureOnce();
    clipboard.setValue('item-3');
    store.captureOnce();
    clipboard.setValue('item-4');
    store.captureOnce();

    const afterEvict = store.list();
    assert.equal(afterEvict.length, 3);
    assert.ok(afterEvict.some((i) => i.id === first.item.id && i.pinned));
    assert.ok(!afterEvict.some((i) => i.id === second.item.id));
    assert.deepEqual(
      afterEvict.map((i) => i.text),
      ['item-4', 'item-3', 'pin-me']
    );

    const clearedKeep = store.clear({ keepPinned: true });
    assert.equal(clearedKeep.removed, 2);
    assert.equal(clearedKeep.remaining, 1);
    assert.equal(store.list()[0].text, 'pin-me');

    const clearedAll = store.clear();
    assert.equal(clearedAll.removed, 1);
    assert.equal(clearedAll.remaining, 0);
  } finally {
    store.dispose();
  }
});

test('ClipboardHistoryStore paste verifies clipboard readback and supports remove', () => {
  const clipboard = createFakeClipboard('saved line');
  const store = new ClipboardHistoryStore({ clipboard });
  store.setEnabled(true);
  try {
    const entry = store.captureOnce().item;
    clipboard.setValue('something else');

    const okPaste = store.paste(entry.id);
    assert.equal(okPaste.success, true);
    assert.equal(okPaste.verified, true);
    assert.equal(clipboard.readText(), 'saved line');

    // Simulate broken/overridden clipboard readback.
    const brokenClipboard = {
      writeText() {},
      readText() { return 'mismatch'; }
    };
    store.clipboard = brokenClipboard;
    const failedPaste = store.paste(entry.id);
    assert.equal(failedPaste.success, false);
    assert.equal(failedPaste.verified, false);

    assert.equal(store.remove(entry.id).success, true);
    assert.equal(store.remove(entry.id).success, false);
  } finally {
    store.dispose();
  }
});

// ---------- DocumentSkills ----------

test('categorizeDownload maps all expected categories accurately', () => {
  assert.equal(categorizeDownload('report.pdf'), 'Documents');
  assert.equal(categorizeDownload('photo.PNG'), 'Images');
  assert.equal(categorizeDownload('setup.msi'), 'Installers');
  assert.equal(categorizeDownload('backup.tar.gz'), 'Archives');
  assert.equal(categorizeDownload('song.mp3'), 'Audio & Video');
  assert.equal(categorizeDownload('clip.mkv'), 'Audio & Video');
  assert.equal(categorizeDownload('script.ps1'), 'Code');
  assert.equal(categorizeDownload('mystery.xyzbin'), 'Other');
  assert.equal(categorizeDownload('noext'), 'Other');
});

test('DocumentSkills reads synthetic .docx ZIP archive with exact paragraph text and XML entities', async () => {
  const env = createTempPlaces();
  try {
    const xml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
      '<w:body>',
      '<w:p><w:r><w:t>Hello &amp; welcome to </w:t></w:r><w:r><w:t>&lt;Companio&gt;</w:t></w:r></w:p>',
      '<w:p><w:r><w:t>Second line &#x2014; &quot;quoted&quot;</w:t></w:r></w:p>',
      '</w:body>',
      '</w:document>'
    ].join('');

    const docxBuffer = buildMinimalZip([
      { name: '[Content_Types].xml', data: '<Types></Types>', method: 0 },
      { name: 'word/document.xml', data: xml, method: 8 }
    ]);
    fs.writeFileSync(path.join(env.places.documents, 'project-notes.docx'), docxBuffer);

    const skills = new DocumentSkills({ getPath: env.getPath });
    const res = await skills.readDocument('project-notes.docx');
    assert.equal(res.success, true);
    assert.equal(res.verified, true);
    assert.equal(res.ext, '.docx');
    assert.equal(res.text, 'Hello & welcome to <Companio>\nSecond line — "quoted"');
  } finally {
    env.cleanup();
  }
});

test('DocumentSkills reads .txt/.md and .pdf streams, detecting scanned PDFs', async () => {
  const env = createTempPlaces();
  try {
    fs.writeFileSync(path.join(env.places.desktop, 'todo.md'), '# Tasks\n- Ship Phase 4', 'utf8');
    fs.writeFileSync(path.join(env.places.documents, 'notes.txt'), 'Plain UTF-8 note.', 'utf8');

    const pdfWithText = buildMinimalPdf('BT /F1 12 Tf 50 250 Td (Hello PDF World) Tj 0 -14 Td [(Line) -200 (Two)] TJ ET', { compress: true });
    fs.writeFileSync(path.join(env.places.downloads, 'guide.pdf'), pdfWithText);

    const scannedPdf = buildMinimalPdf(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]), { compress: false, subtype: 'Image' });
    fs.writeFileSync(path.join(env.places.downloads, 'scan.pdf'), scannedPdf);

    const skills = new DocumentSkills({ getPath: env.getPath });

    const md = await skills.readDocument('todo.md');
    assert.equal(md.success, true);
    assert.equal(md.text, '# Tasks\n- Ship Phase 4');

    const txt = await skills.readDocument('notes');
    assert.equal(txt.success, true);
    assert.equal(txt.text, 'Plain UTF-8 note.');

    const pdf = await skills.readDocument('guide.pdf');
    assert.equal(pdf.success, true);
    assert.equal(pdf.scannedLikely, false);
    assert.ok(pdf.text.includes('Hello PDF World'));
    assert.ok(pdf.text.includes('Line Two'));

    const scan = await skills.readDocument('scan.pdf');
    assert.equal(scan.success, true);
    assert.equal(scan.verified, true);
    assert.equal(scan.scannedLikely, true);
    assert.equal(scan.text, '');
    assert.equal(scan.message, SCANNED_PDF_MESSAGE);
  } finally {
    env.cleanup();
  }
});

test('DocumentSkills refuses paths outside user folders and escaping symlinks', async () => {
  const env = createTempPlaces();
  try {
    const outsideFile = path.join(env.places.outside, 'secret.txt');
    fs.writeFileSync(outsideFile, 'top secret', 'utf8');

    const skills = new DocumentSkills({ getPath: env.getPath });

    const absAttempt = await skills.readDocument(outsideFile);
    assert.equal(absAttempt.success, false);
    assert.match(absAttempt.error, /outside your user folders/i);

    const traversalAttempt = await skills.readDocument('../OutsideSecret/secret.txt');
    assert.equal(traversalAttempt.success, false);
    assert.match(traversalAttempt.error, /outside your user folders/i);

    const linkPath = path.join(env.places.documents, 'escape-link.txt');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outsideFile, linkPath, 'file');
      symlinkCreated = true;
    } catch {
      // Unprivileged Windows environments may disallow symlinks; test fake fs fallback below.
    }

    if (symlinkCreated) {
      const linkByPath = await skills.readDocument(linkPath);
      assert.equal(linkByPath.success, false);
      assert.match(linkByPath.error, /outside your user folders/i);

      const linkByName = await skills.readDocument('escape-link.txt');
      assert.equal(linkByName.success, false);
      assert.match(linkByName.error, /outside your user folders/i);
    } else {
      // Deterministic symlink-escape simulation when OS privilege blocks fs.symlinkSync.
      const fakeLink = path.join(env.places.documents, 'escape-link.txt');
      const mockedFs = {
        ...fs,
        realpathSync: (p) => (path.resolve(p) === path.resolve(fakeLink) ? outsideFile : fs.realpathSync(p))
      };
      const mockedSkills = new DocumentSkills({ getPath: env.getPath, fileSystem: mockedFs });
      const res = await mockedSkills.readDocument(fakeLink);
      assert.equal(res.success, false);
      assert.match(res.error, /outside your user folders/i);
    }
  } finally {
    env.cleanup();
  }
});

test('DocumentSkills listRecentDownloads sorts newest first and clamps limit', () => {
  const env = createTempPlaces();
  try {
    const files = ['old.txt', 'mid.pdf', 'new.png'];
    const times = [1700000001, 1700000050, 1700000100];
    files.forEach((name, idx) => {
      const full = path.join(env.places.downloads, name);
      fs.writeFileSync(full, 'data-' + idx, 'utf8');
      fs.utimesSync(full, times[idx], times[idx]);
    });
    fs.mkdirSync(path.join(env.places.downloads, 'Subfolder'));

    const skills = new DocumentSkills({ getPath: env.getPath });
    const res = skills.listRecentDownloads(2);
    assert.equal(res.success, true);
    assert.equal(res.verified, true);
    assert.equal(res.files.length, 2);
    assert.deepEqual(res.files.map((f) => f.name), ['new.png', 'mid.pdf']);
    assert.equal(res.files[0].ext, '.png');
    assert.ok(res.files[0].modifiedAt);
  } finally {
    env.cleanup();
  }
});

test('DocumentSkills planDownloadsOrganization is dry-run and apply respects confirm and collisions', async () => {
  const env = createTempPlaces();
  try {
    const dl = env.places.downloads;
    fs.writeFileSync(path.join(dl, 'invoice.pdf'), 'pdf-new', 'utf8');
    fs.writeFileSync(path.join(dl, 'avatar.jpg'), 'img-bytes', 'utf8');
    fs.writeFileSync(path.join(dl, 'collide.txt'), 'new-content', 'utf8');
    fs.writeFileSync(path.join(dl, '.hidden'), 'skip', 'utf8');
    fs.writeFileSync(path.join(dl, 'file.crdownload'), 'skip', 'utf8');
    fs.writeFileSync(path.join(dl, 'file.part'), 'skip', 'utf8');
    fs.writeFileSync(path.join(dl, 'file.tmp'), 'skip', 'utf8');
    fs.mkdirSync(path.join(dl, 'Documents'), { recursive: true });
    fs.writeFileSync(path.join(dl, 'Documents', 'collide.txt'), 'existing-content', 'utf8');

    const skills = new DocumentSkills({ getPath: env.getPath });
    const plan = skills.planDownloadsOrganization();
    assert.equal(plan.success, true);
    assert.deepEqual(
      plan.moves.map((m) => `${m.category}/${m.name}`),
      ['Documents/collide.txt', 'Documents/invoice.pdf', 'Images/avatar.jpg']
    );
    assert.equal(plan.skippedCount, 5); // 1 folder + 1 hidden + 3 temp downloads
    // Dry-run must not move any files.
    assert.equal(fs.existsSync(path.join(dl, 'invoice.pdf')), true);
    assert.equal(fs.existsSync(path.join(dl, 'avatar.jpg')), true);

    // Missing confirm cancels safely.
    const noConfirm = await skills.applyDownloadsOrganization();
    assert.equal(noConfirm.success, false);
    assert.equal(noConfirm.cancelled, true);

    // Declined confirm moves zero files.
    let promptTitle = '';
    const declined = await skills.applyDownloadsOrganization(async (title) => {
      promptTitle = title;
      return false;
    });
    assert.equal(promptTitle, 'Organize Downloads folder?');
    assert.equal(declined.success, false);
    assert.equal(declined.cancelled, true);
    assert.equal(fs.existsSync(path.join(dl, 'invoice.pdf')), true);

    // Approved confirm moves non-colliding files and never overwrites collision.
    const applied = await skills.applyDownloadsOrganization(async () => true);
    assert.equal(applied.success, true);
    assert.equal(applied.verified, true);
    assert.equal(applied.moved, 2);
    assert.equal(applied.skippedCollisions, 1);
    assert.equal(applied.undoMoves.length, 2);
    assert.equal(fs.existsSync(path.join(dl, 'Documents', 'invoice.pdf')), true);
    assert.equal(fs.existsSync(path.join(dl, 'Images', 'avatar.jpg')), true);
    assert.equal(fs.existsSync(path.join(dl, 'collide.txt')), true);
    assert.equal(fs.readFileSync(path.join(dl, 'Documents', 'collide.txt'), 'utf8'), 'existing-content');
  } finally {
    env.cleanup();
  }
});

// ---------- SystemToggles ----------

test('SystemToggles validates inputs strictly before calling execute', async () => {
  let calls = 0;
  const toggles = new SystemToggles({
    execute: async () => {
      calls++;
      return { stdout: '', stderr: '' };
    }
  });

  assert.equal((await toggles.setNightLight('yes')).success, false);
  assert.equal((await toggles.setFocusAssist('gaming')).success, false);
  assert.equal((await toggles.setFocusAssist(null)).success, false);
  assert.equal((await toggles.setMicMute(1)).success, false);
  assert.equal((await toggles.setAudioOutputDevice('')).success, false);
  assert.equal((await toggles.setAudioOutputDevice('   ')).success, false);
  assert.equal((await toggles.powerAction('format', async () => true)).success, false);
  assert.equal(calls, 0);
});

test('SystemToggles powerAction enforces confirmation gating and safe fixed commands', async () => {
  const scripts = [];
  const toggles = new SystemToggles({
    execute: async (script) => {
      scripts.push(script);
      return { stdout: 'OK|restart', stderr: '' };
    }
  });

  const missingConfirm = await toggles.powerAction('shutdown');
  assert.equal(missingConfirm.success, false);
  assert.equal(missingConfirm.cancelled, true);

  const declined = await toggles.powerAction('shutdown', async () => false);
  assert.equal(declined.success, false);
  assert.equal(declined.cancelled, true);
  assert.equal(scripts.length, 0);

  const confirmed = await toggles.powerAction('restart', async (title, message) => {
    assert.match(title, /restart/i);
    assert.match(message, /restart/i);
    return true;
  });
  assert.equal(confirmed.success, true);
  assert.equal(confirmed.verified, true);
  assert.equal(scripts.length, 1);
  assert.ok(scripts[0].includes('shutdown.exe /r /t 5'));
});

test('SystemToggles setMicMute verifies readback and uses idempotent CompanioMicAudio guard', async () => {
  const scripts = [];
  let nextStdout = 'True';
  const toggles = new SystemToggles({
    execute: async (script) => {
      scripts.push(script);
      return { stdout: nextStdout, stderr: '' };
    }
  });

  const ok = await toggles.setMicMute(true);
  assert.equal(ok.success, true);
  assert.equal(ok.verified, true);
  assert.equal(ok.muted, true);
  assert.ok(scripts[0].includes("if (-not ('CompanioMicAudio' -as [type]))"));
  assert.ok(scripts[0].includes('GetDefaultAudioEndpoint(1, 0'));

  nextStdout = 'True';
  const mismatch = await toggles.setMicMute(false);
  assert.equal(mismatch.success, false);
  assert.equal(mismatch.verified, false);

  nextStdout = 'garbage';
  const invalid = await toggles.setMicMute(true);
  assert.equal(invalid.success, false);
  assert.equal(invalid.verified, false);
});

test('SystemToggles listAudioDevices and setAudioOutputDevice handle matching, ambiguity, and Base64 safety', async () => {
  const trickyId = "{0.0.0.00000000}.'{hack}'; Write-Host pwned";
  const mockDevices = [
    { id: trickyId, name: 'Studio Headphones (USB)', isDefault: false },
    { id: '{dev-spk-1}', name: 'Desk Speakers Left', isDefault: true },
    { id: '{dev-spk-2}', name: 'Desk Speakers Right', isDefault: false }
  ];

  const scripts = [];
  const toggles = new SystemToggles({
    execute: async (script) => {
      scripts.push(script);
      if (script.includes('[CompanioAudioRouter]::ListPlaybackDevices()')) {
        return { stdout: JSON.stringify(mockDevices), stderr: '' };
      }
      return { stdout: trickyId, stderr: '' };
    }
  });

  const listed = await toggles.listAudioDevices();
  assert.equal(listed.success, true);
  assert.equal(listed.verified, true);
  assert.equal(listed.devices.length, 3);
  assert.ok(scripts[0].includes("if (-not ('CompanioAudioRouter' -as [type]))"));
  assert.ok(scripts[0].includes('EnumAudioEndpoints(0, 1'));

  // Ambiguous substring refuses switching and does not run SetDefaultEndpoint.
  const beforeAmbiguous = scripts.length;
  const ambiguous = await toggles.setAudioOutputDevice('Desk Speakers');
  assert.equal(ambiguous.success, false);
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(scripts.length, beforeAmbiguous + 1);
  assert.ok(!scripts[scripts.length - 1].includes('[CompanioAudioRouter]::SetDefaultEndpoint('));

  // Unique substring switches and passes device ID strictly via Base64 (never interpolated raw).
  const switched = await toggles.setAudioOutputDevice('studio headphones');
  assert.equal(switched.success, true);
  assert.equal(switched.verified, true);
  const switchScript = scripts[scripts.length - 1];
  assert.ok(switchScript.includes("if (-not ('CompanioAudioRouter' -as [type]))"));
  assert.ok(switchScript.includes('[CompanioAudioRouter]::SetDefaultEndpoint('));
  assert.ok(switchScript.includes('FromBase64String('));
  assert.ok(!switchScript.includes('Write-Host pwned'));
  assert.ok(switchScript.includes(Buffer.from(trickyId, 'utf8').toString('base64')));

  // Single-object JSON quirk from PowerShell 5.1 is normalized to an array.
  const singleToggles = new SystemToggles({
    execute: async () => ({
      stdout: JSON.stringify({ id: '{only-one}', name: 'HDMI Audio', isDefault: true }),
      stderr: ''
    })
  });
  const singleList = await singleToggles.listAudioDevices();
  assert.equal(singleList.success, true);
  assert.equal(singleList.devices.length, 1);
  assert.equal(singleList.devices[0].name, 'HDMI Audio');
});

test('SystemToggles setNightLight and setFocusAssist report honest outcomes', async () => {
  const nlScripts = [];
  const nlToggles = new SystemToggles({
    execute: async (script) => {
      nlScripts.push(script);
      if (nlScripts.length === 1) return { stdout: 'OK|CHANGED|true', stderr: '' };
      return { stdout: 'ERROR|SCHEMA|Windows Night Light schema differs on this build; cannot toggle safely.', stderr: '' };
    }
  });
  const nlOn = await nlToggles.setNightLight(true);
  assert.equal(nlOn.success, true);
  assert.equal(nlOn.verified, true);
  assert.equal(nlOn.enabled, true);

  const nlMismatch = await nlToggles.setNightLight(false);
  assert.equal(nlMismatch.success, false);
  assert.equal(nlMismatch.verified, false);
  assert.match(nlMismatch.error, /schema/i);

  const faScripts = [];
  const faToggles = new SystemToggles({
    execute: async (script) => {
      faScripts.push(script);
      return { stdout: 'HANDOFF|Windows 11 restricts direct Focus Assist CloudStore writes; opened Focus settings.', stderr: '' };
    }
  });
  const fa = await faToggles.setFocusAssist('priority');
  assert.equal(fa.success, true);
  assert.equal(fa.verified, false);
  assert.equal(fa.handoffOnly, true);
  assert.ok(faScripts[0].includes(Buffer.from('priority', 'utf8').toString('base64')));
});
