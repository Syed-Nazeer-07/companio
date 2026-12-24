'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ManagedModelManager, MODEL_CATALOG } = require('../electron/automation/managedModelManager.cjs');

const root = path.join(__dirname, '..');

test('Sequential 4-step setup wizard handles upgrade skipping, workArea bounds, tiers, authoritative operation state, and non-vision filtering', () => {
  const mainSrc = fs.readFileSync(path.join(root, 'electron/main.cjs'), 'utf8');
  assert.match(mainSrc, /INSTALLER_SETUP_MODE\s*=\s*process\.argv\.includes\('--installer-setup'\)/);
  assert.match(mainSrc, /hasExistingUserSetup/);
  assert.match(mainSrc, /getCenteredWorkAreaBounds/);
  assert.match(mainSrc, /screen\.getPrimaryDisplay\(\)\.workArea/);
  assert.match(mainSrc, /createSetupBootstrapperWindow/);
  assert.match(mainSrc, /secureHandle\('open-setup-bootstrapper'/);
  assert.match(mainSrc, /secureHandle\('complete-setup-bootstrapper'/);
  assert.match(mainSrc, /backgroundColor:\s*'#111215'/);

  const preloadSrc = fs.readFileSync(path.join(root, 'electron/preload.cjs'), 'utf8');
  assert.match(preloadSrc, /openSetupBootstrapper:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('open-setup-bootstrapper'\)/);
  assert.match(preloadSrc, /completeSetupBootstrapper:\s*\(options\)\s*=>\s*ipcRenderer\.invoke\('complete-setup-bootstrapper',\s*options\)/);

  const viewSrc = fs.readFileSync(path.join(root, 'src/components/onboarding/SetupBootstrapperView.tsx'), 'utf8');
  for (const stepLabel of ['Welcome', 'Choose intelligence', 'Appearance', 'Install and launch']) {
    assert.ok(viewSrc.includes(stepLabel), `Missing sequential wizard step: ${stepLabel}`);
  }
  for (const modeLabel of ['Local AI', 'Cloud AI', 'Continue without AI']) {
    assert.ok(viewSrc.includes(modeLabel), `Missing mode option: ${modeLabel}`);
  }
  // Excludes vision models from conversational setup tiers & renders independent scroll + sticky footer
  assert.match(viewSrc, /filter\(\(m:\s*any\)\s*=>\s*!m\.multimodal\)/);
  assert.match(viewSrc, /h-screen w-screen flex flex-col overflow-hidden/);
  assert.match(viewSrc, /data-setup-scroll-body="true"/);
  assert.match(viewSrc, /More models \(Advanced\)/);
  assert.match(viewSrc, /operation\.pausable/);
  assert.match(viewSrc, /operation\.status\s*===\s*'paused'/);
  assert.match(viewSrc, /setCloudAiKey/);
  assert.match(viewSrc, /testCloudAi/);
  assert.match(viewSrc, /pauseManagedAiDownload/);
  assert.match(viewSrc, /resumeManagedAiDownload/);
  assert.match(viewSrc, /cancelManagedAiDownload/);
  assert.match(viewSrc, /isLocalReady/);
  assert.match(viewSrc, /verifyManagedAiHealth/);
  assert.doesNotMatch(viewSrc, /emerald-|sky-/);

  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\/components\/onboarding\/SetupBootstrapperView['"]\)/);
  assert.match(appSrc, /import\s+\{\s*DashboardLayout/);
  assert.match(appSrc, /KeepAliveTabPane/);
  assert.match(appSrc, /view === 'setup'/);
});

test('ManagedModelManager listModels exposes all 5 catalog models with runtime size, total disk requirement, compatibility, and speed/quality notes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-bootstrap-test-'));
  try {
    const manager = new ManagedModelManager({ userData: tmpDir, arch: 'arm64' });
    const models = manager.listModels();
    const ids = models.map((m) => m.id);
    for (const requiredId of ['qwen3-0.6b', 'qwen2.5-1.5b', 'qwen3-1.7b', 'smollm2-1.7b', 'qwen3-4b']) {
      assert.ok(ids.includes(requiredId), `Missing model ${requiredId} in MODEL_CATALOG`);
      assert.ok(MODEL_CATALOG[requiredId]);
    }
    for (const model of models) {
      assert.ok(typeof model.runtimeSizeDisplay === 'string' && model.runtimeSizeDisplay.length > 0);
      assert.ok(typeof model.totalRequiredBytes === 'number' && model.totalRequiredBytes > model.sizeBytes);
      assert.ok(typeof model.totalRequiredDisplay === 'string' && model.totalRequiredDisplay.length > 0);
      assert.equal(typeof model.compatible, 'boolean');
      assert.ok(typeof model.speedQualitySummary === 'string' && model.speedQualitySummary.length > 10);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('pending installation survives partial AI configuration and relaunch; only completion or a legacy upgrade skips setup', () => {
  const { shouldOpenSetup, markSetupComplete, hasCompletedSetup } = require('../electron/automation/setupState.cjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-pending-setup-'));
  try {
    const manifest = {mode:'local_now',isUpgrade:false};
    fs.mkdirSync(path.join(tmp,'managed-ai'),{recursive:true});
    fs.writeFileSync(path.join(tmp,'managed-ai','config.json'),'{}');
    assert.equal(shouldOpenSetup({userData:tmp,manifest,installer:false,force:false,smoke:false}),true);
    assert.equal(hasCompletedSetup(tmp,{isUpgrade:true}),true);
    markSetupComplete(tmp);
    assert.equal(shouldOpenSetup({userData:tmp,manifest,installer:true,force:false,smoke:false}),false);
    assert.equal(shouldOpenSetup({userData:tmp,manifest,installer:false,force:true,smoke:false}),true);
    assert.equal(shouldOpenSetup({userData:tmp,manifest,installer:true,force:true,smoke:true}),false);
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
});
