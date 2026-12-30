import React, { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, RefreshCw } from 'lucide-react';
import { version } from '../../../package.json';
import { desktopBridge, isNativeDesktop, type ReleaseCheckResult } from '../../services/desktopBridge';
import { ActionButton, SectionCard, StatusPill } from '../ui/DesktopPrimitives';

type ReleaseDownloadProgress = {
  receivedBytes: number;
  totalBytes: number;
  percent: number;
};

type ReleaseDownloadResult = {
  success: boolean;
  verified?: boolean;
  path?: string;
  version?: string;
  sha256?: string;
  sizeBytes?: number;
  error?: string;
};

type ReleaseUpdateBridgeExtensions = {
  downloadReleaseUpdate?: () => Promise<ReleaseDownloadResult>;
  launchReleaseInstaller?: () => Promise<{ success: boolean; error?: string }>;
  onReleaseDownloadProgress?: (callback: (progress: ReleaseDownloadProgress) => void) => () => void;
};

const getReleaseExtensions = (): ReleaseUpdateBridgeExtensions =>
  desktopBridge as unknown as ReleaseUpdateBridgeExtensions;

export const ReleaseUpdateCard: React.FC = () => {
  const [result, setResult] = useState<ReleaseCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [opening, setOpening] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<ReleaseDownloadProgress | null>(null);
  const [feedback, setFeedback] = useState('');
  const busy = useRef(false);
  const native = isNativeDesktop();

  useEffect(() => {
    const ext = getReleaseExtensions();
    if (!native || typeof ext.onReleaseDownloadProgress !== 'function') return undefined;
    return ext.onReleaseDownloadProgress((update) => {
      if (update && Number.isFinite(update.percent)) {
        setProgress(update);
      }
    });
  }, [native]);

  const check = async () => {
    if (busy.current || !native) return;
    busy.current = true;
    setChecking(true);
    setResult(null);
    setProgress(null);
    setFeedback('');
    try {
      setResult(await desktopBridge.checkReleaseUpdate());
    } catch {
      setResult({ status: 'error', error: 'Could not check for updates. Try again.', checkedAt: Date.now() });
    } finally {
      busy.current = false;
      setChecking(false);
    }
  };

  const open = async () => {
    if (busy.current || result?.status !== 'available') return;
    busy.current = true;
    setOpening(true);
    setFeedback('');
    try {
      const response = await desktopBridge.openCheckedRelease();
      setFeedback(response.success
        ? 'Windows received the request. Confirm the release page opened in your browser.'
        : response.error || 'Could not open the official release page.');
    } catch {
      setFeedback('Could not open the official release page. Run the update check again.');
    } finally {
      busy.current = false;
      setOpening(false);
    }
  };

  const update = async () => {
    const ext = getReleaseExtensions();
    if (busy.current || result?.status !== 'available' || !ext.downloadReleaseUpdate || !ext.launchReleaseInstaller) return;
    busy.current = true;
    setDownloading(true);
    setProgress({ receivedBytes: 0, totalBytes: result.sizeBytes, percent: 0 });
    setFeedback('');
    try {
      const download = await ext.downloadReleaseUpdate();
      if (!download?.success || !download.verified) {
        setProgress(null);
        setFeedback(download?.error || 'Could not download or verify the update.');
        return;
      }
      setFeedback('Verified. Installing now: Companio will close and reopen by itself.');
      const launch = await ext.launchReleaseInstaller();
      if (!launch?.success) setFeedback(launch?.error || 'Could not start the installer. Use the official release page.');
    } catch {
      setProgress(null);
      setFeedback('Could not update. Run the check again.');
    } finally {
      busy.current = false;
      setDownloading(false);
    }
  };

  const canUpdate = !!getReleaseExtensions().downloadReleaseUpdate && !!getReleaseExtensions().launchReleaseInstaller;

  return (
    <SectionCard title="App updates" description="Check official GitHub releases for your installed Windows architecture."
      icon={<RefreshCw className="w-4 h-4" />}
      action={<ActionButton onClick={() => void check()} loading={checking} disabled={!native || opening || downloading} size="sm" variant="secondary">
        {checking ? 'Checking…' : 'Check for updates'}
      </ActionButton>}
      bodyClassName="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm text-[var(--studio-ink)]">
          <span className="font-medium">Installed</span>
          <span className="ml-2 font-mono text-xs">{result?.installedVersion || version}</span>
        </div>
        <StatusPill tone="neutral">{version.includes('-rc.') ? 'Preview channel' : 'Stable channel'}</StatusPill>
      </div>
      {!native && <p className="text-xs text-[var(--studio-muted)]">Update checking is available in the installed Windows app.</p>}
      {checking && <p role="status" className="text-xs text-[var(--studio-muted)]">Checking published release metadata. No installer is being downloaded.</p>}
      {result && (
        <div role="status" aria-live="polite" data-release-check-result={result.status} className="space-y-2">
          {result.status === 'error' ? (
            <p className="text-sm text-[var(--studio-vermilion)]">{result.error}</p>
          ) : result.status === 'current' ? (
            <div className="space-y-1">
              <p className="text-sm font-medium text-[var(--studio-success)]">No newer release found</p>
              <p className="text-xs text-[var(--studio-muted)]">Latest published version in this channel: {result.latestVersion}.</p>
            </div>
          ) : (
            <div className="space-y-3 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-[var(--studio-ink)]">Version {result.latestVersion} available</p>
                  <p className="text-xs text-[var(--studio-muted)] mt-1 break-words">{result.architecture.toUpperCase()} · {(result.sizeBytes / 1_000_000).toFixed(1)} MB</p>
                </div>
                <StatusPill tone={result.preview ? 'warning' : 'accent'}>{result.preview ? 'Preview release' : 'New release'}</StatusPill>
              </div>
              <p className="font-mono text-xs break-all select-text text-[var(--studio-ink)]">{result.assetName}</p>
              <details className="text-xs text-[var(--studio-muted)]">
                <summary className="cursor-pointer font-medium">Published SHA-256</summary>
                <code className="mt-2 block break-all select-text text-[var(--studio-ink)]">{result.sha256}</code>
              </details>
              {downloading && progress && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[var(--studio-muted)]">
                    <span>Downloading &amp; verifying…</span>
                    <span className="font-mono">{progress.percent}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--studio-border)]">
                    <div
                      className="h-full bg-[var(--studio-accent)] transition-all duration-150"
                      style={{ width: `${Math.max(0, Math.min(100, progress.percent))}%` }}
                    />
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {canUpdate && (
                  <ActionButton variant="primary" size="sm" onClick={() => void update()} loading={downloading} disabled={opening}>
                    <Download className="w-3.5 h-3.5" />
                    Update now
                  </ActionButton>
                )}
                <ActionButton variant="secondary" size="sm" onClick={() => void open()} loading={opening} disabled={downloading}>
                  <ExternalLink className="w-3.5 h-3.5" />
                  Release notes
                </ActionButton>
              </div>
            </div>
          )}
          <p className="text-[11px] text-[var(--studio-muted)]">Checked {new Date(result.checkedAt).toLocaleTimeString()}.</p>
        </div>
      )}
      {feedback && <p role="status" className="text-xs text-[var(--studio-muted)]">{feedback}</p>}
      <p className="text-xs leading-relaxed text-[var(--studio-muted)]">
        Nothing is checked or downloaded until you ask. Update now checks the file against the published SHA-256 before installing; current preview installers are unsigned.
      </p>
    </SectionCard>
  );
};
