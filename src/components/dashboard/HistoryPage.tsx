import React, { useState, useEffect, useRef } from 'react';
import { dbService, AutomationLogRecord } from '../../services/dbService';
import { desktopBridge, isNativeDesktop } from '../../services/desktopBridge';
import { AppSettings, ChatMessage, MemoryCategory, MemoryItem } from '../../types';
import { Search, Trash2, Download, Upload, CheckCircle2, AlertCircle, Clock, Pin, Brain, Plus, Pause, Play } from 'lucide-react';
import { PageHeader, SectionCard, ActionButton } from '../ui/DesktopPrimitives';

interface HistoryPageProps {
  settings?: AppSettings;
  onUpdateSettings?: (newSettings: Partial<AppSettings>) => void;
  isActive?: boolean;
}

export const HistoryPage: React.FC<HistoryPageProps> = ({ settings, onUpdateSettings, isActive = true }) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [logs, setLogs] = useState<AutomationLogRecord[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [viewMode, setViewMode] = useState<'conversations' | 'automations' | 'memory'>('conversations');
  const [filterQuery, setFilterQuery] = useState<string>('');
  const [exportStatus, setExportStatus] = useState<string>('');
  const [importing, setImporting] = useState(false);
  const [memoryDraft, setMemoryDraft] = useState('');
  const [memoryCategory, setMemoryCategory] = useState<MemoryCategory>('fact');
  const [memoryExpiryDays, setMemoryExpiryDays] = useState<'never' | '7' | '30'>('never');
  const [memoryPinned, setMemoryPinned] = useState(false);
  const [memoryStatus, setMemoryStatus] = useState('');
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editMemoryDraft, setEditMemoryDraft] = useState('');
  const [editMemoryCategory, setEditMemoryCategory] = useState<MemoryCategory>('fact');
  const nativeStorageWarning = dbService.getHistoryPersistenceError();
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isActive) {
      loadData();
    }
  }, [isActive]);

  useEffect(() => {
    const unbindMemory = desktopBridge.onMemoryUpdated((items) => {
      if (Array.isArray(items)) setMemories(items);
    });
    return () => {
      unbindMemory();
    };
  }, []);

  const loadData = () => {
    setMessages(dbService.getMessages());
    setLogs(dbService.getLogs());
    void dbService.getMemories().then(setMemories).catch(() => {});
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    setMemoryStatus('');
    const expiresAt = memoryExpiryDays === 'never'
      ? null
      : Date.now() + Number(memoryExpiryDays) * 86_400_000;
    const res = await dbService.addMemory({
      content: memoryDraft,
      category: memoryCategory,
      pinned: memoryPinned,
      expiresAt
    });
    if (!res.success) {
      setMemoryStatus(res.error || 'Could not save memory.');
      return;
    }
    setMemoryDraft('');
    setMemoryPinned(false);
    setMemories(await dbService.getMemories());
    setMemoryStatus('Memory saved locally.');
  };

  const handleToggleMemoryFlag = async (item: MemoryItem, patch: { enabled?: boolean; pinned?: boolean }) => {
    setMemoryStatus('');
    const res = await dbService.updateMemory(item.id, patch);
    if (!res.success) {
      setMemoryStatus(res.error || 'Could not update memory.');
      return;
    }
    setMemories(await dbService.getMemories());
  };

  const handleDeleteMemory = async (id: string) => {
    setMemoryStatus('');
    if (editingMemoryId === id) {
      setEditingMemoryId(null);
      setEditMemoryDraft('');
    }
    const res = await dbService.deleteMemory(id);
    if (!res.success) {
      setMemoryStatus(res.error || 'Could not delete memory.');
      return;
    }
    setMemories(await dbService.getMemories());
    setMemoryStatus('Memory permanently removed.');
  };

  const handleSaveMemoryEdit = async (id: string) => {
    setMemoryStatus('');
    const res = await dbService.updateMemory(id, {
      content: editMemoryDraft,
      category: editMemoryCategory
    });
    if (!res.success) {
      setMemoryStatus(res.error || 'Could not update memory.');
      return;
    }
    setEditingMemoryId(null);
    setEditMemoryDraft('');
    setMemories(await dbService.getMemories());
    setMemoryStatus('Memory updated.');
  };

  const handleClearMemories = async () => {
    if (!confirm('Permanently delete all saved long-term memories?')) return;
    const res = await dbService.clearMemories();
    if (!res.success) {
      setMemoryStatus(res.error || 'Could not clear memories.');
      return;
    }
    setMemories([]);
    setMemoryStatus('All saved memories cleared.');
  };

  const handleClearAll = async () => {
    if (!confirm('Permanently clear conversation history and automation logs? Quick notes are kept. Export history first if needed.')) return;
    const result = await dbService.restoreHistory({
      conversations: [],
      automationLogs: [],
      notes: dbService.getNotes()
    });
    if (!result.success) {
      setExportStatus(result.error || 'History was not cleared because storage could not be updated.');
      return;
    }
    loadData();
    setExportStatus('Conversation history and automation logs cleared. Quick notes were preserved.');
  };

  const handleExport = () => {
    try {
      // Keep API keys and other application preferences out of history exports.
      const backup = {
        format: 'companio-local-history',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        conversations: dbService.getMessages(),
        automationLogs: dbService.getLogs(),
        notes: dbService.getNotes()
      };
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'companio-history-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportStatus('History export requested. Check your Downloads folder and store the file securely.');
    } catch {
      setExportStatus('Could not create a history export on this device.');
    }
  };

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setImporting(true);
    setExportStatus('');
    try {
      if (file.size > 8 * 1024 * 1024) {
        setExportStatus('Import refused: history backup must be smaller than 8 MiB.');
        return;
      }
      const validated = await desktopBridge.validateHistoryImport(await file.text());
      if (!validated.success || !validated.backup || !validated.counts) {
        setExportStatus(validated.error || 'The selected file is not a valid Companio history backup.');
        return;
      }
      const counts = validated.counts;
      const accepted = window.confirm(
        'Restore this Companio history backup?\n\n' +
        'Conversations: ' + counts.conversations +
        '\nAutomation logs: ' + counts.automationLogs +
        '\nNotes: ' + counts.notes +
        '\n\nThis REPLACES your current conversations, logs and notes. ' +
        'Settings and AI keys will not be changed. Export your current history first if needed.'
      );
      if (!accepted) {
        setExportStatus('Restore cancelled. Existing history was not changed.');
        return;
      }
      // Contents are sanitized in the trusted Electron main process.
      const outcome = await dbService.restoreHistory(validated.backup as {
        conversations: ChatMessage[];
        automationLogs: AutomationLogRecord[];
        notes: string[];
      });
      if (!outcome.success) {
        setExportStatus(outcome.error || 'History could not be restored.');
        return;
      }
      loadData();
      setExportStatus(
        'History restored: ' + counts.conversations + ' conversations, ' +
        counts.automationLogs + ' automation logs, ' + counts.notes +
        ' notes. Settings were not changed.'
      );
    } catch (error) {
      setExportStatus('Could not restore history: ' +
        (error instanceof Error ? error.message : 'Unknown error'));
    } finally {
      setImporting(false);
    }
  };

  const taskMessages = messages.filter(message => message.taskReceipt && Array.isArray(message.taskReceipt.steps) && message.taskReceipt.steps.length > 0);
  const completedTasks = taskMessages.filter(message => message.taskReceipt?.status === 'completed').length;
  const failedTasks = taskMessages.filter(message => message.taskReceipt?.status === 'failed').length;
  const stoppedTasks = taskMessages.filter(message => message.taskReceipt?.status === 'cancelled').length;
  const filteredLogs = logs.filter(
    (l) =>
      l.tool.toLowerCase().includes(filterQuery.toLowerCase()) ||
      l.params.toLowerCase().includes(filterQuery.toLowerCase()) ||
      l.result.toLowerCase().includes(filterQuery.toLowerCase())
  );

  const filteredMessages = messages.filter((m) =>
    m.content.toLowerCase().includes(filterQuery.toLowerCase())
  );

  return (
    <div className="space-y-5 max-w-5xl">
      <PageHeader
        title="History & Logs"
        description="Search conversations, automation receipts, and saved long-term memory stored locally."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              aria-label="Select Companio history backup"
              onChange={handleImportFile}
            />
            <ActionButton
              variant="secondary"
              size="sm"
              disabled={importing || !isNativeDesktop()}
              title={isNativeDesktop() ? 'Restore a Companio JSON history backup' : 'History restore requires the installed desktop app'}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{importing ? 'Validating...' : 'Restore'}</span>
            </ActionButton>
            <ActionButton variant="secondary" size="sm" onClick={handleExport}>
              <Download className="w-3.5 h-3.5" />
              <span>Export</span>
            </ActionButton>
            <ActionButton variant="danger" size="sm" onClick={handleClearAll}>
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </ActionButton>
          </div>
        }
      />

      {exportStatus && <p role="status" className="text-xs text-[var(--studio-muted)]">{exportStatus}</p>}
      {nativeStorageWarning && (
        <p role="alert" className="text-xs text-[var(--studio-warning)]">
          Windows history disk storage needs attention: {nativeStorageWarning}
          {' '}Export your current history before restarting Companio.
          <button
            type="button"
            className="ml-2 underline underline-offset-2 font-semibold"
            onClick={async () => {
              const result = await dbService.retryNativeHistorySave();
              setExportStatus(result.success
                ? 'The full history cache was resynchronized to the Windows app-data file.'
                : 'Disk resync failed: ' + (result.error || 'Unable to save history.'));
            }}
          >
            Retry disk sync
          </button>
        </p>
      )}

      {/* Compact inline summary strip (replaces 4 heavy stat cards) */}
      <div
        aria-label="Retained task history summary"
        className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] px-4 py-2.5 text-xs"
      >
        {[
          { label: 'Recorded', value: taskMessages.length },
          { label: 'Verified / sent', value: completedTasks },
          { label: 'Attention', value: failedTasks },
          { label: 'Stopped', value: stoppedTasks }
        ].map((item) => (
          <div key={item.label} className="flex items-baseline gap-1.5">
            <strong className="text-sm font-semibold text-[var(--studio-ink)]">{item.value}</strong>
            <span className="text-[var(--studio-muted)]">{item.label}</span>
          </div>
        ))}
      </div>

      {/* Controls Bar */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="flex p-1 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)]">
          <button
            type="button"
            onClick={() => setViewMode('automations')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              viewMode === 'automations'
                ? 'bg-[var(--studio-surface)] text-[var(--studio-ink)] shadow-sm'
                : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
            }`}
          >
            Automation Logs ({logs.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('conversations')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              viewMode === 'conversations'
                ? 'bg-[var(--studio-surface)] text-[var(--studio-ink)] shadow-sm'
                : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
            }`}
          >
            Chat History ({messages.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('memory')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              viewMode === 'memory'
                ? 'bg-[var(--studio-surface)] text-[var(--studio-ink)] shadow-sm'
                : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
            }`}
          >
            Saved Memory ({memories.length})
          </button>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--studio-muted-2)]" />
          <input
            type="text"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter records..." aria-label="Search history"
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[var(--studio-surface)] border border-[var(--studio-border)] text-xs text-[var(--studio-ink)] placeholder-[var(--studio-muted-2)] focus:outline-none focus:border-[var(--studio-accent)]"
          />
        </div>
      </div>

      {/* Content View */}
      {viewMode === 'memory' ? (
        <div className="space-y-4">
          <SectionCard
            title="Long-Term Memory"
            description="Saved facts give background context to AI chat only — never trigger actions."
            icon={<Brain className="w-4 h-4" />}
            action={settings && onUpdateSettings ? (
              <label className="flex items-center gap-2 text-xs font-medium text-[var(--studio-ink)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.ai.useLongTermMemory !== false}
                  onChange={(e) => onUpdateSettings({ ai: { ...settings.ai, useLongTermMemory: e.target.checked } })}
                  className="h-4 w-4 accent-[var(--studio-accent)]"
                />
                <span>Use in AI chat</span>
              </label>
            ) : undefined}
            bodyClassName="space-y-3"
          >
            <form onSubmit={(e) => void handleAddMemory(e)} className="grid grid-cols-1 md:grid-cols-12 gap-2">
              <input
                type="text"
                maxLength={300}
                value={memoryDraft}
                onChange={(e) => setMemoryDraft(e.target.value)}
                placeholder="Add a preference, project context, or fact..."
                aria-label="New memory content"
                className="md:col-span-6 px-3 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-xs text-[var(--studio-ink)] placeholder-[var(--studio-muted-2)] focus:outline-none focus:border-[var(--studio-accent)]"
              />
              <select
                value={memoryCategory}
                onChange={(e) => setMemoryCategory(e.target.value as MemoryCategory)}
                aria-label="Memory category"
                className="md:col-span-2 px-2.5 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-xs text-[var(--studio-ink)]"
              >
                <option value="fact">Fact</option>
                <option value="preference">Preference</option>
                <option value="project">Project</option>
                <option value="workflow">Workflow</option>
              </select>
              <select
                value={memoryExpiryDays}
                onChange={(e) => setMemoryExpiryDays(e.target.value as 'never' | '7' | '30')}
                aria-label="Memory expiration"
                className="md:col-span-2 px-2.5 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-xs text-[var(--studio-ink)]"
              >
                <option value="never">No expiry</option>
                <option value="7">7 days</option>
                <option value="30">30 days</option>
              </select>
              <div className="md:col-span-2 flex items-center justify-between gap-2">
                <label className="flex items-center gap-1 text-[11px] font-medium text-[var(--studio-muted)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={memoryPinned}
                    onChange={(e) => setMemoryPinned(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[var(--studio-accent)]"
                  />
                  <span>Pin</span>
                </label>
                <ActionButton variant="primary" size="sm" type="submit" disabled={!memoryDraft.trim()}>
                  <Plus className="w-3.5 h-3.5" />
                  <span>Save</span>
                </ActionButton>
              </div>
            </form>

            {memoryStatus && (
              <p role="status" className="text-xs text-[var(--studio-muted)]">{memoryStatus}</p>
            )}
          </SectionCard>

          {memories.filter(m => m.content.toLowerCase().includes(filterQuery.toLowerCase())).length === 0 ? (
            <div className="rounded-xl p-8 text-center text-[var(--studio-muted)] text-xs border border-[var(--studio-border)] bg-[var(--studio-surface)]">
              No saved memories yet. Add one above or say "save to memory: ...".
            </div>
          ) : (
            <div className="space-y-2">
              {memories.length > 0 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleClearMemories()}
                    className="text-xs font-medium text-[var(--studio-vermilion)] hover:underline"
                  >
                    Clear all memories
                  </button>
                </div>
              )}
              <div className="divide-y divide-[var(--studio-border)] rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] overflow-hidden">
                {memories
                  .filter(m => m.content.toLowerCase().includes(filterQuery.toLowerCase()))
                  .map((item) => (
                    <div
                      key={item.id}
                      className={`px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        item.enabled ? '' : 'opacity-65'
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--studio-muted)]">
                          <span className="font-semibold uppercase tracking-wide text-[var(--studio-accent)]">{item.category}</span>
                          {item.pinned && <span>· Pinned</span>}
                          <span>· {item.enabled ? 'Active' : 'Paused'}</span>
                          {item.expiresAt && <span>· Expires {new Date(item.expiresAt).toLocaleDateString()}</span>}
                        </div>
                        {editingMemoryId === item.id ? (
                          <div className="flex flex-col sm:flex-row gap-2 pt-1">
                            <input
                              type="text"
                              maxLength={300}
                              value={editMemoryDraft}
                              onChange={(e) => setEditMemoryDraft(e.target.value)}
                              aria-label="Edit saved memory"
                              className="flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-xs text-[var(--studio-ink)]"
                            />
                            <select
                              value={editMemoryCategory}
                              onChange={(e) => setEditMemoryCategory(e.target.value as MemoryCategory)}
                              aria-label="Edit memory category"
                              className="px-2 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-xs text-[var(--studio-ink)]"
                            >
                              <option value="fact">Fact</option>
                              <option value="preference">Preference</option>
                              <option value="project">Project</option>
                              <option value="workflow">Workflow</option>
                            </select>
                          </div>
                        ) : (
                          <p className="text-sm text-[var(--studio-ink)] break-words">{item.content}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {editingMemoryId === item.id ? (
                          <>
                            <ActionButton variant="primary" size="sm" disabled={!editMemoryDraft.trim()} onClick={() => void handleSaveMemoryEdit(item.id)}>
                              Save
                            </ActionButton>
                            <ActionButton variant="ghost" size="sm" onClick={() => { setEditingMemoryId(null); setEditMemoryDraft(''); }}>
                              Cancel
                            </ActionButton>
                          </>
                        ) : (
                          <>
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setEditingMemoryId(item.id);
                                setEditMemoryDraft(item.content);
                                setEditMemoryCategory(item.category);
                              }}
                            >
                              Edit
                            </ActionButton>
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              onClick={() => void handleToggleMemoryFlag(item, { pinned: !item.pinned })}
                              title={item.pinned ? 'Unpin memory' : 'Pin memory'}
                            >
                              <Pin className="w-3 h-3" />
                              <span>{item.pinned ? 'Unpin' : 'Pin'}</span>
                            </ActionButton>
                            <ActionButton
                              variant="secondary"
                              size="sm"
                              onClick={() => void handleToggleMemoryFlag(item, { enabled: !item.enabled })}
                            >
                              {item.enabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                              <span>{item.enabled ? 'Pause' : 'Resume'}</span>
                            </ActionButton>
                            <ActionButton
                              variant="danger"
                              size="sm"
                              onClick={() => void handleDeleteMemory(item.id)}
                              aria-label="Delete memory"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
                            </ActionButton>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      ) : viewMode === 'automations' ? (
        <div className="space-y-2.5">
          {filteredLogs.length === 0 ? (
            <div className="rounded-xl p-8 text-center text-[var(--studio-muted)] text-xs border border-[var(--studio-border)] bg-[var(--studio-surface)]">
              No automation logs recorded yet. Run commands from the companion overlay to see results here.
            </div>
          ) : (
            <div className="divide-y divide-[var(--studio-border)] rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] overflow-hidden">
              {filteredLogs.map((log) => (
                <div key={log.id} className="p-4 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[var(--studio-ink)] font-mono text-xs">{log.tool}</span>
                      {log.verified ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--studio-success)]">
                          <CheckCircle2 className="w-3 h-3" /> Verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--studio-vermilion)]">
                          <AlertCircle className="w-3 h-3" /> Unverified
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[var(--studio-muted-2)] text-[11px]">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {log.durationMs}ms
                      </span>
                      <span>·</span>
                      <span>{new Date(log.timestamp).toLocaleString()}</span>
                    </div>
                  </div>

                  <div className="p-2 rounded-lg bg-[var(--studio-surface-2)] font-mono text-[11px] text-[var(--studio-muted)] break-all">
                    <span className="text-[var(--studio-ink)] font-semibold">params:</span> {log.params}
                    {' · '}
                    <span className="text-[var(--studio-ink)] font-semibold">output:</span> {log.result}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredMessages.length === 0 ? (
            <div className="rounded-xl p-8 text-center text-[var(--studio-muted)] text-xs border border-[var(--studio-border)] bg-[var(--studio-surface)]">
              No chat messages recorded yet.
            </div>
          ) : (
            filteredMessages.map((msg) => (
              <div
                key={msg.id}
                className={`p-3.5 rounded-xl text-xs space-y-1 border ${
                  msg.sender === 'user'
                    ? 'bg-[var(--studio-surface-2)] border-[var(--studio-border)] ml-8'
                    : 'bg-[var(--studio-surface)] border-[var(--studio-border)] mr-8'
                }`}
              >
                <div className="flex items-center justify-between text-[var(--studio-muted-2)] text-[10px]">
                  <span className="font-semibold uppercase tracking-wider text-[var(--studio-muted)]">
                    {msg.sender === 'user' ? 'You' : 'Companio'}
                  </span>
                  <span>{new Date(msg.timestamp).toLocaleString()}</span>
                </div>
                <p className="text-[var(--studio-ink)] text-sm leading-relaxed whitespace-pre-wrap break-words">{msg.content}</p>
                {Array.isArray(msg.taskReceipt?.steps) && msg.taskReceipt.steps.length ? (
                  <details className="mt-2 border-t border-[var(--studio-border)] pt-2">
                    <summary className="cursor-pointer font-medium text-[var(--studio-muted)]">
                      {msg.taskReceipt.steps.length} action(s) · {msg.taskReceipt.status}
                    </summary>
                    <ol className="mt-2 space-y-1.5 text-[var(--studio-ink)]">
                      {msg.taskReceipt.steps.map((step, index) => (
                        <li key={index} className="flex justify-between gap-3">
                          <span className="break-words min-w-0">{step.description}</span>
                          <span className="shrink-0 font-medium capitalize text-[var(--studio-muted)]">{step.outcome}</span>
                        </li>
                      ))}
                    </ol>
                  </details>
                ) : null}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
