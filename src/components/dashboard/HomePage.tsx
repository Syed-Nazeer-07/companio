import React, { useEffect, useRef, useState } from 'react';
import { AppSettings } from '../../types';
import { dbService } from '../../services/dbService';
import { dashboardRuntimeCache } from '../../services/dashboardRuntimeCache';
import { ArrowUpRight, ArrowRight, Calculator, FolderOpen, Search, Terminal, Mic } from 'lucide-react';
import type { DashboardTab } from './DashboardLayout';

interface Props {
  settings: AppSettings;
  onNavigate: (tab: DashboardTab) => void;
  onLaunchOverlay: (draft?: string) => Promise<boolean>;
  isActive?: boolean;
}

const examples = [
  { text: 'Open Downloads', icon: FolderOpen },
  { text: 'Calculate 18% of 2400', icon: Calculator },
  { text: 'Search the web for Python tutorials', icon: Search }
];

export const HomePage: React.FC<Props> = ({ settings, onNavigate, onLaunchOverlay, isActive = true }) => {
  const [draft, setDraft] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<any>(() => dashboardRuntimeCache.peekManagedAiStatus());
  const [progress, setProgress] = useState<any>(() => dashboardRuntimeCache.getLastManagedProgress());
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!isActive) return;
    let active = true;
    setRecent([...new Set(dbService.getMessages().filter(msg => msg.sender === 'user' && msg.content.trim()).map(msg => msg.content).reverse())].slice(0, 3));
    const refresh = () => void dashboardRuntimeCache.getManagedAiStatus(true).then(value => {
      if (active && value) setStatus(value);
    }).catch(() => {});
    setProgress(dashboardRuntimeCache.getLastManagedProgress());
    refresh();
    const unsubscribe = dashboardRuntimeCache.subscribeManagedAiProgress(value => {
      if (!active) return;
      setProgress(value);
      if (value?.managedStatus) setStatus(value.managedStatus);
      if (value?.phase === 'done') refresh();
    });
    return () => { active = false; unsubscribe(); };
  }, [isActive]);

  const choose = (value: string) => { setDraft(value.slice(0, 4000)); inputRef.current?.focus(); };
  const launch = async () => {
    if (opening) return;
    setOpening(true);
    setError('');
    try {
      if (!(await onLaunchOverlay(draft.trim()))) setError('Could not open the assistant. Try again.');
    } catch { setError('Could not open the assistant. Try again.'); }
    finally { setOpening(false); }
  };
  const provider = settings.ai.provider;
  const modelLabel = provider === 'mock' ? 'Basic commands'
    : provider === 'auto' || provider === 'managed_local'
      ? status?.ready ? (status.inferenceVerified ? 'Local AI · ' + (status.activeModel?.name || status.activeModelId || 'Ready') : 'Local AI installed · Test in Settings') : 'Local AI not ready'
      : provider === 'local' ? 'External local AI' : 'Cloud AI · ' + provider;
  const download = progress?.operation || progress || status?.operation;
  const downloading = download && ['downloading_runtime', 'extracting_runtime', 'downloading_model', 'verifying_checksum', 'testing_inference', 'paused', 'downloading', 'verifying', 'starting'].includes(download.status || download.stage);

  return (
    <section className="assistant-home">
      <div className="assistant-model-status">
        <button type="button" onClick={() => onNavigate('ai')} title="Intelligence settings">
          <span className={'assistant-status-dot ' + (status?.ready && ['auto', 'managed_local'].includes(provider) ? 'is-ready' : '')} />
          {modelLabel}<ArrowRight className="w-3 h-3" />
        </button>
      </div>
      {downloading && <button type="button" className="assistant-download" onClick={() => onNavigate('ai')}>
        <span>{download.message || 'Local model setup'}</span>
        {Number.isFinite(download.percent) && <span>{Math.round(download.percent)}%</span>}
      </button>}
      <div className="assistant-home-content">
        <img src={import.meta.env.BASE_URL + 'companio-icon.svg'} className="assistant-home-mark" alt="" />
        <h1>What can I help with?</h1>
        <p className="assistant-home-intro">Ask a question or give your desktop a task.</p>
        <form className="assistant-home-composer" onSubmit={e => { e.preventDefault(); void launch(); }}>
          <textarea ref={inputRef} aria-label="Draft a request" placeholder="Ask Companio to do something…" rows={3} maxLength={4000} value={draft}
            onChange={e => setDraft(e.target.value)} disabled={opening}
            onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void launch(); } }} />
          <div className="assistant-home-composer-footer">
            <span><kbd>{settings.activationShortcut}</kbd><span className="ml-2 hidden sm:inline">from anywhere</span></span>
            <button type="submit" disabled={opening} className="desktop-btn-primary">
              {opening ? 'Opening…' : draft.trim() ? 'Continue in overlay' : 'Open assistant'}<ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
        </form>
        {error && <p role="alert" className="mt-2 text-xs text-[var(--studio-vermilion)]">{error}</p>}
        <div className="assistant-examples" aria-label="Example requests">
          {examples.map(item => <button type="button" key={item.text} onClick={() => choose(item.text)}><item.icon className="h-4 w-4" /><span>{item.text}</span></button>)}
        </div>
        <div className="assistant-utility-links">
          <button type="button" onClick={() => onNavigate('automation')}><Terminal className="h-4 w-4" /> Browse actions</button>
          <button type="button" onClick={() => onNavigate('voice')}><Mic className="h-4 w-4" /> Voice settings</button>
        </div>
        {settings.overlay.showHistorySuggestions !== false && recent.length > 0 && (
          <section className="assistant-recent">
            <header><h2>Recent requests</h2><button type="button" onClick={() => onNavigate('history')}>View history <ArrowRight className="w-3.5 h-3.5" /></button></header>
            {recent.map(text => <button type="button" key={text} onClick={() => choose(text)} title={text}><span>{text}</span><ArrowUpRight className="w-4 h-4 shrink-0" /></button>)}
          </section>
        )}
      </div>
    </section>
  );
};
