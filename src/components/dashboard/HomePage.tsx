import React, { useEffect, useState } from 'react';
import { AppSettings } from '../../types';
import { StudioCharacter } from '../characters/StudioCharacter';
import { getCompanionProfile } from '../characters/characterCollection';
import { desktopBridge } from '../../services/desktopBridge';
import { dbService } from '../../services/dbService';
import { dashboardRuntimeCache } from '../../services/dashboardRuntimeCache';
import {
  Sparkles,
  Bot,
  Terminal,
  Volume2,
  Sun,
  Clipboard,
  Shield,
  ArrowRight,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Camera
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
  const [actionStatus, setActionStatus] = useState<{ kind: 'running' | 'ok' | 'err'; text: string } | null>(null);
  const [counts, setCounts] = useState(() => ({
    messages: dbService.getMessages().length,
    logs: dbService.getLogs().length
  }));

  useEffect(() => {
    let mounted = true;
    void dashboardRuntimeCache.getManagedAiStatus().then((res) => {
      if (mounted && res) setManagedAi(res);
    }).catch(() => {});

    const unsubProgress = dashboardRuntimeCache.subscribeManagedAiProgress((progress) => {
      if (!mounted) return;
      setDownloadProgress(progress);
      if (progress?.managedStatus) setManagedAi(progress.managedStatus);
    });
    return () => {
      mounted = false;
      unsubProgress();
    };
  }, []);

  useEffect(() => {
    if (!isActive) return;
    setCounts({
      messages: dbService.getMessages().length,
      logs: dbService.getLogs().length
    });
  }, [isActive]);

  const runQuickAction = async (toolName: string, params: Record<string, unknown>, label: string) => {
    setActionStatus({ kind: 'running', text: `Running ${label}…` });
    try {
      const result = await desktopBridge.executeTool(toolName, params);
      if (result?.success && result?.verified) {
        setActionStatus({ kind: 'ok', text: result.message || `${label} completed.` });
      } else {
        setActionStatus({ kind: 'err', text: result?.error || `${label} did not verify.` });
      }
    } catch (error) {
      setActionStatus({ kind: 'err', text: error instanceof Error ? error.message : `${label} failed.` });
    }
  };

  const aiModeLabel =
    settings.ai.provider === 'mock'
      ? 'Built-in Mode'
      : settings.ai.provider === 'auto' || settings.ai.provider === 'managed_local'
        ? managedAi?.ready
          ? `Local · ${managedAi.activeModel?.name || managedAi.activeModelId || 'Ready'}`
          : 'Local AI Setup Pending'
        : settings.ai.provider === 'local'
          ? 'External Local Endpoint'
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
    downloadProgress && ['downloading', 'verifying', 'starting'].includes(downloadProgress.status)
      ? downloadProgress
      : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Home"
        description="Manage your companion, check AI readiness, and trigger desktop controls."
        actions={
          <ActionButton variant="primary" onClick={onLaunchOverlay}>
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open Floating Companion</span>
          </ActionButton>
        }
      />

      {/* Top Hero Row: Active Companion + AI Readiness */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <SectionCard className="lg:col-span-7" bodyClassName="flex flex-col sm:flex-row items-center gap-5">
          <div className="flex h-36 w-32 shrink-0 items-center justify-center rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)]">
            <StudioCharacter
              characterId={activeProfile.id}
              state="idle"
              scale={0.72}
              paused={!isActive}
            />
          </div>

          <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
              <h3 className="font-display text-lg font-semibold text-[var(--studio-ink)]">
                {displayName}
              </h3>
              <StatusPill tone="neutral">{activeProfile.species}</StatusPill>
            </div>
            <p className="text-xs text-[var(--studio-muted)] leading-relaxed">
              {activeProfile.description}
            </p>
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
              <ActionButton variant="secondary" size="sm" onClick={() => onNavigate('characters')}>
                <Sparkles className="w-3.5 h-3.5" />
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
          title="Intelligence Engine"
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
                ? 'Deterministic built-in commands run offline with zero model download.'
                : managedAi?.ready
                  ? 'Local llama.cpp runtime and verified model are ready on this device.'
                  : 'Install a verified local model or connect a cloud API key for natural dialogue.'}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--studio-border)] pt-3">
            <div className="text-[11px] text-[var(--studio-muted)]">
              {counts.messages} messages · {counts.logs} actions logged
            </div>
            <ActionButton variant="secondary" size="sm" onClick={() => onNavigate('ai')}>
              <span>Configure AI</span>
              <ArrowRight className="w-3 h-3" />
            </ActionButton>
          </div>
        </SectionCard>
      </div>

      {/* Quick Desktop Actions */}
      <SectionCard
        title="Quick Desktop Controls"
        description="Run verified local system controls or inspect every capability in Automation."
        icon={<Terminal className="w-4 h-4" />}
        action={
          <ActionButton variant="ghost" size="sm" onClick={() => onNavigate('automation')}>
            <span>Browse All Tools</span>
            <ArrowRight className="w-3 h-3" />
          </ActionButton>
        }
        bodyClassName="space-y-3"
      >
        {actionStatus && (
          <div
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
              actionStatus.kind === 'running'
                ? 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
                : actionStatus.kind === 'ok'
                  ? 'border-[var(--studio-accent-border)] bg-[var(--studio-accent-soft)] text-[var(--studio-ink)]'
                  : 'border-[var(--studio-vermilion-border)] bg-[var(--studio-vermilion-soft)] text-[var(--studio-vermilion)]'
            }`}
          >
            {actionStatus.kind === 'running' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : actionStatus.kind === 'ok' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[var(--studio-success)]" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate">{actionStatus.text}</span>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {[
            { label: 'Volume +10%', sub: 'Louder audio', tool: 'win.volume.change', params: { delta: 10 }, icon: Volume2 },
            { label: 'Volume -10%', sub: 'Softer audio', tool: 'win.volume.change', params: { delta: -10 }, icon: Volume2 },
            { label: 'Dim Screen', sub: '-15% brightness', tool: 'win.brightness.change', params: { delta: -15 }, icon: Sun },
            { label: 'Clipboard', sub: 'Read copied text', tool: 'win.clipboard.read', params: {}, icon: Clipboard },
            { label: 'Screenshot', sub: 'Capture desktop', tool: 'win.screenshot', params: {}, icon: Camera },
            { label: 'Show Desktop', sub: 'Minimize windows', tool: 'win.desktop.show', params: {}, icon: Shield }
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                disabled={actionStatus?.kind === 'running'}
                onClick={() => void runQuickAction(item.tool, item.params, item.label)}
                className="flex flex-col items-start rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] hover:bg-[var(--studio-surface-3)] hover:border-[var(--studio-border-strong)] p-3 text-left transition-colors cursor-pointer disabled:opacity-50"
              >
                <Icon className="w-4 h-4 text-[var(--studio-accent)] mb-2" />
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
