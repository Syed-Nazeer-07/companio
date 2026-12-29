import React, { useEffect, useState } from 'react';
import { LayoutGrid, Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import { desktopBridge } from '../../services/desktopBridge';
import { ActionButton, PageHeader, SectionCard } from '../ui/DesktopPrimitives';
import { describeWhen } from '../../services/dailyParser';
import type { Schedule, Workspace, WorkspaceItem } from '../../types';

const KINDS: Array<{ value: WorkspaceItem['kind']; label: string; hint: string }> = [
  { value: 'app', label: 'App', hint: 'Visual Studio Code' },
  { value: 'url', label: 'Website', hint: 'claude.ai' },
  { value: 'video', label: 'YouTube video', hint: 'python full course' },
  { value: 'playlist', label: 'YouTube playlist', hint: 'data structures playlist' }
];
const POSITIONS: Array<{ value: WorkspaceItem['position']; label: string }> = [
  { value: 'any', label: 'Anywhere' }, { value: 'left', label: 'Left half' }, { value: 'right', label: 'Right half' },
  { value: 'top', label: 'Top half' }, { value: 'bottom', label: 'Bottom half' }, { value: 'full', label: 'Full screen' }
];
const STUDY_EXAMPLE: WorkspaceItem[] = [
  { kind: 'video', target: 'python full course', position: 'left' },
  { kind: 'app', target: 'Visual Studio Code', position: 'right' },
  { kind: 'app', target: 'Claude', position: 'any' },
  { kind: 'app', target: 'ChatGPT', position: 'any' }
];
const field = 'px-3 py-2 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-sm text-[var(--studio-ink)] placeholder-[var(--studio-muted-2)] focus:outline-none focus:border-[var(--studio-accent)]';

interface Draft { previousName?: string; name: string; items: WorkspaceItem[] }

export const WorkspacesPage: React.FC<{ isActive?: boolean }> = ({ isActive = true }) => {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [apps, setApps] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState('');
  const [running, setRunning] = useState('');
  const [schedule, setSchedule] = useState<Schedule>({ reminders: [], routines: [] });

  useEffect(() => {
    if (!isActive) return;
    void desktopBridge.listWorkspaces().then(setWorkspaces);
    void desktopBridge.listInstalledAppNames().then(setApps);
    void desktopBridge.listSchedule().then(setSchedule);
  }, [isActive]);

  const change = (index: number, patch: Partial<WorkspaceItem>) => setDraft(current => current &&
    { ...current, items: current.items.map((item, i) => i === index ? { ...item, ...patch } : item) });

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const result = await desktopBridge.saveWorkspace({ name: draft.name, items: draft.items }, draft.previousName);
    if (!result.success) { setStatus(result.error || 'Could not save the workspace.'); return; }
    setWorkspaces(result.workspaces || []);
    setStatus('Saved. Say “launch my ' + draft.name.trim().replace(/\s+workspace$/i, '') + ' workspace”.');
    setDraft(null);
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
    const problems: string[] = [];
    for (const step of workspace.steps) {
      setStatus(step.description + '…');
      try {
        const result = await desktopBridge.executeTool(step.tool, step.params);
        if (!result.success) problems.push(result.error || step.description + ' did not work.');
      } catch (error) {
        problems.push(error instanceof Error ? error.message : step.description + ' did not work.');
      }
    }
    setStatus(problems.length ? problems.join(' ') : workspace.name + ' is ready.');
    setRunning('');
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <PageHeader
        title="Workspaces"
        description="Open your apps and pages together, each on its side of the screen. Say “launch my study workspace”."
        actions={!draft && (
          <ActionButton variant="primary" size="sm" onClick={() => { setStatus(''); setDraft({ name: '', items: [{ kind: 'app', target: '', position: 'left' }] }); }}>
            <Plus className="w-3.5 h-3.5" /><span>New workspace</span>
          </ActionButton>
        )}
      />

      {status && <p role="status" className="text-sm text-[var(--studio-muted)]">{status}</p>}

      {draft && (
        <SectionCard title={draft.previousName ? 'Edit workspace' : 'New workspace'} bodyClassName="space-y-3">
          <form onSubmit={event => void save(event)} className="space-y-3">
            <input className={field + ' w-full sm:w-72'} value={draft.name} maxLength={40} required autoFocus
              onChange={event => setDraft({ ...draft, name: event.target.value })} placeholder="Name, for example Study" aria-label="Workspace name" />
            <datalist id="workspace-apps">{apps.map(app => <option key={app} value={app} />)}</datalist>
            {draft.items.map((item, index) => (
              <div key={index} className="flex flex-wrap gap-2 items-center">
                <select className={field} value={item.kind} aria-label="What to open" onChange={event => change(index, { kind: event.target.value as WorkspaceItem['kind'] })}>
                  {KINDS.map(kind => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
                </select>
                <input className={field + ' flex-1 min-w-[180px]'} value={item.target} required maxLength={500}
                  list={item.kind === 'app' ? 'workspace-apps' : undefined} aria-label="Name, address or search"
                  placeholder={KINDS.find(kind => kind.value === item.kind)?.hint}
                  onChange={event => change(index, { target: event.target.value })} />
                <select className={field} value={item.position} aria-label="Where on screen" onChange={event => change(index, { position: event.target.value as WorkspaceItem['position'] })}>
                  {POSITIONS.map(position => <option key={position.value} value={position.value}>{position.label}</option>)}
                </select>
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
          <ActionButton variant="secondary" size="sm" onClick={() => setDraft({ name: 'Study', items: STUDY_EXAMPLE.map(item => ({ ...item })) })}>
            Start with a study example
          </ActionButton>
        </div>
      )}

      {!draft && workspaces.map(workspace => (
        <SectionCard
          key={workspace.name}
          title={workspace.name}
          description={workspace.items.map(item => item.target + (item.position === 'any' ? '' : ' (' + POSITIONS.find(p => p.value === item.position)?.label.toLowerCase() + ')')).join(', ')}
          bodyClassName="flex flex-wrap gap-2 pt-3"
        >
          <ActionButton variant="primary" size="sm" disabled={!!running} onClick={() => void launch(workspace)}>
            <Play className="w-3.5 h-3.5" /><span>{running === workspace.name ? 'Opening…' : 'Launch'}</span>
          </ActionButton>
          <ActionButton variant="secondary" size="sm" disabled={!!running}
            onClick={() => { setStatus(''); setDraft({ previousName: workspace.name, name: workspace.name, items: workspace.items.map(item => ({ ...item })) }); }}>
            <Pencil className="w-3.5 h-3.5" /><span>Edit</span>
          </ActionButton>
          <ActionButton variant="ghost" size="sm" disabled={!!running} onClick={() => void remove(workspace.name)}>
            <Trash2 className="w-3.5 h-3.5" /><span>Delete</span>
          </ActionButton>
        </SectionCard>
      ))}

      {!draft && (
        <SectionCard title="Reminders and routines" bodyClassName="space-y-2 pt-3"
          description="Say “remind me at 6 pm to call mom” or “create a start my day routine: open study workspace, set volume to 30”.">
          {schedule.reminders.length + schedule.routines.length === 0 && <p className="text-sm text-[var(--studio-muted)]">Nothing saved yet.</p>}
          {[
            ...schedule.reminders.map(item => ({ kind: 'reminder' as const, id: item.id, title: item.text, detail: describeWhen(item.at, item.repeat) })),
            ...schedule.routines.map(item => ({ kind: 'routine' as const, id: item.name, title: item.name,
              detail: (item.time ? (item.repeat === 'weekdays' ? 'weekdays' : 'daily') + ' at ' + item.time + ': ' : '') + item.commands.join(', ') }))
          ].map(row => (
            <div key={row.kind + row.id} className="flex items-center gap-3 text-sm">
              <p className="flex-1 min-w-0 text-[var(--studio-ink)]">{row.title} <span className="text-[var(--studio-muted)]">· {row.detail}</span></p>
              <button type="button" aria-label={'Delete ' + row.title} title="Delete"
                className="p-2 rounded-lg text-[var(--studio-muted)] hover:text-[var(--studio-ink)]" onClick={() => void forget(row.kind, row.id)}>
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </SectionCard>
      )}
    </div>
  );
};
