import { AppSettings, ChatMessage, MemoryCategory, MemoryItem } from '../types';
import { desktopBridge, isNativeDesktop } from './desktopBridge';

export interface ThreadMeta {
  title?: string;
  pinned?: boolean;
  updatedAt?: number;
}

export interface AutomationLogRecord {
  id: string;
  timestamp: number;
  tool: string;
  params: string;
  result: string;
  verified: boolean;
  durationMs: number;
}

class DbService {
  private initialized: boolean = false;
  private initializationPromise: Promise<void> | null = null;
  private pendingNativeWrite: Promise<void> = Promise.resolve();
  private nativeHistoryError: string | null = null;
  private memoryCache: MemoryItem[] = [];
  private memoryCacheLoaded: boolean = false;
  private memoryListenerBound: boolean = false;

  getHistoryPersistenceError(): string | null {
    return this.nativeHistoryError;
  }

  private reportNativeWriteError(message: string): void {
    this.nativeHistoryError = message;
    console.warn('[Companio] Native history storage:', message);
  }

  private enqueueNativeChange(operation: {
    kind: 'add-message' | 'add-log' | 'add-note' | 'clear-messages' | 'clear-logs' | 'clear-notes';
    record?: unknown;
  }): void {
    if (!isNativeDesktop()) return;
    this.pendingNativeWrite = this.pendingNativeWrite.then(async () => {
      const result = await desktopBridge.mutateHistoryStore(operation);
      if (!result.success) {
        // Once a write fails, keep the warning until the *entire* current
        // history is successfully resynchronized. Later successful appends
        // cannot repair an earlier missing record.
        this.reportNativeWriteError(result.error || 'Cannot save history to disk.');
      }
    }).catch((error) => {
      this.reportNativeWriteError(error instanceof Error ? error.message : 'Native history save failed.');
    });
  }

  async flushNativeWrites(): Promise<void> {
    await this.pendingNativeWrite;
  }

  async retryNativeHistorySave(): Promise<{ success: boolean; error?: string }> {
    if (!isNativeDesktop()) {
      return { success: false, error: 'On-disk history is available only in the desktop app.' };
    }
    await this.pendingNativeWrite;
    try {
      const snapshot = {
        conversations: this.getMessages().slice(-100),
        automationLogs: this.getLogs().slice(0, 150),
        notes: this.getNotes().slice(-200)
      };
      const result = await desktopBridge.mutateHistoryStore({ kind: 'replace', backup: snapshot });
      if (!result.success) {
        this.reportNativeWriteError(result.error || 'Could not resynchronize disk history.');
      } else {
        this.nativeHistoryError = null;
      }
      return { success: result.success, error: result.error };
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Could not resynchronize disk history.';
      this.reportNativeWriteError(detail);
      return { success: false, error: detail };
    }
  }

  private async hydrateNativeHistory(): Promise<void> {
    if (!isNativeDesktop()) return;
    try {
      let result = await desktopBridge.loadHistoryStore();
      if (!result.success) {
        this.reportNativeWriteError(result.error || 'Cannot load saved native history.');
        return;
      }
      if (!result.exists) {
        // Migrate pre-rc.7 browser history only if the on-disk file is absent.
        // The native seed operation prevents concurrent windows overwriting
        // each other's first successful migration.
        const seed = await desktopBridge.mutateHistoryStore({
          kind: 'seed',
          backup: {
            conversations: this.getMessages().slice(-100),
            automationLogs: this.getLogs().slice(0, 150),
            notes: this.getNotes().slice(-200)
          }
        });
        if (!seed.success) {
          this.reportNativeWriteError(seed.error || 'Existing history could not be migrated to disk.');
          return;
        }
        result = await desktopBridge.loadHistoryStore();
      }
      if (!result.success || !result.backup) {
        this.reportNativeWriteError(result.error || 'Cannot read native history snapshot.');
        return;
      }
      // Only trusted, schema-validated data from the main process reaches
      // localStorage. It remains the synchronous cache for existing views.
      const keys = ['companio_chat_history', 'companio_automation_logs', 'companio_notes'];
      const values = [
        JSON.stringify(result.backup.conversations),
        JSON.stringify(result.backup.automationLogs),
        JSON.stringify(result.backup.notes)
      ];
      keys.forEach((key, index) => localStorage.setItem(key, values[index]));
      this.nativeHistoryError = null;
    } catch (error) {
      this.reportNativeWriteError(error instanceof Error ? error.message : 'Native history hydration failed.');
    }
  }


  async init(): Promise<void> {
    if (this.initialized) return;
    if (!this.initializationPromise) {
      this.initializationPromise = this.initializeOnce();
    }
    return this.initializationPromise;
  }

  private async initializeOnce(): Promise<void> {
    await this.hydrateNativeHistory();
    await this.getMemories().catch(() => []);
    if (!this.memoryListenerBound && typeof desktopBridge.onMemoryUpdated === 'function') {
      this.memoryListenerBound = true;
      desktopBridge.onMemoryUpdated((items) => {
        if (Array.isArray(items)) this.syncMemoryCache(items);
      });
    }
    this.initialized = true;
  }

  // Settings persistence
  loadSettings(): Partial<AppSettings> {
    try {
      const data = localStorage.getItem('companio_settings') || localStorage.getItem('aura_settings');
      if (data) {
        const parsed: unknown = JSON.parse(data);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Partial<AppSettings>;
        }
      }
    } catch (e) {}
    return {};
  }

  saveSettings(settings: AppSettings) {
    try {
      localStorage.setItem('companio_settings', JSON.stringify(settings));
    } catch (e) {}
  }

  // Conversation logs
  addMessage(msg: ChatMessage) {
    try {
      // Persist a bounded read-only receipt, not the runnable plan or its args.
      const {taskPlan, ...record} = msg;
      if (taskPlan && ['completed','failed','cancelled'].includes(taskPlan.status) && taskPlan.steps.length) {
        record.taskReceipt = {
          status: taskPlan.status as 'completed'|'failed'|'cancelled',
          steps: taskPlan.steps.slice(0,32).map(step => ({
            description: step.description.slice(0,300),
            outcome: step.status==='success' ? (step.result?.handoffOnly?'sent':'verified') : step.status==='failed' ? (step.result?.success?'unverified':'failed') : 'stopped'
          }))
        };
      }
      const threadId = record.threadId || this.currentThreadId();
      msg = threadId ? { ...record, threadId } : record;
      const history = this.getMessages();
      history.push(msg);
      // Keep last 100 messages
      if (history.length > 100) history.shift();
      localStorage.setItem('companio_chat_history', JSON.stringify(history));
      this.enqueueNativeChange({ kind: 'add-message', record: msg });
      this.announceHistory();
    } catch (e) {}
  }

  currentThreadId(): string {
    try { return localStorage.getItem('companio_thread') || ''; } catch { return ''; }
  }

  selectThread(id: string) {
    try { localStorage.setItem('companio_thread', id); } catch {}
    this.announceHistory();
  }

  getThreadMeta(): Record<string, ThreadMeta> {
    try {
      const raw = localStorage.getItem('companio_thread_meta');
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const result: Record<string, ThreadMeta> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
        const entry = value as Record<string, unknown>;
        const meta: ThreadMeta = {};
        if (typeof entry.title === 'string' && entry.title.trim()) meta.title = entry.title.trim();
        if (typeof entry.pinned === 'boolean') meta.pinned = entry.pinned;
        if (typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt)) meta.updatedAt = entry.updatedAt;
        result[key] = meta;
      }
      return result;
    } catch {
      return {};
    }
  }

  private saveThreadMeta(meta: Record<string, ThreadMeta>): void {
    try {
      localStorage.setItem('companio_thread_meta', JSON.stringify(meta));
    } catch {}
  }

  renameThread(threadId: string, title: string): void {
    const trimmed = typeof title === 'string' ? title.trim().slice(0, 80) : '';
    const meta = this.getThreadMeta();
    const existing = meta[threadId] || {};
    if (trimmed) {
      meta[threadId] = { ...existing, title: trimmed, updatedAt: Date.now() };
    } else if (existing.pinned) {
      meta[threadId] = { pinned: true, updatedAt: Date.now() };
    } else {
      delete meta[threadId];
    }
    this.saveThreadMeta(meta);
    this.announceHistory();
  }

  togglePinThread(threadId: string): boolean {
    const meta = this.getThreadMeta();
    const existing = meta[threadId] || {};
    const nextPinned = !existing.pinned;
    if (nextPinned) {
      meta[threadId] = { ...existing, pinned: true, updatedAt: Date.now() };
    } else if (existing.title) {
      meta[threadId] = { title: existing.title, pinned: false, updatedAt: Date.now() };
    } else {
      delete meta[threadId];
    }
    this.saveThreadMeta(meta);
    this.announceHistory();
    return nextPinned;
  }

  deleteThread(threadId: string): void {
    const remaining = this.getMessages().filter(m => (m.threadId || '') !== threadId);
    try {
      localStorage.setItem('companio_chat_history', JSON.stringify(remaining));
    } catch {}
    const meta = this.getThreadMeta();
    if (threadId in meta) {
      delete meta[threadId];
      this.saveThreadMeta(meta);
    }
    if (isNativeDesktop()) {
      const snapshot = {
        conversations: remaining.slice(-100),
        automationLogs: this.getLogs().slice(0, 150),
        notes: this.getNotes().slice(-200)
      };
      this.pendingNativeWrite = this.pendingNativeWrite.then(async () => {
        const result = await desktopBridge.mutateHistoryStore({ kind: 'replace', backup: snapshot });
        if (!result.success) {
          this.reportNativeWriteError(result.error || 'Could not update history after deleting chat.');
        }
      }).catch((error) => {
        this.reportNativeWriteError(error instanceof Error ? error.message : 'Native history delete failed.');
      });
    }
    if (this.currentThreadId() === threadId) {
      const nextThread = remaining.length > 0 ? (remaining[remaining.length - 1].threadId || '') : '';
      try { localStorage.setItem('companio_thread', nextThread); } catch {}
    }
    this.announceHistory();
  }

  private announceHistory() {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') window.dispatchEvent(new Event('companio-history'));
  }

  getMessages(): ChatMessage[] {
    try {
      const data = localStorage.getItem('companio_chat_history') || localStorage.getItem('aura_chat_history');
      if (data) {
        const parsed: unknown = JSON.parse(data);
        if (Array.isArray(parsed)) {
          return parsed.filter((message): message is ChatMessage =>
            !!message && typeof message === 'object'
            && typeof message.id === 'string'
            && typeof message.sender === 'string'
            && typeof message.content === 'string'
            && Number.isFinite(message.timestamp)
          );
        }
      }
    } catch (e) {}
    return [];
  }

  clearMessages() {
    try {
      localStorage.removeItem('companio_chat_history');
      localStorage.removeItem('aura_chat_history');
      this.enqueueNativeChange({ kind: 'clear-messages' });
      this.selectThread('');
    } catch (e) {}
  }

  // Automation Execution logs
  addLog(tool: string, params: any, result: any, verified: boolean, durationMs: number) {
    try {
      const record: AutomationLogRecord = {
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
        timestamp: Date.now(),
        tool,
        params: JSON.stringify(params),
        result: JSON.stringify(result),
        verified,
        durationMs
      };

      const logs = this.getLogs();
      logs.unshift(record);
      if (logs.length > 150) logs.pop();
      localStorage.setItem('companio_automation_logs', JSON.stringify(logs));
      this.enqueueNativeChange({ kind: 'add-log', record });
    } catch (e) {}
  }

  getLogs(): AutomationLogRecord[] {
    try {
      const data = localStorage.getItem('companio_automation_logs') || localStorage.getItem('aura_automation_logs');
      if (data) {
        const parsed: unknown = JSON.parse(data);
        if (Array.isArray(parsed)) {
          return parsed.filter((log): log is AutomationLogRecord =>
            !!log && typeof log === 'object'
            && typeof log.id === 'string'
            && typeof log.tool === 'string'
            && typeof log.params === 'string'
            && typeof log.result === 'string'
            && typeof log.verified === 'boolean'
            && Number.isFinite(log.timestamp)
            && Number.isFinite(log.durationMs)
          );
        }
      }
    } catch (e) {}
    return [];
  }

  clearLogs() {
    try {
      localStorage.removeItem('companio_automation_logs');
      localStorage.removeItem('aura_automation_logs');
      this.enqueueNativeChange({ kind: 'clear-logs' });
    } catch (e) {}
  }

  // Apply an Electron-validated history backup as a complete replacement.
  // Keep existing values and roll back every write if the storage quota or
  // browser permissions prevent any section from being saved.
  async restoreHistory(backup: {
    conversations: ChatMessage[];
    automationLogs: AutomationLogRecord[];
    notes: string[];
  }): Promise<{ success: boolean; error?: string }> {
    if (!backup || !Array.isArray(backup.conversations) ||
        !Array.isArray(backup.automationLogs) || !Array.isArray(backup.notes) ||
        backup.conversations.length > 100 || backup.automationLogs.length > 150 || backup.notes.length > 200) {
      return { success: false, error: 'History backup was not validated.' };
    }
    const keys = ['companio_chat_history', 'companio_automation_logs', 'companio_notes'];
    const payloads = [
      JSON.stringify(backup.conversations),
      JSON.stringify(backup.automationLogs),
      JSON.stringify(backup.notes)
    ];
    const previous: (string | null)[] = [];
    try {
      for (const key of keys) previous.push(localStorage.getItem(key));
    } catch {
      return { success: false, error: 'Cannot read local storage to prepare a safe restore.' };
    }
    try {
      keys.forEach((key, index) => localStorage.setItem(key, payloads[index]));
    } catch {
      let rollbackFailed = false;
      keys.forEach((key, index) => {
        try {
          if (previous[index] === null) localStorage.removeItem(key);
          else localStorage.setItem(key, previous[index] as string);
        } catch {
          rollbackFailed = true;
        }
      });
      return {
        success: false,
        error: rollbackFailed
          ? 'Restore failed and existing history could not be fully recovered. Check local storage before retrying.'
          : 'Restore failed. Previous history has been preserved.'
      };
    }
    if (isNativeDesktop()) {
      // Serialize behind earlier message/log writes so restore never races
      // a still-pending append from this window.
      await this.pendingNativeWrite;
      try {
        const result = await desktopBridge.mutateHistoryStore({ kind: 'replace', backup });
        if (!result.success) throw new Error(result.error || 'Native history file could not be saved.');
        this.nativeHistoryError = null;
      } catch (error) {
        let rollbackFailed = false;
        keys.forEach((key, index) => {
          try {
            if (previous[index] === null) localStorage.removeItem(key);
            else localStorage.setItem(key, previous[index] as string);
          } catch {
            rollbackFailed = true;
          }
        });
        const detail = error instanceof Error ? error.message : 'Native history save failed.';
        this.reportNativeWriteError(detail);
        return {
          success: false,
          error: rollbackFailed
            ? 'Restore failed and local history rollback also failed: ' + detail
            : 'Restore cancelled: the disk copy could not be saved. Existing history was preserved. ' + detail
        };
      }
    }

    return { success: true };
  }

  // Quick Notes persistence
  getNotes(): string[] {
    try {
      const data = localStorage.getItem('companio_notes');
      if (!data) return [];
      const parsed: unknown = JSON.parse(data);
      return Array.isArray(parsed) ? parsed.filter((note): note is string => typeof note === 'string') : [];
    } catch (e) {
      return [];
    }
  }

  async addNote(text: string): Promise<{ success: boolean; count: number; error?: string }> {
    if (typeof text !== 'string' || !text.trim() || text.length > 4000) {
      return { success: false, count: this.getNotes().length, error: 'A note must contain 1–4000 characters.' };
    }
    const notes = [...this.getNotes(), text].slice(-200);
    // Reuse the transactional backup path, rather than claiming success from
    // a failed/quota-exceeded localStorage write or an unverified disk append.
    const outcome = await this.restoreHistory({
      conversations: this.getMessages().slice(-100),
      automationLogs: this.getLogs().slice(0,150),
      notes
    });
    return { success: outcome.success, count: outcome.success ? notes.length : this.getNotes().length, error: outcome.error };
  }

  async clearNotes(): Promise<{ success: boolean; error?: string }> {
    return this.restoreHistory({
      conversations: this.getMessages().slice(-100),
      automationLogs: this.getLogs().slice(0,150),
      notes: []
    });
  }

  private syncMemoryCache(items: MemoryItem[]): void {
    this.memoryCache = Array.isArray(items) ? items : [];
    this.memoryCacheLoaded = true;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('companio_memory_v1', JSON.stringify(this.memoryCache));
      }
    } catch {}
  }

  getCachedMemories(): MemoryItem[] {
    if (this.memoryCacheLoaded || this.memoryCache.length > 0) return this.memoryCache;
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('companio_memory_v1') : null;
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        this.memoryCache = parsed;
        this.memoryCacheLoaded = true;
      }
    } catch {}
    return this.memoryCache;
  }

  async getMemories(): Promise<MemoryItem[]> {
    const res = await desktopBridge.listMemories();
    if (res.success && Array.isArray(res.items)) {
      this.syncMemoryCache(res.items);
    }
    return this.memoryCache;
  }

  async addMemory(input: { content: string; category?: MemoryCategory; pinned?: boolean; expiresAt?: number | null; replacesId?: string }): Promise<{ success: boolean; item?: MemoryItem; error?: string }> {
    const res = await desktopBridge.addMemory(input);
    if (res.success && Array.isArray(res.items)) {
      this.syncMemoryCache(res.items);
    }
    return { success: res.success, item: res.item, error: res.error };
  }

  async updateMemory(id: string, patch: { content?: string; category?: MemoryCategory; pinned?: boolean; enabled?: boolean; expiresAt?: number | null }): Promise<{ success: boolean; item?: MemoryItem; error?: string }> {
    const res = await desktopBridge.updateMemory(id, patch);
    if (res.success && Array.isArray(res.items)) {
      this.syncMemoryCache(res.items);
    }
    return { success: res.success, item: res.item, error: res.error };
  }

  async deleteMemory(id: string): Promise<{ success: boolean; removed?: boolean; error?: string }> {
    const res = await desktopBridge.deleteMemory(id);
    if (res.success && Array.isArray(res.items)) {
      this.syncMemoryCache(res.items);
    }
    return { success: res.success, removed: res.removed, error: res.error };
  }

  async clearMemories(): Promise<{ success: boolean; error?: string }> {
    const res = await desktopBridge.clearMemories();
    if (res.success) {
      this.syncMemoryCache([]);
    }
    return { success: res.success, error: res.error };
  }
}

export const dbService = new DbService();
