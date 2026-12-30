const { app, BrowserWindow, globalShortcut, ipcMain, screen, Tray, Menu, nativeImage, session, dialog, shell, desktopCapturer, safeStorage, powerMonitor, clipboard, Notification } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { fileURLToPath } = require('url');
const { validateToolRequest, validateShortcut } = require('./automation/requestValidation.cjs');
const { allowPermissionRequest, allowPermissionCheck, validVolume, validPosition } = require('./automation/securityPolicy.cjs');

const browserController = require('./automation/browserController.cjs');
const { DefaultBrowserController } = require('./automation/defaultBrowserController.cjs');
const { ReleaseUpdateChecker } = require('./automation/releaseUpdateChecker.cjs');
const { runSilentInstaller } = require('./automation/silentInstall.cjs');
const { ClipboardHistoryStore } = require('./automation/clipboardHistory.cjs');
const { DocumentSkills } = require('./automation/documentSkills.cjs');
const { SystemToggles } = require('./automation/systemToggles.cjs');
const { McpClientManager } = require('./automation/mcpClient.cjs');
const { isFullscreenActive } = require('./automation/fullscreenDetector.cjs');
const { YoutubeFeedController } = require('./automation/youtubeFeedController.cjs');
const winAppsController = require('./automation/winAppsController.cjs');
const { createDraft } = require('./automation/messageDraft.cjs');
const { BrowserBridge, TabInteraction } = require('./automation/browserBridge.cjs');
const { TOOL: AGENT_TOOL, MAX_DURATION: AGENT_TIMEOUT, runAgent } = require('./automation/agentLoop.cjs');
const { TOOL: COMPUTER_TASK_TOOL, MAX_DURATION: COMPUTER_TASK_TIMEOUT, parseComputerTask, createComputerAdapter, runComputerTask } = require('./automation/computerTask.cjs');
const { INTERACTION_TOOLS } = require('./automation/interactionCommands.cjs');
const { UIAInteraction } = require('./automation/uiaInteraction.cjs');
const { BrowserInteraction } = require('./automation/browserInteraction.cjs');
const { DesktopWorkflow, NEW_TOOLS } = require('./automation/desktopWorkflow.cjs');
const { warmPowerShellWorker, disposePowerShellWorkers } = require('./automation/psHelper.cjs');
const desktopWorkflow = new DesktopWorkflow({ clipboard, documents: () => app.getPath('documents'), openPath: target => shell.openPath(target), openUrl: url => defaultBrowser.open(url), openInBrowser: (url, browser) => winAppsController.openInBrowser(url, browser), getPath: name => app.getPath(name), reveal: target => shell.showItemInFolder(target) });
const volumeController = require('./automation/volumeController.cjs');
const modelDownloader = require('./automation/modelDownloader.cjs');
const nativeSpeech = require('./automation/nativeSpeech.cjs');
const { WhisperSpeechController, validateWave, transcriptAnswer } = require('./automation/whisperSpeech.cjs');
const { NeuralVoice } = require('./automation/neuralVoice.cjs');
const { HoldKey } = require('./automation/holdKey.cjs');
const { readSelection, readTopWindow } = require('./automation/selectionReader.cjs');
const { readForSummary } = require('./automation/summaryReader.cjs');
const holdKey = new HoldKey();
const { WhisperModelInstaller } = require('./automation/whisperModelInstaller.cjs');
const { WhisperBinaryInstaller } = require('./automation/whisperBinaryInstaller.cjs');
const localAiController = require('./automation/localAiController.cjs');
const localActionPlanner = require('./automation/localActionPlanner.cjs');
const { ManagedLlmRuntime } = require('./automation/managedLlmRuntime.cjs');
const { ManagedModelManager } = require('./automation/managedModelManager.cjs');
const {
  STRUCTURED_RESPONSE_SCHEMA,
  buildStructuredSystemPrompt,
  validateStructuredModelOutput
} = require('./automation/actionRegistry.cjs');
const { SecretStore } = require('./automation/secretStore.cjs');
const cloudAiController = require('./automation/cloudAiController.cjs');
const historyBackupController = require('./automation/historyBackupController.cjs');
const { NativeHistoryStore } = require('./automation/nativeHistoryStore.cjs');
const { MemoryStore } = require('./automation/memoryStore.cjs');
const { WorkspaceStore } = require('./automation/workspaceStore.cjs');
const { ScheduleStore } = require('./automation/scheduleStore.cjs');
const { updateShortcutWithRollback, updateOverlayWithRollback } = require('./automation/settingsTransaction.cjs');
const { writeConfigAtomically } = require('./automation/atomicConfigStore.cjs');
const { createStartupController } = require('./automation/startupController.cjs');
const { planCompanionMove } = require('./automation/companionMovement.cjs');
const { registerSingleInstance } = require('./automation/singleInstance.cjs');
const { createDebouncedWork } = require('./automation/debouncedWork.cjs');
const { hasCompletedSetup, shouldOpenSetup, markSetupComplete } = require('./automation/setupState.cjs');
const { createActivationGate, validAssistantDraft } = require('./automation/activationGate.cjs');
const { captureScreenshotWithFallback } = require('./automation/screenshotFallback.cjs');
const { sanitizeInteractiveRects, shouldIgnoreOverlayMouse, computeOverlayPollDelayMs } = require('./automation/overlayHitTest.cjs');
const { ScreenContextController } = require('./automation/screenContextController.cjs');

let overlayWindow = null;
let dashboardWindow = null;
let setupWindow = null;
let tray = null;
let currentShortcut = 'CommandOrControl+Shift+Space';
const INSTALLER_SETUP_MODE = process.argv.includes('--installer-setup');
const FORCE_SETUP_MODE = process.argv.includes('--force-setup');
let overlayPreferences = { alwaysOnTop: true, snapToEdge: true };
let overlayMouseIgnored = true;
let overlaySleeping = false;
let overlayDragging = false;
let overlayDragOrigin = null;
let overlayInteractiveRects = [];
let overlayHitTimer = null;
let lastOverlayCursorKey = '';
let overlayStationaryTicks = 0;
const overlayActivation = createActivationGate((draft) => {
  const win = overlayWindow;
  if (win && !win.isDestroyed()) win.webContents.send('shortcut-activated', draft);
});
const SMOKE_TEST = process.env.COMPANIO_SMOKE_TEST === '1' || process.argv.includes('--companio-smoke');
if (SMOKE_TEST) app.disableHardwareAcceleration();

// Position storage file
const CONFIG_PATH = path.join(app.getPath('userData'), 'companio_window_config.json');
const nativeHistoryStore = new NativeHistoryStore(path.join(app.getPath('userData'), 'companio_history_v1.json'));
const memoryStore = new MemoryStore(path.join(app.getPath('userData'), 'companio_memory_v1.json'));
const workspaceStore = new WorkspaceStore({ userData: app.getPath('userData') });
const scheduleStore = new ScheduleStore({ userData: app.getPath('userData') });
const secretStore = new SecretStore({ filePath: path.join(app.getPath('userData'), 'companio_secrets_v1.json'), safeStorageImpl: safeStorage });
browserController.configureProfileDirectory(path.join(app.getPath('userData'), 'controlled_edge_profile'));
const defaultBrowser = new DefaultBrowserController(shell);
const releaseUpdateChecker = new ReleaseUpdateChecker({ installedVersion: app.getVersion(), architecture: process.arch, platform: process.platform, browser: defaultBrowser,
  // One click: install without the wizard, then quit so the files can be replaced.
  openPath: async target => { await runSilentInstaller(target); setTimeout(() => app.quit(), 500); return ''; } });
const clipboardHistory = new ClipboardHistoryStore({
  clipboard,
  getForegroundWindow: () => {
    const ctx = screenContextController.getCurrentContext();
    return ctx ? { processName: ctx.processName, windowTitle: ctx.windowTitle } : null;
  }
});
const documentSkills = new DocumentSkills({ getPath: name => app.getPath(name), openPath: target => shell.openPath(target), reveal: target => shell.showItemInFolder(target) });
const systemToggles = new SystemToggles();
const mcpClient = new McpClientManager({ userData: app.getPath('userData'), secretStore });
let fullscreenPollTimer = null;
let overlayHiddenByFullscreen = false;
const youtubeFeed = new YoutubeFeedController({ browser: defaultBrowser });
const startupController = createStartupController(app, { smokeTest: SMOKE_TEST });
const whisperSpeech = new WhisperSpeechController({
  userData: app.getPath('userData'),
  bundledRoot: app.isPackaged ? path.join(process.resourcesPath, 'bundled-voice', process.arch) : null
});
const whisperModelInstaller = new WhisperModelInstaller({ userData: app.getPath('userData') });
const whisperBinaryInstaller = new WhisperBinaryInstaller({ userData: app.getPath('userData') });
const managedLlmRuntime = new ManagedLlmRuntime({ performanceMode: 'balanced' });
let userPerformanceMode = 'balanced';
let onBatteryPower = false;
function applyEffectivePerformanceMode() {
  const effective = (onBatteryPower && userPerformanceMode !== 'performance')
    ? 'battery_saver'
    : userPerformanceMode;
  managedLlmRuntime.setPerformanceMode(effective);
  return effective;
}
const managedModelManager = new ManagedModelManager({
  userData: app.getPath('userData'),
  arch: process.arch,
  runtime: managedLlmRuntime
});
const captureScreenshot = () => captureScreenshotWithFallback({winAppsController, desktopCapturer, screen});
const screenContextController = new ScreenContextController({ desktopCapturer, screen });
const uiaInteraction = new UIAInteraction({ status: () => screenContextController.getStatus() });
const browserInteraction = new BrowserInteraction({ controller: browserController, status: () => screenContextController.getStatus() });
const browserBridge = new BrowserBridge();
const tabInteraction = new TabInteraction({ bridge: browserBridge, status: () => screenContextController.getStatus() });
const BRIDGE_PATH = path.join(app.getPath('userData'), 'companio_browser_bridge.json');
let bridgeError = '';
function readBridgeConfig() {
  try {
    const saved = JSON.parse(fs.readFileSync(BRIDGE_PATH, 'utf8'));
    if (/^[a-f0-9]{32}$/.test(saved.code)) return { enabled: saved.enabled === true, code: saved.code };
  } catch { /* first use */ }
  return { enabled: false, code: require('node:crypto').randomBytes(16).toString('hex') };
}
async function applyBridge(config) {
  bridgeError = '';
  try {
    if (config.enabled) await browserBridge.start(config.code);
    else await browserBridge.stop();
  } catch {
    bridgeError = 'Could not open the local connection. Another program may be using port ' + browserBridge.port + '.';
  }
}
const bridgeStatus = () => {
  const config = readBridgeConfig();
  return { enabled: config.enabled, code: config.enabled ? config.code : '', connected: browserBridge.status().connected, ...(bridgeError ? { error: bridgeError } : {}) };
};

function broadcastManagedAiEvent(channel, payload) {
  for (const win of [dashboardWindow, overlayWindow, setupWindow]) {
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      try { win.webContents.send(channel, payload); } catch {}
    }
  }
}

function loadSavedPosition() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const data = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
      return data;
    }
  } catch (e) {}
  return null;
}

function saveConfig(patch) {
  try {
    writeConfigAtomically(CONFIG_PATH, { ...(loadSavedPosition() || {}), ...patch });
    return true;
  } catch (err) {
    console.error('[Companio] Failed to persist settings:', err.message);
    return false;
  }
}

function savePosition(x, y) { return saveConfig({ x, y }); }

function isTrustedAppURL(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === 'file:') {
      return path.normalize(fileURLToPath(url)) === path.normalize(path.join(__dirname, '../dist/index.html'));
    }
    return (process.env.NODE_ENV === 'development' || !!process.env.VITE_DEV_SERVER_URL)
      && url.origin === 'http://localhost:5173' && url.pathname === '/';
  } catch { return false; }
}

function isTrustedSender(event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  return !!win && (win === overlayWindow || win === dashboardWindow || win === setupWindow)
    && event.senderFrame === event.sender.mainFrame
    && isTrustedAppURL(event.sender.getURL());
}

function secureHandle(channel, callback) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event)) throw new Error('Untrusted IPC sender');
    return callback(event, ...args);
  });
}

function protectWindow(win) {
  win.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedAppURL(url)) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      if (['http:', 'https:'].includes(target.protocol)) {
        shell.openExternal(target.toString()).catch((err) => console.error('[Companio] External link failed:', err.message));
      }
    } catch {}
    return { action: 'deny' };
  });
}

function syncOverlayMousePassthrough(force = false) {
  if (!overlayWindow || overlayWindow.isDestroyed() || !overlayWindow.isVisible()) return 120;
  let cursor = null;
  let bounds = null;
  if (!overlayDragging) {
    try {
      cursor = screen.getCursorScreenPoint();
      bounds = overlayWindow.getBounds();
    } catch {
      return overlaySleeping ? 400 : 120;
    }
    const cursorKey = `${cursor.x},${cursor.y},${bounds.x},${bounds.y}`;
    if (!force && cursorKey === lastOverlayCursorKey) {
      overlayStationaryTicks += 1;
      return computeOverlayPollDelayMs({
        cursor,
        bounds,
        dragging: overlayDragging,
        activeHover: !overlayMouseIgnored,
        sleeping: overlaySleeping,
        stationaryTicks: overlayStationaryTicks
      });
    }
    overlayStationaryTicks = 0;
    lastOverlayCursorKey = cursorKey;
  }

  const ignore = shouldIgnoreOverlayMouse({
    cursor,
    bounds,
    rects: overlayInteractiveRects,
    dragging: overlayDragging
  });
  if (overlayMouseIgnored !== ignore) {
    overlayMouseIgnored = ignore;
    try { overlayWindow.setIgnoreMouseEvents(ignore); } catch {}
  }
  return computeOverlayPollDelayMs({
    cursor,
    bounds,
    dragging: overlayDragging,
    activeHover: !ignore,
    sleeping: overlaySleeping,
    stationaryTicks: overlayStationaryTicks
  });
}

function scheduleNextOverlayHitPoll(delayMs = 120) {
  if (SMOKE_TEST || !overlayWindow || overlayWindow.isDestroyed() || !overlayWindow.isVisible()) return;
  if (overlayHitTimer) {
    clearTimeout(overlayHitTimer);
    overlayHitTimer = null;
  }
  overlayHitTimer = setTimeout(() => {
    overlayHitTimer = null;
    const nextDelay = syncOverlayMousePassthrough(false);
    scheduleNextOverlayHitPoll(typeof nextDelay === 'number' ? nextDelay : 120);
  }, delayMs);
  if (typeof overlayHitTimer.unref === 'function') overlayHitTimer.unref();
}

function startOverlayHitPolling() {
  if (SMOKE_TEST || overlayHitTimer) return;
  scheduleNextOverlayHitPoll(24);
}

function stopOverlayHitPolling() {
  if (overlayHitTimer) {
    clearTimeout(overlayHitTimer);
    overlayHitTimer = null;
  }
  lastOverlayCursorKey = '';
}

function wakeCompanionWindow(draft) {
  if (!app.isReady()) return;
  if (!overlayWindow || overlayWindow.isDestroyed()) createOverlayWindow();
  const win = overlayWindow;
  if (!win) return;
  if (!win.isVisible()) win.show();
  startOverlayHitPolling();
  syncOverlayMousePassthrough(true);
  win.focus();
  // Document ready is not React ready: queue the wake until the renderer
  // has registered shortcut listeners and hydrated its saved state.
  if (typeof draft === 'string') overlayActivation.activate(draft);
  else overlayActivation.activate();
}

function notify(title, body) {
  if (!Notification.isSupported()) return;
  const notice = new Notification({ title, body });
  notice.on('click', () => wakeCompanionWindow());
  notice.show();
}

const lastRoutineTriggerAt = {};
function broadcastScheduleUpdated() {
  broadcastManagedAiEvent('schedule-updated', scheduleStore.list());
  rebuildTrayMenu();
}
function triggerRoutinesByEvent(trigger) {
  if (SMOKE_TEST) return;
  const now = Date.now();
  if (lastRoutineTriggerAt[trigger] && now - lastRoutineTriggerAt[trigger] < 15000) return;
  const names = scheduleStore.triggeredRoutines(trigger);
  if (!names.length) return;
  lastRoutineTriggerAt[trigger] = now;
  for (const name of names) {
    notify('Starting your routine', name);
    wakeCompanionWindow();
    setTimeout(() => {
      if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.webContents.send('routine-due', name);
    }, 2500);
  }
}

// Rings reminders and starts timed routines. Also catches up after sleep or a restart.
function runSchedule() {
  const { reminders, routines } = scheduleStore.takeDue();
  for (const reminder of reminders) {
    notify(reminder.late ? 'You missed a reminder' : 'Reminder', reminder.text);
    broadcastManagedAiEvent('reminder-due', { id: reminder.id, text: reminder.text, repeat: reminder.repeat, late: reminder.late });
  }
  for (const routine of routines) {
    if (routine.late) { notify('Routine skipped', routine.name + ' was due while I was away. Say “run ' + routine.name + ' routine”.'); continue; }
    notify('Starting your routine', routine.name);
    wakeCompanionWindow();
    // The window may only just have been created.
    setTimeout(() => {
      if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.webContents.send('routine-due', routine.name);
    }, 4000);
  }
  if (reminders.length || routines.length) broadcastScheduleUpdated();
}

function createOverlayWindow() {
  const targetWidth = 440;
  const targetHeight = 520;
  const saved = loadSavedPosition();
  // Preserve position on a secondary monitor across restarts. If that
  // monitor is disconnected, Electron selects the nearest available one.
  const display = saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)
    ? screen.getDisplayMatching({ x: saved.x, y: saved.y, width: targetWidth, height: targetHeight })
    : screen.getPrimaryDisplay();
  const { x: workX, y: workY, width, height } = display.workArea;

  const winWidth = Math.min(targetWidth, width);
  const winHeight = Math.min(targetHeight, height);

  // Default to bottom-right
  const defaultX = Math.max(workX, workX + width - winWidth - 12);
  const defaultY = Math.max(workY, workY + height - winHeight - 12);

  const posX = (saved && Number.isFinite(saved.x)) ? Math.min(Math.max(workX, saved.x), workX + width - winWidth) : defaultX;
  const posY = (saved && Number.isFinite(saved.y)) ? Math.min(Math.max(workY, saved.y), workY + height - winHeight) : defaultY;

  overlayActivation.reset();
  overlayWindow = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    x: posX,
    y: posY,
    transparent: true,
    frame: false,
    icon: path.join(__dirname, '../build/icon.ico'),
    alwaysOnTop: overlayPreferences.alwaysOnTop,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // CI runs headless: do not suspend timers needed by the smoke probe.
      // Normal desktop sessions retain Electron's power-saving defaults.
      backgroundThrottling: !SMOKE_TEST,
    }
  });
  const win = overlayWindow;
  protectWindow(win);
  overlayMouseIgnored = true;
  overlayDragging = false;
  overlayDragOrigin = null;
  overlayInteractiveRects = [];
  lastOverlayCursorKey = '';
  try {
    win.setIgnoreMouseEvents(true);
  } catch {}
  startOverlayHitPolling();

  loadWindowContent(win, 'overlay');

  // Electron can emit many move notifications while dragging. Previously
  // each one performed a synchronous atomic JSON write (and sometimes snapped
  // the window under the pointer). Wait for the movement to settle instead.
  let snapping = false;
  const persistWindowPlacement = () => {
    if (win.isDestroyed()) return;
    const bounds = win.getBounds();
    let { x, y } = bounds;
    if (overlayPreferences.snapToEdge) {
      const area = screen.getDisplayMatching(bounds).workArea;
      const snap = (value, low, high) =>
        Math.abs(value - low) <= 24 ? low : Math.abs(value - high) <= 24 ? high : value;
      x = snap(x, area.x, area.x + area.width - bounds.width);
      y = snap(y, area.y, area.y + area.height - bounds.height);
      if (x !== bounds.x || y !== bounds.y) {
        snapping = true;
        try { win.setPosition(x, y); } finally { snapping = false; }
      }
    }
    savePosition(x, y);
  };
  const placementSaver = createDebouncedWork(persistWindowPlacement, 180);
  win.on('moved', () => {
    if (!snapping) placementSaver.schedule();
  });
  win.on('show', () => {
    startOverlayHitPolling();
    syncOverlayMousePassthrough(true);
  });
  win.on('blur', () => {
    if (!overlayDragging && !win.isDestroyed()) {
      syncOverlayMousePassthrough(true);
    }
  });
  win.on('hide', () => {
    stopOverlayHitPolling();
    overlayDragging = false;
    overlayDragOrigin = null;
    overlayMouseIgnored = true;
    if (!win.isDestroyed()) {
      try { win.setIgnoreMouseEvents(true); } catch {}
    }
  });
  // Flush before destruction so fast quit/restart still remembers placement.
  win.on('close', () => {
    stopOverlayHitPolling();
    placementSaver.flush();
  });
  win.on('closed', () => {
    stopOverlayHitPolling();
    placementSaver.cancel();
    overlayDragging = false;
    overlayDragOrigin = null;
    overlayInteractiveRects = [];
    if (overlayWindow === win) overlayWindow = null;
  });
}

async function loadWindowContent(win, viewName) {
  const distHtml = path.join(__dirname, '../dist/index.html');
  const devUrl = `http://localhost:5173/?view=${viewName}`;

  if (process.env.VITE_DEV_SERVER_URL || process.env.NODE_ENV === 'development') {
    try {
      await win.loadURL(devUrl);
      return;
    } catch (e) {
      console.log(`[COMPANIO] Dev server at ${devUrl} not available, falling back to local dist bundle.`);
    }
  }

  // Load from built production bundle if available
  if (fs.existsSync(distHtml)) {
    try {
      await win.loadFile(distHtml, { query: { view: viewName } });
      return;
    } catch (err) {
      console.error(`[COMPANIO] Failed to loadFile: ${distHtml}`, err);
    }
  }

  // Final fallback
  try {
    await win.loadURL(devUrl);
  } catch (err) {
    console.error(`[COMPANIO] Could not connect to dev server or local dist:`, err.message);
  }
}

function hasExistingUserSetup() {
  return hasCompletedSetup(app.getPath('userData'), managedModelManager.readInstallerSetupManifest());
}

function getCenteredWorkAreaBounds(preferredWidth, preferredHeight, minWidth = 720, minHeight = 520) {
  const workArea = screen.getPrimaryDisplay().workArea;
  const maxW = Math.max(360, workArea.width - 24);
  const maxH = Math.max(360, workArea.height - 24);
  const width = Math.min(preferredWidth, maxW);
  const height = Math.min(preferredHeight, maxH);
  return {
    width,
    height,
    minWidth: Math.min(minWidth, width),
    minHeight: Math.min(minHeight, height),
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2)
  };
}

function createDashboardWindow() {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.show();
    dashboardWindow.focus();
    return;
  }

  const bounds = getCenteredWorkAreaBounds(1140, 760, 920, 620);
  dashboardWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: bounds.minWidth,
    minHeight: bounds.minHeight,
    title: 'Companio — Control Center',
    icon: path.join(__dirname, '../build/icon.ico'),
    backgroundColor: '#0f0f11',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    }
  });
  protectWindow(dashboardWindow);

  loadWindowContent(dashboardWindow, 'dashboard');

  dashboardWindow.on('closed', () => {
    dashboardWindow = null;
  });
}

function createSetupBootstrapperWindow() {
  if (setupWindow && !setupWindow.isDestroyed()) {
    setupWindow.show();
    setupWindow.focus();
    return;
  }

  const bounds = getCenteredWorkAreaBounds(900, 680, 720, 520);
  setupWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: bounds.minWidth,
    minHeight: bounds.minHeight,
    title: 'Companio — Setup',
    icon: path.join(__dirname, '../build/icon.ico'),
    backgroundColor: '#0f0f11',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    }
  });
  protectWindow(setupWindow);
  loadWindowContent(setupWindow, 'setup');

  setupWindow.on('closed', () => {
    setupWindow = null;
    if ((!overlayWindow || overlayWindow.isDestroyed()) && !app.isQuitting) {
      app.quit();
    }
  });
}

function setupTray() {
  // Reuse the real packaged brand icon. The old embedded 16px placeholder
  // rendered as a blank/generic icon on some Windows display scales.
  const imagePath = path.join(__dirname, '../build/icon.png');
  const trayIcon = nativeImage.createFromPath(imagePath);
  if (trayIcon.isEmpty()) {
    console.error('[Companio] Tray icon could not be loaded from', imagePath);
    return;
  }
  tray = new Tray(trayIcon.resize({ width: 20, height: 20, quality: 'best' }));
  tray.setToolTip('Companio — Personal AI Companion');
  rebuildTrayMenu();
  tray.on('double-click', () => createDashboardWindow());
}

function rebuildTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const workspaces = workspaceStore.list().slice(0, 10);
  const routines = scheduleStore.list().routines.filter(r => r.enabled !== false).slice(0, 10);
  const workspaceItems = workspaces.length
    ? workspaces.map(ws => ({
        label: ws.name,
        click: () => wakeCompanionWindow('launch my ' + ws.name + ' workspace')
      }))
    : [{ label: 'No saved workspaces', enabled: false }];
  const routineItems = routines.length
    ? routines.map(r => ({
        label: r.name,
        click: () => {
          wakeCompanionWindow();
          setTimeout(() => {
            if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.webContents.send('routine-due', r.name);
          }, 1200);
        }
      }))
    : [{ label: 'No active routines', enabled: false }];
  const contextMenu = Menu.buildFromTemplate([
    { label: 'Wake Companion', click: () => wakeCompanionWindow() },
    { label: 'Open Control Center', click: () => createDashboardWindow() },
    {
      label: 'Snip Screen & Ask',
      click: () => {
        wakeCompanionWindow();
        setTimeout(() => {
          if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.webContents.send('trigger-snip-region');
        }, 500);
      }
    },
    { type: 'separator' },
    { label: 'Launch Workspace', submenu: workspaceItems },
    { label: 'Run Routine', submenu: routineItems },
    { type: 'separator' },
    {
      label: 'Mute / Unmute Audio',
      click: async () => {
        const status = await volumeController.getVolume();
        await volumeController.setMute(!status.muted);
      }
    },
    { type: 'separator' },
    {
      label: 'Quit Companio',
      click: () => {
        app.isQuitting = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(contextMenu);
}

function stopFullscreenAutoHide() {
  if (fullscreenPollTimer) {
    clearInterval(fullscreenPollTimer);
    fullscreenPollTimer = null;
  }
  if (overlayHiddenByFullscreen && overlayWindow && !overlayWindow.isDestroyed()) {
    overlayHiddenByFullscreen = false;
    overlayWindow.showInactive();
  }
}

function syncFullscreenAutoHide(enabled) {
  stopFullscreenAutoHide();
  if (!enabled || SMOKE_TEST || process.platform !== 'win32') return;
  fullscreenPollTimer = setInterval(async () => {
    try {
      const state = await isFullscreenActive();
      if (!overlayWindow || overlayWindow.isDestroyed()) return;
      if (state.fullscreen && overlayWindow.isVisible()) {
        overlayHiddenByFullscreen = true;
        overlayWindow.hide();
      } else if (!state.fullscreen && overlayHiddenByFullscreen) {
        overlayHiddenByFullscreen = false;
        overlayWindow.showInactive();
      }
    } catch {}
  }, 5000);
  if (typeof fullscreenPollTimer.unref === 'function') fullscreenPollTimer.unref();
}

function sendToCompanion(channel, ...args) {
  if (!overlayWindow) return;
  if (!overlayWindow.isVisible()) overlayWindow.show();
  overlayWindow.focus();
  overlayWindow.setAlwaysOnTop(overlayPreferences.alwaysOnTop,
    overlayPreferences.alwaysOnTop ? 'screen-saver' : 'normal');
  overlayWindow.webContents.send(channel, ...args);
}

function registerHotkeys(requested = currentShortcut) {
  try {
    const validated = validateShortcut(requested);
    if (!validated.success) return validated;
    const shortcut = validated.shortcut;
    if (globalShortcut.isRegistered(shortcut)) {
      currentShortcut = shortcut;
      return { success: true, shortcut };
    }
    const registered = globalShortcut.register(shortcut, () => {
      console.log('Global activation hotkey triggered!');
      if (!overlayWindow || !overlayActivation.isReady()) {
        wakeCompanionWindow();
        return;
      }
      holdKey.press(shortcut, {
        // React decides whether to open the text box or dismiss the companion.
        onTap: () => sendToCompanion('shortcut-toggle'),
        onHoldStart: () => sendToCompanion('talk-hold', true),
        onHoldEnd: () => overlayWindow?.webContents.send('talk-hold', false)
      });
    });

    if (!registered) return { success: false, error: 'Shortcut unavailable: ' + shortcut };
    if (currentShortcut !== shortcut) globalShortcut.unregister(currentShortcut);
    currentShortcut = shortcut;
    console.log('Global hotkey registered: ' + shortcut);
    return { success: true, shortcut };
  } catch (err) {
    console.error('Hotkey registration error:', err);
    return { success: false, error: err.message };
  }
}

// IPC Handlers
// All renderers share one native action lease, including confirmation dialogs.
let nativeActionBusy = false;
let activeComputerTask = null;
async function reviewComputerInteraction(event, message, detail, signal) {
  if (signal?.aborted || event.sender.isDestroyed()) return false;
  const abort = new AbortController();
  const stop = () => abort.abort();
  const timeout = setTimeout(stop, 30000);
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  try {
    if (abort.signal.aborted) return false;
    const result = await Promise.race([
      dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
        type: 'question', buttons: ['Cancel', 'Continue'], defaultId: 0, cancelId: 0,
        title: 'Review computer interaction', message, detail, signal: abort.signal
      }),
      new Promise(resolve => abort.signal.addEventListener('abort', () => resolve({ response: 0 }), { once: true }))
    ]);
    return !abort.signal.aborted && !event.sender.isDestroyed() && result.response === 1;
  } finally { clearTimeout(timeout); signal?.removeEventListener('abort', stop); }
}
secureHandle('computer-task-cancel', (event, runId) => {
  if (!activeComputerTask || activeComputerTask.owner !== event.sender.id || activeComputerTask.runId !== runId) return {success:false,cancelled:false};
  activeComputerTask.controller.abort();
  return {success:true,cancelled:true};
});
secureHandle('execute-tool', async (event, payload) => {
  const validated = validateToolRequest(payload);
  if (!validated.success) return { success: false, verified: false, error: validated.error };
  const { toolName, params } = validated;
  const allowConcurrent = toolName === 'win.layout.place';
  if (!allowConcurrent && nativeActionBusy) return { success: false, verified: false, error: 'Another desktop action is still running. Wait for it to finish.' };
  if (!allowConcurrent) nativeActionBusy = true;
  try {
  if (toolName === 'win.agent.local') return await runLocalAgent(event, params);
  if (toolName === 'mcp.call') {
    return await mcpClient.callTool(params.serverId, params.toolName, params.args || {}, (info) =>
      reviewComputerInteraction(event, `Run MCP tool ${info.toolName}?`,
        `Server: ${info.serverName}\nArguments:\n${JSON.stringify(info.args || {}, null, 2).slice(0, 1200)}`));
  }
  if (toolName === COMPUTER_TASK_TOOL) {
    const cfg = managedModelManager.getActiveRuntimeConfig();
    if (!cfg || managedModelManager.isOperationActive()) return {success:false,verified:false,error:'Install and activate Managed Local AI in Settings before starting a computer task.'};
    if (!screenContextController.getStatus().enabled) return {success:false,verified:false,error:'Enable Screen awareness before starting a computer task.'};
    const controller = new AbortController();
    const runId = params.runId || 'direct';
    const session = {owner:event.sender.id,runId,controller};
    activeComputerTask = session;
    const stop = () => controller.abort();
    const timeout = setTimeout(stop, COMPUTER_TASK_TIMEOUT);
    event.sender.once('destroyed', stop);
    try {
      const adapter = createComputerAdapter({uia:uiaInteraction,browser:browserInteraction});
      return await runComputerTask(parseComputerTask(params.request), {
        adapter,signal:controller.signal,
        confirm:(message,detail)=>reviewComputerInteraction(event,message,detail,controller.signal),
        progress:update=>{if(!event.sender.isDestroyed())event.sender.send('computer-task-progress',{runId,...update});},
        decide:async ({prompt,systemPrompt,responseFormat,signal})=>{
          const result=await managedLlmRuntime.chat({prompt,systemPrompt,responseFormat,signal,runtimeConfig:cfg,temperature:0,maxTokens:240,stream:false,timeoutMs:45000});
          if(!result.success || !result.reply)throw Error('The managed local model could not plan this step.');
          return result.reply;
        }
      });
    } finally {
      clearTimeout(timeout);event.sender.removeListener('destroyed',stop);
      if(activeComputerTask===session)activeComputerTask=null;
    }
  }
  if (toolName === AGENT_TOOL) return await runCloudAgent(event, params);
  return await dispatchTool(event, toolName, params);
  } finally { if (!allowConcurrent) nativeActionBusy = false; }
});

async function dispatchTool(event, toolName, params, review) {
  if (Object.hasOwn(INTERACTION_TOOLS, toolName)) {
    const controller = toolName.startsWith('win.')
      ? uiaInteraction
      : (toolName.startsWith('browser.tab.') || toolName.startsWith('browser.tabs.')) ? tabInteraction : browserInteraction;
    return await controller.run(toolName, params, review || ((message,detail)=>reviewComputerInteraction(event,message,detail)));
  }
  if (Object.hasOwn(NEW_TOOLS, toolName)) {
    return await desktopWorkflow.run(toolName, params, review || (async (message, detail) => {
      const answer = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
        type: 'question', buttons: ['Cancel', 'Continue'], defaultId: 0, cancelId: 0,
        title: 'Review desktop action', message, detail
      });
      return answer.response === 1;
    }));
  }


  if (toolName === 'win.recyclebin.empty' || toolName === 'win.clipboard.clear') {
    const recycle = toolName === 'win.recyclebin.empty';
    const answer = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
      type: 'warning',
      buttons: ['Cancel', recycle ? 'Empty Recycle Bin' : 'Clear Clipboard'],
      defaultId: 0,
      cancelId: 0,
      message: recycle ? 'Permanently delete everything in the Recycle Bin?' : 'Erase the current Windows clipboard contents?',
      title: recycle ? 'Confirm permanent deletion' : 'Confirm clipboard reset'
    });
    if (answer.response !== 1) return { success: false, verified: false, error: 'Action cancelled.' };
  }

  switch (toolName) {
    // Browser tools
    case 'browser.youtube.open':
      return await defaultBrowser.open('https://www.youtube.com', 'YouTube');
    case 'browser.youtube.search_and_play':
      return await browserController.searchAndPlayYouTube(params.creator, params.topic, params.latest === true);
    case 'browser.youtube.latest_known':
      {
        const creator = params.creator || 'CarryMinati';
        const latest = await youtubeFeed.openLatest(creator);
        return latest.success ? latest : await youtubeFeed.openVideosPage(creator);
      }
    case 'browser.youtube.control':
      return await browserController.controlYouTube(params.action);
    case 'browser.open_url':
      return params.browser
        ? await winAppsController.openInBrowser(params.url, params.browser)
        : await defaultBrowser.open(params.url);
    case 'browser.search_google':
      return await defaultBrowser.searchGoogle(params.query);
    case 'browser.open_tabs':
      return await browserController.openTabs(params.urls);
    case 'browser.close_tab':
      return await browserController.closeCurrentTab();
    case 'browser.wikipedia.search':
      return await defaultBrowser.searchWikipedia(params.query);
    case 'browser.amazon.search':
      return await defaultBrowser.searchAmazon(params.query);
    case 'browser.maps.search':
      return await defaultBrowser.searchMaps(params.query || params.location);

    // Direct Web Apps
    case 'browser.chatgpt.open':
      return await defaultBrowser.open('https://chatgpt.com', 'ChatGPT');
    case 'browser.claude.open':
      return await defaultBrowser.open('https://claude.ai', 'Claude');
    case 'browser.gemini.open':
      return await defaultBrowser.open('https://gemini.google.com', 'Gemini');
    case 'browser.deepseek.open':
      return await defaultBrowser.open('https://chat.deepseek.com', 'DeepSeek');
    case 'browser.github.open':
      return await defaultBrowser.open('https://github.com', 'GitHub');
    case 'browser.drive.open':
      return await defaultBrowser.open('https://drive.google.com', 'Google Drive');
    case 'browser.docs.open':
      return await defaultBrowser.open('https://docs.google.com', 'Google Docs');
    case 'browser.calendar.open':
      return await defaultBrowser.open('https://calendar.google.com', 'Google Calendar');
    case 'browser.outlook.open':
      return await defaultBrowser.open('https://outlook.live.com/mail', 'Outlook');
    case 'browser.onedrive.open':
      return await defaultBrowser.open('https://onedrive.live.com', 'OneDrive');
    case 'browser.gmail.open':
      return await defaultBrowser.open('https://mail.google.com', 'Gmail');
    case 'browser.whatsapp.open':
      return await defaultBrowser.open('https://web.whatsapp.com', 'WhatsApp Web');
    case 'browser.reddit.open':
      return await defaultBrowser.open('https://reddit.com', 'Reddit');
    case 'browser.x.open':
      return await defaultBrowser.open('https://x.com', 'X');
    case 'browser.netflix.open':
      return await defaultBrowser.open('https://netflix.com', 'Netflix');
    case 'browser.twitch.open':
      return await defaultBrowser.open('https://www.twitch.tv', 'Twitch');
    case 'browser.linkedin.open':
      return await defaultBrowser.open('https://www.linkedin.com', 'LinkedIn');
    case 'browser.translate.open':
      return await defaultBrowser.open('https://translate.google.com', 'Google Translate');

    // Windows App tools
    case 'win.calculator.launch':
      return await winAppsController.launchCalculator();
    case 'win.calculator.close':
      return await winAppsController.closeCalculator();
    case 'win.explorer.open':
      return await winAppsController.openFileExplorer(params.folder);
    case 'win.vscode.launch':
      return await winAppsController.launchVSCode(params.path);
    case 'win.notepad.launch':
      return await winAppsController.launchNotepad();
    case 'win.paint.launch':
      return await winAppsController.launchPaint();
    case 'win.taskmgr.launch':
      return await winAppsController.launchTaskManager();
    case 'win.snipping.launch':
      return await winAppsController.launchSnippingTool();
    case 'win.terminal.launch':
      return await winAppsController.launchTerminal(params?.program);
    case 'win.cmd.launch':
      return await winAppsController.launchCmd();
    case 'win.powershell.launch':
      return await winAppsController.launchPowerShell();
    case 'win.camera.launch':
      return await winAppsController.launchCamera();
    case 'win.clock.launch':
      return await winAppsController.launchClock();
    case 'win.weather.launch':
      return await winAppsController.launchWeather();
    case 'win.edge.launch':
      return await winAppsController.launchEdge();
    case 'win.chrome.launch':
      return params.profile ? await winAppsController.openChromeProfile(params.profile) : await winAppsController.launchChrome();
    case 'win.discord.launch':
      return await winAppsController.launchDiscord();
    case 'win.steam.launch':
      return await winAppsController.launchSteam();
    case 'win.recyclebin.empty':
      return await winAppsController.emptyRecycleBin();
    case 'win.radio.set':
      return await winAppsController.setRadio(params.radio, params.state);
    case 'win.theme.set':
      return await winAppsController.setTheme(params.mode);
    case 'win.desktop.show':
      return await winAppsController.showDesktop();
    case 'win.battery.get':
      return await winAppsController.getBatteryStatus();
    case 'win.system.specs':
      return await winAppsController.getSystemSpecs();
    case 'win.settings.category':
      return await winAppsController.openSettingsCategory(params.category);
    case 'win.settings.open':
      return await winAppsController.openSettings();
    case 'win.system.lock':
      return await winAppsController.lockWorkstation();
    case 'win.spotify.launch':
      return await winAppsController.launchSpotify();
    case 'win.media.control':
      return await winAppsController.controlMedia(params.action);
    case 'win.message.draft':
      return await createDraft(params, { open: url => shell.openExternal(url), hasApp: name => !!app.getApplicationNameForProtocol(name + '://') });
    case 'win.spotify.play_track':
      return await winAppsController.playSpotifyTrack(params.query);
    case 'win.window.minimize':
      return await winAppsController.minimizeActiveWindow();
    case 'win.screenshot':
      return await captureScreenshot();

    // Volume tools
    case 'win.volume.set':
      return await volumeController.setVolume(params.level);
    case 'win.volume.change':
      return await volumeController.changeVolume(params.delta);
    case 'win.volume.get':
      return await volumeController.getVolume();
    case 'win.volume.mute':
      return await volumeController.setMute(params.mute);

    // Brightness tools
    case 'win.brightness.set':
      return await winAppsController.setBrightness(params.level);
    case 'win.brightness.change':
      return await winAppsController.changeBrightness(params.delta);

    // Clipboard tools
    case 'win.clipboard.read':
      return await winAppsController.getClipboardText();
    case 'win.clipboard.clear':
      return await winAppsController.clearClipboard();

    // Network tools
    case 'win.network.ip':
      return await winAppsController.getNetworkIp();

    // Daily-driver power tools
    case 'win.nightlight.set':
      return await systemToggles.setNightLight(params.enabled);
    case 'win.focusassist.set':
      return await systemToggles.setFocusAssist(params.mode);
    case 'win.mic.mute':
      return await systemToggles.setMicMute(params.mute);
    case 'win.audio.devices':
      return await systemToggles.listAudioDevices();
    case 'win.audio.switch':
      return await systemToggles.setAudioOutputDevice(params.device);
    case 'win.power.action':
      return await systemToggles.powerAction(params.action, (message, detail) => reviewComputerInteraction(event, message, detail));
    case 'win.ocr.copy': {
      const cap = await screenContextController.captureContext({ mode: 'active_window' });
      if (!cap?.success || !cap.context) return { success: false, verified: false, error: cap?.error || 'Could not capture active window text.' };
      const text = String(cap.context.ocrText || '').trim();
      if (!text) return { success: false, verified: false, error: cap.context.ocrWarning || 'No readable text found on screen.' };
      clipboard.writeText(text);
      const ok = clipboard.readText() === text;
      return ok
        ? { success: true, verified: true, message: `Copied ${text.length} characters from screen to clipboard.` }
        : { success: false, verified: false, error: 'Could not verify clipboard copy.' };
    }
    case 'win.doc.read':
      return await documentSkills.readDocument(params.query);
    case 'win.downloads.recent':
      return documentSkills.listRecentDownloads(params.limit ?? 10, params.when);
    case 'win.downloads.open':
      return await documentSkills.openDownload(params.when, params.kind);
    case 'win.downloads.organize':
      return params.apply
        ? await documentSkills.applyDownloadsOrganization((message, detail) => reviewComputerInteraction(event, message, detail))
        : documentSkills.planDownloadsOrganization();

    default:
      return { success: false, error: `Unknown tool: ${toolName}`, verified: false };
  }
}

async function runLocalAgent(event, params) {
  const cfg = managedModelManager.getActiveRuntimeConfig();
  if (!cfg || managedModelManager.isOperationActive()) {
    return { success: false, verified: false, error: 'Install and activate On-device AI in Settings -> Intelligence first.' };
  }
  const controller = new AbortController();
  const runId = params.runId || 'local';
  const session = { owner: event.sender.id, runId, controller };
  activeComputerTask = session;
  const stop = () => controller.abort();
  const timeout = setTimeout(stop, AGENT_TIMEOUT);
  event.sender.once('destroyed', stop);
  try {
    return await runAgent({
      goal: params.request,
      providerName: 'On-device AI',
      signal: controller.signal,
      ask: (message, detail) => reviewComputerInteraction(event, message, detail, controller.signal),
      progress: update => { if (!event.sender.isDestroyed()) event.sender.send('computer-task-progress', { runId, ...update }); },
      execute: (toolName, toolParams, review) => dispatchTool(event, toolName, toolParams, review),
      decide: async ({ prompt, systemPrompt }) => {
        const result = await managedLlmRuntime.chat({
          prompt, systemPrompt, signal: controller.signal, runtimeConfig: cfg,
          temperature: 0.1, maxTokens: 600, stream: false, timeoutMs: 45000
        });
        if (!result.success) throw Error(result.error || 'Local AI failed.');
        return result.reply;
      }
    });
  } finally {
    clearTimeout(timeout);
    event.sender.removeListener('destroyed', stop);
    if (activeComputerTask === session) activeComputerTask = null;
  }
}

// Tasks the built-in commands cannot do: the chosen cloud model proposes, agentLoop decides.
async function runCloudAgent(event, params) {
  const controller = new AbortController();
  const runId = params.runId || 'direct';
  const session = { owner: event.sender.id, runId, controller };
  activeComputerTask = session;
  const stop = () => controller.abort();
  const timeout = setTimeout(stop, AGENT_TIMEOUT);
  event.sender.once('destroyed', stop);
  try {
    return await runAgent({
      goal: params.request,
      providerName: params.provider === 'custom_openai' ? 'your custom AI server' : params.provider,
      signal: controller.signal,
      ask: (message, detail) => reviewComputerInteraction(event, message, detail, controller.signal),
      progress: update => { if (!event.sender.isDestroyed()) event.sender.send('computer-task-progress', { runId, ...update }); },
      execute: (toolName, toolParams, review) => dispatchTool(event, toolName, toolParams, review),
      decide: async ({ prompt, systemPrompt }) => {
        const result = await cloudAiController.chatCloud({
          provider: params.provider, model: params.model, customEndpoint: params.customEndpoint,
          prompt, systemPrompt, temperature: 0.1, maxTokens: 900, jsonMode: true
        }, { secretStore });
        if (!result.success) throw Error(result.error || 'Cloud AI failed.');
        return result.reply;
      }
    });
  } finally {
    clearTimeout(timeout);
    event.sender.removeListener('destroyed', stop);
    if (activeComputerTask === session) activeComputerTask = null;
  }
}


// Settings are applied by the native window manager, not only by React state.
secureHandle('set-activation-shortcut', async (_, value) => {
  const validation = validateShortcut(value);
  if (!validation.success) return validation;
  return updateShortcutWithRollback(
    validation.shortcut,
    currentShortcut,
    registerHotkeys,
    shortcut => saveConfig({ activationShortcut: shortcut })
  );
});
secureHandle('set-overlay-preferences', async (_, options) => {
  if (!options || typeof options.alwaysOnTop !== 'boolean' || typeof options.snapToEdge !== 'boolean') {
    return { success: false, verified: false, error: 'Invalid overlay preferences' };
  }
  const requested = {
    alwaysOnTop: options.alwaysOnTop,
    snapToEdge: options.snapToEdge,
    ...(typeof options.autoHideInFullscreen === 'boolean' ? { autoHideInFullscreen: options.autoHideInFullscreen } : {})
  };
  return updateOverlayWithRollback(
    requested,
    { ...overlayPreferences },
    preferences => saveConfig(preferences),
    preferences => {
      if (overlayWindow && !overlayWindow.isDestroyed()) {
        overlayWindow.setAlwaysOnTop(preferences.alwaysOnTop, preferences.alwaysOnTop ? 'screen-saver' : 'normal');
      }
      overlayPreferences = { ...preferences };
      if (typeof preferences.autoHideInFullscreen === 'boolean') {
        syncFullscreenAutoHide(preferences.autoHideInFullscreen);
      }
    }
  );
});

// Startup registration is an explicit opt-in and only available after
// installation. IPC is restricted to the trusted Companio windows.
secureHandle('get-startup-status', () => startupController.read());
secureHandle('set-startup-enabled', (_event, enabled) => startupController.setEnabled(enabled));

// Local inference uses the Node main process to avoid file:// CORS issues.
// All requests are validated by localAiController and restricted to loopback.
secureHandle('local-ai-models', async (_, options) => localAiController.listModels(options));
secureHandle('local-ai-discover', async (_, options) => localAiController.discoverLocalAi(options));
secureHandle('local-ai-chat', async (_, options) => localAiController.chat(options));
secureHandle('local-ai-plan', async (_, options) => localActionPlanner.proposeActions({ ...(options || {}), jsonMode: true, allowRepair: true }));
secureHandle('selection-read', async () => {
  const screenAwareness = screenContextController.getStatus();
  if (!screenAwareness.enabled || !screenAwareness.includeAccessibilityTree) {
    return { success: false, error: 'Reading selected text is turned off in Settings.' };
  }
  return readSelection({ skipProcessId: process.pid, excludedApps: screenAwareness.excludedApps });
});
secureHandle('document-summary-read', async (_, ask) => readForSummary(ask, {
  documentSkills,
  screenAwareness: screenContextController.getStatus(),
  topWindow: () => readTopWindow({ skipProcessId: process.pid })
}));
secureHandle('cloud-ai-status', async () => secretStore.status());
secureHandle('cloud-ai-set-key', async (_, payload) => secretStore.setKey(payload?.provider, payload?.apiKey));
secureHandle('cloud-ai-clear-key', async (_, provider) => secretStore.clearKey(provider));
secureHandle('cloud-ai-test', async (_, options) => cloudAiController.testCloudConnection(options, { secretStore }));
secureHandle('cloud-ai-chat', async (_, options) => cloudAiController.chatCloud(options, { secretStore }));
secureHandle('cloud-ai-plan', async (_, options) => cloudAiController.proposeCloudActions(options, { secretStore }));
secureHandle('offline-sequence', async (_, options) => localActionPlanner.planOfflineSequence(options));
secureHandle('managed-ai-get-status', async () => {
  const runtimeStatus = managedLlmRuntime.getStatus();
  return {
    success: true,
    ...managedModelManager.getStatus(),
    onBatteryPower,
    userPerformanceMode,
    effectivePerformanceMode: runtimeStatus.performanceMode,
    runtimeProcess: runtimeStatus
  };
});
secureHandle('managed-ai-list-models', async () => ({
  success: true,
  models: managedModelManager.listModels()
}));
secureHandle('managed-ai-install-bundle', async (_event, options) => {
  return await managedModelManager.installLocalAiBundle(options || {}, (progress) => {
    broadcastManagedAiEvent('managed-ai-progress', progress);
  });
});
secureHandle('managed-ai-install-model', async (_event, payload) => {
  const modelId = payload?.modelId;
  return await managedModelManager.installModel(
    modelId,
    (progress) => broadcastManagedAiEvent('managed-ai-progress', progress),
    { forceReinstall: Boolean(payload?.forceReinstall) }
  );
});
secureHandle('managed-ai-pause', () => managedModelManager.pauseDownload());
secureHandle('managed-ai-resume', () => managedModelManager.resumeDownload());
secureHandle('managed-ai-cancel', (_event, options) => managedModelManager.cancelDownload(options || {}));
secureHandle('managed-ai-repair', async (_event, modelId) => {
  if (managedModelManager.isOperationActive()) return { success: false, error: 'Wait for the current AI setup to finish.' };
  if (managedLlmRuntime.getStatus().modelId === modelId) await managedLlmRuntime.stop();
  return await managedModelManager.repairModel(modelId, (progress) => {
    broadcastManagedAiEvent('managed-ai-progress', progress);
  });
});
secureHandle('managed-ai-delete', async (_event, modelId) => {
  const current = managedLlmRuntime.getStatus();
  if (current.running && current.modelId === modelId) {
    await managedLlmRuntime.stop();
  }
  return managedModelManager.deleteModel(modelId);
});
secureHandle('managed-ai-set-active', async (_event, modelId) => {
  const current = managedLlmRuntime.getStatus();
  if (current.running && current.modelId !== modelId) {
    await managedLlmRuntime.stop();
  }
  return managedModelManager.setActiveModel(modelId);
});
secureHandle('managed-ai-import-model', async (event, filePath) => {
  let targetPath = typeof filePath === 'string' && filePath.trim() ? filePath.trim() : null;
  if (!targetPath) {
    const win = BrowserWindow.fromWebContents(event.sender);
    const chosen = await dialog.showOpenDialog(win, {
      title: 'Import local GGUF language model',
      properties: ['openFile'],
      filters: [{ name: 'GGUF Model Weights', extensions: ['gguf'] }]
    });
    if (chosen.canceled || !chosen.filePaths?.length) {
      return { success: false, cancelled: true };
    }
    targetPath = chosen.filePaths[0];
  }
  return managedModelManager.importLocalModel(targetPath);
});
secureHandle('managed-ai-start', async () => {
  const cfg = managedModelManager.getActiveRuntimeConfig();
  if (!cfg) {
    return { success: false, error: 'Install a Managed Local AI runtime and model first in AI Intelligence settings.' };
  }
  try {
    const status = await managedLlmRuntime.ensureStarted(cfg);
    return { success: true, ...status };
  } catch (err) {
    return { success: false, error: err.message || 'Could not start local AI engine.' };
  }
});
secureHandle('managed-ai-stop', async () => {
  await managedLlmRuntime.stop();
  return { success: true };
});
secureHandle('managed-ai-health', async () => {
  if (managedModelManager.isOperationActive()) return { ok: false, verified: false, error: 'Wait for model setup to finish.' };
  const cfg = managedModelManager.getActiveRuntimeConfig();
  if (!cfg) {
    return { ok: false, verified: false, error: 'No managed local AI runtime and model installed yet.' };
  }
  const health = await managedLlmRuntime.verifyHealth(cfg);
  managedModelManager.writeConfig({
    lastHealthCheck: { ...health, modelId: cfg.modelId, checkedAt: new Date().toISOString() }
  });
  return health;
});
secureHandle('managed-ai-set-performance-mode', (_event, modeOrOptions) => {
  const mode = typeof modeOrOptions === 'string' ? modeOrOptions : modeOrOptions?.mode;
  const hasUnloadOpt = Boolean(modeOrOptions && typeof modeOrOptions === 'object' && 'inactivityUnloadMinutes' in modeOrOptions);
  if (['battery_saver', 'balanced', 'performance'].includes(mode)) {
    userPerformanceMode = mode;
    saveConfig({ performanceMode: mode });
  }
  if (hasUnloadOpt) {
    const mins = modeOrOptions.inactivityUnloadMinutes;
    managedLlmRuntime.setInactivityUnloadMinutes(mins);
    saveConfig({ inactivityUnloadMinutes: mins === undefined ? null : mins });
  }
  applyEffectivePerformanceMode();
  return { success: true, onBatteryPower, userPerformanceMode, status: managedLlmRuntime.getStatus() };
});
secureHandle('managed-ai-consume-installer-setup', () => {
  return managedModelManager.consumeInstallerSetupManifest();
});
// Loads the model and reads the instructions once, so the first request isn't slow.
// Any real request cancels it. Skipped on PCs with too little memory to spare.
let warmAbort = null;
secureHandle('managed-ai-warm', async (_event, options) => {
  const cfg = managedModelManager.getActiveRuntimeConfig();
  if (!cfg || warmAbort || os.totalmem() < 15 * 1024 ** 3) return { success: false };
  const abort = warmAbort = new AbortController();
  try {
    await managedLlmRuntime.ensureStarted(cfg);
    const systemPrompt = typeof options?.systemPrompt === 'string' ? options.systemPrompt.slice(0, 4000) : '';
    if (systemPrompt && !abort.signal.aborted) {
      await managedLlmRuntime.chat({ prompt: 'message: hello =>', systemPrompt, temperature: 0, maxTokens: 2, runtimeConfig: cfg, signal: abort.signal });
    }
    return { success: true };
  } catch {
    return { success: false };
  } finally {
    if (warmAbort === abort) warmAbort = null;
  }
});
secureHandle('managed-ai-chat', async (event, options) => {
  warmAbort?.abort();
  const image = typeof options?.imageDataUrl === 'string' && options.imageDataUrl.length <= 750000 && /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(options.imageDataUrl);
  const cfg = (image ? managedModelManager.getActiveRuntimeConfig({ vision: true }) : null) || managedModelManager.getActiveRuntimeConfig();
  if (!cfg) {
    return { success: false, error: 'Managed local AI is not installed yet.' };
  }
  const requestId = typeof options?.requestId === 'string' ? options.requestId : null;
  return await managedLlmRuntime.chat(
    { ...(options || {}), runtimeConfig: cfg },
    (delta, full) => {
      if (event.sender && !event.sender.isDestroyed()) {
        try { event.sender.send('managed-ai-token', { requestId, delta, full }); } catch {}
      }
    }
  );
});
secureHandle('managed-ai-cancel-chat', () => ({
  success: true,
  cancelled: managedLlmRuntime.cancelActiveRequest()
}));
secureHandle('managed-ai-plan-structured', async (_event, options) => {
  warmAbort?.abort();
  const prompt = typeof options?.prompt === 'string' ? options.prompt.trim() : '';
  if (!prompt) {
    return { success: false, error: 'Prompt is required.' };
  }
  const cfg = managedModelManager.getActiveRuntimeConfig();
  if (!cfg) {
    return { success: false, error: 'Managed local AI is not installed yet.' };
  }
  const systemPrompt = buildStructuredSystemPrompt({
    characterName: options?.characterName || 'Sparky',
    characterPersonality: options?.characterPersonality,
    memoryBlock: options?.memoryBlock || ''
  });
  const res = await managedLlmRuntime.chat({
    prompt,
    history: Array.isArray(options?.history) ? options.history : [],
    systemPrompt,
    responseFormat: STRUCTURED_RESPONSE_SCHEMA,
    temperature: 0.15,
    maxTokens: 220,
    timeoutMs: 25000,
    stream: false,
    runtimeConfig: cfg
  });
  if (!res.success || !res.reply) {
    return { success: false, cancelled: Boolean(res.cancelled), error: res.error || 'Managed local AI planning failed.' };
  }
  const validated = validateStructuredModelOutput(res.reply, prompt, { externalProposal: false });
  if (!validated.ok) {
    return { success: false, error: validated.error || 'Model output could not be validated safely.' };
  }
  return {
    success: true,
    ...validated,
    modelId: res.modelId,
    ttftMs: res.ttftMs,
    totalMs: res.totalMs,
    tokensPerSec: res.tokensPerSec
  };
});
secureHandle('history-validate-import', async (_, content) => historyBackupController.validateHistoryBackup(content));
secureHandle('history-store-load', async () => nativeHistoryStore.load());
secureHandle('check-release-update', () => releaseUpdateChecker.check());
secureHandle('open-checked-release', () => releaseUpdateChecker.openRelease());
secureHandle('download-checked-release', () =>
  releaseUpdateChecker.downloadRelease(progress => broadcastManagedAiEvent('release-download-progress', progress)));
secureHandle('launch-downloaded-release', () => releaseUpdateChecker.launchDownloadedInstaller());
secureHandle('clipboard-history-status', () => clipboardHistory.getStatus());
secureHandle('clipboard-history-set-enabled', (_, enabled) => clipboardHistory.setEnabled(Boolean(enabled)));
secureHandle('clipboard-history-list', () => clipboardHistory.list());
secureHandle('clipboard-history-pin', (_, payload) => clipboardHistory.pin(payload?.id, payload?.pinned));
secureHandle('clipboard-history-remove', (_, id) => clipboardHistory.remove(id));
secureHandle('clipboard-history-clear', (_, payload) => clipboardHistory.clear(payload));
secureHandle('clipboard-history-paste', (_, id) => clipboardHistory.paste(id));
secureHandle('mcp-servers-list', () => ({ success: true, servers: mcpClient.listServers() }));
secureHandle('mcp-servers-add', (_, config) => {
  try { return { success: true, server: mcpClient.addServer(config) }; }
  catch (err) { return { success: false, error: err?.message || 'Could not add MCP server.' }; }
});
secureHandle('mcp-servers-remove', (_, id) => mcpClient.removeServer(id));
secureHandle('mcp-servers-toggle', (_, payload) => {
  try { return { success: true, server: mcpClient.toggleServer(payload?.id, Boolean(payload?.enabled)) }; }
  catch (err) { return { success: false, error: err?.message || 'Could not update MCP server.' }; }
});
secureHandle('mcp-servers-discover', async (_, id) => {
  try { return { success: true, tools: await mcpClient.discoverTools(id) }; }
  catch (err) { return { success: false, error: err?.message || 'Could not discover MCP tools.' }; }
});
secureHandle('mcp-tools-list-all', () => ({ success: true, tools: mcpClient.listAllTools() }));
secureHandle('desktop-diagnostics', async () => {
  // Read-only diagnostics: no microphone capture, no filesystem paths, no keys.
  const history = nativeHistoryStore.load();
  const audio = await volumeController.getVolume();
  return {
    success: true,
    platform: process.platform,
    architecture: process.arch,
    appVersion: app.getVersion(),
    shortcut: currentShortcut,
    shortcutRegistered: globalShortcut.isRegistered(currentShortcut),
    history: {
      available: history.success && history.exists === true,
      error: history.success ? (history.exists ? undefined : 'No history snapshot exists yet.') : history.error
    },
    audio: {
      available: audio.success === true && audio.verified === true,
      error: audio.success && audio.verified ? undefined : (audio.error || 'System audio could not be read.')
    }
  };
});
secureHandle('history-store-mutate', async (_, operation) => nativeHistoryStore.mutate(operation));
secureHandle('memory-list', async () => memoryStore.load());
secureHandle('workspaces-list', async () => workspaceStore.list());
secureHandle('workspaces-save', async (_, payload) => {
  const res = workspaceStore.save(payload?.workspace, payload?.previousName);
  if (res.success) rebuildTrayMenu();
  return res;
});
secureHandle('workspaces-delete', async (_, name) => {
  const res = workspaceStore.remove(name);
  if (res.success) rebuildTrayMenu();
  return res;
});
const neuralVoice = new NeuralVoice({
  root: path.join(app.isPackaged ? process.resourcesPath : path.join(__dirname, '..', 'build'), 'bundled-voice', process.arch, 'tts')
});
secureHandle('speech-synthesize', async (_, payload) => neuralVoice.synthesize(payload?.text, payload?.rate));
secureHandle('monitors-list', async () => {
  const primary = screen.getPrimaryDisplay();
  const sorted = [...screen.getAllDisplays()].sort((a, b) => {
    const ap = a.id === primary.id, bp = b.id === primary.id;
    if (ap !== bp) return ap ? -1 : 1;
    return (a.workArea.x - b.workArea.x) || (a.workArea.y - b.workArea.y);
  });
  return sorted.map((d, i) => ({
    index: i + 1,
    label: `Monitor ${i + 1}${d.id === primary.id ? ' (Primary)' : ''} · ${d.size.width}×${d.size.height}`,
    width: d.size.width,
    height: d.size.height,
    primary: d.id === primary.id
  }));
});
secureHandle('schedule-list', async () => scheduleStore.list());
secureHandle('reminder-add', async (_, reminder) => {
  const res = scheduleStore.addReminder(reminder);
  if (res.success) broadcastScheduleUpdated();
  return res;
});
secureHandle('reminder-cancel', async (_, query) => {
  const res = scheduleStore.cancelReminder(query);
  if (res.success) broadcastScheduleUpdated();
  return res;
});
secureHandle('reminder-snooze', async (_, payload) => {
  const res = scheduleStore.snoozeReminder(payload?.id ?? payload?.query, payload?.minutes, payload?.text);
  if (res.success) broadcastScheduleUpdated();
  return res;
});
secureHandle('routine-save', async (_, payload) => {
  const routine = payload?.routine && typeof payload.routine === 'object' ? payload.routine : payload;
  const res = scheduleStore.saveRoutine(routine, payload?.previousName);
  if (res.success) broadcastScheduleUpdated();
  return res;
});
secureHandle('routine-toggle', async (_, payload) => {
  const res = scheduleStore.toggleRoutine(payload?.name, payload?.enabled);
  if (res.success) broadcastScheduleUpdated();
  return res;
});
secureHandle('routine-delete', async (_, name) => {
  const res = scheduleStore.removeRoutine(name);
  if (res.success) broadcastScheduleUpdated();
  return res;
});
secureHandle('workspaces-capture', async (_, payload) => {
  const name = String(payload?.name || '').trim();
  const existing = workspaceStore.list().find(item => item.name.toLowerCase() === name.toLowerCase());
  if (existing && !payload?.replace) {
    return { success: false, error: 'You already have a ' + existing.name + ' workspace. Say “update my ' + existing.name + ' workspace with this screen”.' };
  }
  try {
    const apps = (await desktopWorkflow.apps()).map(item => item.Name);
    const { items, skipped } = await desktopWorkflow.skills.capture(apps);
    if (!items.length) return { success: false, error: 'I found no open apps to save. Minimized windows are left out.' };
    const saved = workspaceStore.save({ name, items }, existing?.name);
    if (!saved.success) return saved;
    rebuildTrayMenu();
    const where = item => item.target + (item.position === 'any' ? '' : ' (' + item.position + ')');
    return { ...saved, message: 'Saved ' + name + ': ' + items.map(where).join(', ') + '.'
      + (skipped.length ? ' I left out ' + skipped.slice(0, 3).join(', ') + '.' : '')
      + (items.some(item => /chrome|edge|firefox/i.test(item.target)) ? ' Browser tabs are not saved; add page addresses on the Workspaces page.' : '') };
  } catch (error) { return { success: false, error: 'I could not read your screen: ' + error.message }; }
});
secureHandle('installed-app-names', async () => {
  try { return [...new Set((await desktopWorkflow.apps()).map(item => item.Name))]; } catch { return []; }
});
secureHandle('memory-add', async (_, input) => {
  const res = memoryStore.add(input);
  if (res.success && Array.isArray(res.items)) broadcastManagedAiEvent('memory-updated', res.items);
  return res;
});
secureHandle('memory-update', async (_, payload) => {
  const res = memoryStore.update(payload?.id, payload?.patch);
  if (res.success && Array.isArray(res.items)) broadcastManagedAiEvent('memory-updated', res.items);
  return res;
});
secureHandle('memory-delete', async (_, id) => {
  const res = memoryStore.remove(id);
  if (res.success && Array.isArray(res.items)) broadcastManagedAiEvent('memory-updated', res.items);
  return res;
});
secureHandle('memory-clear', async () => {
  const res = memoryStore.clear();
  if (res.success && Array.isArray(res.items)) broadcastManagedAiEvent('memory-updated', res.items);
  return res;
});
secureHandle('memory-touch', async (_, ids) => memoryStore.touch(ids));

// Model Downloader IPC handlers
secureHandle('get-models-status', async () => {
  try {
    return modelDownloader.listModels();
  } catch (err) {
    return [];
  }
});

secureHandle('download-model', async (event, { modelId }) => {
  try {
    return await modelDownloader.downloadModel(modelId, (progress) => {
      try {
        event.sender.send('download-model-progress', progress);
      } catch (e) {}
    });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

secureHandle('cancel-model-download', async () => {
  return modelDownloader.cancelDownload();
});

secureHandle('get-volume', async () => await volumeController.getVolume());
secureHandle('set-volume', async (_, level) => validVolume(level)
  ? volumeController.setVolume(level)
  : { success: false, verified: false, error: 'Volume must be a number between 0 and 100.' });
secureHandle('set-mute', async (_, mute) => typeof mute === 'boolean'
  ? volumeController.setMute(mute)
  : { success: false, verified: false, error: 'Mute must be true or false.' });
secureHandle('take-screenshot', async () => await captureScreenshot());

secureHandle('toggle-dashboard', async (_, show) => {
  // The packaged smoke test intentionally verifies only the overlay.
  // Avoid launching first-run setup in a second window during its shortcut probe.
  if (SMOKE_TEST) return false;
  if (show === false) {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) dashboardWindow.close();
  } else {
    createDashboardWindow();
  }
  return true;
});

secureHandle('open-setup-bootstrapper', async () => {
  if (SMOKE_TEST) return false;
  createSetupBootstrapperWindow();
  return true;
});

secureHandle('complete-setup-bootstrapper', async (event, options = {}) => {
  if (event.sender !== setupWindow?.webContents || managedModelManager.isOperationActive()) return false;
  if (managedModelManager.job) await managedModelManager.job.catch(() => {});
  if (managedModelManager.isOperationActive()) return false;
  try {
    markSetupComplete(app.getPath('userData'));
    managedModelManager.consumeInstallerSetupManifest();
  } catch (error) {
    console.error('[Companio] Could not persist setup completion:', error.message);
    return false;
  }
  const launchDashboard = Boolean(options && options.launchDashboard);
  const launchOverlay = options?.launchOverlay !== false;
  if (launchOverlay && (!overlayWindow || overlayWindow.isDestroyed())) {
    createOverlayWindow();
    if (!tray) setupTray();
    registerHotkeys();
  }
  if (launchDashboard) {
    createDashboardWindow();
  }
  if (setupWindow && !setupWindow.isDestroyed()) {
    setupWindow.close();
  }
  return true;
});

secureHandle('save-overlay-position', async (event, position) => {
  if (event.sender !== overlayWindow?.webContents || !validPosition(position)) return false;
  return savePosition(position.x, position.y);
});

secureHandle('get-overlay-position', async () => {
  return loadSavedPosition();
});

secureHandle('move-companion', (event, direction) => {
  // Only Companio's own overlay can move. A spoken command cannot specify
  // pixels, coordinates, target windows or shell commands.
  if (event.sender !== overlayWindow?.webContents) {
    return { success: false, verified: false, error: 'Only the companion overlay can move.' };
  }
  try {
    const before = overlayWindow.getBounds();
    const area = screen.getDisplayMatching(before).workArea;
    const next = planCompanionMove(before, area, direction);
    if (!next) return { success: false, verified: false, error: 'Invalid movement direction.' };
    if (!next.moved) {
      return { success: true, verified: true, moved: false, message: 'Already at the edge of this screen.' };
    }
    overlayWindow.setPosition(next.x, next.y);
    const actual = overlayWindow.getBounds();
    const verified = actual.x === next.x && actual.y === next.y;
    if (verified) savePosition(actual.x, actual.y);
    return verified
      ? { success: true, verified: true, moved: true, message: 'Moved Companio ' + direction + '.' }
      : { success: false, verified: false, moved: false, error: 'Windows did not confirm the new companion position.' };
  } catch (error) {
    return { success: false, verified: false, error: error?.message || 'Could not move companion.' };
  }
});

secureHandle('set-overlay-interactive-rects', (event, rects) => {
  if (event.sender !== overlayWindow?.webContents || !overlayWindow || overlayWindow.isDestroyed()) return false;
  if (!Array.isArray(rects) || rects.length > 24) return false;
  overlayInteractiveRects = sanitizeInteractiveRects(rects, 24);
  syncOverlayMousePassthrough(true);
  return true;
});

secureHandle('set-overlay-sleeping', (event, sleeping) => {
  if (event.sender !== overlayWindow?.webContents || typeof sleeping !== 'boolean') return false;
  overlaySleeping = sleeping;
  overlayStationaryTicks = 0;
  syncOverlayMousePassthrough(true);
  return true;
});

secureHandle('set-ignore-mouse-events', (event, ignore) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win !== overlayWindow || win.isDestroyed() || typeof ignore !== 'boolean') return false;
  if (overlayDragging && ignore) return false;
  if (overlayMouseIgnored !== ignore) {
    overlayMouseIgnored = ignore;
    win.setIgnoreMouseEvents(ignore);
  }
  return true;
});

secureHandle('get-overlay-bounds', (event) => {
  if (!overlayWindow || overlayWindow.isDestroyed()) return null;
  if (event.sender !== overlayWindow.webContents && event.sender !== dashboardWindow?.webContents) return null;
  return overlayWindow.getBounds();
});

secureHandle('overlay-drag-start', (event) => {
  if (event.sender !== overlayWindow?.webContents || !overlayWindow || overlayWindow.isDestroyed()) {
    return { success: false };
  }
  const cursor = screen.getCursorScreenPoint();
  const bounds = overlayWindow.getBounds();
  overlayDragging = true;
  overlayMouseIgnored = false;
  overlayDragOrigin = { cursorX: cursor.x, cursorY: cursor.y, bounds };
  try { overlayWindow.setIgnoreMouseEvents(false); } catch {}
  return { success: true, bounds };
});

secureHandle('overlay-drag-move', (event) => {
  if (event.sender !== overlayWindow?.webContents || !overlayWindow || overlayWindow.isDestroyed() || !overlayDragging || !overlayDragOrigin) {
    return { success: false };
  }
  const cursor = screen.getCursorScreenPoint();
  const dx = cursor.x - overlayDragOrigin.cursorX;
  const dy = cursor.y - overlayDragOrigin.cursorY;
  const area = screen.getDisplayNearestPoint(cursor).workArea;
  const { width, height, x: startX, y: startY } = overlayDragOrigin.bounds;
  const nextX = Math.round(Math.min(Math.max(area.x, startX + dx), area.x + Math.max(0, area.width - width)));
  const nextY = Math.round(Math.min(Math.max(area.y, startY + dy), area.y + Math.max(0, area.height - height)));
  overlayWindow.setBounds({ x: nextX, y: nextY, width, height });
  return { success: true, bounds: overlayWindow.getBounds() };
});

secureHandle('overlay-drag-end', (event) => {
  if (event.sender !== overlayWindow?.webContents || !overlayWindow || overlayWindow.isDestroyed()) {
    overlayDragging = false;
    overlayDragOrigin = null;
    return { success: false };
  }
  overlayDragging = false;
  overlayDragOrigin = null;
  const bounds = overlayWindow.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  let clampedX = Math.min(Math.max(bounds.x, area.x), area.x + Math.max(0, area.width - bounds.width));
  let clampedY = Math.min(Math.max(bounds.y, area.y), area.y + Math.max(0, area.height - bounds.height));
  if (overlayPreferences.snapToEdge) {
    const snap = (value, low, high) =>
      Math.abs(value - low) <= 24 ? low : Math.abs(value - high) <= 24 ? high : value;
    clampedX = snap(clampedX, area.x, area.x + Math.max(0, area.width - bounds.width));
    clampedY = snap(clampedY, area.y, area.y + Math.max(0, area.height - bounds.height));
  }
  if (clampedX !== bounds.x || clampedY !== bounds.y) {
    overlayWindow.setBounds({ x: Math.round(clampedX), y: Math.round(clampedY), width: bounds.width, height: bounds.height });
  }
  const finalBounds = overlayWindow.getBounds();
  savePosition(finalBounds.x, finalBounds.y);
  syncOverlayMousePassthrough(true);
  return { success: true, bounds: finalBounds };
});

secureHandle('quit-app', () => {
  app.isQuitting = true;
  app.quit();
});

// State synchronization between overlay and dashboard windows
ipcMain.on('sync-state-broadcast', (event, state) => {
  if (!isTrustedSender(event) || !state || typeof state !== 'object' || Array.isArray(state)) return;
  try {
    if (JSON.stringify(state).length > 65536) return;
  } catch { return; }
  if (overlayWindow && !overlayWindow.isDestroyed() && event.sender !== overlayWindow.webContents) {
    overlayWindow.webContents.send('sync-state', state);
  }
  if (dashboardWindow && !dashboardWindow.isDestroyed() && event.sender !== dashboardWindow.webContents) {
    dashboardWindow.webContents.send('sync-state', state);
  }
});

secureHandle('hide-overlay', () => {
  if (overlayWindow) overlayWindow.hide();
  return true;
});

secureHandle('start-native-speech', async (_, { timeoutSec = 5, language = 'en-IN' } = {}) => {
  try {
    return await nativeSpeech.recognizeOnce(timeoutSec, language);
  } catch (e) {
    return { success: false, error: e.message };
  }
});

secureHandle('finish-native-speech', () => nativeSpeech.finish());

secureHandle('cancel-native-speech', () => {
  nativeSpeech.cancel();
  whisperSpeech.cancel();
  return { success: true };
});

// Whisper.cpp is optional, offline and user-selected; no executable path is
// accepted from an untrusted renderer transcription request.
secureHandle('whisper-status', () => ({
  ...whisperSpeech.status(),
  models: whisperModelInstaller.catalog(),
  download: whisperModelInstaller.status(),
  binaryDownload: whisperBinaryInstaller.status()
}));
secureHandle('whisper-install-binary', async (event, options) => {
  // The verified release URL and archive checksum live exclusively in the
  // privileged process. Renderer code never supplies executable URLs or paths.
  const forceReinstall = Boolean(options && typeof options === 'object' && options.forceReinstall === true);
  const result = await whisperBinaryInstaller.install(progress => {
    if (!event.sender.isDestroyed()) event.sender.send('whisper-binary-progress', progress);
  }, { forceReinstall });
  if (!result.success) return result;
  const configured = whisperSpeech.choose('binary', result.filePath);
  return configured.success
    ? {success:true,reused:result.reused,...whisperSpeech.status()}
    : {success:false,error:configured.error || 'Downloaded speech engine could not be activated.'};
});
secureHandle('whisper-cancel-binary-install', () => whisperBinaryInstaller.cancel());
secureHandle('whisper-download-model', async (event, options) => {
  const forceReinstall = Boolean(options && typeof options === 'object' && options.forceReinstall === true);
  const modelId = options && typeof options === 'object' && ['base.en-q5_1', 'base-q5_1', 'small-q5_1'].includes(options.modelId)
    ? options.modelId
    : undefined;
  const result = await whisperModelInstaller.install(progress => {
    if (!event.sender.isDestroyed()) event.sender.send('whisper-model-progress', progress);
  }, { forceReinstall, ...(modelId ? { modelId } : {}) });
  if (!result.success) return result;
  const configured = whisperSpeech.choose('model', result.filePath);
  if (!configured.success) return {success:false,error:configured.error || 'Could not activate downloaded Whisper model.'};
  return {success:true,reused:result.reused,models:whisperModelInstaller.catalog(),...whisperSpeech.status()};
});
secureHandle('whisper-select-model', (_event, modelId) => {
  if (!['base.en-q5_1', 'base-q5_1', 'small-q5_1'].includes(modelId)) {
    return { success: false, error: 'Unsupported Whisper speech model.' };
  }
  const entry = whisperModelInstaller.catalog().find(m => m.id === modelId);
  if (!entry || !entry.installed || !entry.filePath) {
    return { success: false, error: 'Selected Whisper model is not downloaded yet.' };
  }
  return whisperSpeech.choose('model', entry.filePath);
});
secureHandle('whisper-cancel-download', () => whisperModelInstaller.cancel());
secureHandle('whisper-verify-runtime', () => whisperSpeech.verifyRuntime());
secureHandle('whisper-choose-file', async (event, kind) => {
  if (!['binary', 'model'].includes(kind)) return { success: false, error: 'Unknown file selection.' };
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(win, {
    title: kind === 'binary' ? 'Choose whisper-cli.exe (official whisper.cpp build)' : 'Choose a ggml Whisper speech model',
    properties: ['openFile'],
    filters: kind === 'binary'
      ? [{ name: 'whisper.cpp CLI', extensions: ['exe'] }]
      : [{ name: 'Whisper GGML model', extensions: ['bin'] }]
  });
  if (result.canceled || !result.filePaths?.length) return { success: false, cancelled: true };
  return whisperSpeech.choose(kind, result.filePaths[0]);
});
let speechRequest = 0;
secureHandle('whisper-transcribe', async (_event, wav, language = 'en', useCloud = false) => {
  const allowedLang = ['en', 'auto', 'hi', 'ta'].includes(language) ? language : 'en';
  if (useCloud !== true) return whisperSpeech.transcribe(wav, allowedLang);
  const request = ++speechRequest;
  validateWave(wav);
  const cloud = await cloudAiController.transcribeCloudAudio(wav, { secretStore });
  if (request !== speechRequest) return { success: false, cancelled: true };
  if (cloud.success) return { ...transcriptAnswer(cloud.text), language: allowedLang };
  const local = await whisperSpeech.transcribe(wav, allowedLang);
  return local.success ? { ...local, warning: 'Gemini could not transcribe, so this was heard on your PC. ' + cloud.error } : local;
});
secureHandle('whisper-cancel', () => { speechRequest++; return whisperSpeech.cancel(); });
secureHandle('whisper-warm', () => whisperSpeech.warm());

// Privacy-first on-demand screen context (disabled by default until explicitly enabled in Settings)
secureHandle('browser-bridge-status', () => bridgeStatus());
secureHandle('browser-bridge-set', async (_event, enabled) => {
  const config = { ...readBridgeConfig(), enabled: enabled === true };
  fs.writeFileSync(BRIDGE_PATH, JSON.stringify(config), 'utf8');
  tabInteraction.snapshot = null;
  await applyBridge(config);
  return bridgeStatus();
});
secureHandle('browser-bridge-open-folder', async () => {
  const folder = app.isPackaged ? path.join(process.resourcesPath, 'browser-extension') : path.join(__dirname, '..', 'browser-extension');
  const error = await shell.openPath(folder);
  return { success: !error };
});
secureHandle('screen-context-get-status', () => screenContextController.getStatus());
secureHandle('screen-context-set-config', async (_event, config) => {
  if(activeComputerTask)activeComputerTask.controller.abort();
  const status = screenContextController.setConfig(config);
  uiaInteraction.snapshot = null;
  tabInteraction.snapshot = null;
  await browserInteraction.clear();
  return status;
});
secureHandle('screen-context-list-windows', () => screenContextController.listVisibleWindows());
secureHandle('screen-context-capture', (_event, options) => screenContextController.captureContext(options && typeof options === 'object' ? options : {}));
secureHandle('screen-context-cancel', () => screenContextController.cancelCapture());
secureHandle('screen-context-clear', () => screenContextController.clearContext());
secureHandle('screen-context-get-current', (_event, options) => ({
  success: true,
  context: screenContextController.getCurrentContext(options && typeof options === 'object' ? options : {})
}));
let activeRegionPicker = null;
secureHandle('screen-context-pick-region', async () => {
  if (!screenContextController.getStatus().enabled) {
    return { success: false, blocked: true, error: 'Screen awareness is turned off. Enable it in Settings -> Screen Awareness first.' };
  }
  if (activeRegionPicker && !activeRegionPicker.isDestroyed()) {
    try { activeRegionPicker.close(); } catch {}
    activeRegionPicker = null;
  }
  const primary = screen.getPrimaryDisplay();
  const dispBounds = primary?.bounds || { x: 0, y: 0, width: 1920, height: 1080 };
  const selection = await new Promise((resolve) => {
    let settled = false;
    let picker = null;
    const done = (val) => {
      if (settled) return;
      settled = true;
      if (activeRegionPicker === picker) activeRegionPicker = null;
      if (picker && !picker.isDestroyed()) {
        try { picker.destroy(); } catch {}
      }
      resolve(val);
    };
    const timer = setTimeout(() => done({ cancelled: true }), 45000);
    picker = new BrowserWindow({
      x: dispBounds.x,
      y: dispBounds.y,
      width: dispBounds.width,
      height: dispBounds.height,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true
      }
    });
    activeRegionPicker = picker;
    picker.on('closed', () => { clearTimeout(timer); done({ cancelled: true }); });
    picker.on('page-title-updated', (e, title) => {
      e.preventDefault();
      if (title === 'CANCEL') {
        clearTimeout(timer);
        done({ cancelled: true });
      } else if (typeof title === 'string' && title.startsWith('REGION:')) {
        clearTimeout(timer);
        try {
          const rect = JSON.parse(title.slice(7));
          done({ region: { x: rect.x + dispBounds.x, y: rect.y + dispBounds.y, width: rect.width, height: rect.height } });
        } catch {
          done({ cancelled: true });
        }
      }
    });
    const html = `<!doctype html><html><body style="margin:0;overflow:hidden;background:rgba(15,23,42,0.22);cursor:crosshair;user-select:none;font-family:Segoe UI,sans-serif;">
<div style="position:fixed;top:16px;left:50%;transform:translateX(-50%);background:#18181b;color:#faf9f5;padding:8px 14px;border-radius:999px;font-size:13px;box-shadow:0 4px 16px rgba(0,0,0,.3);">Drag a region to inspect locally &middot; Press Esc to cancel</div>
<div id="box" style="position:fixed;border:2px dashed #dc2626;background:rgba(220,38,38,0.10);display:none;pointer-events:none;"></div>
<script>
let sx=0,sy=0,dragging=false;const box=document.getElementById('box');
window.addEventListener('keydown',e=>{if(e.key==='Escape')document.title='CANCEL';});
window.addEventListener('mousedown',e=>{sx=e.clientX;sy=e.clientY;dragging=true;box.style.display='block';box.style.left=sx+'px';box.style.top=sy+'px';box.style.width='0px';box.style.height='0px';});
window.addEventListener('mousemove',e=>{if(!dragging)return;const x=Math.min(sx,e.clientX),y=Math.min(sy,e.clientY),w=Math.abs(e.clientX-sx),h=Math.abs(e.clientY-sy);box.style.left=x+'px';box.style.top=y+'px';box.style.width=w+'px';box.style.height=h+'px';});
window.addEventListener('mouseup',e=>{if(!dragging)return;dragging=false;const x=Math.min(sx,e.clientX),y=Math.min(sy,e.clientY),w=Math.abs(e.clientX-sx),h=Math.abs(e.clientY-sy);if(w>=24&&h>=24){document.title='REGION:'+JSON.stringify({x,y,width:w,height:h});}else{document.title='CANCEL';}});
</script></body></html>`;
    void picker.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  });
  if (selection?.cancelled || !selection?.region) {
    return { success: false, cancelled: true, error: 'Region selection cancelled.' };
  }
  await new Promise((r) => setTimeout(r, 140));
  return await screenContextController.captureContext({ mode: 'region', region: selection.region });
});

secureHandle('overlay-ready', (event) => {
  if (event.sender !== overlayWindow?.webContents) return false;
  overlayActivation.markReady();
  return true;
});

secureHandle('show-overlay', (event, draft) => {
  if (draft !== undefined) {
    if (event.sender !== dashboardWindow?.webContents || !validAssistantDraft(draft)) return false;
    wakeCompanionWindow(draft);
  } else if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.show();
    overlayWindow.focus();
  }
  return Boolean(overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible());
});

secureHandle('show-overlay-passive', () => {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    if (!overlayWindow.isVisible()) overlayWindow.showInactive();
  }
  return true;
});

// A second Windows shortcut/installer invocation reopens the existing
// companion instead of creating another tray, profile lock or history writer.
const primaryInstance = registerSingleInstance(app, () => {
  if (!SMOKE_TEST) wakeCompanionWindow();
});
app.commandLine.appendSwitch('enable-speech-dispatcher');

app.whenReady().then(async () => {
  if (readBridgeConfig().enabled) void applyBridge(readBridgeConfig());
  if (!primaryInstance) return;
  if (process.platform === 'win32') app.setAppUserModelId('com.companio.desktop');
  setTimeout(() => { runSchedule(); setInterval(runSchedule, 15000); }, 10000);
  if (!SMOKE_TEST && process.platform === 'win32') {
    const warmupTimer = setTimeout(() => {
      warmPowerShellWorker();
      void desktopWorkflow.apps().catch(() => {});
    }, 2500);
    if (typeof warmupTimer.unref === 'function') warmupTimer.unref();
  }
  if (!SMOKE_TEST) {
    const startupTimer = setTimeout(() => triggerRoutinesByEvent('startup'), 8000);
    if (typeof startupTimer.unref === 'function') startupTimer.unref();
    if (loadSavedPosition()?.autoHideInFullscreen === true) {
      overlayPreferences = { ...overlayPreferences, autoHideInFullscreen: true };
      syncFullscreenAutoHide(true);
    }
  }
  try {
    onBatteryPower = Boolean(powerMonitor?.isOnBatteryPower?.());
    applyEffectivePerformanceMode();
    powerMonitor?.on?.('on-battery', () => {
      onBatteryPower = true;
      applyEffectivePerformanceMode();
      triggerRoutinesByEvent('battery');
    });
    powerMonitor?.on?.('on-ac', () => {
      onBatteryPower = false;
      applyEffectivePerformanceMode();
      triggerRoutinesByEvent('ac');
    });
    powerMonitor?.on?.('suspend', () => {
      stopOverlayHitPolling();
      if (managedLlmRuntime.getStatus().running) void managedLlmRuntime.stop('inactivity');
    });
    powerMonitor?.on?.('lock-screen', () => {
      stopOverlayHitPolling();
      if (managedLlmRuntime.getStatus().running) void managedLlmRuntime.stop('inactivity');
    });
    powerMonitor?.on?.('resume', () => {
      if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()) {
        startOverlayHitPolling();
        syncOverlayMousePassthrough(true);
      }
    });
    powerMonitor?.on?.('unlock-screen', () => {
      if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()) {
        startOverlayHitPolling();
        syncOverlayMousePassthrough(true);
      }
    });
  } catch {}
  // Never grant camera, accessibility, Bluetooth or USB permissions automatically.
  if (session && session.defaultSession) {
    const trusted = (wc) => {
      const win = BrowserWindow.fromWebContents(wc);
      return !!win && (win === overlayWindow || win === dashboardWindow || win === setupWindow) && isTrustedAppURL(wc.getURL());
    };
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
      const sameTrustedDocument = trusted(wc) && !!details?.requestingUrl && isTrustedAppURL(details.requestingUrl);
      callback(allowPermissionRequest(permission, details, sameTrustedDocument));
    });
    session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
      const sameTrustedDocument = trusted(wc) && !!details?.requestingUrl && isTrustedAppURL(details.requestingUrl);
      return allowPermissionCheck(permission, details, sameTrustedDocument);
    });
  }

  const saved = loadSavedPosition() || {};
  if (['battery_saver', 'balanced', 'performance'].includes(saved.performanceMode)) {
    userPerformanceMode = saved.performanceMode;
    applyEffectivePerformanceMode();
  }
  if ('inactivityUnloadMinutes' in saved) {
    managedLlmRuntime.setInactivityUnloadMinutes(saved.inactivityUnloadMinutes);
  }
  const shortcut = validateShortcut(saved.activationShortcut);
  if (shortcut.success) currentShortcut = shortcut.shortcut;
  if (typeof saved.alwaysOnTop === 'boolean') overlayPreferences.alwaysOnTop = saved.alwaysOnTop;
  if (typeof saved.snapToEdge === 'boolean') overlayPreferences.snapToEdge = saved.snapToEdge;
  if (SMOKE_TEST) {
    console.log('COMPANIO_SMOKE_START: loading packaged Windows app');
    const smokeReport = (details) => {
      // Console output is retained when the main process stalls before the next
      // JSON-file polling interval, so the last completed stage remains visible.
      console.log('COMPANIO_SMOKE_STAGE:', details.stage || (details.ok === true ? 'passed' : details.ok === false ? 'failed' : 'unknown'));
      try {
        if (process.env.COMPANIO_SMOKE_RESULT_PATH) {
          fs.writeFileSync(process.env.COMPANIO_SMOKE_RESULT_PATH, JSON.stringify(details));
        }
      } catch (error) {
        console.error('Smoke result file unavailable:', error.message);
      }
    };
    smokeReport({ stage: 'app-ready' });
    const timer = setTimeout(() => {
      smokeReport({ ok: false, stage: 'timed-out', error: 'UI verification did not finish within 30 seconds.' });
      console.error('COMPANIO_SMOKE_FAIL: App did not load within 30 seconds.');
      app.exit(1);
    }, 30000);
    try {
      createOverlayWindow();
      const win = overlayWindow;
      if (!win) throw new Error('Overlay window not constructed');
      smokeReport({ stage: 'overlay-created' });
      await new Promise((resolve, reject) => {
        win.webContents.once('did-finish-load', resolve);
        win.webContents.once('did-fail-load', (_event, code, message) => reject(new Error(`Load failed ${code}: ${message}`)));
      });
      smokeReport({ stage: 'document-loaded' });
      const details = await win.webContents.executeJavaScript(
        "({ rendered: !!document.querySelector('#root > *'), bridge: typeof window.companioDesktop?.executeTool === 'function' })"
      );
      if (!details.rendered || !details.bridge) throw new Error('React UI or native preload bridge was not available');
      smokeReport({ stage: 'react-and-preload-verified' });
      const negative = await win.webContents.executeJavaScript(
        "window.companioDesktop.executeTool('win.volume.set', { level: 'invalid' })"
      );
      if (negative.success !== false || negative.verified !== false) {
        throw new Error('Native tool validation did not reject the malformed request');
      }
      smokeReport({ stage: 'negative-ipc-verified' });
      // The app now hydrates native history before mounting the overlay.
      // Wait for the actual overlay React subtree, not the loading placeholder,
      // or early shortcut events would be lost before its listener attaches.
      const overlayReady = await Promise.race([
        win.webContents.executeJavaScript(
          "new Promise(resolve => { let attempts = 0; const check = () => { if (document.querySelector('[data-companio-ready=\"true\"]')) return resolve(true); if (++attempts >= 100) return resolve(false); setTimeout(check, 100); }; check(); })"
        ),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Overlay failed to hydrate history within 12 seconds')), 12000))
      ]);
      if (!overlayReady) throw new Error('The companion overlay did not finish its storage initialization');
      const dragHandleAccessible = await win.webContents.executeJavaScript(
        "(() => { const el = document.querySelector('[aria-label=\"Drag to move Companio around your desktop\"]'); const launcher = document.querySelector('.overlay-launcher'); const char = document.querySelector('.companio-character'); return Boolean(el && launcher && !char); })()"
      );
      if (!dragHandleAccessible) throw new Error('The default minimal launcher and accessible move control must be present without a character');
      smokeReport({ stage: 'drag-handle-accessible' });
      smokeReport({ stage: 'history-hydrated' });
      // On headless Windows runners, the main-process timer occasionally stops
      // progressing after IPC. Dispatch immediately and let the renderer itself
      // wait for React to show the shortcut input.
      smokeReport({ stage: 'before-shortcut' });
      win.webContents.send('shortcut-toggle');
      smokeReport({ stage: 'shortcut-sent' });
      smokeReport({ stage: 'checking-shortcut-input' });
      const awakened = await Promise.race([
        win.webContents.executeJavaScript(
          "new Promise(resolve => { let attempts = 0; const check = () => { if (document.querySelector('textarea[placeholder=\"Ask Companio...\"]')) return resolve(true); if (++attempts >= 40) return resolve(false); setTimeout(check, 100); }; check(); })"
        ),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Renderer did not answer shortcut input check within 10 seconds')), 10000))
      ]);
      if (!awakened) throw new Error('Global shortcut did not open the companion text input');
      smokeReport({ stage: 'shortcut-input-visible' });

      // Exercise the actual packaged preload -> trusted IPC -> pure planner
      // path without executing any Windows actions.
      const safePlan = await win.webContents.executeJavaScript(
        "window.companioDesktop.planOfflineSequence({query:'Open Notepad and set volume to 45%'})"
      );
      if (!safePlan?.success || safePlan.requiresConfirmation !== true ||
          safePlan.steps?.length !== 2 || safePlan.steps[1].params.level !== 45) {
        throw new Error('Offline compound planning was not available through packaged IPC');
      }
      const unsafePlan = await win.webContents.executeJavaScript(
        "window.companioDesktop.planOfflineSequence({query:'Open Notepad and delete all files'})"
      );
      if (unsafePlan?.success !== false || unsafePlan?.recognized !== true) {
        throw new Error('Offline planning incorrectly accepted a destructive request');
      }
      smokeReport({ stage: 'offline-planner-verified' });

      // Verify the installed preload can actually load the validated on-disk
      // history created by startup migration. Never change the user's history
      // from this smoke probe.
      const diskHistory = await win.webContents.executeJavaScript(
        "window.companioDesktop.loadHistoryStore()"
      );
      if (!diskHistory?.success || !diskHistory.exists ||
          !Array.isArray(diskHistory.backup?.conversations) ||
          !Array.isArray(diskHistory.backup?.automationLogs)) {
        throw new Error('Native history file was not created or available through packaged IPC');
      }
      const rejectedImport = await win.webContents.executeJavaScript(
        "window.companioDesktop.validateHistoryImport(JSON.stringify({format:'companio-local-history',schemaVersion:1,exportedAt:new Date().toISOString(),conversations:[],automationLogs:[],notes:[],settings:{ai:{apiKey:'secret'}}}))"
      );
      if (rejectedImport?.success !== false) {
        throw new Error('History import validator did not reject a settings/API-key injection');
      }
      smokeReport({ stage: 'native-history-verified' });

      // Verify startup IPC is wired without changing the runner's Windows
      // login preferences. Malformed requests must always fail closed.
      const startupState = await win.webContents.executeJavaScript(
        "window.companioDesktop.getStartupStatus()"
      );
      if (!startupState?.success || startupState.supported !== false || startupState.enabled !== false) {
        throw new Error('Smoke test incorrectly exposed Windows login startup controls.');
      }
      const startupRejected = await win.webContents.executeJavaScript(
        "window.companioDesktop.setStartupEnabled('yes')"
      );
      if (startupRejected?.success !== false) {
        throw new Error('Startup IPC accepted a non-boolean state.');
      }
      smokeReport({ stage: 'startup-ipc-verified' });

      // The optional offline speech bridge must be available without
      // downloading a model, recording audio or launching an executable.
      const whisperState = await win.webContents.executeJavaScript(
        "window.companioDesktop.getWhisperStatus()"
      );
      if (!whisperState?.supported || typeof whisperState.configured !== 'boolean' ||
          !whisperState.download || whisperState.download.downloading !== false) {
        throw new Error('Packaged Whisper setup status IPC is unavailable.');
      }
      const invalidWhisper = await win.webContents.executeJavaScript(
        "window.companioDesktop.transcribeWithWhisper(new Uint8Array([1, 2, 3]))"
      );
      if (invalidWhisper?.success !== false) {
        throw new Error('Unconfigured or malformed Whisper IPC accepted invalid audio.');
      }
      smokeReport({ stage: 'offline-speech-ipc-verified' });

      const deviceCheck = await win.webContents.executeJavaScript(
        "window.companioDesktop.getDesktopDiagnostics()"
      );
      if (!deviceCheck?.success || deviceCheck.platform !== 'win32' ||
          deviceCheck.architecture !== process.arch ||
          deviceCheck.history?.available !== true ||
          typeof deviceCheck.shortcutRegistered !== 'boolean' ||
          typeof deviceCheck.audio?.available !== 'boolean') {
        throw new Error('Read-only Windows diagnostics were not available through the packaged IPC bridge.');
      }
      // CI need not have an audio device or an interactive registered shortcut:
      // diagnostics report actual capabilities rather than inventing success.
      smokeReport({ stage: 'device-diagnostics-verified' });

      const screenStatus = await win.webContents.executeJavaScript(
        "window.companioDesktop.getScreenAwarenessStatus()"
      );
      if (!screenStatus || screenStatus.enabled !== false || screenStatus.allowCloudTransmission !== false) {
        throw new Error('Screen awareness must start disabled with cloud transmission off.');
      }
      const screenBlocked = await win.webContents.executeJavaScript(
        "window.companioDesktop.captureScreenContext({ mode: 'active_window' })"
      );
      if (screenBlocked?.success !== false || screenBlocked?.blocked !== true) {
        throw new Error('Disabled screen awareness IPC did not reject capture request.');
      }
      smokeReport({ stage: 'screen-awareness-ipc-verified' });

      // Draft handoff must prefill the composer without submitting a task.
      // Only destructive requests ask; clearing notes is harmless in the throwaway smoke profile.
      overlayActivation.activate('clear my notes');
      const approvalFound = await win.webContents.executeJavaScript(
        `(async () => {
          const selector = '[aria-label="Companio command"]';
          let input;
          for (let attempts = 0; attempts < 40; attempts++) {
            input = document.querySelector(selector);
            if (input?.value === 'clear my notes') break;
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          if (input?.value !== 'clear my notes') return false;
          const dialogSelector = '[role="dialog"][aria-labelledby="companio-approval-title"]';
          const history = await window.companioDesktop.loadHistoryStore();
          if (document.querySelector(dialogSelector) || history.backup?.conversations?.some(msg => msg.sender === 'user' && msg.content === input.value)) return false;
          input.closest('form')?.requestSubmit();
          for (let attempts = 0; attempts < 70; attempts++) {
            const dialog = document.querySelector(dialogSelector);
            if (dialog) return dialog.textContent.includes('utility.notes.clear');
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          return false;
        })()`
      );
      if (!approvalFound) throw new Error('The destructive action review dialog did not appear');
      smokeReport({ stage: 'approval-dialog-visible' });
      const cancelledDialog = await win.webContents.executeJavaScript(
        `(() => {
          const dialog = document.querySelector('[role="dialog"][aria-labelledby="companio-approval-title"]');
          const cancelButton = [...dialog.querySelectorAll('button')].find(button => button.textContent.trim() === 'Cancel');
          if (!cancelButton) return false;
          cancelButton.click();
          return true;
        })()`
      );
      if (!cancelledDialog) throw new Error('The approval dialog did not offer a working Cancel action');
      const historyAfterCancel = await win.webContents.executeJavaScript(
        "window.companioDesktop.loadHistoryStore()"
      );
      if (!historyAfterCancel?.success ||
          historyAfterCancel.backup?.automationLogs?.some(log =>
            log.tool === 'utility.notes.clear')) {
        throw new Error('A native action executed even though the user cancelled the approval.');
      }
      smokeReport({ stage: 'approval-cancelled-safely' });
      clearTimeout(timer);
      smokeReport({ ok: true, rendered: details.rendered, bridge: details.bridge, inputVisible: awakened });
      console.log('COMPANIO_SMOKE_OK: React, Electron preload, hotkey UI and negative IPC verified');
      app.exit(0);
    } catch (err) {
      clearTimeout(timer);
      console.error('COMPANIO_SMOKE_FAIL:', err);
      smokeReport({ ok: false, error: String(err && err.message ? err.message : err) });
      app.exit(1);
    }
    return;
  }

  const setupManifest = managedModelManager.readInstallerSetupManifest();
  const shouldRunSetupWizard = shouldOpenSetup({ userData: app.getPath('userData'), manifest: setupManifest,
    installer: INSTALLER_SETUP_MODE, force: FORCE_SETUP_MODE, smoke: SMOKE_TEST });
  if (!shouldRunSetupWizard && hasExistingUserSetup() && setupManifest && !SMOKE_TEST) {
    try { managedModelManager.consumeInstallerSetupManifest(); } catch {}
  }

  if (shouldRunSetupWizard) {
    createSetupBootstrapperWindow();
  } else {
    createOverlayWindow();
    setupTray();
    registerHotkeys();
    if (!SMOKE_TEST) holdKey.start();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      if (shouldRunSetupWizard && !hasExistingUserSetup()) {
        createSetupBootstrapperWindow();
      } else {
        createOverlayWindow();
      }
    }
  });
});

app.on('before-quit', () => {
  stopOverlayHitPolling();
  stopFullscreenAutoHide();
  clipboardHistory.dispose();
  mcpClient.dispose();
  disposePowerShellWorkers();
  screenContextController.cancelCapture();
  screenContextController.clearContext();
  void managedLlmRuntime.dispose();
});

app.on('will-quit', () => {
  whisperSpeech.stopServer();
  void browserBridge.stop();
  globalShortcut.unregisterAll();
  holdKey.dispose();
  stopOverlayHitPolling();
  stopFullscreenAutoHide();
  clipboardHistory.dispose();
  mcpClient.dispose();
  disposePowerShellWorkers();
  screenContextController.cancelCapture();
  screenContextController.clearContext();
  void managedLlmRuntime.dispose();
});

app.on('window-all-closed', () => {
  // Keep app active in system tray unless explicitly quitting
  if (process.platform !== 'darwin' && app.isQuitting) {
    app.quit();
  }
});
