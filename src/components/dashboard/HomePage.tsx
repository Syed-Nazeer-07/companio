import React, { useEffect, useRef, useState } from 'react';
import { AppSettings } from '../../types';
import { StudioCharacter } from '../characters/StudioCharacter';
import { getCompanionProfile } from '../characters/characterCollection';
import { runDashboardTool, type DashboardActionResult } from '../../services/dashboardToolRunner';
import { dbService } from '../../services/dbService';
import { dashboardRuntimeCache } from '../../services/dashboardRuntimeCache';
import {
  Bot,
  Terminal,
  Volume2,
  Sun,
  Calculator,
  Play,
  Mail,
  GitBranch,
  FolderOpen,
  CalendarDays,
  FileText,
  MessageSquare,
  Music,
  Globe,
  Shield,
  ArrowRight,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Info
} from 'lucide-react';
import type { DashboardTab } from './DashboardLayout';
import { PageHeader, SectionCard, ActionButton, StatusPill } from '../ui/DesktopPrimitives';

interface Props {
  settings: AppSettings;
  onNavigate: (tab: DashboardTab) => void;
  onLaunchOverlay: () => void;
  isActive?: boolean;
}

export const HomePage: React.FC<Props> = ({ settings, onNavigate, onLaunchOverlay, isActive = true }) => {
  const activeProfile = getCompanionProfile(settings.characterId || 'sparky');
  const displayName = settings.characterName?.trim() || activeProfile.name;

  const [managedAi, setManagedAi] = useState<any>(() => dashboardRuntimeCache.peekManagedAiStatus());
  const [downloadProgress, setDownloadProgress] = useState<any>(() => dashboardRuntimeCache.getLastManagedProgress());
  const [actionStatus, setActionStatus] = useState<DashboardActionResult | { kind: 'running'; message: string } | null>(null);
  const actionPending = useRef(false);
  const [counts, setCounts] = useState(() => ({
    messages: dbService.getMessages().length,
    logs: dbService.getLogs().length
  }));

  useEffect(() => {
    if (!isActive) return;
    let mounted = true;
    setDownloadProgress(dashboardRuntimeCache.getLastManagedProgress());
    let latestProgressAt = 0;
    void dashboardRuntimeCache.getManagedAiStatus(true).then((res) => {
      if (!mounted || !res) return;
      setManagedAi(res);
      if (res.operation && (res.operation.updatedAt || 0) >= latestProgressAt) setDownloadProgress(res.operation);
    }).catch(() => {});

    const unsubProgress = dashboardRuntimeCache.subscribeManagedAiProgress((progress) => {
      if (!mounted) return;
      latestProgressAt = progress?.operation?.updatedAt || 0;
      setDownloadProgress(progress);
      if (progress?.managedStatus) setManagedAi(progress.managedStatus);
      if (progress?.phase === 'done') {
        void dashboardRuntimeCache.getManagedAiStatus(true).then(res => {
          if (mounted && res) setManagedAi(res);
        }).catch(() => {});
      }
    });
    return () => {
      mounted = false;
      unsubProgress();
    };
  }, [isActive]);

  useEffect(() => {
    if (!isActive) return;
    setCounts({
      messages: dbService.getMessages().length,
      logs: dbService.getLogs().length
    });
  }, [isActive]);

  const runQuickAction = async (toolName: string, params: Record<string, unknown>, label: string) => {
    if (actionPending.current) return;
    actionPending.current = true;
    setActionStatus({ kind: 'running', message: `Running ${label}…` });
    try {
      setActionStatus(await runDashboardTool(toolName, params, label));
    } finally {
      actionPending.current = false;
    }
  };

  const aiModeLabel =
    settings.ai.provider === 'mock'
      ? 'Basic'
      : settings.ai.provider === 'auto' || settings.ai.provider === 'managed_local'
        ? managedAi?.ready
          ? `On-device AI · ${managedAi.activeModel?.name || managedAi.activeModelId || 'Ready'}`
          : 'On-device AI not installed'
        : settings.ai.provider === 'local'
          ? 'External Local'
          : `Cloud · ${settings.ai.provider}`;

  const aiTone =
    settings.ai.provider === 'auto' || settings.ai.provider === 'managed_local'
      ? managedAi?.ready
        ? 'success'
        : 'warning'
      : settings.ai.provider === 'mock'
        ? 'neutral'
        : 'accent';

  const activeDownload =
    downloadProgress && ['downloading_runtime', 'extracting_runtime', 'downloading_model', 'verifying_checksum', 'testing_inference', 'paused', 'downloading', 'verifying', 'starting'].includes(downloadProgress.operation?.status || downloadProgress.stage || downloadProgress.status)
      ? downloadProgress
      : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Home"
        description="Manage your companion, AI status, and quick Windows actions."
        actions={
          <ActionButton variant="primary" onClick={onLaunchOverlay}>
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Show companion</span>
          </ActionButton>
        }
      />

      {/* Top Overview Row: Active Companion + AI */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <SectionCard className="lg:col-span-7" bodyClassName="flex flex-col sm:flex-row items-center gap-5">
          <div className="flex h-32 w-28 shrink-0 items-center justify-center rounded-xl bg-[var(--studio-surface-2)]">
            <StudioCharacter
              characterId={activeProfile.id}
              state="idle"
              scale={0.7}
              paused={!isActive}
            />
          </div>

          <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
            <div>
              <h3 className="font-display text-lg font-semibold text-[var(--studio-ink)]">
                {displayName}
              </h3>
              <p className="text-xs text-[var(--studio-muted-2)]">{activeProfile.species}</p>
            </div>
            <p className="text-xs text-[var(--studio-muted)] leading-relaxed">
              {activeProfile.description}
            </p>
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
              <ActionButton variant="secondary" size="sm" onClick={() => onNavigate('characters')}>
                <span>Switch Character</span>
              </ActionButton>
              <ActionButton variant="ghost" size="sm" onClick={() => onNavigate('voice')}>
                <span>Voice ({settings.voice?.recognitionLanguage || 'en-IN'})</span>
              </ActionButton>
            </div>
          </div>
        </SectionCard>

        <SectionCard
          className="lg:col-span-5"
          title="AI"
          icon={<Bot className="w-4 h-4" />}
          action={<StatusPill tone={aiTone}>{aiModeLabel}</StatusPill>}
          bodyClassName="space-y-3"
        >
          {activeDownload ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--studio-ink)] truncate">
                  {activeDownload.message || 'Downloading local model…'}
                </span>
                <span className="font-mono text-[11px] text-[var(--studio-muted)]">
                  {Math.round(activeDownload.percent || 0)}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--studio-surface-3)]">
                <div
                  className="h-full bg-[var(--studio-accent)] transition-all"
                  style={{ width: `${Math.max(3, Math.min(100, Math.round(activeDownload.percent || 0)))}%` }}
                />
              </div>
            </div>
          ) : (
            <p className="text-xs text-[var(--studio-muted)] leading-relaxed">
              {settings.ai.provider === 'mock'
                ? 'Deterministic built-in commands run offline with zero download.'
                : managedAi?.ready
                  ? 'On-device llama.cpp runtime and verified model are ready.'
                  : 'Install an on-device model or connect a cloud API key for natural dialogue.'}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--studio-border)] pt-3">
            <div className="text-[11px] text-[var(--studio-muted)]">
              {counts.messages} messages · {counts.logs} actions
            </div>
            <ActionButton variant="secondary" size="sm" onClick={() => onNavigate('ai')}>
              <span>Manage AI</span>
              <ArrowRight className="w-3 h-3" />
            </ActionButton>
          </div>
        </SectionCard>
      </div>

      {actionStatus && (
          <div role="status" aria-live="polite"
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
              actionStatus.kind === 'running' || actionStatus.kind === 'unverified'
                ? 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
                : actionStatus.kind === 'verified'
                  ? 'border-[var(--studio-accent-border)] bg-[var(--studio-accent-soft)] text-[var(--studio-ink)]'
                  : 'border-[var(--studio-vermilion-border)] bg-[var(--studio-vermilion-soft)] text-[var(--studio-vermilion)]'
            }`}
          >
            {actionStatus.kind === 'running' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : actionStatus.kind === 'verified' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[var(--studio-success)]" />
            ) : actionStatus.kind === 'unverified' ? (
              <Info className="w-3.5 h-3.5 shrink-0 text-[var(--studio-muted)]" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="break-words">{actionStatus.kind === 'unverified' ? 'Unverified: ' : ''}{actionStatus.message}</span>
          </div>
        )}

      <SectionCard
        title="Popular apps"
        description="Open everyday apps and websites directly."
        action={<ActionButton variant="ghost" size="sm" onClick={() => onNavigate('automation')}>All tools <ArrowRight className="w-3 h-3" /></ActionButton>}
        bodyClassName="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2"
      >
        {[
          { label: 'YouTube', tool: 'browser.youtube.open', icon: Play },
          { label: 'ChatGPT', tool: 'browser.chatgpt.open', icon: Bot },
          { label: 'Gmail', tool: 'browser.gmail.open', icon: Mail },
          { label: 'GitHub', tool: 'browser.github.open', icon: GitBranch },
          { label: 'WhatsApp', tool: 'browser.whatsapp.open', icon: MessageSquare },
          { label: 'Google Drive', tool: 'browser.drive.open', icon: FolderOpen },
          { label: 'Google Docs', tool: 'browser.docs.open', icon: FileText },
          { label: 'Google Calendar', tool: 'browser.calendar.open', icon: CalendarDays },
          { label: 'Outlook', tool: 'browser.outlook.open', icon: Mail },
          { label: 'OneDrive', tool: 'browser.onedrive.open', icon: Globe },
          { label: 'Spotify', tool: 'win.spotify.launch', icon: Music },
          { label: 'Calculator', tool: 'win.calculator.launch', icon: Calculator },
        ].map(item => (
          <button key={item.tool} type="button" disabled={actionStatus?.kind === 'running'}
            onClick={() => void runQuickAction(item.tool, {}, item.label)}
            className="flex min-w-0 items-center gap-2.5 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] hover:bg-[var(--studio-surface-2)] p-3 text-left transition-colors disabled:opacity-50">
            <item.icon className="w-4 h-4 shrink-0 text-[var(--studio-accent)]" />
            <span className="text-xs font-medium text-[var(--studio-ink)]">{item.label}</span>
          </button>
        ))}
      </SectionCard>

      {/* Quick Desktop Actions */}
      <SectionCard
        title="Quick Controls"
        icon={<Terminal className="w-4 h-4" />}
        action={
          <ActionButton variant="ghost" size="sm" onClick={() => onNavigate('automation')}>
            <span>All tools</span>
            <ArrowRight className="w-3 h-3" />
          </ActionButton>
        }
        bodyClassName="space-y-3 !p-0"
      >
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[var(--studio-border)]">
          {[
            { label: 'Volume +10%', sub: 'Louder audio', tool: 'win.volume.change', params: { delta: 10 }, icon: Volume2 },
            { label: 'Volume -10%', sub: 'Softer audio', tool: 'win.volume.change', params: { delta: -10 }, icon: Volume2 },
            { label: 'Dim Screen', sub: '-15% brightness', tool: 'win.brightness.change', params: { delta: -15 }, icon: Sun },
            { label: 'Downloads', sub: 'Open files', tool: 'win.explorer.open', params: { folder: 'downloads' }, icon: FolderOpen },
            { label: 'System info', sub: 'Hardware details', tool: 'win.system.specs', params: {}, icon: Info },
            { label: 'Show Desktop', sub: 'Minimize windows', tool: 'win.desktop.show', params: {}, icon: Shield }
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                disabled={actionStatus?.kind === 'running'}
                onClick={() => void runQuickAction(item.tool, item.params, item.label)}
                className="flex flex-col items-start hover:bg-[var(--studio-surface-2)] px-4 py-3.5 text-left transition-colors cursor-pointer disabled:opacity-50"
              >
                <Icon className="w-4 h-4 text-[var(--studio-accent)] mb-1.5" />
                <div className="text-xs font-semibold text-[var(--studio-ink)]">{item.label}</div>
                <div className="text-[11px] text-[var(--studio-muted)] mt-0.5">{item.sub}</div>
              </button>
            );
          })}
        </div>
      </SectionCard>
    </div>
  );
};
