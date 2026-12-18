'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('Phase 4 small bootstrapper installer architecture includes HiDPI NSIS setup options A/B/C without bundled LLM weights', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.build?.win?.signtoolOptions?.publisherName, 'Companio Team');
  assert.equal(pkg.build?.nsis?.include, 'build/installer.nsh');
  assert.equal(pkg.build?.nsis?.oneClick, false);
  assert.equal(pkg.build?.nsis?.deleteAppDataOnUninstall, false);

  // Never bundle multi-GB GGUF model files inside the base installer
  const pkgText = JSON.stringify(pkg.build);
  assert.doesNotMatch(pkgText, /\.gguf/i);

  const nshPath = path.join(root, 'build/installer.nsh');
  assert.equal(fs.existsSync(nshPath), true);
  const nsh = fs.readFileSync(nshPath, 'utf8');

  // Crisp HiDPI rendering on 150%/200% Windows 11 displays, zero inaccurate MB guesses, preserves upgrades
  assert.match(nsh, /ManifestDPIAware\s+true/);
  assert.doesNotMatch(nsh, /CompanioAiSetupPageCreate/);
  assert.doesNotMatch(nsh, /~110\s*MB/);
  assert.match(nsh, /isUpgrade/);
  assert.match(nsh, /companio_history_v1\.json/);
  assert.match(nsh, /managed-ai\\config\.json/);
  assert.match(nsh, /local_now/);
  assert.match(nsh, /"later"/);
  assert.match(nsh, /qwen2\.5-1\.5b/);
  assert.match(nsh, /installer-ai-setup\.json/);

  // Must remain completely non-blocking during silent /S automated CI installs
  assert.match(nsh, /\$\{If\}\s+\$\{Silent\}|IfSilent/);
  assert.match(nsh, /MUI_FINISHPAGE_RUN\s+"\$INSTDIR\\Companio\.exe"/);
  assert.match(nsh, /MUI_FINISHPAGE_RUN_PARAMETERS\s+"--installer-setup"/);
});

test('prepare-bundled-voice copies only runtime binaries and DLLs without whisper test/bench tools', () => {
  const prep = fs.readFileSync(path.join(root, 'scripts/prepare-bundled-voice.cjs'), 'utf8');
  assert.match(prep, /whisper-cli\.exe/);
  assert.match(prep, /\.endsWith\(['"]\.dll['"]\)/);
  assert.doesNotMatch(prep, /fs\.cpSync\(/);
});

test('unsigned previews have one RC-only publisher with native offline acceptance gates', () => {
  const ci = fs.readFileSync(path.join(root,'.github/workflows/ci.yml'),'utf8');
  const manual = fs.readFileSync(path.join(root,'.github/workflows/release.yml'),'utf8');
  assert.match(ci,/Only RC versions may use the unsigned preview publisher/);
  assert.match(ci,/needs: \[verify, arm64-native-smoke, package-preview\]/);
  assert.match(ci,/prerelease: true/);
  assert.match(ci,/npm audit --omit=dev --audit-level=low/);
  assert.match(ci,/Run real offline speech transcription on ARM64/);
  assert.match(ci,/Run real offline speech transcription on x64/);
  assert.match(ci,/test-offline-inference\.cjs model/);
  assert.match(manual,/workflow_dispatch:/);
  assert.doesNotMatch(manual,/push:\s*\n\s*tags:/);
  assert.doesNotMatch(manual,/action-gh-release|contents: write/);
});

test('offline speech fixture is immutable, valid 16kHz PCM and contains no user recordings', () => {
  const {gunzipSync} = require('node:zlib');
  const {createHash} = require('node:crypto');
  const {validateWave} = require('../electron/automation/whisperSpeech.cjs');
  const wav=gunzipSync(Buffer.from(fs.readFileSync(path.join(root,'test/fixtures/offline-speech.wav.gz.b64'),'utf8'),'base64'));
  assert.equal(createHash('sha256').update(wav).digest('hex'),'e6e65e92fe224ff234e3fabe5cfd9263ec06aa28ed5ff1ed2312000fe59a6b36');
  assert.equal(validateWave(wav).length,82124);
});
