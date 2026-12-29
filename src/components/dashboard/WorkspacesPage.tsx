import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Camera,
  LayoutGrid,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  Trash2,
  X
} from 'lucide-react';
import { desktopBridge } from '../../services/desktopBridge';
import { runLayoutBatch } from '../../services/taskExecutor';
import { agentEngine } from '../../services/agentEngine';
import { ActionButton, PageHeader, SectionCard } from '../ui/DesktopPrimitives';
import { describeWhen } from '../../services/dailyParser';
import type {
  MonitorInfo,
  Reminder,
  Routine,
  RoutineTrigger,
  Schedule,
  WindowPosition,
  Workspace,
  WorkspaceItem
} from '../../types';

const KINDS: Array<{ value: WorkspaceItem['kind']; label: string; hint: string }> = [
  { value: 'app', label: 'App', hint: 'Visual Studio Code' },
  { value: 'url', label: 'Website', hint: 'claude.ai' },
  { value: 'video', label: 'YouTube video', hint: 'python full course' },
  { value: 'playlist', label: 'YouTube playlist', hint: 'data structures playlist' }
];

const POSITION_GROUPS: Array<{ label: string; options: Array<{ value: WindowPosition; label: string }> }> = [
  {
    label: 'Basic',
    options: [
      { value: 'any', label: 'Anywhere' },
      { value: 'left', label: 'Left half' },
      { value: 'right', label: 'Right half' },
      { value: 'top', label: 'Top half' },
      { value: 'bottom', label: 'Bottom half' },
      { value: 'full', label: 'Full screen' }
    ]
  },
  {
    label: 'Quarters',
    options: [
      { value: 'top-left', label: 'Top left' },
      { value: 'top-right', label: 'Top right' },
      { value: 'bottom-left', label: 'Bottom left' },
      { value: 'bottom-right', label: 'Bottom right' }
    ]
  },
  {
    label: 'Thirds',
    options: [
      { value: 'left-third', label: 'Left third' },
      { value: 'center-third', label: 'Center third' },
      { value: 'right-third', label: 'Right third' },
      { value: 'left-two-thirds', label: 'Left two-thirds' },
      { value: 'right-two-thirds', label: 'Right two-thirds' }
    ]
  }
];

const POSITION_LABELS: Record<string, string> = Object.fromEntries(
  POSITION_GROUPS.flatMap(group => group.options.map(opt => [opt.value, opt.label]))
);

const TILE_RECT: Record<WindowPosition, { left: string; top: string; width: string; height: string } | null> = {
  any: null,
  left: { left: '0%', top: '0%', width: '50%', height: '100%' },
  right: { left: '50%', top: '0%', width: '50%', height: '100%' },
  top: { left: '0%', top: '0%', width: '100%', height: '50%' },
  bottom: { left: '0%', top: '50%', width: '100%', height: '50%' },
  'top-left': { left: '0%', top: '0%', width: '50%', height: '50%' },
  'top-right': { left: '50%', top: '0%', width: '50%', height: '50%' },
  'bottom-left': { left: '0%', top: '50%', width: '50%', height: '50%' },
  'bottom-right': { left: '50%', top: '50%', width: '50%', height: '50%' },
  'left-third': { left: '0%', top: '0%', width: '33.33%', height: '100%' },
  'center-third': { left: '33.33%', top: '0%', width: '33.33%', height: '100%' },
  'right-third': { left: '66.66%', top: '0%', width: '33.34%', height: '100%' },
  'left-two-thirds': { left: '0%', top: '0%', width: '66.66%', height: '100%' },
  'right-two-thirds': { left: '33.33%', top: '0%', width: '66.67%', height: '100%' },
  full: { left: '0%', top: '0%', width: '100%', height: '100%' }
};

const STUDY_EXAMPLE: WorkspaceItem[] = [
  { kind: 'video', target: 'python full course', position: 'left' },
  { kind: 'app', target: 'Visual Studio Code', position: 'right' },
  { kind: 'app', target: 'Claude', position: 'any' },
  { kind: 'app', target: 'ChatGPT', position: 'any' }
];

type RoutineScheduleMode = 'manual' | 'daily' | 'weekdays' | 'startup' | 'ac' | 'battery';

const field = 'px-3 py-2 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-sm text-[var(--studio-ink)] placeholder-[var(--studio-muted-2)] focus:outline-none focus:border-[var(--studio-accent)]';

interface Draft {
  previousName?: string;
  name: string;
  items: WorkspaceItem[];
  minimizeOthers: boolean;
}

interface RoutineDraft {
  previousName?: string;
  name: string;
  commands: string[];
  mode: RoutineScheduleMode;
  time: string;
  enabled: boolean;
}

const toLocalInput = (ms: number): string => {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const describeRoutineSchedule = (item: Routine): string => {
  if (item.trigger === 'startup') return 'On startup';
  if (item.trigger === 'ac') return 'When plugged in';
  if (item.trigger === 'battery') return 'When on battery';
  if (item.time) return (item.repeat === 'weekdays' ? 'Weekdays' : 'Daily') + ' at ' + item.time;
  return 'Manual';
};

const WorkspacePreview: React.FC<{ items: WorkspaceItem[] }> = ({ items }) => {
  const placed = items.filter(item => TILE_RECT[item.position]);
  if (!placed.length) return null;
  return (
    <div
      aria-hidden="true"
      className="relative h-12 w-20 shrink-0 rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface-2)] overflow-hidden"
    >
      {placed.map((item, idx) => {
        const rect = TILE_RECT[item.position]!;
        return (
          <div
            key={idx}
            style={rect}
            className="absolute p-[1.5px]"
          >
            <div className="h-full w-full rounded-[2px] border border-[var(--studio-accent)] bg-[var(--studio-accent-soft)] flex items-center justify-center px-0.5">
              <span className="text-[7px] font-medium text-[var(--studio-ink)] truncate">
                {item.target.slice(0, 8)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export const WorkspacesPage: React.FC<{ isActive?: boolean }> = ({ isActive = true }) => {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [apps, setApps] = useState<string[]>([]);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureName, setCaptureName] = useState('');
  const [captureReplace, setCaptureReplace] = useState(false);
  const [status, setStatus] = useState('');
  const [running, setRunning] = useState('');
  const [lastRunWorkspace, setLastRunWorkspace] = useState('');
  const [stepStates, setStepStates] = useState<Record<number, 'pending' | 'running' | 'done' | 'failed'>>({});
  const [schedule, setSchedule] = useState<Schedule>({ reminders: [], routines: [] });

  const [routineDraft, setRoutineDraft] = useState<RoutineDraft | null>(null);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminderText, setReminderText] = useState('');
  const [reminderWhen, setReminderWhen] = useState(() => toLocalInput(Date.now() + 15 * 60000));
  const [reminderRepeat, setReminderRepeat] = useState<Reminder['repeat']>('');

  useEffect(() => {
    if (!isActive) return;
    void desktopBridge.listWorkspaces().then(setWorkspaces);
    void desktopBridge.listInstalledAppNames().then(setApps);
    void desktopBridge.listSchedule().then(setSchedule);
    void desktopBridge.listMonitors().then(setMonitors);
  }, [isActive]);

  useEffect(() => desktopBridge.onScheduleUpdated(next => {
    if (next && Array.isArray(next.reminders) && Array.isArray(next.routines)) setSchedule(next);
  }), []);

  const change = (index: number, patch: Partial<WorkspaceItem>) => setDraft(current => current &&
    { ...current, items: current.items.map((item, i) => i === index ? { ...item, ...patch } : item) });

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const payload: { name: string; items: WorkspaceItem[]; minimizeOthers?: boolean } = {
      name: draft.name,
      items: draft.items,
      ...(draft.minimizeOthers ? { minimizeOthers: true } : {})
    };
    const result = await desktopBridge.saveWorkspace(payload, draft.previousName);
    if (!result.success) { setStatus(result.error || 'Could not save the workspace.'); return; }
    setWorkspaces(result.workspaces || []);
    setStatus('Saved. Say “launch my ' + draft.name.trim().replace(/\s+workspace$/i, '') + ' workspace”.');
    setDraft(null);
  };

  const captureCurrentScreen = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = captureName.trim();
    if (!name) return;
    setRunning('capture');
    setStatus('Reading open windows…');
    try {
      const result = await desktopBridge.captureWorkspace(name, captureReplace);
      if (!result.success) { setStatus(result.error || 'Could not capture your screen.'); return; }
      setWorkspaces(result.workspaces || []);
      setStatus(result.message || 'Saved workspace from your screen.');
      setCaptureOpen(false);
      setCaptureName('');
      setCaptureReplace(false);
    } finally {
      setRunning('');
    }
  };

  const remove = async (name: string) => {
    if (!confirm('Delete the workspace “' + name + '”?')) return;
    const result = await desktopBridge.deleteWorkspace(name);
    if (result.success) setWorkspaces(result.workspaces || []);
    setStatus(result.success ? 'Deleted.' : result.error || 'Could not delete it.');
  };

  const forget = async (kind: 'reminder' | 'routine', id: string) => {
    const result = kind === 'reminder' ? await desktopBridge.cancelReminder(id) : await desktopBridge.deleteRoutine(id);
    if (result.success) setSchedule(await desktopBridge.listSchedule());
    else setStatus(result.error || 'Could not delete it.');
  };

  const launch = async (workspace: Workspace) => {
    setRunning(workspace.name);
    setLastRunWorkspace(workspace.name);
    const initial: Record<number, 'pending' | 'running' | 'done' | 'failed'> = {};
    workspace.steps.forEach((_, idx) => { initial[idx] = 'pending'; });
    setStepStates(initial);
    setStatus('Opening ' + workspace.name + '…');
    const problems: Array<{ index: number; message: string }> = [];
    const hasLeadMinimize = workspace.steps.length > 0 && workspace.steps[0].tool === 'win.desktop.show';
    let offset = 0;
    if (hasLeadMinimize) {
      setStepStates(prev => ({ ...prev, 0: 'running' }));
      try {
        const res = await desktopBridge.executeTool(workspace.steps[0].tool, workspace.steps[0].params);
        setStepStates(prev => ({ ...prev, 0: res.success ? 'done' : 'failed' }));
        if (!res.success) problems.push({ index: 0, message: res.error || 'Could not minimize open windows.' });
      } catch (error) {
        setStepStates(prev => ({ ...prev, 0: 'failed' }));
        problems.push({ index: 0, message: error instanceof Error ? error.message : 'Could not minimize open windows.' });
      }
      offset = 1;
    }
    await runLayoutBatch(workspace.steps.slice(offset), async (step, relIndex) => {
      const index = offset + relIndex;
      setStepStates(prev => ({ ...prev, [index]: 'running' }));
      try {
        const result = await desktopBridge.executeTool(step.tool, step.params);
        if (!result.success) {
          setStepStates(prev => ({ ...prev, [index]: 'failed' }));
          problems.push({ index, message: result.error || step.description + ' did not work.' });
        } else {
          setStepStates(prev => ({ ...prev, [index]: 'done' }));
        }
      } catch (error) {
        setStepStates(prev => ({ ...prev, [index]: 'failed' }));
        problems.push({ index, message: error instanceof Error ? error.message : step.description + ' did not work.' });
      }
    });
    problems.sort((a, b) => a.index - b.index);
    if (problems.length) {
      setStatus(problems.map(p => p.message).join(' '));
    } else {
      setStatus(workspace.name + ' is ready.');
      setStepStates({});
      setLastRunWorkspace('');
    }
    setRunning('');
  };

  const openNewRoutine = () => {
    setStatus('');
    setRoutineDraft({ name: '', commands: [''], mode: 'manual', time: '09:00', enabled: true });
  };

  const openEditRoutine = (item: Routine) => {
    setStatus('');
    const mode: RoutineScheduleMode = item.trigger
      ? item.trigger
      : item.time
        ? (item.repeat === 'weekdays' ? 'weekdays' : 'daily')
        : 'manual';
    setRoutineDraft({
      previousName: item.name,
      name: item.name,
      commands: item.commands.length ? [...item.commands] : [''],
      mode,
      time: item.time || '09:00',
      enabled: item.enabled !== false
    });
  };

  const saveRoutine = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!routineDraft) return;
    const commands = routineDraft.commands.map(c => c.trim()).filter(Boolean);
    if (!commands.length) { setStatus('Add at least one command to the routine.'); return; }
    const isTimed = routineDraft.mode === 'daily' || routineDraft.mode === 'weekdays';
    const trigger: RoutineTrigger = (['startup', 'ac', 'battery'].includes(routineDraft.mode)
      ? routineDraft.mode
      : '') as RoutineTrigger;
    const result = await desktopBridge.saveRoutine({
      name: routineDraft.name.trim(),
      commands,
      time: isTimed ? routineDraft.time : '',
      repeat: isTimed ? (routineDraft.mode === 'weekdays' ? 'weekdays' : 'daily') : '',
      trigger,
      enabled: routineDraft.enabled
    }, routineDraft.previousName);
    if (!result.success) { setStatus(result.error || 'Could not save the routine.'); return; }
    setSchedule(await desktopBridge.listSchedule());
    setStatus('Saved routine “' + routineDraft.name.trim() + '”.');
    setRoutineDraft(null);
  };

  const toggleRoutine = async (item: Routine) => {
    const nextEnabled = item.enabled === false;
    const result = await desktopBridge.toggleRoutine(item.name, nextEnabled);
    if (result.success) {
      setSchedule(await desktopBridge.listSchedule());
      setStatus((nextEnabled ? 'Resumed ' : 'Paused ') + item.name + '.');
    } else setStatus(result.error || 'Could not update routine.');
  };

  const runRoutine = async (item: Routine) => {
    setRunning('routine:' + item.name);
    setStatus('Running ' + item.name + '…');
    try {
      const steps = [];
      for (const cmd of item.commands) {
        const plan = await agentEngine.planTask(cmd, { provider: 'rules' } as any);
        if (!plan.steps.length) {
          setStatus('Could not understand “' + cmd + '” in ' + item.name + '.');
          return;
        }
        steps.push(...plan.steps);
      }
      const result = await agentEngine.executePlan({
        id: 'routine_' + Date.now(),
        query: item.name,
        intent: 'builtin_sequence',
        steps,
        currentStepIndex: 0,
        status: 'planning',
        createdAt: Date.now()
      }, () => {});
      setStatus(result.status === 'completed' ? item.name + ' finished.' : (result.error || item.name + ' stopped.'));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not run ' + item.name + '.');
    } finally {
      setRunning('');
    }
  };

  const moveRoutineCmd = (index: number, delta: -1 | 1) => {
    setRoutineDraft(current => {
      if (!current) return current;
      const target = index + delta;
      if (target < 0 || target >= current.commands.length) return current;
      const copy = [...current.commands];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return { ...current, commands: copy };
    });
  };

  const addPresetCmd = (cmd: string) => {
    setRoutineDraft(current => {
      if (!current) return current;
      if (current.commands.length >= 8) return current;
      const emptyIdx = current.commands.findIndex(c => !c.trim());
      if (emptyIdx >= 0) {
        return { ...current, commands: current.commands.map((c, i) => i === emptyIdx ? cmd : c) };
      }
      return { ...current, commands: [...current.commands, cmd] };
    });
  };

  const saveReminder = async (event: React.FormEvent) => {
    event.preventDefault();
    const at = new Date(reminderWhen).getTime();
    if (!reminderText.trim()) { setStatus('Enter what you want to be reminded about.'); return; }
    if (!Number.isFinite(at)) { setStatus('Pick a valid date and time.'); return; }
    const result = await desktopBridge.addReminder({ text: reminderText.trim(), at, repeat: reminderRepeat });
    if (!result.success) { setStatus(result.error || 'Could not save reminder.'); return; }
    setSchedule(await desktopBridge.listSchedule());
    setReminderText('');
    setReminderRepeat('');
    setReminderOpen(false);
    setStatus('Reminder saved.');
  };

  const snoozeReminder = async (item: Reminder, minutes: number) => {
    const result = await desktopBridge.snoozeReminder({ id: item.id, text: item.text, minutes });
    if (result.success) {
      setSchedule(await desktopBridge.listSchedule());
      setStatus(`Snoozed “${item.text}” by ${minutes >= 60 ? `${minutes / 60}h` : `${minutes}m`}.`);
    } else setStatus(result.error || 'Could not snooze reminder.');
  };

  const setQuickReminderTime = (kind: '15m' | '1h' | 'tomorrow9') => {
    if (kind === '15m') setReminderWhen(toLocalInput(Date.now() + 15 * 60000));
    else if (kind === '1h') setReminderWhen(toLocalInput(Date.now() + 60 * 60000));
    else {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(9, 0, 0, 0);
      setReminderWhen(toLocalInput(tomorrow.getTime()));
    }
  };

  const showMonitorPicker = (item: WorkspaceItem) => monitors.length > 1 || Boolean(item.monitor);

  return (
    <div className="space-y-5 max-w-4xl">
      <PageHeader
        title="Workspaces"
        description="Open your apps and pages together, automate routines on schedules or power events, and manage reminders."
        actions={!draft && (
          <div className="flex flex-wrap gap-2">
            <ActionButton variant="secondary" size="sm" disabled={!!running} onClick={() => { setStatus(''); setCaptureOpen(open => !open); }}>
              <Camera className="w-3.5 h-3.5" /><span>Capture screen</span>
            </ActionButton>
            <ActionButton variant="primary" size="sm" disabled={!!running}
              onClick={() => { setStatus(''); setCaptureOpen(false); setDraft({ name: '', items: [{ kind: 'app', target: '', position: 'left' }], minimizeOthers: false }); }}>
              <Plus className="w-3.5 h-3.5" /><span>New workspace</span>
            </ActionButton>
          </div>
        )}
      />

      {status && <p role="status" className="text-sm text-[var(--studio-muted)]">{status}</p>}

      {captureOpen && !draft && (
        <SectionCard title="Capture current screen" description="Saves open, non-minimized app windows and their tiled positions as a workspace." bodyClassName="space-y-3">
          <form onSubmit={event => void captureCurrentScreen(event)} className="flex flex-wrap items-center gap-3">
            <input className={field + ' w-full sm:w-64'} value={captureName} maxLength={40} required autoFocus
              onChange={event => setCaptureName(event.target.value)} placeholder="Workspace name, e.g. Coding" aria-label="Captured workspace name" />
            <label className="flex items-center gap-1.5 text-xs text-[var(--studio-muted)] cursor-pointer">
              <input type="checkbox" checked={captureReplace} onChange={event => setCaptureReplace(event.target.checked)} className="accent-[var(--studio-accent)]" />
              <span>Replace if exists</span>
            </label>
            <ActionButton variant="primary" size="sm" type="submit" disabled={!!running}>Save screen</ActionButton>
            <ActionButton variant="ghost" size="sm" onClick={() => setCaptureOpen(false)}>Cancel</ActionButton>
          </form>
        </SectionCard>
      )}

      {draft && (
        <SectionCard title={draft.previousName ? 'Edit workspace' : 'New workspace'} bodyClassName="space-y-3">
          <form onSubmit={event => void save(event)} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <input className={field + ' w-full sm:w-72'} value={draft.name} maxLength={40} required autoFocus
                onChange={event => setDraft({ ...draft, name: event.target.value })} placeholder="Name, for example Study" aria-label="Workspace name" />
              <label className="flex items-center gap-2 text-xs text-[var(--studio-muted)] cursor-pointer">
                <input type="checkbox" checked={draft.minimizeOthers}
                  onChange={event => setDraft({ ...draft, minimizeOthers: event.target.checked })} className="accent-[var(--studio-accent)]" />
                <span>Minimize other windows before launching</span>
              </label>
            </div>
            <datalist id="workspace-apps">{apps.map(app => <option key={app} value={app} />)}</datalist>
            {draft.items.map((item, index) => (
              <div key={index} className="flex flex-wrap gap-2 items-center">
                <select className={field} value={item.kind} aria-label="What to open" onChange={event => change(index, { kind: event.target.value as WorkspaceItem['kind'] })}>
                  {KINDS.map(kind => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
                </select>
                <input className={field + ' flex-1 min-w-[160px]'} value={item.target} required maxLength={500}
                  list={item.kind === 'app' ? 'workspace-apps' : undefined} aria-label="Name, address or search"
                  placeholder={KINDS.find(kind => kind.value === item.kind)?.hint}
                  onChange={event => change(index, { target: event.target.value })} />
                <select className={field} value={item.position} aria-label="Where on screen"
                  onChange={event => change(index, { position: event.target.value as WindowPosition })}>
                  {POSITION_GROUPS.map(group => (
                    <optgroup key={group.label} label={group.label}>
                      {group.options.map(position => <option key={position.value} value={position.value}>{position.label}</option>)}
                    </optgroup>
                  ))}
                </select>
                {showMonitorPicker(item) && item.position !== 'any' && (
                  <select className={field} value={item.monitor || ''} aria-label="Target monitor"
                    onChange={event => change(index, { monitor: event.target.value || undefined })}>
                    <option value="">Default monitor</option>
                    {monitors.map(mon => (
                      <option key={mon.index} value={String(mon.index)}>Monitor {mon.index}{mon.primary ? ' (Primary)' : ''}</option>
                    ))}
                    {item.monitor && !monitors.some(m => String(m.index) === item.monitor) && (
                      <option value={item.monitor}>Monitor {item.monitor}</option>
                    )}
                  </select>
                )}
                <button type="button" aria-label="Remove row" title="Remove" disabled={draft.items.length === 1}
                  className="p-2 rounded-lg text-[var(--studio-muted)] hover:text-[var(--studio-ink)] disabled:opacity-30"
                  onClick={() => setDraft({ ...draft, items: draft.items.filter((_, i) => i !== index) })}>
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <ActionButton variant="secondary" size="sm" disabled={draft.items.length >= 8}
                onClick={() => setDraft({ ...draft, items: [...draft.items, { kind: 'app', target: '', position: 'any' }] })}>
                <Plus className="w-3.5 h-3.5" /><span>Add another</span>
              </ActionButton>
              <ActionButton variant="primary" size="sm" type="submit">Save workspace</ActionButton>
              <ActionButton variant="ghost" size="sm" onClick={() => { setDraft(null); setStatus(''); }}>Cancel</ActionButton>
            </div>
          </form>
        </SectionCard>
      )}

      {!draft && workspaces.length === 0 && (
        <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface)] p-10 text-center space-y-3">
          <LayoutGrid className="w-6 h-6 mx-auto text-[var(--studio-muted)]" />
          <p className="text-sm text-[var(--studio-muted)]">No workspaces yet. A study one could put a course on the left and your editor on the right.</p>
          <ActionButton variant="secondary" size="sm" onClick={() => setDraft({ name: 'Study', items: STUDY_EXAMPLE.map(item => ({ ...item })), minimizeOthers: false })}>
            Start with a study example
          </ActionButton>
        </div>
      )}

      {!draft && workspaces.map(workspace => (
        <SectionCard
          key={workspace.name}
          title={workspace.name}
          description={[
            workspace.items.map(item => item.target
              + (item.position === 'any' ? '' : ' (' + (POSITION_LABELS[item.position] || item.position).toLowerCase() + (item.monitor ? ', monitor ' + item.monitor : '') + ')')).join(', '),
            workspace.minimizeOthers ? 'minimizes other windows first' : ''
          ].filter(Boolean).join(' · ')}
          action={<WorkspacePreview items={workspace.items} />}
          bodyClassName="space-y-3 pt-3"
        >
          <div className="flex flex-wrap gap-2">
            <ActionButton variant="primary" size="sm" disabled={!!running} onClick={() => void launch(workspace)}>
              <Play className="w-3.5 h-3.5" /><span>{running === workspace.name ? 'Opening…' : 'Launch'}</span>
            </ActionButton>
            <ActionButton variant="secondary" size="sm" disabled={!!running}
              onClick={() => {
                setStatus('');
                setDraft({
                  previousName: workspace.name,
                  name: workspace.name,
                  items: workspace.items.map(item => ({ ...item })),
                  minimizeOthers: Boolean(workspace.minimizeOthers)
                });
              }}>
              <Pencil className="w-3.5 h-3.5" /><span>Edit</span>
            </ActionButton>
            <ActionButton variant="ghost" size="sm" disabled={!!running} onClick={() => void remove(workspace.name)}>
              <Trash2 className="w-3.5 h-3.5" /><span>Delete</span>
            </ActionButton>
          </div>
          {lastRunWorkspace === workspace.name && Object.keys(stepStates).length > 0 && (
            <ul className="space-y-1 text-xs text-[var(--studio-muted)]" aria-live="polite">
              {workspace.steps.map((step, index) => {
                const state = stepStates[index] || 'pending';
                const label = state === 'done' ? 'Opened' : state === 'running' ? 'Opening…' : state === 'failed' ? 'Failed' : 'Waiting';
                return (
                  <li key={index} className="flex items-center gap-2">
                    <span className={state === 'done' ? 'text-[var(--studio-success)] font-medium' : state === 'failed' ? 'text-[var(--studio-vermilion)] font-medium' : ''}>
                      {label}
                    </span>
                    <span className="truncate">{step.description}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>
      ))}

      {!draft && (
        <SectionCard
          title="Routines"
          icon={<Repeat className="w-4 h-4" />}
          description="Chain built-in commands together and run them manually, on a schedule, or on Windows startup and power changes."
          action={!routineDraft && (
            <ActionButton variant="secondary" size="sm" disabled={!!running} onClick={openNewRoutine}>
              <Plus className="w-3.5 h-3.5" /><span>New routine</span>
            </ActionButton>
          )}
          bodyClassName="space-y-3 pt-3"
        >
          {routineDraft && (
            <form onSubmit={event => void saveRoutine(event)} className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3.5 space-y-3">
              <div className="flex flex-wrap gap-2 items-center">
                <input className={field + ' flex-1 min-w-[180px] !bg-[var(--studio-surface)]'} value={routineDraft.name}
                  maxLength={40} required placeholder="Name, e.g. Start my day" aria-label="Routine name"
                  onChange={event => setRoutineDraft({ ...routineDraft, name: event.target.value })} />
                <select className={field + ' !bg-[var(--studio-surface)]'} value={routineDraft.mode} aria-label="Routine trigger"
                  onChange={event => setRoutineDraft({ ...routineDraft, mode: event.target.value as RoutineScheduleMode })}>
                  <option value="manual">Manual only</option>
                  <option value="daily">Daily at time</option>
                  <option value="weekdays">Weekdays at time</option>
                  <option value="startup">On Companio startup</option>
                  <option value="ac">When plugged in (AC)</option>
                  <option value="battery">When on battery</option>
                </select>
                {(routineDraft.mode === 'daily' || routineDraft.mode === 'weekdays') && (
                  <input type="time" className={field + ' !bg-[var(--studio-surface)]'} value={routineDraft.time} required aria-label="Routine time"
                    onChange={event => setRoutineDraft({ ...routineDraft, time: event.target.value })} />
                )}
              </div>

              <div className="space-y-2">
                {routineDraft.commands.map((cmd, index) => (
                  <div key={index} className="flex items-center gap-1.5">
                    <input className={field + ' flex-1 !bg-[var(--studio-surface)]'} value={cmd} maxLength={200}
                      placeholder="Command, e.g. set volume to 30" aria-label={`Routine step ${index + 1}`}
                      onChange={event => setRoutineDraft({
                        ...routineDraft,
                        commands: routineDraft.commands.map((c, i) => i === index ? event.target.value : c)
                      })} />
                    <button type="button" aria-label="Move step up" disabled={index === 0}
                      className="p-2 rounded-lg text-[var(--studio-muted)] hover:text-[var(--studio-ink)] disabled:opacity-30"
                      onClick={() => moveRoutineCmd(index, -1)}><ArrowUp className="w-3.5 h-3.5" /></button>
                    <button type="button" aria-label="Move step down" disabled={index === routineDraft.commands.length - 1}
                      className="p-2 rounded-lg text-[var(--studio-muted)] hover:text-[var(--studio-ink)] disabled:opacity-30"
                      onClick={() => moveRoutineCmd(index, 1)}><ArrowDown className="w-3.5 h-3.5" /></button>
                    <button type="button" aria-label="Remove step" disabled={routineDraft.commands.length === 1}
                      className="p-2 rounded-lg text-[var(--studio-muted)] hover:text-[var(--studio-ink)] disabled:opacity-30"
                      onClick={() => setRoutineDraft({ ...routineDraft, commands: routineDraft.commands.filter((_, i) => i !== index) })}>
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  ...workspaces.slice(0, 2).map(w => 'open ' + w.name.toLowerCase() + ' workspace'),
                  'set volume to 30',
                  'start a 25 minute pomodoro',
                  'turn on dark mode'
                ].map(preset => (
                  <button key={preset} type="button" onClick={() => addPresetCmd(preset)}
                    className="rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2 py-1 text-[11px] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]">
                    + {preset}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <ActionButton variant="secondary" size="sm" disabled={routineDraft.commands.length >= 8}
                  onClick={() => setRoutineDraft({ ...routineDraft, commands: [...routineDraft.commands, ''] })}>
                  <Plus className="w-3.5 h-3.5" /><span>Add step</span>
                </ActionButton>
                <ActionButton variant="primary" size="sm" type="submit">Save routine</ActionButton>
                <ActionButton variant="ghost" size="sm" onClick={() => setRoutineDraft(null)}>Cancel</ActionButton>
              </div>
            </form>
          )}

          {schedule.routines.length === 0 && !routineDraft && (
            <p className="text-sm text-[var(--studio-muted)]">No routines yet.</p>
          )}

          <div className="divide-y divide-[var(--studio-border)]">
            {schedule.routines.map(item => {
              const paused = item.enabled === false;
              return (
                <div key={item.name} className={`py-2.5 flex flex-wrap items-center gap-3 text-sm ${paused ? 'opacity-65' : ''}`}>
                  <div className="flex-1 min-w-[200px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-[var(--studio-ink)]">{item.name}</span>
                      <span className="rounded px-1.5 py-0.5 text-[11px] bg-[var(--studio-surface-2)] text-[var(--studio-muted)]">
                        {describeRoutineSchedule(item)}{paused ? ' · Paused' : ''}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--studio-muted)] mt-0.5">{item.commands.join(' → ')}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <ActionButton variant="secondary" size="sm" disabled={!!running} onClick={() => void runRoutine(item)}>
                      <Play className="w-3 h-3" /><span>{running === 'routine:' + item.name ? 'Running…' : 'Run'}</span>
                    </ActionButton>
                    <button type="button" aria-label={(paused ? 'Resume ' : 'Pause ') + item.name} title={paused ? 'Resume' : 'Pause'}
                      className="p-2 rounded-lg text-[var(--studio-muted)] hover:text-[var(--studio-ink)]" onClick={() => void toggleRoutine(item)}>
                      {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                    </button>
                    <button type="button" aria-label={'Edit ' + item.name} title="Edit"
                      className="p-2 rounded-lg text-[var(--studio-muted)] hover:text-[var(--studio-ink)]" onClick={() => openEditRoutine(item)}>
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button type="button" aria-label={'Delete ' + item.name} title="Delete"
                      className="p-2 rounded-lg text-[var(--studio-muted)] hover:text-[var(--studio-ink)]" onClick={() => void forget('routine', item.name)}>
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </SectionCard>
      )}

      {!draft && (
        <SectionCard
          title="Reminders"
          icon={<Bell className="w-4 h-4" />}
          description="Reminders stay saved on this PC and can be snoozed directly here or from the popup banner."
          action={!reminderOpen && (
            <ActionButton variant="secondary" size="sm" onClick={() => { setStatus(''); setReminderOpen(true); setQuickReminderTime('15m'); }}>
              <Plus className="w-3.5 h-3.5" /><span>New reminder</span>
            </ActionButton>
          )}
          bodyClassName="space-y-3 pt-3"
        >
          {reminderOpen && (
            <form onSubmit={event => void saveReminder(event)} className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3.5 space-y-3">
              <div className="flex flex-wrap gap-2 items-center">
                <input className={field + ' flex-1 min-w-[200px] !bg-[var(--studio-surface)]'} value={reminderText}
                  maxLength={200} required placeholder="What should I remind you about?" aria-label="Reminder text"
                  onChange={event => setReminderText(event.target.value)} />
                <input type="datetime-local" className={field + ' !bg-[var(--studio-surface)]'} value={reminderWhen} required aria-label="Reminder time"
                  onChange={event => setReminderWhen(event.target.value)} />
                <select className={field + ' !bg-[var(--studio-surface)]'} value={reminderRepeat} aria-label="Reminder repeat"
                  onChange={event => setReminderRepeat(event.target.value as Reminder['repeat'])}>
                  <option value="">Once</option>
                  <option value="daily">Daily</option>
                  <option value="weekdays">Weekdays</option>
                  <option value="weekly">Weekly</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setQuickReminderTime('15m')} className="rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2 py-1 text-[11px] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]">+15 min</button>
                <button type="button" onClick={() => setQuickReminderTime('1h')} className="rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2 py-1 text-[11px] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]">+1 hour</button>
                <button type="button" onClick={() => setQuickReminderTime('tomorrow9')} className="rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2 py-1 text-[11px] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]">Tomorrow 9:00 AM</button>
                <div className="ml-auto flex gap-2">
                  <ActionButton variant="primary" size="sm" type="submit">Save reminder</ActionButton>
                  <ActionButton variant="ghost" size="sm" onClick={() => setReminderOpen(false)}>Cancel</ActionButton>
                </div>
              </div>
            </form>
          )}

          {schedule.reminders.length === 0 && !reminderOpen && (
            <p className="text-sm text-[var(--studio-muted)]">No reminders saved yet.</p>
          )}

          <div className="divide-y divide-[var(--studio-border)]">
            {schedule.reminders.map(item => (
              <div key={item.id} className="py-2 flex flex-wrap items-center gap-2 text-sm">
                <p className="flex-1 min-w-[180px] text-[var(--studio-ink)]">
                  {item.text} <span className="text-[var(--studio-muted)]">· {describeWhen(item.at, item.repeat)}</span>
                </p>
                <div className="flex items-center gap-1 shrink-0">
                  <button type="button" onClick={() => void snoozeReminder(item, 15)}
                    className="rounded-md border border-[var(--studio-border)] px-2 py-1 text-[11px] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]">+15m</button>
                  <button type="button" onClick={() => void snoozeReminder(item, 60)}
                    className="rounded-md border border-[var(--studio-border)] px-2 py-1 text-[11px] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]">+1h</button>
                  <button type="button" aria-label={'Delete ' + item.text} title="Delete"
                    className="p-2 rounded-lg text-[var(--studio-muted)] hover:text-[var(--studio-ink)]" onClick={() => void forget('reminder', item.id)}>
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}
    </div>
  );
};
