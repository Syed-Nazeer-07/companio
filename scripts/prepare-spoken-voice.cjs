'use strict';
// Build-time only. Adds the offline spoken voice (sherpa-onnx program and the
// Piper "Joe" voice) to build/bundled-voice/<arch>/tts from pinned archives.
// Optional third argument: a folder that already holds the archives.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const RELEASES = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/';
const engine = (arch, sha256) => ({
  file: `sherpa-onnx-v1.13.8-win-${arch}-shared-MD-Release.tar.bz2`, tag: 'v1.13.8', sha256
});
const ENGINES = {
  arm64: engine('arm64', '40fd749779c41e357c4a1382b071970999d4828ceb50b133b1643878ca08ead8'),
  x64: engine('x64', '3e971a04b2e0ba4dfa53d381a006367ce8c9f5f09b4ae00043e9845c2baded22')
};
const VOICE = {
  file: 'vits-piper-en_US-joe-medium.tar.bz2', tag: 'tts-models',
  sha256: '261b903a1fb2ce621e2b5b14233cd41223c3b9f9590f896c11daee4df22d9bd3'
};
const PROGRAM = ['sherpa-onnx-offline-tts.exe', 'onnxruntime.dll', 'onnxruntime_providers_shared.dll'];

async function fetchPinned({ file, tag, sha256 }, folder, cache) {
  const cached = cache && path.join(cache, file);
  const target = cached && fs.existsSync(cached) ? cached : path.join(folder, file);
  if (target !== cached) {
    const response = await fetch(RELEASES + tag + '/' + file);
    if (!response.ok) throw Error(`Download failed (${response.status}): ${file}`);
    fs.writeFileSync(target, Buffer.from(await response.arrayBuffer()));
  }
  const actual = crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex');
  if (actual !== sha256) throw Error('Checksum mismatch: ' + file);
  return target;
}

async function prepareSpokenVoice(arch, cache) {
  if (!ENGINES[arch]) throw Error('Usage: node scripts/prepare-spoken-voice.cjs arm64|x64 [folder-with-archives]');
  const destination = path.join(__dirname, '..', 'build', 'bundled-voice', arch, 'tts');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-tts-build-'));
  // Windows' own tar reads bz2; a Git Bash tar earlier on PATH would not take these paths.
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  try {
    const program = await fetchPinned(ENGINES[arch], temporary, cache);
    const voice = await fetchPinned(VOICE, temporary, cache);
    fs.rmSync(destination, { recursive: true, force: true });
    fs.mkdirSync(path.join(destination, 'voice'), { recursive: true });
    execFileSync(tar, ['-xf', program, '-C', temporary]);
    const binaries = path.join(temporary, ENGINES[arch].file.replace('.tar.bz2', ''), 'bin');
    for (const name of PROGRAM) fs.copyFileSync(path.join(binaries, name), path.join(destination, name));
    execFileSync(tar, ['-xf', voice, '--strip-components=1', '-C', path.join(destination, 'voice')]);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
  console.log('Prepared the offline spoken voice for ' + arch + '.');
}

module.exports = { prepareSpokenVoice };

if (require.main === module) {
  prepareSpokenVoice(process.argv[2], process.argv[3]).catch(err => { console.error(err.message); process.exitCode = 1; });
}
