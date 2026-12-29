const { contextBridge, ipcRenderer } = require('electron');

const desktopAPI = {
  // Tool execution
  executeTool: (toolName, params) => ipcRenderer.invoke('execute-tool', { toolName, params }),
  cancelComputerTask: (runId) => ipcRenderer.invoke('computer-task-cancel',runId),
  onComputerTaskProgress: (callback) => {
    const handler = (_event, update) => callback(update);
    ipcRenderer.on('computer-task-progress', handler);
    return () => ipcRenderer.removeListener('computer-task-progress', handler);
  },

  // System volume
  getVolume: () => ipcRenderer.invoke('get-volume'),
  setVolume: (level) => ipcRenderer.invoke('set-volume', level),
  setMute: (mute) => ipcRenderer.invoke('set-mute', mute),

  // Screenshot
  takeScreenshot: () => ipcRenderer.invoke('take-screenshot'),

  // Window management
  toggleDashboard: (show) => ipcRenderer.invoke('toggle-dashboard', show),
  openSetupBootstrapper: () => ipcRenderer.invoke('open-setup-bootstrapper'),
  completeSetupBootstrapper: (options) => ipcRenderer.invoke('complete-setup-bootstrapper', options),
  hideOverlay: () => ipcRenderer.invoke('hide-overlay'),
  showOverlay: (draft) => ipcRenderer.invoke('show-overlay', draft),
  notifyOverlayReady: () => ipcRenderer.invoke('overlay-ready'),
  setIgnoreMouseEvents: (ignore) => ipcRenderer.invoke('set-ignore-mouse-events', ignore),
  setOverlaySleeping: (sleeping) => ipcRenderer.invoke('set-overlay-sleeping', sleeping),
  setOverlayInteractiveRects: (rects) => ipcRenderer.invoke('set-overlay-interactive-rects', rects),
  getOverlayBounds: () => ipcRenderer.invoke('get-overlay-bounds'),
  startOverlayDrag: () => ipcRenderer.invoke('overlay-drag-start'),
  moveOverlayDrag: () => ipcRenderer.invoke('overlay-drag-move'),
  endOverlayDrag: () => ipcRenderer.invoke('overlay-drag-end'),
  showOverlayPassive: () => ipcRenderer.invoke('show-overlay-passive'),
  saveOverlayPosition: (x, y) => ipcRenderer.invoke('save-overlay-position', { x, y }),
  getOverlayPosition: () => ipcRenderer.invoke('get-overlay-position'),
  moveCompanion: (direction) => ipcRenderer.invoke('move-companion', direction),
  setActivationShortcut: (shortcut) => ipcRenderer.invoke('set-activation-shortcut', shortcut),
  setOverlayPreferences: (options) => ipcRenderer.invoke('set-overlay-preferences', options),
  getStartupStatus: () => ipcRenderer.invoke('get-startup-status'),
  setStartupEnabled: (enabled) => ipcRenderer.invoke('set-startup-enabled', enabled),
  minimizeWindow: () => ipcRenderer.invoke('minimize-window'),
  quitApp: () => ipcRenderer.invoke('quit-app'),

  // Global hotkey events
  onGlobalShortcutTriggered: (callback) => {
    const handler = (_event, draft) => callback(draft);
    ipcRenderer.on('shortcut-activated', handler);
    return () => ipcRenderer.removeListener('shortcut-activated', handler);
  },
  onGlobalShortcutToggle: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('shortcut-toggle', handler);
    return () => ipcRenderer.removeListener('shortcut-toggle', handler);
  },
  onGlobalShortcutDismiss: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('shortcut-dismiss', handler);
    return () => ipcRenderer.removeListener('shortcut-dismiss', handler);
  },

  onTalkHold: (callback) => {
    const handler = (_event, down) => callback(down === true);
    ipcRenderer.on('talk-hold', handler);
    return () => ipcRenderer.removeListener('talk-hold', handler);
  },

  readSelection: () => ipcRenderer.invoke('selection-read'),
  readForSummary: (ask) => ipcRenderer.invoke('document-summary-read', ask),

  // Native Speech
  startNativeSpeech: (timeoutSec = 5, language = 'en-IN') => ipcRenderer.invoke('start-native-speech', { timeoutSec, language }),
  finishNativeSpeech: () => ipcRenderer.invoke('finish-native-speech'),
  cancelNativeSpeech: () => ipcRenderer.invoke('cancel-native-speech'),
  getWhisperStatus: () => ipcRenderer.invoke('whisper-status'),
  chooseWhisperFile: (kind) => ipcRenderer.invoke('whisper-choose-file', kind),
  transcribeWithWhisper: (wav, language = 'en', useCloud = false) => ipcRenderer.invoke('whisper-transcribe', wav, language, useCloud),
  cancelWhisper: () => ipcRenderer.invoke('whisper-cancel'),
  warmWhisper: () => ipcRenderer.invoke('whisper-warm'),
  warmManagedAi: (options) => ipcRenderer.invoke('managed-ai-warm', options),
  downloadWhisperModel: (options) => {
    const safe = {};
    if (options && options.forceReinstall === true) safe.forceReinstall = true;
    if (options && ['base.en-q5_1', 'base-q5_1', 'small-q5_1'].includes(options.modelId)) safe.modelId = options.modelId;
    return Object.keys(safe).length > 0
      ? ipcRenderer.invoke('whisper-download-model', safe)
      : ipcRenderer.invoke('whisper-download-model');
  },
  selectWhisperModel: (modelId) => ipcRenderer.invoke('whisper-select-model', modelId),
  cancelWhisperModelDownload: () => ipcRenderer.invoke('whisper-cancel-download'),
  installWhisperBinary: (options) => options && options.forceReinstall === true
    ? ipcRenderer.invoke('whisper-install-binary', { forceReinstall: true })
    : ipcRenderer.invoke('whisper-install-binary'),
  cancelWhisperBinaryInstall: () => ipcRenderer.invoke('whisper-cancel-binary-install'),
  verifyWhisperRuntime: () => ipcRenderer.invoke('whisper-verify-runtime'),
  onWhisperBinaryProgress: (callback) => {
    const handler = (_event, progress) => callback(progress);
    ipcRenderer.on('whisper-binary-progress', handler);
    return () => ipcRenderer.removeListener('whisper-binary-progress', handler);
  },
  onWhisperModelProgress: (callback) => {
    const handler = (_event, progress) => callback(progress);
    ipcRenderer.on('whisper-model-progress',handler);
    return () => ipcRenderer.removeListener('whisper-model-progress',handler);
  },

  // Managed offline local AI (app-owned llama.cpp runtime + verified GGUF models)
  getManagedAiStatus: () => ipcRenderer.invoke('managed-ai-get-status'),
  listManagedAiModels: () => ipcRenderer.invoke('managed-ai-list-models'),
  installManagedAiBundle: (options) => ipcRenderer.invoke('managed-ai-install-bundle', options),
  installManagedAiModel: (modelId, options) => ipcRenderer.invoke('managed-ai-install-model', { modelId, ...(options || {}) }),
  pauseManagedAiDownload: () => ipcRenderer.invoke('managed-ai-pause'),
  resumeManagedAiDownload: () => ipcRenderer.invoke('managed-ai-resume'),
  cancelManagedAiDownload: (options) => ipcRenderer.invoke('managed-ai-cancel', options),
  repairManagedAiModel: (modelId) => ipcRenderer.invoke('managed-ai-repair', modelId),
  deleteManagedAiModel: (modelId) => ipcRenderer.invoke('managed-ai-delete', modelId),
  setActiveManagedAiModel: (modelId) => ipcRenderer.invoke('managed-ai-set-active', modelId),
  importManagedAiModel: (filePath) => ipcRenderer.invoke('managed-ai-import-model', filePath),
  startManagedAi: () => ipcRenderer.invoke('managed-ai-start'),
  stopManagedAi: () => ipcRenderer.invoke('managed-ai-stop'),
  verifyManagedAiHealth: () => ipcRenderer.invoke('managed-ai-health'),
  setManagedAiPerformanceMode: (mode) => ipcRenderer.invoke('managed-ai-set-performance-mode', mode),
  consumeInstallerAiSetup: () => ipcRenderer.invoke('managed-ai-consume-installer-setup'),
  chatManagedAi: (options) => ipcRenderer.invoke('managed-ai-chat', options),
  cancelManagedAiChat: () => ipcRenderer.invoke('managed-ai-cancel-chat'),
  planManagedAiStructured: (options) => ipcRenderer.invoke('managed-ai-plan-structured', options),
  onManagedAiProgress: (callback) => {
    const handler = (_event, progress) => callback(progress);
    ipcRenderer.on('managed-ai-progress', handler);
    return () => ipcRenderer.removeListener('managed-ai-progress', handler);
  },
  onManagedAiToken: (callback) => {
    const handler = (_event, chunk) => callback(chunk);
    ipcRenderer.on('managed-ai-token', handler);
    return () => ipcRenderer.removeListener('managed-ai-token', handler);
  },

  // Local inference (loopback-only, validated in Electron main process)
  listLocalAiModels: (options) => ipcRenderer.invoke('local-ai-models', options),
  discoverLocalAi: (options) => ipcRenderer.invoke('local-ai-discover', options),
  chatLocalAi: (options) => ipcRenderer.invoke('local-ai-chat', options),
  planLocalActions: (options) => ipcRenderer.invoke('local-ai-plan', options),
  getCloudAiStatus: () => ipcRenderer.invoke('cloud-ai-status'),
  setCloudAiKey: (provider, apiKey) => ipcRenderer.invoke('cloud-ai-set-key', { provider, apiKey }),
  clearCloudAiKey: (provider) => ipcRenderer.invoke('cloud-ai-clear-key', provider),
  testCloudAi: (options) => ipcRenderer.invoke('cloud-ai-test', options),
  chatCloudAi: (options) => ipcRenderer.invoke('cloud-ai-chat', options),
  planCloudActions: (options) => ipcRenderer.invoke('cloud-ai-plan', options),
  planOfflineSequence: (options) => ipcRenderer.invoke('offline-sequence', options),

  // Local history backup import is validated by the trusted main process.
  validateHistoryImport: (content) => ipcRenderer.invoke('history-validate-import', content),
  loadHistoryStore: () => ipcRenderer.invoke('history-store-load'),
  getDesktopDiagnostics: () => ipcRenderer.invoke('desktop-diagnostics'),
  checkReleaseUpdate: () => ipcRenderer.invoke('check-release-update'),
  openCheckedRelease: () => ipcRenderer.invoke('open-checked-release'),
  downloadReleaseUpdate: () => ipcRenderer.invoke('download-checked-release'),
  launchReleaseInstaller: () => ipcRenderer.invoke('launch-downloaded-release'),
  onReleaseDownloadProgress: (callback) => {
    const handler = (_event, progress) => callback(progress);
    ipcRenderer.on('release-download-progress', handler);
    return () => ipcRenderer.removeListener('release-download-progress', handler);
  },
  getClipboardHistoryStatus: () => ipcRenderer.invoke('clipboard-history-status'),
  setClipboardHistoryEnabled: (enabled) => ipcRenderer.invoke('clipboard-history-set-enabled', enabled),
  listClipboardHistory: () => ipcRenderer.invoke('clipboard-history-list'),
  pinClipboardEntry: (id, pinned) => ipcRenderer.invoke('clipboard-history-pin', { id, pinned }),
  removeClipboardEntry: (id) => ipcRenderer.invoke('clipboard-history-remove', id),
  clearClipboardHistory: (options) => ipcRenderer.invoke('clipboard-history-clear', options),
  pasteClipboardEntry: (id) => ipcRenderer.invoke('clipboard-history-paste', id),
  listMcpServers: () => ipcRenderer.invoke('mcp-servers-list'),
  addMcpServer: (config) => ipcRenderer.invoke('mcp-servers-add', config),
  removeMcpServer: (id) => ipcRenderer.invoke('mcp-servers-remove', id),
  toggleMcpServer: (id, enabled) => ipcRenderer.invoke('mcp-servers-toggle', { id, enabled }),
  discoverMcpTools: (id) => ipcRenderer.invoke('mcp-servers-discover', id),
  listAllMcpTools: () => ipcRenderer.invoke('mcp-tools-list-all'),
  onTriggerSnipRegion: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('trigger-snip-region', handler);
    return () => ipcRenderer.removeListener('trigger-snip-region', handler);
  },
  mutateHistoryStore: (operation) => ipcRenderer.invoke('history-store-mutate', operation),

  // Long-term memory (structured, secret-filtered, locally stored)
  synthesizeSpeech: (text, rate) => ipcRenderer.invoke('speech-synthesize', { text, rate }),
  listMonitors: () => ipcRenderer.invoke('monitors-list'),
  listSchedule: () => ipcRenderer.invoke('schedule-list'),
  addReminder: (reminder) => ipcRenderer.invoke('reminder-add', reminder),
  cancelReminder: (query) => ipcRenderer.invoke('reminder-cancel', query),
  snoozeReminder: (payload) => ipcRenderer.invoke('reminder-snooze', payload),
  saveRoutine: (routine, previousName) => ipcRenderer.invoke('routine-save', { routine, previousName }),
  toggleRoutine: (name, enabled) => ipcRenderer.invoke('routine-toggle', { name, enabled }),
  deleteRoutine: (name) => ipcRenderer.invoke('routine-delete', name),
  onScheduleUpdated: (callback) => {
    const handler = (_event, schedule) => callback(schedule);
    ipcRenderer.on('schedule-updated', handler);
    return () => ipcRenderer.removeListener('schedule-updated', handler);
  },
  onReminderDue: (callback) => {
    const handler = (_event, reminder) => callback(reminder);
    ipcRenderer.on('reminder-due', handler);
    return () => ipcRenderer.removeListener('reminder-due', handler);
  },
  onRoutineDue: (callback) => {
    const handler = (_event, name) => callback(name);
    ipcRenderer.on('routine-due', handler);
    return () => ipcRenderer.removeListener('routine-due', handler);
  },
  captureWorkspace: (name, replace) => ipcRenderer.invoke('workspaces-capture', { name, replace }),
  listWorkspaces: () => ipcRenderer.invoke('workspaces-list'),
  saveWorkspace: (workspace, previousName) => ipcRenderer.invoke('workspaces-save', { workspace, previousName }),
  deleteWorkspace: (name) => ipcRenderer.invoke('workspaces-delete', name),
  listInstalledAppNames: () => ipcRenderer.invoke('installed-app-names'),
  listMemories: () => ipcRenderer.invoke('memory-list'),
  addMemory: (input) => ipcRenderer.invoke('memory-add', input),
  updateMemory: (id, patch) => ipcRenderer.invoke('memory-update', { id, patch }),
  deleteMemory: (id) => ipcRenderer.invoke('memory-delete', id),
  clearMemories: () => ipcRenderer.invoke('memory-clear'),
  touchMemories: (ids) => ipcRenderer.invoke('memory-touch', ids),
  onMemoryUpdated: (callback) => {
    const handler = (_event, items) => callback(items);
    ipcRenderer.on('memory-updated', handler);
    return () => ipcRenderer.removeListener('memory-updated', handler);
  },

  // Model Downloader
  getModelsStatus: () => ipcRenderer.invoke('get-models-status'),
  downloadModel: (modelId) => ipcRenderer.invoke('download-model', { modelId }),
  cancelModelDownload: () => ipcRenderer.invoke('cancel-model-download'),
  onModelDownloadProgress: (callback) => {
    const handler = (_, progress) => callback(progress);
    ipcRenderer.on('download-model-progress', handler);
    return () => ipcRenderer.removeListener('download-model-progress', handler);
  },

  // Privacy-first on-demand screen context & UI Automation
  getScreenAwarenessStatus: () => ipcRenderer.invoke('screen-context-get-status'),
  setScreenAwarenessConfig: (config) => ipcRenderer.invoke('screen-context-set-config', config),
  listVisibleWindows: () => ipcRenderer.invoke('screen-context-list-windows'),
  captureScreenContext: (options) => ipcRenderer.invoke('screen-context-capture', options),
  cancelScreenCapture: () => ipcRenderer.invoke('screen-context-cancel'),
  clearScreenContext: () => ipcRenderer.invoke('screen-context-clear'),
  getCurrentScreenContext: (options) => ipcRenderer.invoke('screen-context-get-current', options),
  pickScreenRegion: () => ipcRenderer.invoke('screen-context-pick-region'),

  // State sync between overlay and dashboard
  onStateUpdate: (callback) => {
    const handler = (_, state) => callback(state);
    ipcRenderer.on('sync-state', handler);
    return () => ipcRenderer.removeListener('sync-state', handler);
  },
  sendStateUpdate: (state) => ipcRenderer.send('sync-state-broadcast', state),
  getBrowserBridge: () => ipcRenderer.invoke('browser-bridge-status'),
  setBrowserBridge: (enabled) => ipcRenderer.invoke('browser-bridge-set', enabled),
  openBrowserExtensionFolder: () => ipcRenderer.invoke('browser-bridge-open-folder')
};

contextBridge.exposeInMainWorld('companioDesktop', desktopAPI);
contextBridge.exposeInMainWorld('auraDesktop', desktopAPI);
