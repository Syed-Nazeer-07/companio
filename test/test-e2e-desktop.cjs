'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const unpackedDirectories = process.arch === 'arm64'
  ? ['win-arm64-unpacked', 'win-unpacked']
  : ['win-unpacked'];
const binary = unpackedDirectories
  .map((dir) => path.join(root, 'release', dir, 'Companio.exe'))
  .find((candidate) => fs.existsSync(candidate));

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
        try { resolve(JSON.parse(body)); } catch (err) { reject(err); }
      });
    });
    req.on('error', reject);
    req.setTimeout(1500, () => req.destroy(new Error('timeout')));
  });
}

async function waitForCdp(port, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const info = await httpGetJson(`http://127.0.0.1:${port}/json/version`);
      if (info?.webSocketDebuggerUrl) return info;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Timed out waiting for Electron CDP endpoint');
}

async function findPageByView(browser, viewName, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const ctx of browser.contexts()) {
      for (const page of ctx.pages()) {
        if (page.url().includes(`view=${viewName}`)) return page;
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for view=${viewName} window`);
}

async function assertDashboardLayout(page, name) {
  const layout = await page.evaluate(() => {
    const host = document.querySelector('[data-scroll-host="control-center"]');
    const main = document.querySelector('.control-center main');
    return {
      viewport: innerWidth,
      rootWidth: document.documentElement.scrollWidth,
      mainWidth: main?.clientWidth,
      mainScrollWidth: main?.scrollWidth,
      hostWidth: host?.clientWidth,
      hostScrollWidth: host?.scrollWidth
    };
  });
  assert.ok(layout.rootWidth <= layout.viewport + 2, name + ' root overflow: ' + JSON.stringify(layout));
  assert.ok(layout.mainWidth > 0 && layout.mainScrollWidth <= layout.mainWidth + 2, name + ' main overflow: ' + JSON.stringify(layout));
  assert.ok(layout.hostWidth > 0 && layout.hostScrollWidth <= layout.hostWidth + 2, name + ' content overflow: ' + JSON.stringify(layout));
}

async function openSection(page, label) {
  const section = page.locator('aside').getByRole('button', { name: label, exact: true });
  if (!(await section.isVisible())) await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await section.click();
}

async function captureDashboardEvidence(page, report) {
  const out = path.join(root, 'release', 'ui-evidence');
  fs.mkdirSync(out, { recursive: true });
  const client = await page.context().newCDPSession(page);
  const initialTheme = await page.locator('html').getAttribute('data-theme');
  const scrollTop = () => page.locator('[data-scroll-host="control-center"]').evaluate(el => { el.scrollTop=0; });
  const selectTheme = async theme => {
    if (await page.locator('html').getAttribute('data-theme') !== theme) {
      await openSection(page, 'Pets');
      await page.getByRole('button', { name: theme === 'light' ? 'Light' : 'Dark', exact:true }).click();
      await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
    }
  };
  const capture = async name => {
    await assertDashboardLayout(page, name);
    await page.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled', timeout: 15000 });
  };
  try {
    for (const [theme,width,height] of [['light',960,720],['dark',1440,900]]) {
      await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await page.waitForFunction(size => innerWidth === size.width && innerHeight === size.height, {width,height});
      await selectTheme(theme);
      await page.getByRole('button', {name:'Chat',exact:true}).click();
      await page.getByRole('textbox', {name:'Companio command'}).waitFor({state:'visible'});
      await scrollTop();
      await capture('home-'+theme+'-'+width);
      await openSection(page, 'Actions');
      await page.getByRole('textbox', {name:'Filter automation tools'}).fill('Set System Volume');
      await page.getByRole('button', {name:/Set System Volume/}).click();
      const level = page.getByRole('spinbutton');
      await level.fill('47');
      await level.focus();
      await page.keyboard.press('Tab');
      const focus = await page.evaluate(() => ({
        label: document.activeElement?.textContent?.trim(),
        outline: getComputedStyle(document.activeElement).outlineStyle
      }));
      assert.match(focus.label || '', /Run action/);
      assert.notEqual(focus.outline, 'none', 'Keyboard-focused Run action must have a visible outline');
      await capture('automation-'+theme+'-'+width);
    }
    await page.getByRole('button', {name:'Settings',exact:true}).click();
    const checkButton=page.getByRole('button',{name:'Check for updates',exact:true});
    await checkButton.waitFor({state:'visible'});
    const unopened=await page.evaluate(()=>window.companioDesktop.openCheckedRelease());
    assert.equal(unopened.success,false,'Must not open any release before a successful check');
    await scrollTop();
    await capture('settings-dark-release-check');
    await checkButton.click();
    const check=page.locator('[data-release-check-result]');
    await check.waitFor({state:'visible',timeout:20000});
    const status=await check.getAttribute('data-release-check-result');
    // External API availability can vary; verify an explicit error rather than
    // treating a network outage as an available or current release.
    assert.ok(['current','available','error'].includes(status), 'Unexpected update check status: '+status);
    assert.equal(await page.getByRole('button',{name:'Open official release'}).count(),status==='available'?1:0);
    if(status==='current') await check.getByText('No newer release found',{exact:true}).waitFor();
    report.releaseCheckStatus=status;
    await scrollTop();
    await capture('settings-dark-release-result');
    report.steps.push('dashboard_layout_theme_and_release_check_verified');
  } finally {
    await client.send('Emulation.clearDeviceMetricsOverride').catch(()=>{});
    await client.detach().catch(()=>{});
    if (initialTheme === 'light' || initialTheme === 'dark') await selectTheme(initialTheme);
  }
}

// A fast packaged UI regression for ordinary feature pushes. No real
// desktop actions are executed; the compound request is cancelled at review.
async function verifyPhase2Interface(dashboard, overlay, report) {
  const out = path.join(root, 'release', 'ui-evidence');
  fs.mkdirSync(out, { recursive: true });
  await openSection(dashboard, 'Pets');
  await dashboard.locator('[data-character-card="kiko"]').click();
  await overlay.waitForSelector('[data-appearance="character"] .companio-character');
  await dashboard.locator('[data-appearance-option="minimal"]').click();
  await overlay.waitForSelector('[data-appearance="minimal"] .overlay-launcher');
  assert.equal(await overlay.locator('.companio-character').count(), 0);
  assert.equal(await dashboard.locator('[data-character-card]').count(), 0);
  const client = await dashboard.context().newCDPSession(dashboard);
  try {
    for (const [theme, width, height] of [['Light', 960, 720], ['Dark', 1440, 900]]) {
      await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await openSection(dashboard, 'Pets');
      await dashboard.getByRole('button', { name: theme, exact: true }).click();
      await dashboard.waitForFunction(expected => document.documentElement.dataset.theme === expected, theme.toLowerCase());
      await dashboard.screenshot({path: path.join(out, 'appearance-' + theme.toLowerCase() + '.png'), animations:'disabled'});
      await dashboard.getByRole('button', {name:'Chat', exact:true}).click();
      await dashboard.getByRole('textbox', {name:'Companio command'}).waitFor();
      await assertDashboardLayout(dashboard, 'assistant-' + theme);
      await dashboard.screenshot({path: path.join(out, 'assistant-' + theme.toLowerCase() + '.png'), animations:'disabled'});
    }
  } finally {
    await client.send('Emulation.clearDeviceMetricsOverride').catch(()=>{});
    await client.detach().catch(()=>{});
  }
  await dashboard.getByRole('button', {name:'Open assistant'}).click();
  const input = overlay.getByRole('textbox', {name:'Companio command'});
  await input.waitFor({state:'visible'});
  await input.fill('Open Notepad and set volume to 45%');
  await overlay.waitForFunction(() => document.querySelector('[aria-label="Companio command"]')?.value === 'Open Notepad and set volume to 45%');
  const dialog = overlay.locator('[role="dialog"][aria-labelledby="companio-approval-title"]');
  assert.equal(await dialog.count(), 0, 'Draft must not trigger review until submitted');
  const before = await overlay.evaluate(() => window.companioDesktop.loadHistoryStore());
  assert.equal(before.backup.conversations.some(m => m.sender === 'user'), false);
  await assertOverlayBounds(overlay);
  await overlay.screenshot({path: path.join(out, 'overlay-draft.png'), animations:'disabled'});
  await input.press('Enter');
  await dialog.waitFor({state:'visible', timeout:10000});
  await overlay.screenshot({path: path.join(out, 'overlay-review.png'), animations:'disabled'});
  await dialog.getByRole('button', {name:'Cancel', exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  await overlay.waitForFunction(() => document.querySelector('.companio-speech')?.textContent?.toLowerCase().includes('cancel'));
  await input.fill('Create text file "ci-test.txt" with "A  B" then open text file "ci-test.txt"');
  await input.press('Enter');
  await dialog.waitFor({state:'visible', timeout:10000});
  const workflow = await dialog.textContent();
  assert.match(workflow || '', /win\.textfile\.create/);
  assert.match(workflow || '', /win\.textfile\.open/);
  assert.match(workflow || '', /A  B/);
  await overlay.screenshot({path: path.join(out, 'overlay-cross-app-review.png'), animations:'disabled'});
  await dialog.getByRole('button', {name:'Cancel', exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  await overlay.waitForFunction(() => document.querySelector('.companio-speech')?.textContent?.toLowerCase().includes('cancel'));
  const workflowHistory = await overlay.evaluate(() => window.companioDesktop.loadHistoryStore());
  assert.equal(workflowHistory.backup.automationLogs.some(log=>log.tool.startsWith('win.textfile.')), false);
  report.steps.push('cross_app_file_workflow_review_cancel_verified');
  await input.fill('12 * 15');
  await overlay.getByRole('button', {name:'Send command'}).click();
  await overlay.locator('.companio-speech').filter({hasText:'180'}).waitFor({state:'visible'});
  await assertOverlayBounds(overlay);
  await overlay.screenshot({path: path.join(out, 'overlay-response.png'), animations:'disabled'});
  const after = await overlay.evaluate(() => window.companioDesktop.loadHistoryStore());
  assert.equal(after.backup.automationLogs.some(log=>['win.notepad.launch','win.volume.set'].includes(log.tool)), false);
  report.steps.push('minimal_character_mode_switch_theme_layout_draft_review_and_math');
}

async function assertOverlayBounds(overlay) {
  const bounds = await overlay.locator('.overlay-panel').evaluate(el => {
    const rect = el.getBoundingClientRect();
    return {x:rect.x,y:rect.y,right:rect.right,bottom:rect.bottom,w:innerWidth,h:innerHeight,clientWidth:el.clientWidth,scrollWidth:el.scrollWidth};
  });
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.right <= bounds.w+1 && bounds.bottom <= bounds.h+1 && bounds.scrollWidth <= bounds.clientWidth+2, JSON.stringify(bounds));
}

async function run() {
  if (!binary) {
    throw new Error(
      `Packaged ${process.arch} Companio.exe missing. Build with: npx electron-builder --win --${process.arch} --dir --publish never`
    );
  }

  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'companio-e2e-'));
  const port = await getFreePort();
  const setupOnly = process.argv.includes('--setup-only');
  if (setupOnly) {
    fs.writeFileSync(path.join(profileDir, 'installer-ai-setup.json'), JSON.stringify({ mode: 'local_now', isUpgrade: false }));
    fs.mkdirSync(path.join(profileDir, 'managed-ai'), { recursive: true });
    fs.writeFileSync(path.join(profileDir, 'managed-ai', 'config.json'), '{}');
  }
  const child = spawn(binary, [`--user-data-dir=${profileDir}`, `--remote-debugging-port=${port}`, ...(setupOnly ? ['--installer-setup'] : [])], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'production' },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout = (stdout + d.toString()).slice(-8000); });
  child.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-8000); });

  let browser = null;
  const startedAt = Date.now();
  const report = { binary, profileDir, port, steps: [] };

  try {
    await waitForCdp(port, 25000);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);

    if (setupOnly) {
      const setup = await findPageByView(browser, 'setup', 15000);
      await setup.waitForSelector('[data-companio-setup-bootstrapper="true"]');
      const output = path.join(root, 'release', 'ui-evidence');
      fs.mkdirSync(output, {recursive:true});
      await setup.getByRole('button', {name:'Continue', exact:true}).click();
      await setup.getByRole('radio', {name:/Continue without AI/}).click();
      await setup.getByRole('button', {name:'Continue', exact:true}).click();
      await setup.getByRole('button', {name:'Test microphone'}).waitFor();
      await setup.screenshot({path:path.join(output,'setup-appearance-microphone.png'),animations:'disabled'});
      await setup.getByRole('button',{name:'Back',exact:true}).click();
      assert.equal(await setup.getByRole('radio',{name:/Continue without AI/}).getAttribute('aria-checked'),'true');
      await setup.getByRole('button',{name:'Continue',exact:true}).click();
      await setup.getByRole('button',{name:'Continue',exact:true}).click();
      assert.equal(fs.existsSync(path.join(profileDir,'setup-complete.json')),false);
      await setup.screenshot({path:path.join(output,'setup-review.png'),animations:'disabled'});
      await setup.getByRole('button',{name:'Launch Companio',exact:true}).click();
      const completedOverlay = await findPageByView(browser,'overlay',15000);
      await completedOverlay.waitForSelector('[data-companio-ready="true"]', {timeout:15000});
      assert.equal(JSON.parse(fs.readFileSync(path.join(profileDir,'setup-complete.json'),'utf8')).completed,true);
      assert.equal(fs.existsSync(path.join(profileDir,'installer-ai-setup.json')),false);
      const completedDashboard = await findPageByView(browser,'dashboard',15000);
      await completedDashboard.getByRole('textbox',{name:'Companio command'}).waitFor();
      await completedDashboard.screenshot({path:path.join(output,'setup-completed.png'),animations:'disabled'});
      report.steps.push('pending_setup_survives_config_then_completes_basic_mode');
      console.log('COMPANIO_SETUP_OK:',JSON.stringify(report));
      return;
    }

    const overlay = await findPageByView(browser, 'overlay', 15000);
    await overlay.waitForSelector('[data-companio-ready="true"]', { timeout: 15000 });
    const dashboard = await findPageByView(browser, 'dashboard', 15000);
    await dashboard.waitForLoadState('domcontentloaded');
    await dashboard.getByText(require('../package.json').version + ' · Preview build', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
    report.startupMs = Date.now() - startedAt;
    report.steps.push('startup_ready');

    // 1. Security boundary verification on both isolated renderers
    for (const [label, page] of [['overlay', overlay], ['dashboard', dashboard]]) {
      const sec = await page.evaluate(() => ({
        hasRequire: typeof window.require !== 'undefined',
        hasProcess: typeof window.process !== 'undefined',
        hasExecuteTool: typeof window.companioDesktop?.executeTool === 'function',
        hasLegacyGlobal: typeof window.auraDesktop !== 'undefined'
      }));
      assert.equal(sec.hasRequire, false, `${label}: window.require must not exist`);
      assert.equal(sec.hasProcess, false, `${label}: window.process must not exist`);
      assert.equal(sec.hasExecuteTool, true, `${label}: preload executeTool missing`);
    }
    const invalidIpc = await overlay.evaluate(() =>
      window.companioDesktop.executeTool('win.volume.set', { level: 'invalid' })
    );
    assert.equal(invalidIpc.success, false);
    assert.equal(invalidIpc.verified, false);
    report.steps.push('security_boundaries_verified');

    // 2. Onboarding wizard: live character preview, multi-step flow & completion
    const wizardHeading = dashboard.locator('#companio-welcome-heading');
    await wizardHeading.waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await dashboard.locator('[data-appearance-option="minimal"]').getAttribute('aria-pressed'), 'true');
    await overlay.waitForSelector('.overlay-launcher');
    assert.equal(await overlay.locator('.companio-character').count(), 0);
    await dashboard.locator('[data-appearance-option="character"]').click();
    await dashboard.getByRole('button', { name: /Pixel/i }).click();
    await overlay.waitForFunction(
      () => document.querySelector('[data-character]')?.getAttribute('data-character') === 'pixel',
      { timeout: 8000 }
    );
    await dashboard.getByRole('button', { name: 'Continue' }).click();
    await dashboard.locator('text=Enable spoken responses').waitFor({ state: 'visible', timeout: 5000 });
    await dashboard.getByRole('button', { name: 'Continue' }).click();
    const wizardNameInput = dashboard.getByLabel('Companion name');
    await wizardNameInput.fill('Companio E2E');
    await dashboard.getByRole('button', { name: 'Start Companio' }).click();
    await wizardHeading.waitFor({ state: 'hidden', timeout: 5000 });
    report.steps.push('onboarding_completed');
    if (process.argv.includes('--interface-only')) {
      await verifyPhase2Interface(dashboard, overlay, report);
      console.log('COMPANIO_UI_OK:', JSON.stringify(report));
      return;
    }

    // Dashboard tools are configurable and do not execute hard-coded examples.
    await dashboard.getByRole('button', { name: 'Chat', exact: true }).click();
    await dashboard.getByRole('textbox', { name: 'Companio command' }).waitFor({ state: 'visible' });
    await openSection(dashboard, 'Actions');
    const filter = dashboard.getByRole('textbox', { name: 'Filter automation tools' });
    await filter.fill('Set System Volume');
    await dashboard.getByRole('button', { name: /Set System Volume/ }).click();
    const level = dashboard.getByRole('spinbutton');
    assert.equal(await level.inputValue(), '', 'No hard-coded volume input');
    await level.fill('101');
    assert.equal(await level.evaluate(el => el.checkValidity()), false);
    await filter.fill('Take Screenshot');
    await dashboard.getByRole('button', { name: /Take Screenshot/ }).click();
    const details = dashboard.getByLabel('Tool details');
    await details.getByRole('button', { name: 'Open companion' }).waitFor({ state: 'visible' });
    assert.equal(await details.getByRole('button', { name: 'Run action' }).count(), 0);
    await filter.fill('System Specs');
    await dashboard.getByRole('button', { name: /System Specs/ }).click();
    await details.getByRole('button', { name: 'Run action' }).click();
    await details.getByText('Verified', { exact: true }).waitFor({ state: 'visible', timeout: 20000 });
    assert.match(await details.getByRole('status').innerText(), /GB RAM/);
    report.steps.push('dashboard_tools_verified');
    await captureDashboardEvidence(dashboard, report);


    // 3. Character Studio: selection-first gallery, collapsible expression preview, unified Preview Voice, overlay sync
    await openSection(dashboard, 'Pets');
    await dashboard.locator('[data-character-card="kiko"]').click();
    await dashboard.getByRole('button', { name: /Customize name & test expressions/i }).click();
    await dashboard.getByRole('button', { name: 'Waking', exact: true }).click();
    await dashboard.getByRole('button', { name: 'Preview Voice' }).click();
    await overlay.waitForFunction(
      () => document.querySelector('[data-character]')?.getAttribute('data-character') === 'kiko',
      { timeout: 8000 }
    );
    await dashboard.getByRole('button', { name: 'Stop Voice' }).click();
    report.steps.push('character_studio_verified');

    // 4. Long-term memory: add, pin, verify atomic disk store, pause/resume, delete
    await dashboard.getByRole('button', { name: 'Activity' }).click();
    await dashboard.getByRole('button', { name: /Saved Memory/i }).click();
    const memInput = dashboard.getByLabel('New memory content');
    await memInput.fill('Prefers concise engineering summaries without filler');
    const memForm = dashboard.locator('form').filter({ has: dashboard.getByLabel('New memory content') });
    await memForm.locator('input[type="checkbox"]').check();
    await dashboard.getByRole('button', { name: 'Save', exact: true }).click();
    await dashboard.locator('text=Prefers concise engineering summaries without filler').waitFor({ state: 'visible', timeout: 5000 });
    const memFile = path.join(profileDir, 'companio_memory_v1.json');
    assert.equal(fs.existsSync(memFile), true, 'companio_memory_v1.json must be persisted to disk');
    const savedMemJson = JSON.parse(fs.readFileSync(memFile, 'utf8'));
    assert.equal(savedMemJson.items.some((m) => m.content.includes('concise engineering summaries') && m.pinned === true), true);
    await dashboard.getByRole('button', { name: 'Pause' }).click();
    await dashboard.locator('text=Paused').first().waitFor({ state: 'visible', timeout: 5000 });
    await dashboard.getByRole('button', { name: 'Delete memory' }).click();
    await dashboard.locator('text=Prefers concise engineering summaries without filler').waitFor({ state: 'hidden', timeout: 5000 });
    await memInput.fill('Workspace OS is Windows 11 ARM64');
    await dashboard.getByRole('button', { name: 'Save', exact: true }).click();
    await dashboard.locator('text=Workspace OS is Windows 11 ARM64').waitFor({ state: 'visible', timeout: 5000 });
    report.steps.push('memory_persistence_verified');

    // 5. Voice Settings: Offline Whisper ARM64 setup card & engine switching
    await openSection(dashboard, 'Voice');
    await dashboard.locator('text=/Offline Whisper setup/i').waitFor({ state: 'visible', timeout: 5000 });
    await dashboard.getByRole('button', { name: /Set up offline Whisper|Offline Whisper ready/i }).waitFor({ state: 'visible', timeout: 5000 });
    await dashboard.locator('#companio-speech-engine').selectOption('whisper');
    await dashboard.getByRole('button', { name: 'Choose whisper-cli.exe' }).waitFor({ state: 'visible', timeout: 5000 });
    await dashboard.locator('#companio-speech-engine').selectOption('auto');
    report.steps.push('voice_settings_verified');

    // 6. AI: Local + Cloud DPAPI vault visibility & zero plaintext secret leakage
    await openSection(dashboard, 'Intelligence');
    await dashboard.getByRole('button', { name: /Cloud API/i }).click();
    await dashboard.getByLabel('Cloud API key').waitFor({ state: 'visible', timeout: 5000 });
    const storageCheck = await dashboard.evaluate(() => localStorage.getItem('companio_settings') || '');
    assert.doesNotMatch(storageCheck, /"apiKey":"[^"]/);
    await dashboard.locator('[data-tab-pane="ai"]').locator('text=Basic').first().click();
    report.steps.push('ai_settings_verified');

    // 7. Settings & Diagnostics + Keep-alive repeat navigation check
    await dashboard.getByRole('button', { name: 'Settings', exact: true }).click();
    await dashboard.getByRole('button', { name: 'Run diagnostics' }).click();
    await dashboard.locator('[role="status"]').filter({ hasText: 'Desktop runtime' }).waitFor({ state: 'visible', timeout: 8000 });
    await dashboard.getByRole('button', { name: 'Settings', exact: true }).click();
    await openSection(dashboard, 'Pets');
    await openSection(dashboard, 'Pets');
    const navStats = await dashboard.evaluate(() => (window).__companioNavMetrics);
    assert.ok(navStats && navStats.duplicateClickNoOps >= 1, 'Re-clicking active tab must count as a no-op');
    assert.equal(navStats.mountCounts.characters, 1, 'Character Studio must remain mounted without remounting');
    report.steps.push('diagnostics_and_keepalive_verified');

    // 7b. Control Center teardown releases window & preserves state on reopen
    await dashboard.locator('aside').getByRole('button', { name: 'Open assistant', exact:true }).click();
    const waitClosedDeadline = Date.now() + 8000;
    while (Date.now() < waitClosedDeadline) {
      const stillOpen = browser.contexts().some((ctx) => ctx.pages().some((p) => p.url().includes('view=dashboard')));
      if (!stillOpen) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(
      browser.contexts().some((ctx) => ctx.pages().some((p) => p.url().includes('view=dashboard'))),
      false,
      'Control Center window must close on Show companion instead of remaining hidden'
    );
    await overlay.evaluate(() => window.companioDesktop.toggleDashboard(true));
    const dashboardReopened = await findPageByView(browser, 'dashboard', 10000);
    await dashboardReopened.waitForLoadState('domcontentloaded');
    await openSection(dashboardReopened, 'Pets');
    const kikoBtn = dashboardReopened.locator('[data-character-card="kiko"]');
    await kikoBtn.waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await kikoBtn.getAttribute('aria-selected'), 'true');
    await dashboardReopened.getByRole('button', { name: 'Activity' }).click();
    await dashboardReopened.getByRole('button', { name: /Saved Memory/i }).click();
    await dashboardReopened.locator('text=Workspace OS is Windows 11 ARM64').waitFor({ state: 'visible', timeout: 5000 });
    await openSection(dashboardReopened, 'Pets');
    await dashboardReopened.locator('[data-appearance-option="minimal"]').click();
    await overlay.waitForSelector('[data-appearance="minimal"]');
    assert.equal(await overlay.locator('.companio-character').count(), 0);
    await dashboardReopened.getByRole('button', {name:'Chat',exact:true}).click();
    await dashboardReopened.getByRole('textbox', {name:'Companio command'}).waitFor();
    // Chat and the desktop assistant are separate composers; open the assistant and type there.
    await dashboardReopened.getByRole('button', {name:'Open assistant'}).click();
    const reopenedInput = overlay.getByRole('textbox', {name:'Companio command'});
    await reopenedInput.waitFor({state:'visible'});
    await reopenedInput.fill('12 * 15');
    report.steps.push('dashboard_teardown_and_restore_verified');

    // 8. Overlay interactive commands: bare math, model-independent clarification, cancellation & multi-step approval
    const ensureInputOpen = async () => {
      const input = overlay.getByRole('textbox', { name: 'Companio command' });
      if (await input.isVisible().catch(() => false)) return input;
      const askBtn = overlay.locator('button[title^="Ask Companio"]');
      if (await askBtn.count()) {
        await askBtn.click();
      } else {
        await overlay.locator('.companio-character').click();
      }
      await input.waitFor({ state: 'visible', timeout: 5000 });
      return input;
    };

    // (a) Bare arithmetic expression stays conversational and evaluates without prefix
    let cmdInput = await ensureInputOpen();
    await overlay.waitForFunction(() => document.querySelector('[aria-label="Companio command"]')?.value === '12 * 15');
    const beforeSend = await overlay.evaluate(() => window.companioDesktop.loadHistoryStore());
    assert.equal(beforeSend.backup.conversations.some(m => m.sender === 'user' && m.content === '12 * 15'), false);
    await overlay.screenshot({ path: path.join(root, 'release', 'ui-evidence', 'overlay-minimal-draft.png'), animations:'disabled' });
    await cmdInput.fill('12 * 15');
    await cmdInput.press('Enter');
    await overlay.locator('.companio-speech').filter({ hasText: '180' }).waitFor({ state: 'visible', timeout: 8000 });

    await overlay.screenshot({ path: path.join(root, 'release', 'ui-evidence', 'overlay-minimal-response.png'), animations:'disabled' });

    // (b) Ambiguous command enforces clarification and keeps input open
    cmdInput = await ensureInputOpen();
    await cmdInput.fill('Adjust the computer');
    await cmdInput.press('Enter');
    await overlay.locator('.companio-speech').filter({ hasText: 'Clarification' }).waitFor({ state: 'visible', timeout: 8000 });
    assert.equal(await cmdInput.isVisible(), true);

    // (c) Destructive request requires review & Cancel prevents execution
    await cmdInput.fill('empty recycle bin');
    await cmdInput.press('Enter');
    const approvalDialog = overlay.locator('[role="dialog"][aria-labelledby="companio-approval-title"]');
    await approvalDialog.waitFor({ state: 'visible', timeout: 8000 });
    await approvalDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await approvalDialog.waitFor({ state: 'hidden', timeout: 5000 });
    const afterCancel = await overlay.evaluate(() => window.companioDesktop.loadHistoryStore());
    assert.equal(afterCancel.backup.automationLogs.some((l) => l.tool === 'win.recyclebin.empty'), false);

    // (d) Multi-step safe read-only execution requires review -> Approve -> Verified
    cmdInput = await ensureInputOpen();
    await cmdInput.fill('Check battery and get system specs');
    await cmdInput.press('Enter');
    await approvalDialog.waitFor({ state: 'visible', timeout: 8000 });
    const dialogText = await approvalDialog.textContent();
    assert.match(dialogText || '', /win\.battery\.get/);
    assert.match(dialogText || '', /win\.system\.specs/);
    await approvalDialog.getByRole('button', { name: /Run 2 actions/i }).click();
    await approvalDialog.waitFor({ state: 'hidden', timeout: 5000 });
    await overlay.waitForFunction(
      () => {
        const bubble = document.querySelector('.companio-speech');
        if (!bubble) return false;
        const text = bubble.textContent || '';
        return !text.includes('Working') && !text.includes('Queued') && text.includes('Verified');
      },
      { timeout: 45000 }
    );
    await overlay.waitForFunction(
      async () => {
        const store = await window.companioDesktop.loadHistoryStore();
        const tools = (store?.backup?.automationLogs || []).map((l) => l.tool);
        return tools.includes('win.battery.get') && tools.includes('win.system.specs');
      },
      { timeout: 10000 }
    );
    const afterMulti = await overlay.evaluate(() => window.companioDesktop.loadHistoryStore());
    const executedTools = afterMulti.backup.automationLogs.map((l) => l.tool);
    assert.equal(executedTools.includes('win.battery.get'), true);
    assert.equal(executedTools.includes('win.system.specs'), true);
    report.steps.push('overlay_commands_and_multistep_verified');

    console.log('COMPANIO_E2E_OK:', JSON.stringify(report));
  } finally {
    try {
      if (browser) {
        const anyPage = browser.contexts()[0]?.pages()?.[0];
        if (anyPage) {
          await Promise.race([
            anyPage.evaluate(() => window.companioDesktop?.quitApp?.()).catch(() => {}),
            new Promise((r) => setTimeout(r, 800))
          ]);
        }
        await browser.close().catch(() => {});
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
    if (child.exitCode === null) {
      try { child.kill('SIGKILL'); } catch {}
    }
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
    if (stdout || stderr) {
      // Keep quiet on success unless debugging needed
    }
  }
}

run().catch((err) => {
  console.error('COMPANIO_E2E_FAIL:', err);
  process.exit(1);
});
